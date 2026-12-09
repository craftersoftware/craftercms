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
 * - It only uses Rollup hooks (`resolveId`, `load`, `transform`, `generateBundle`), so Rollup 4, Vite 7 (Rollup) and
 *   Vite 8 (Rolldown) run it unchanged. Vite-only keys (`enforce`, `configResolved`) are ignored by Rollup.
 * - Shared imports become virtual modules (`\0studio-module:<specifier>#<names>`) that read Studio's copy from the
 *   `craftercms.modules` registry, which Studio creates before it imports any plugin (#9655). The names are in the
 *   module id because Rolldown has no `syntheticNamedExports` and `@craftercms/studio-ui/...` can't be introspected in
 *   Node, so the names come from the importing modules (src/importers.mjs). One id per name set also means a later
 *   importer can never need a name an earlier `load` didn't see, which a single module per specifier would allow.
 * - The entry file is replaced by a wrapper that adds the build info to the descriptor export Studio loads (a named
 *   `plugin`, else the default; src/runtime.mjs), and
 *   `generateBundle` writes `<entry>.stamp.json` beside each entry file (src/build-info.mjs).
 * - Nothing depends on a banner comment in the bundle: Vite 7 drops a leading comment added by `renderChunk` or
 *   `output.banner`, so the stamp can't live there.
 */
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { collectImportedNames } from './src/importers.mjs';
import { getContractExports } from './src/contract.mjs';
import { createBuildInfo } from './src/build-info.mjs';
import { comparePluginExports, findWidgetIds } from './src/widget-ids.mjs';
import { defaultShared, specifierOfInstalledModule, studioUiSpecifier } from './src/shared.mjs';

// Ids of the modules the plugin generates. The \0 prefix keeps every other plugin (Vite's, node-resolve) away from them.
const PREFIX = '\0studio-module:';
const ENTRY_PREFIX = '\0studio-entry:';
// The code that stamps the descriptor at runtime (src/runtime.mjs), bundled into the plugin as an ordinary module.
// Its comments (the licence header and the design notes) are for this repository, not for every plugin bundle, so they
// are dropped; the file is written to make that safe (no comment markers inside strings).
const RUNTIME_ID = '\0studio-runtime';
const runtimeSource = readFileSync(new URL('./src/runtime.mjs', import.meta.url), 'utf8')
	.replace(/\/\*[\s\S]*?\*\//g, '')
	.replace(/^\s*\/\/.*$/gm, '');
// Only script modules can be wrapped. Other entries (an `index.html` in a Vite app build, another plugin's virtual
// entry) are left to their own plugins: Vite's HTML plugin, for one, finds its chunk by the HTML file's id.
const scriptEntry = /^[^\0].*\.[cm]?[jt]sx?(\?.*)?$/;
// Separates the specifier from the names in a shared module's id; `#` is not part of any specifier.
const SEPARATOR = '#';
const identifier = /^[A-Za-z_$][\w$]*$/;

const packageName = (source) => source.split('/', source.startsWith('@') ? 2 : 1).join('/');

/**
 * Builds a CrafterCMS Studio plugin against Studio's shared libraries. It only uses Rollup hooks, so Rollup 4,
 * Vite 7 (Rollup) and Vite 8 (Rolldown) run it unchanged.
 *
 * Shared imports (React, MUI, emotion, `@craftercms/studio-ui`) are not bundled: each becomes a small module that
 * reads Studio's copy from `globalThis.craftercms.modules` when the plugin file evaluates.
 *
 * @param {import('./index.d.ts').StudioPluginOptions} [options]
 * @returns {import('rollup').Plugin & { enforce: 'pre' }}
 */
export default function studioPlugin(options = {}) {
	// What to do with widget ids that don't start with `<pluginId>.` (#9655, spec W15). The build can't rewrite the
	// site's ui.xml, which references widgets by id, so it never renames them; 'warn' tells the author, and 'error' lets
	// a team enforce the convention in CI.
	const widgetIdPrefix = options.widgetIdPrefix ?? 'warn';
	if (widgetIdPrefix !== 'warn' && widgetIdPrefix !== 'error') {
		throw new Error(`[studio] widgetIdPrefix must be 'warn' or 'error', not ${JSON.stringify(widgetIdPrefix)}.`);
	}
	const contractExports = options.contractExports ?? getContractExports;
	// Outside the contract, a studio-ui import is bundled like any other dependency.
	const isShared = (specifier) =>
		defaultShared.some((matcher) => matcher.test(specifier)) &&
		!(studioUiSpecifier.test(specifier) && contractExports(specifier) === null);
	const warned = new Set();
	let root = options.root;
	let build;
	// Each module's code after every other transform: plain JavaScript, whatever the author wrote (TypeScript, JSX).
	const transformed = new Map();
	// Per entry file, the widget ids that don't start with the plugin id; reported together in generateBundle.
	const foreignWidgetIds = new Map();

	function warnOnce(context, message) {
		if (warned.has(message)) return;
		warned.add(message);
		context.warn(`[studio] ${message}`);
	}

	function importedNames(context, importer, specifier) {
		let result = { names: new Set(), complete: false };
		try {
			const code = importer && transformed.get(importer);
			if (code) result = collectImportedNames(context.parse(code), specifier);
		} catch {
			// Not plain JavaScript (no TypeScript or JSX plugin ran before this one): treated as incomplete below.
		}
		const { names, complete } = result;
		const contractNames = contractExports(specifier);
		contractNames?.forEach((name) => names.add(name));
		if (!complete && !contractNames) {
			warnOnce(
				context,
				`Cannot tell which named exports of "${specifier}" are used in ${importer} (dynamic import, "export *" or a namespace used as a value). Only the default export is available.`
			);
		}
		return names;
	}

	// The module that stands in for the plugin's entry file: everything the entry exports, with the build info added to
	// the plugin descriptor (see src/runtime.mjs). An entry with neither a `plugin` nor a default export (a library) is
	// only re-exported. The entry's own module is imported under its real id, so other modules that import the entry
	// file share the same instance.
	async function loadEntry(context, entryId) {
		const { exports } = await context.load({ id: entryId });
		const source = JSON.stringify(entryId);
		// Studio loads the named `plugin` export when there is one, else the default (`pluginExportOf` in
		// src/runtime.mjs), so the stamp goes on whichever of the two the entry has; an entry with neither (a library) is
		// passed through. The wrapper's own `plugin` and `default` take precedence over the `export *`.
		const forms = ['plugin', 'default'].filter((name) => exports.includes(name));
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

	// An entry that exports two different descriptors as `plugin` and `default` gets only `plugin` loaded (and stamped)
	// by Studio, which is easy to miss: say so at build time. Studio warns at runtime too, also when the build can't tell.
	async function checkPluginExports(context, entryId) {
		const result = await comparePluginExports(context, entryId, (id) => transformed.get(id));
		if (result !== 'different') return;
		warnOnce(
			context,
			`${relative(root ?? process.cwd(), entryId)} exports different descriptors as \`plugin\` and as default. Studio loads \`plugin\` and ignores the default export; export one descriptor, or the same object under both names.`
		);
	}

	async function checkWidgetIds(context, entryId, exportName) {
		const result = await findWidgetIds(context, entryId, (id) => transformed.get(id), exportName);
		const name = relative(root ?? process.cwd(), entryId);
		if (result.status === 'unknown') {
			warnOnce(
				context,
				`Cannot check the widget ids of ${name}: its descriptor or its widgets aren't written as an object literal the build can read. Make sure they start with "${build.pluginId}.".`
			);
		} else if (result.status === 'ids') {
			const foreign = result.ids.filter((id) => !id.startsWith(`${build.pluginId}.`));
			if (foreign.length) foreignWidgetIds.set(name, foreign);
		}
	}

	// The shared imports a chunk reads at runtime, its own and those of every chunk it imports statically: all of them
	// are evaluated before the chunk runs, so the manifest of an entry has to name them all.
	function externalsOf(bundle, fileName, seen = new Set()) {
		const chunk = bundle[fileName];
		if (!chunk || chunk.type !== 'chunk' || seen.has(fileName)) return [];
		seen.add(fileName);
		const own = Object.keys(chunk.modules)
			.filter((id) => id.startsWith(PREFIX))
			.map((id) => id.slice(PREFIX.length).split(SEPARATOR)[0]);
		return [...own, ...chunk.imports.flatMap((imported) => externalsOf(bundle, imported, seen))];
	}

	return {
		name: 'craftercms-studio',
		// Vite only (Rollup ignores it). Without it Vite's own resolver runs first and silently bundles React and MUI, with
		// no error; generateBundle fails the build if that happens anyway.
		// Rollup runs resolvers in list order, so there list this plugin before any other that resolves bare imports
		// (@rollup/plugin-node-resolve 16 runs after everything on its own, `order: 'post'`).
		enforce: 'pre',
		// Vite only: the directory the build is for, where the search for craftercms-plugin.yaml starts.
		configResolved(config) {
			root ??= config.root;
		},
		buildStart() {
			build = createBuildInfo(root ?? process.cwd(), (message) => this.warn(`[studio] ${message}`));
			warned.clear();
			transformed.clear();
			foreignWidgetIds.clear();
		},
		transform: {
			// The importers approach needs each importer's final JavaScript while its imports are resolved. Rolldown gives
			// neither `ModuleInfo.code` (undefined) nor `.ast` (throws) at that point, and a `pre` transform would see
			// TypeScript and JSX, so the code is recorded after every other transform ran.
			order: 'post',
			handler(code, id) {
				transformed.set(id, code);
				return null;
			}
		},
		async resolveId(source, importer, resolveOptions) {
			if (source.startsWith(PREFIX) || source.startsWith(ENTRY_PREFIX) || source === RUNTIME_ID) return source;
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
			if (!importer) return null;
			const names = [...importedNames(this, importer, source)].filter((name) => name !== 'default').sort();
			return PREFIX + source + SEPARATOR + names.join(',');
		},
		async load(id) {
			if (id.startsWith(ENTRY_PREFIX)) return loadEntry(this, id.slice(ENTRY_PREFIX.length));
			if (id === RUNTIME_ID) return runtimeSource;
			if (!id.startsWith(PREFIX)) return null;
			const [specifier, names] = id.slice(PREFIX.length).split(SEPARATOR);
			// Runs when the plugin file evaluates. Studio creates the registry before it can import any plugin.
			return [
				`const __registry = globalThis.craftercms && globalThis.craftercms.modules;`,
				`if (!__registry) throw new Error('This plugin was built with @craftercms/vite-plugin-studio and needs a Studio that provides craftercms.modules (CrafterCMS 5+).');`,
				`const __module = __registry.get(${JSON.stringify(specifier)});`,
				`export default 'default' in __module ? __module.default : __module;`,
				...names
					.split(',')
					.filter((name) => identifier.test(name))
					.map((name) => `export const ${name} = __module[${JSON.stringify(name)}];`)
			].join('\n');
		},
		// Checks every chunk first, so a plugin that would run wrong never gets written; then writes the manifests.
		generateBundle(_, bundle) {
			const problems = [];
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk') continue;
				for (const specifier of [...chunk.imports, ...chunk.dynamicImports]) {
					if (isShared(specifier)) problems.push(`${chunk.fileName} still imports "${specifier}".`);
				}
				for (const id of Object.keys(chunk.modules)) {
					const specifier = specifierOfInstalledModule(id);
					// Which studio-ui paths may be bundled is for the contract to say (#9655, spec W4), not this check.
					if (
						specifier &&
						!studioUiSpecifier.test(specifier) &&
						(isShared(specifier) || isShared(packageName(specifier)))
					) {
						problems.push(`${chunk.fileName} bundles ${id}.`);
					}
				}
			}
			// One manifest per entry file (#9655): Studio only ever imports entries, and reads `<entry>.stamp.json` before
			// it does. Chunks that entries import get none, so a plugin's installed files don't grow with its chunking.
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
				const externals = [...new Set(externalsOf(bundle, chunk.fileName))].sort();
				this.emitFile({
					type: 'asset',
					fileName: `${chunk.fileName}.stamp.json`,
					source: JSON.stringify({ ...build, externals }, null, 2)
				});
			}
			if (foreignWidgetIds.size) {
				const list = [...foreignWidgetIds].map(([file, ids]) => `${file}: ${ids.join(', ')}`).join('\n');
				const message = `Widget ids should start with the plugin id "${build.pluginId}." so that a widget's plugin shows in ui.xml and two plugins can't collide:\n${list}\nThe build doesn't rename them, because it can't change the site's ui.xml: rename them in the plugin and in ui.xml.`;
				if (widgetIdPrefix === 'error') this.error(`[studio] ${message}`);
				this.warn(`[studio] ${message} Set widgetIdPrefix: 'error' to fail the build instead.`);
			}
			if (problems.length) {
				this.error(
					`Studio provides these libraries at runtime, they must not end up in the plugin:\n${problems.join('\n')}\nIs this plugin listed before other resolvers (enforce: 'pre' in Vite, before node-resolve in Rollup), and are they missing from "external"?`
				);
			}
		}
	};
}
