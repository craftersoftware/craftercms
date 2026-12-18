/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as published by
 * the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

/**
 * `@craftercms/vite-plugin-studio` builds a Studio plugin against the libraries Studio already runs
 * (craftersoftware/craftercms#9655; spec W6 for the preset, W2 for the build stamp). Design notes, in the order the
 * code runs:
 *
 * - It only uses Rollup hooks (`buildStart`, `resolveId`, `load`, `transform`, `watchChange`, `generateBundle`), so
 *   Rollup 4, Vite 6 and Vite 7 (both Rollup) and Vite 8 (Rolldown) run it unchanged. Vite-only keys (`enforce`,
 *   `configResolved`) are ignored by Rollup.
 * - Shared imports become virtual modules (`\0studio-module:<specifier>#<names>`) that read Studio's copy from the
 *   `craftercms.modules` registry, which Studio creates before it imports any plugin (#9655). The names are in the
 *   module id because Rolldown has no `syntheticNamedExports` and `@craftercms/studio-ui/...` can't be introspected in
 *   Node, so the names come from the importing modules (src/importers.mjs). One id per name set also means a later
 *   importer can never need a name an earlier `load` didn't see, which a single module per specifier would allow.
 * - The entry file is replaced by a wrapper that adds the build info to the descriptor export Studio loads (a named
 *   `plugin`, else the default; src/runtime.mjs), and
 *   `generateBundle` writes `<entry>.stamp.json` beside each entry file (src/build-info.mjs).
 * - Each shared module calls `readShared` of src/registry.mjs, bundled once per plugin file: one registry check, one
 *   error text and one lookup per specifier, however many shared imports the plugin has. The shared libraries are the
 *   one table `sharedLibraries` in src/shared.mjs.
 * - Every wrapped entry has to be self-contained: shared and lazy chunks are imported by relative path, which needs the
 *   files served from the plugin's folder. `generateBundle` fails the build when an entry imports one
 *   (`checkEntriesAreSelfContained`), so each entry is built alone (README, "One build per entry"). Why: chunks land at the build
 *   root, and Studio (craftersoftware/craftercms#9656) serves a file outside the entry's `{type}/{name}` folder only for a
 *   plugin with an id and the default plugin folder pattern; whether the installer copies such files is unverified. The
 *   check can be lifted once that is confirmed (see the comment at `checkEntriesAreSelfContained`).
 * - Vite only: the `config` hook defines `process.env.NODE_ENV` for the bundled dependencies, because Vite's library mode
 *   leaves it in the code and `process` doesn't exist where Studio runs the plugin (#9655).
 * - Nothing depends on a banner comment in the bundle: Vite 7 drops a leading comment added by `renderChunk` or
 *   `output.banner`, so the stamp can't live there.
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { collectImportedNames } from './src/importers.mjs';
import { contractOf } from './src/contract.mjs';
import { createBuildInfo, findPluginYaml, findStudioUi } from './src/build-info.mjs';
import { comparePluginExports, findWidgetIds } from './src/widget-ids.mjs';
import { defaultShared, installedExportNames, specifierOfInstalledModule, studioUiSpecifier } from './src/shared.mjs';

// Ids of the modules the plugin generates. The \0 prefix keeps every other plugin (Vite's, node-resolve) away from them.
const PREFIX = '\0studio-module:';
const ENTRY_PREFIX = '\0studio-entry:';
// Code that runs inside the plugin (src/runtime.mjs stamps the descriptor, src/registry.mjs reads shared libraries),
// bundled into each plugin file as ordinary modules. Their comments (the licence header and the design notes) are for
// this repository, not for every plugin bundle, so they are dropped; the files are written to make that safe (no
// comment markers inside strings).
const RUNTIME_ID = '\0studio-runtime';
const REGISTRY_ID = '\0studio-registry';
const runtimeSourceOf = (file) =>
	readFileSync(new URL(file, import.meta.url), 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
const runtimeSource = runtimeSourceOf('./src/runtime.mjs');
const registrySource = runtimeSourceOf('./src/registry.mjs');
// Only script modules can be wrapped. Other entries (an `index.html` in a Vite app build, another plugin's virtual
// entry) are left to their own plugins: Vite's HTML plugin, for one, finds its chunk by the HTML file's id.
const scriptEntry = /^[^\0].*\.[cm]?[jt]sx?(\?.*)?$/;
// A shared module's id is the specifier and the names it must export, as JSON, so that a name with any character
// (`format-label`, or one with `,` or `#`, which ES allows as a string export name) cannot be confused with a separator
// (#9680, review). `sharedModuleIdOf` and `parseSharedModuleId` are the only two places that know the format.
const sharedModuleIdOf = (specifier, names) => PREFIX + JSON.stringify([specifier, names]);
const parseSharedModuleId = (id) => JSON.parse(id.slice(PREFIX.length));
const identifier = /^[A-Za-z_$][\w$]*$/;

// On macOS, /var is a symlink to /private/var; Node and Rollup often resolve ids to the real path while the Vite root
// stays at /var/..., so path.relative crosses the symlink and warnings name ../../../../private/var/... instead of
// src/.... Canonical paths keep messages stable and let Vite's HTML plugin name outputs correctly.
const canonicalPath = (path) => {
	try {
		return realpathSync.native(path);
	} catch {
		return path;
	}
};
const projectRelative = (root, id) => relative(canonicalPath(root ?? process.cwd()), canonicalPath(id));

const packageName = (source) => source.split('/', source.startsWith('@') ? 2 : 1).join('/');

/**
 * Builds a CrafterCMS Studio plugin against Studio's shared libraries. It only uses Rollup hooks, so Rollup 4,
 * Vite 6 and Vite 7 (Rollup) and Vite 8 (Rolldown) run it unchanged.
 *
 * Shared imports (React, MUI, emotion, `@craftercms/studio-ui`) are not bundled: each becomes a small module that
 * reads Studio's copy from `globalThis.craftercms.modules` when the plugin file evaluates.
 *
 * @param {import('./index.d.ts').StudioPluginOptions} [options]
 * @returns {import('rollup').Plugin & { enforce: 'pre' }}
 */
export default function studioPlugin(options = {}) {
	// What to do with widget ids that start with neither `<descriptor id>.` nor `<pluginId>.` (#9655, spec W15, D-55:
	// one package may ship several plugins, each with its own id, so either one names the widget's plugin). The build
	// can't rewrite the site's ui.xml, which references widgets by id, so it never renames them; 'warn' tells the
	// author, and 'error' lets a team enforce the convention in CI.
	const widgetIdPrefix = options.widgetIdPrefix ?? 'warn';
	if (widgetIdPrefix !== 'warn' && widgetIdPrefix !== 'error') {
		throw new Error(`[studio] widgetIdPrefix must be 'warn' or 'error', not ${JSON.stringify(widgetIdPrefix)}.`);
	}
	// Read from the installed studio-ui's contract.json at buildStart (src/contract.mjs); before that, no map.
	let contractExports = options.contractExports ?? (() => undefined);
	// What Studio's registry serves for a studio-ui path outside the contract, from its legacy global (`contract.json`'s
	// `legacy`, src/contract.mjs): 'module' (services, utils) or 'component' (components); owner's decision of 14 Dec 2026.
	let contractLegacy = options.contractLegacy ?? (() => undefined);
	// The beta exports of a contract module (decided 15 Dec 2026, #9655; src/contract.mjs): importing one is allowed and
	// warned about, once per export per build.
	let contractBeta = options.contractBeta ?? (() => []);
	// Shared-library subpaths Studio does not serve, from the same contract.json (D-56); importing one fails the build.
	let notProvided = new Set();
	// Shared-library subpaths that are pure data and so are bundled into the plugin instead of being read from Studio
	// (D-58), from the same contract.json. Studio owns the list: there is no option for an author to add to it, because
	// whether a subpath is safe to bundle depends on the library version Studio ships, and the check in generateBundle
	// for a bundled copy of a shared library is what catches a stateful one.
	let bundled = new Set();
	const isBundledSubpath = (specifier) =>
		[...bundled].some((subpath) => specifier === subpath || specifier.startsWith(`${subpath}/`));
	// Outside the contract, a studio-ui import is bundled like any other dependency, unless Studio serves it from its
	// legacy global. For a legacy component whether it is read from Studio depends on the names the importer uses, which
	// `resolveId` decides (it bundles the module otherwise), so here it counts as shared.
	const isShared = (specifier) =>
		defaultShared.some((matcher) => matcher.test(specifier)) &&
		!(studioUiSpecifier.test(specifier) && contractExports(specifier) === null && !contractLegacy(specifier));
	const warned = new Set();
	// A hash of the installed `contract.json` this build read. Rollup keeps each module's resolved imports in its cache and
	// does not resolve an unchanged importer again, so after a change to the contract (a legacy path no longer listed, a
	// beta export added) a cached importer would keep its old virtual module ids. Every module the preset transforms is
	// stamped with the hash in its `meta`, which the cache keeps, and `shouldTransformCachedModule` makes Rollup transform
	// and resolve again the modules stamped with another one. The state lives in the cache, not in this plugin
	// instance, so a rebuild that reuses `cache` with a NEW instance (Rollup's JS API) notices too (#9680, review).
	let contractHash = '';
	let root = options.root != null ? canonicalPath(options.root) : options.root;
	// Where the build runs (the Vite root, else the current directory). `root` only says where craftercms-plugin.yaml is
	// searched from; the installed @craftercms/studio-ui is looked up from here (see createBuildInfo).
	let buildDir;
	let build;
	// Each module's code after every other transform: plain JavaScript, whatever the author wrote (TypeScript, JSX).
	// Kept across the builds of a watch session: a module Rollup takes from its cache isn't transformed again, and its
	// code would otherwise be missing from the analyses (`findWidgetIds` would say unknown, and `importedNames` find no
	// names). A changed module is transformed again, which replaces its entry; a deleted one is dropped in `watchChange`
	// (D-43).
	const transformed = new Map();
	// Per entry file, the widget ids that start with neither its descriptor id nor the plugin id; reported together in
	// generateBundle.
	const foreignWidgetIds = new Map();

	function warnOnce(context, message) {
		if (warned.has(message)) return;
		warned.add(message);
		context.warn(message);
	}

	// The names `importer` takes from `specifier` and whether that list is complete (not when a namespace is used as a
	// value, or the import is dynamic or `export *`), with the contract's own names added.
	function collectNames(context, importer, specifier) {
		let result = { names: new Set(), complete: false };
		try {
			const code = importer && transformed.get(importer);
			if (code) result = collectImportedNames(context.parse(code), specifier);
		} catch {
			// Not plain JavaScript (no TypeScript or JSX plugin ran before this one): treated as incomplete below.
		}
		const imported = new Set(result.names);
		const contractNames = contractExports(specifier);
		contractNames?.forEach((name) => result.names.add(name));
		return { ...result, imported, contractNames };
	}

	// Warns, once per export per build, about each beta export of a contract module that the importer names. Only the
	// names the plugin's code uses count: collectNames adds all of the contract's names to its result, which would warn
	// about a beta export nobody imports. A namespace passed around hides its names, so nothing is said about it. It
	// never fails the build: a plugin may use a beta export knowingly.
	function warnBeta(context, importer, specifier, imported) {
		const beta = new Set(contractBeta(specifier));
		for (const name of [...imported].filter((name) => beta.has(name)).sort()) {
			warnOnce(
				context,
				`"${name}" from "${specifier}" is beta: it is provided by Studio but may change within CrafterCMS 5.x. Check the changelog when you update Studio.`
			);
		}
	}

	function importedNames(context, importer, specifier) {
		const { names, complete, imported, contractNames } = collectNames(context, importer, specifier);
		warnBeta(context, importer, specifier, imported);
		if (!complete && !contractNames) {
			// The importers' names can't be told: a CommonJS module (`require('react/jsx-runtime')` becomes a namespace
			// import used as a value), `export *`, a dynamic import or an indexed namespace. Exporting only the names found
			// left the stub without them, and the plugin failed at runtime ("(0, _jsxRuntime.jsx) is not a function", found
			// in the end-to-end proof run with chatgpt-plugin and @mui/icons-material 5.18, where Rollup only warned).
			// So the stub exports everything the library provides, read from the installed copy (installedExportNames).
			// Importers whose names are known (complete) keep the exact list: it keeps the stub small, and `@mui/material`
			// alone has hundreds of names.
			//
			// `@craftercms/studio-ui` is the exception: it is never loaded in Node (see installedExportNames). A contract
			// module's names come from `contract.json` (`contractNames`, so it never gets here); a shared path without them
			// (a legacy path, or every path when the installed package has no `contract.json`) keeps the warning and the
			// default export it always had, so a plugin that only reads the default
			// (`React.lazy(() => import('@craftercms/studio-ui/components/...'))`) still builds instead of failing here.
			// Every other shared library is a real npm package beside the plugin: one that can't be read (not installed
			// where the build runs, or not loadable with `require()`) fails the build, because a bundle without its names
			// breaks only at runtime.
			const all = installedExportNames(specifier, buildDir ?? root ?? process.cwd());
			if (all) {
				all.forEach((name) => names.add(name));
			} else if (studioUiSpecifier.test(specifier)) {
				warnOnce(
					context,
					`Cannot tell which named exports of "${specifier}" are used in ${importer} (dynamic import, "export *", a namespace used as a value or a CommonJS require). Only the default export is available.`
				);
			} else {
				context.error(
					`Cannot tell which named exports of "${specifier}" are used in ${importer} (dynamic import, "export *", a namespace used as a value or a CommonJS require), and its names can't be read from an installed copy beside the plugin. List the names the plugin needs by importing them directly (\`import { name } from '${specifier}'\`), or install the package.`
				);
			}
		}
		return names;
	}

	// Whether a legacy import (a studio-ui path outside the contract that the registry serves from Studio's legacy global)
	// is read from Studio, with the warning for either answer. A `module` (services, utils) is served whole, so it is
	// always read from Studio: a bundled copy of a service would call a second `utils/ajax`, which has none of the auth
	// headers Studio sets on its own, and answer 401s. A `component` is served only as `{ default, [Name] }`, `Name`
	// being the file's name, so it is read from Studio only when the plugin takes no other name; otherwise the whole
	// module is bundled, because a name the registry lacks would be `undefined` at runtime.
	function legacyIsRead(context, importer, specifier, kind) {
		// Wording of the 14 Dec 2026 decision that legacy paths are "provided but not promised" (Studio serves them from its
		// legacy namespaces, outside the stable contract), as the README says in "Imports outside the contract". The
		// real-plugin round-2 test (14 Dec) found this warning saying "may change or go away" while the docs said "provided
		// but not promised"; keep the build output, the README and the migration docs on the same words.
		const provided = `"${specifier}" is a legacy path, provided by Studio but not promised: it is not part of the stable plugin contract and may change in any release`;
		if (kind === 'module') {
			warnOnce(context, `${provided}; it is read from Studio, not bundled.`);
			return true;
		}
		const own = specifier.split('/').pop();
		const { names, complete } = collectNames(context, importer, specifier);
		const others = [...names].filter((name) => name !== 'default' && name !== own);
		if (complete && !others.length) {
			warnOnce(context, `${provided}; it is read from Studio, not bundled.`);
			return true;
		}
		const why = complete
			? `${importer ? projectRelative(root, importer) : 'the plugin'} also imports ${others.map((name) => `"${name}"`).join(', ')}`
			: `the names imported from it cannot be told (a namespace used as a value, a dynamic import or "export *")`;
		warnOnce(
			context,
			`${provided}, and as a component it only has its default export and "${own}"; ${why}, so the whole module is bundled into the plugin, with its own copy of what it imports. Import only the default or "${own}" to read Studio's component instead.`
		);
		return false;
	}

	// The module that stands in for the plugin's entry file: everything the entry exports, with the build info added to
	// the plugin descriptor (see src/runtime.mjs). An entry with neither a `plugin` nor a default export (a library) is
	// only re-exported. The entry's own module is imported under its real id, so other modules that import the entry
	// file share the same instance.
	async function loadEntry(context, entryId) {
		const { exports } = await context.load({ id: entryId });
		const source = JSON.stringify(entryId);
		// A `plugin` re-exported with `export * from './descriptor.js'` is listed by Rollup as `*`, not by name, and would
		// otherwise go unstamped (Studio then rejects a descriptor that relied on the YAML id). `default` never comes
		// through `export *`, so only `plugin` is looked for behind it.
		const pluginThroughStar =
			!exports.includes('plugin') && exports.includes('*') && (await exportsThroughStar(context, entryId, 'plugin'));
		// Studio loads the named `plugin` export when there is one, else the default (`pluginExportOf` in
		// src/runtime.mjs), so the stamp goes on whichever of the two the entry has; an entry with neither (a library) is
		// passed through. The wrapper's own `plugin` and `default` take precedence over the `export *`.
		const forms = ['plugin', 'default'].filter(
			(name) => exports.includes(name) || (name === 'plugin' && pluginThroughStar)
		);
		if (!forms.length) return `export * from ${source};`;
		if (forms.length === 2) await checkPluginExports(context, entryId);
		if (build.pluginId) await checkWidgetIds(context, entryId, forms[0]);
		return [
			`import { stampEntry } from ${JSON.stringify(RUNTIME_ID)};`,
			`import * as __entry from ${source};`,
			`export * from ${source};`,
			`const __stamped = stampEntry({ ${forms.map((name) => `${name}: __entry.${name}`).join(', ')} }, ${JSON.stringify(build)});`,
			...forms.map((name) =>
				name === 'plugin' ? `export const plugin = __stamped.plugin;` : `export default __stamped.default;`
			)
		].join('\n');
	}

	// Whether `name` reaches `moduleId` through one of its `export * from` declarations, following them as ES does (a
	// module re-exported with `export *` can itself re-export with `export *`). Each module is read once: `seen` stops
	// cycles. Only the plugin's own modules are followed; a shared or external one (`\0` ids, `external`) is not a
	// place a descriptor comes from. Code that can't be parsed counts as not exporting it.
	async function exportsThroughStar(context, moduleId, name, seen = new Set()) {
		if (seen.has(moduleId)) return false;
		seen.add(moduleId);
		let body;
		try {
			body = context.parse(transformed.get(moduleId) ?? '').body;
		} catch {
			return false;
		}
		for (const node of body) {
			if (node.type !== 'ExportAllDeclaration' || node.exported) continue;
			const resolved = await context.resolve(node.source.value, moduleId);
			if (!resolved || resolved.external || resolved.id.startsWith('\0')) continue;
			const { exports } = await context.load({ id: resolved.id });
			if (exports.includes(name)) return true;
			if (exports.includes('*') && (await exportsThroughStar(context, resolved.id, name, seen))) return true;
		}
		return false;
	}

	// An entry that exports two different descriptors as `plugin` and `default` gets only `plugin` loaded (and stamped)
	// by Studio, which is easy to miss: say so at build time. Studio warns at runtime too, also when the build can't tell.
	async function checkPluginExports(context, entryId) {
		const result = await comparePluginExports(context, entryId, (id) => transformed.get(id));
		if (result !== 'different') return;
		warnOnce(
			context,
			`${projectRelative(root, entryId)} exports different descriptors as \`plugin\` and as default. Studio loads \`plugin\` and ignores the default export; export one descriptor, or the same object under both names.`
		);
	}

	async function checkWidgetIds(context, entryId, exportName) {
		const result = await findWidgetIds(context, entryId, (id) => transformed.get(id), exportName);
		const name = projectRelative(root, entryId);
		const cannotCheck = (what) =>
			warnOnce(
				context,
				`Cannot check the widget ids of ${name}: ${what} Make sure they start with the descriptor id or "${build.pluginId}.".`
			);
		if (result.status === 'unknown') {
			cannotCheck(`its descriptor or its widgets aren't written as an object literal the build can read.`);
		} else if (result.status === 'ids') {
			// The descriptor id when the build can read it, and always the package's YAML id.
			const prefixes = [result.descriptorId, build.pluginId].filter(Boolean).map((id) => `${id}.`);
			const foreign = result.ids.filter((id) => !prefixes.some((prefix) => id.startsWith(prefix)));
			if (!foreign.length) return;
			// An id the build can't read may be the very prefix these widgets carry, so they can't be called foreign (and
			// `widgetIdPrefix: 'error'` must not fail the build for them): same as any other descriptor it can't read.
			if (result.idUnreadable) cannotCheck(`its descriptor id isn't a string the build can read.`);
			else foreignWidgetIds.set(name, foreign);
		}
	}

	// The shared imports an entry file reads at runtime. The entry is self-contained (checkEntriesAreSelfContained fails
	// the build otherwise), so they are all in its own chunk; the manifest names them so that Studio knows, before it
	// imports the file, whether the plugin needs the legacy `craftercms.libs` global.
	function externalsOf(chunk) {
		return Object.keys(chunk.modules)
			.filter((id) => id.startsWith(PREFIX))
			.map((id) => parseSharedModuleId(id)[0]);
	}

	// Also the entry facade Rollup writes for a second entry name that resolves to the same file (`{ a: 'src/index.js',
	// b: 'src/index.js' }`): it re-exports from the other chunk, has no modules of its own, and is told by its facade id,
	// so it is checked and stamped like any entry (#9680, review).
	const isWrappedEntry = (chunk) =>
		chunk.type === 'chunk' &&
		chunk.isEntry &&
		(chunk.facadeModuleId?.startsWith(ENTRY_PREFIX) ||
			Object.keys(chunk.modules).some((id) => id.startsWith(ENTRY_PREFIX)));

	// With several entries, Rollup writes the code they share (a helper, this preset's runtime) once to a shared chunk that
	// each entry imports by relative path (`../../_studio-runtime-<hash>.mjs`); a lazy `import()` becomes a chunk of its
	// own, imported the same way. Those imports resolve only when Studio serves the files from the plugin's folder, so
	// each entry is built alone. The constraint is not the URL form, which #9656 made path-style so that relative imports
	// resolve: the shared chunk lands at the build root (outside `{type}/{name}`), and Studio serves a file there only for a
	// plugin with an id and the default plugin folder pattern (`.../${id}/${type}/${name}`; a plugin without an id, or with a
	// custom pattern, can't reach it). Nothing verifies that Plugin Management's installer copies files outside the entry's
	// folder either, so the check stays until that is confirmed (craftersoftware/craftercms#9655, #9656). Only entries the preset wrapped are checked:
	// an `index.html` app build isn't loaded by Studio's plugin loader.
	function checkEntriesAreSelfContained(context, bundle) {
		const lines = [];
		let lazy = false;
		for (const chunk of Object.values(bundle)) {
			if (!isWrappedEntry(chunk)) continue;
			// Another file of the build (an entry too: importing another entry is the same relative import). Rolldown
			// lists the entry itself among its dynamic imports when they are inlined.
			const isChunk = (fileName) => fileName !== chunk.fileName && bundle[fileName]?.type === 'chunk';
			const imported = chunk.imports.filter(isChunk);
			const dynamic = chunk.dynamicImports.filter(isChunk);
			if (dynamic.length) lazy = true;
			if (imported.length) lines.push(`${chunk.fileName} imports ${imported.join(', ')}`);
			if (dynamic.length) lines.push(`${chunk.fileName} imports on demand (import()) ${dynamic.join(', ')}`);
		}
		if (!lines.length) return;
		context.error(
			`These entries import other files of this build by relative path (a chunk shared between entries, or a lazy import() chunk). Studio serves such a file (craftersoftware/craftercms#9656) only for a plugin with an id and the default plugin folder pattern, and nothing confirms that the installer copies files outside the entry's folder, so each entry is built alone:\n${lines.join('\n')}\n` +
				`Build each entry separately, one build per entry file, so that every output file is self-contained (see "One build per entry" in the README of @craftercms/vite-plugin-studio).` +
				(lazy
					? ` For imports on demand inside one entry, bundle them into it instead of splitting them out (\`output.inlineDynamicImports: true\`, in Vite under \`build.rollupOptions.output\`).`
					: '')
		);
	}

	return {
		name: 'craftercms-studio',
		// Vite only (Rollup ignores it). Without it Vite's own resolver runs first and silently bundles React and MUI, with
		// no error; generateBundle fails the build if that happens anyway.
		// Rollup runs resolvers in list order, so there list this plugin before any other that resolves bare imports
		// (@rollup/plugin-node-resolve 16 runs after everything on its own, `order: 'post'`).
		enforce: 'pre',
		// Vite only (Rollup ignores it). Defines `process.env.NODE_ENV` for the code the plugin bundles (craftersoftware/craftercms#9655).
		// Why: in library mode Vite deliberately leaves `process.env.*` alone, on the grounds that the library's consumer
		// bundles it again and can still decide the value. A Studio plugin has no such consumer: Studio imports the file in the
		// browser as is, where `process` doesn't exist, so a dependency's `process.env.NODE_ENV` check (immer, through
		// @reduxjs/toolkit, is the one a real plugin hit) fails the whole plugin at load with "process is not defined".
		// What: what Vite itself defines in an app build: the NODE_ENV of the environment the build runs in when set, else
		// "production" (a build) or "development" (anything else).
		// An author who set `process.env.NODE_ENV` (or all of `process.env`) in `define` keeps their value; Vite merges what
		// this returns over the user's config, so it has to return nothing in that case. Plain Rollup has no such hook: a
		// Rollup build defines it with its own replace plugin (README).
		config(userConfig, env) {
			const define = userConfig.define ?? {};
			const patch = {};
			if (userConfig.root) {
				const canon = canonicalPath(userConfig.root);
				if (canon !== userConfig.root) patch.root = canon;
			}
			if ('process.env.NODE_ENV' in define || 'process.env' in define) {
				return Object.keys(patch).length ? patch : undefined;
			}
			return {
				...patch,
				define: {
					'process.env.NODE_ENV': JSON.stringify(
						process.env.NODE_ENV ?? (env.command === 'build' ? 'production' : 'development')
					)
				}
			};
		},
		// Vite only: the directory the build is for, where the search for craftercms-plugin.yaml starts.
		configResolved(config) {
			root = canonicalPath(root ?? config.root);
			buildDir = canonicalPath(config.root);
		},
		// Rollup prints "Module level directives cause errors when bundled, "use client" ... was ignored" for every
		// `@mui/icons-material` module the plugin bundles (they start with 'use client', a hint for React Server
		// Components). The directive is meaningless in a Studio plugin, and the preset is what makes icons bundled, so
		// the warning is about nothing the author can act on. Other modules' directives are still reported.
		onLog(_level, log) {
			if (log.code === 'MODULE_LEVEL_DIRECTIVE' && /[\\/]@mui[\\/]icons-material[\\/]/.test(log.id ?? '')) return false;
		},
		buildStart() {
			const warn = (message) => this.warn(message);
			build = createBuildInfo(root ?? process.cwd(), warn, buildDir ?? process.cwd());
			// The stamp is derived from the YAML, which no module imports: without this a watch build wouldn't notice a
			// change to it. An unreadable one is still watched, so fixing it rebuilds (the warning above says what's wrong).
			const yamlFile = findPluginYaml(root ?? process.cwd());
			if (yamlFile) this.addWatchFile(yamlFile);
			// The same studio-ui the build info describes (#9655, spec W4).
			const contract = contractOf(findStudioUi(root ?? process.cwd(), buildDir ?? process.cwd()), warn);
			// One read: the map, the hash and the watched file all come from the same text.
			contractHash = createHash('sha1')
				.update(contract.text ?? '')
				.digest('hex');
			// Rollup's watch mode rebuilds when the file changes. Vite's build watch ignores node_modules, so under Vite a
			// contract change takes effect on the next rebuild (for any other reason) or a restart (#9680, review).
			if (contract.file && contract.text !== null) this.addWatchFile(contract.file);
			if (!options.contractExports) contractExports = contract.exportsOf;
			if (!options.contractLegacy) contractLegacy = contract.legacyOf;
			if (!options.contractBeta) contractBeta = contract.betaOf;
			notProvided = contract.notProvided;
			bundled = contract.bundled;
			warned.clear();
			foreignWidgetIds.clear();
		},
		shouldTransformCachedModule({ meta }) {
			return meta?.studioContract !== contractHash;
		},
		watchChange(id, change) {
			if (change.event === 'delete') transformed.delete(id);
		},
		transform: {
			// The importers approach needs each importer's final JavaScript while its imports are resolved. Rolldown gives
			// neither `ModuleInfo.code` (undefined) nor `.ast` (throws) at that point, and a `pre` transform would see
			// TypeScript and JSX, so the code is recorded after every other transform ran.
			order: 'post',
			handler(code, id) {
				transformed.set(id, code);
				// Same code (`map: null` keeps the source maps), stamped with the contract it was resolved against.
				return { code, map: null, meta: { studioContract: contractHash } };
			}
		},
		async resolveId(source, importer, resolveOptions) {
			if (
				source.startsWith(PREFIX) ||
				source.startsWith(ENTRY_PREFIX) ||
				source === RUNTIME_ID ||
				source === REGISTRY_ID
			) {
				return source;
			}
			if (resolveOptions.isEntry) {
				// The entry is replaced by a module that re-exports it with the build info on its descriptor.
				const entry = await this.resolve(source, importer, { ...resolveOptions, skipSelf: true });
				return entry && !entry.external && scriptEntry.test(entry.id) ? ENTRY_PREFIX + entry.id : null;
			}
			if (!isShared(source)) {
				if (studioUiSpecifier.test(source)) {
					warnOnce(
						this,
						`"${source}" is not part of the contract Studio provides to plugins; it is bundled into the plugin.`
					);
				}
				return null;
			}
			// Left to the other resolvers: the plugin carries it, and Rollup keeps only the names that are used.
			if (bundled.has(source)) return null;
			if (notProvided.has(source)) {
				// It can't be read from Studio (the registry would throw when the plugin loads) nor bundled (a second copy
				// of the library's internals, which generateBundle rejects), so the build stops here, at the import.
				this.error(
					`Studio does not provide "${source}" to plugins (craftercms.modules), so a plugin that imports it fails to load. Import what you need from "${packageName(source)}" itself if it exports it, or write it in the plugin.`
				);
			}
			if (!importer) return null;
			// A path outside the contract that Studio serves from its legacy global (decision of 14 Dec 2026).
			const legacyKind = contractExports(source) === null ? contractLegacy(source) : undefined;
			if (legacyKind && !legacyIsRead(this, importer, source, legacyKind)) return null;
			const names = [...importedNames(this, importer, source)].filter((name) => name !== 'default').sort();
			return sharedModuleIdOf(source, names);
		},
		async load(id) {
			if (id.startsWith(ENTRY_PREFIX)) return loadEntry(this, id.slice(ENTRY_PREFIX.length));
			if (id === RUNTIME_ID) return runtimeSource;
			if (id === REGISTRY_ID) return registrySource;
			if (!id.startsWith(PREFIX)) return null;
			const [specifier, names] = parseSharedModuleId(id);
			// Runs when the plugin file evaluates (src/registry.mjs: one registry check and error text per plugin file).
			// Each name is read into a private binding and exported under its own name in one `export { ... as name }`:
			// an export name never declares a local, so a name the plugin imports can't collide with the module's own
			// bindings (`readShared`, `__module`), and a reserved word that is a legal export name (`delete`) still works.
			// A name that is not an identifier is exported as a string (`export { x as "format-label" }`, ES2022), which a
			// plugin may import with `import { "format-label" as formatLabel }`; one that is not well-formed text can't be.
			const exported = names.filter((name) => name.isWellFormed());
			const exportName = (name) => (identifier.test(name) ? name : JSON.stringify(name));
			return [
				`import { readShared as __readShared } from ${JSON.stringify(REGISTRY_ID)};`,
				`const __module = __readShared(${JSON.stringify(specifier)});`,
				`export default 'default' in __module ? __module.default : __module;`,
				...exported.map((name, index) => `const __export${index} = __module[${JSON.stringify(name)}];`),
				...(exported.length
					? [`export { ${exported.map((name, index) => `__export${index} as ${exportName(name)}`).join(', ')} };`]
					: [])
			].join('\n');
		},
		// Checks every chunk first, so a plugin that would run wrong never gets written; then writes the manifests.
		generateBundle(_, bundle) {
			const problems = [];
			const surviving = [];
			const bundled = [];
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk') continue;
				for (const specifier of [...chunk.imports, ...chunk.dynamicImports]) {
					if (isShared(specifier)) surviving.push(`${chunk.fileName} still imports "${specifier}".`);
				}
				for (const id of Object.keys(chunk.modules)) {
					const specifier = specifierOfInstalledModule(id);
					// Which studio-ui paths may be bundled is for the contract to say (#9655, spec W4), not this check.
					// A subpath the contract has Studio's plugins bundle (D-58) is the one exception: its files are in the
					// shared library's package, and only those are let through.
					if (
						specifier &&
						!studioUiSpecifier.test(specifier) &&
						!isBundledSubpath(specifier) &&
						(isShared(specifier) || isShared(packageName(specifier)))
					) {
						bundled.push(`${chunk.fileName} bundles ${id}.`);
					}
				}
			}
			problems.push(...surviving, ...bundled);
			checkEntriesAreSelfContained(this, bundle);
			// One manifest per entry file (#9655): Studio only ever imports entry files, and reads `<entry>.stamp.json` before
			// it does. Only the entries the preset wrapped are plugin files; an `index.html` app build has none.
			for (const chunk of Object.values(bundle)) {
				if (!isWrappedEntry(chunk)) continue;
				const externals = [...new Set(externalsOf(chunk))].sort();
				this.emitFile({
					type: 'asset',
					fileName: `${chunk.fileName}.stamp.json`,
					source: JSON.stringify({ ...build, externals }, null, 2)
				});
			}
			if (foreignWidgetIds.size) {
				const list = [...foreignWidgetIds].map(([file, ids]) => `${file}: ${ids.join(', ')}`).join('\n');
				const message = `Widget ids should start with their descriptor's id or the plugin id "${build.pluginId}." so that a widget's plugin shows in ui.xml and two plugins can't collide:\n${list}\nThe build doesn't rename them, because it can't change the site's ui.xml: rename them in the plugin and in ui.xml.`;
				if (widgetIdPrefix === 'error') this.error(message);
				this.warn(`${message} Set widgetIdPrefix: 'error' to fail the build instead.`);
			}
			if (problems.length) {
				// Two different mistakes end up here, with different fixes.
				const fixes = [];
				if (surviving.length) {
					fixes.push(
						`Remove these libraries from "external" (\`build.rollupOptions.external\` in Vite, \`external\` in Rollup): the preset reads them from Studio itself.`
					);
				}
				if (bundled.length) {
					fixes.push(
						`List the preset before the plugins that resolve bare imports (\`enforce: 'pre'\` is set for Vite; in Rollup put studio() before nodeResolve()), so it sees the import first.`
					);
				}
				this.error(
					`Studio provides these libraries at runtime, they must not end up in the plugin:\n${problems.join('\n')}\n${fixes.join('\n')}`
				);
			}
		}
	};
}
