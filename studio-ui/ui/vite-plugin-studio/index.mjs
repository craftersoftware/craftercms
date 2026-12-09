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
 * `@craftercms/vite-plugin-studio` (W6): the production version of the W1 spike's preset. Design notes, in the order the
 * code runs:
 *
 * - It only uses Rollup hooks (`resolveId`, `load`, `transform`, `generateBundle`), so Rollup 4, Vite 7 (Rollup) and
 *   Vite 8 (Rolldown) run it unchanged. Vite-only keys (`enforce`, `configResolved`) are ignored by Rollup.
 * - Shared imports become virtual modules (`\0studio-module:<specifier>#<names>`) that read Studio's copy from
 *   `craftercms.modules` (D3, D5; the registry itself is W8's). The names are in the module id because Rolldown has no
 *   `syntheticNamedExports` and `@craftercms/studio-ui/...` cannot be introspected in Node, so the names come from the
 *   importing modules (src/importers.mjs). One id per name set also means a later importer can never need a name an
 *   earlier `load` did not see, which a single module per specifier would have.
 * - The entry file is replaced by a wrapper that adds the build info to its default export (D2, W15; see
 *   src/descriptor.mjs), and `generateBundle` writes `<file>.stamp.json` beside every file (see src/build-info.mjs).
 * - A banner comment in the bundle is not used: Vite 7 drops a leading comment that `renderChunk` or `output.banner`
 *   add (spike W1, step 6), so nothing depends on one.
 */
import { collectImportedNames } from './src/importers.mjs';
import { getContractExports } from './src/contract.mjs';
import { applyBuildInfo, prefixWidgetIds } from './src/descriptor.mjs';
import { createBuildInfo } from './src/build-info.mjs';
import { defaultShared, specifierOfInstalledModule, studioUiSpecifier } from './src/shared.mjs';

// Ids of the modules the plugin generates. The \0 prefix keeps every other plugin (Vite's, node-resolve) away from them.
const PREFIX = '\0studio-module:';
const ENTRY_PREFIX = '\0studio-entry:';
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

	// The module that stands in for the plugin's entry file: everything the entry exports, with `build` (D2) added to
	// its default export (the plugin descriptor). An entry without a default export (a library) is left as it is.
	async function loadEntry(context, entryId) {
		const { exports } = await context.load({ id: entryId });
		const source = JSON.stringify(entryId);
		if (!exports.includes('default')) return `export * from ${source};`;
		return [
			String(prefixWidgetIds),
			String(applyBuildInfo),
			`import * as __entry from ${source};`,
			`export * from ${source};`,
			`export default applyBuildInfo(__entry.default, ${JSON.stringify(build)});`
		].join('\n');
	}

	return {
		name: 'craftercms-studio',
		// Vite only (Rollup ignores it). Without it Vite's own resolver runs first and silently bundles React and MUI (found
		// in spike W1, step 6); generateBundle fails the build if that happens anyway.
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
			if (source.startsWith(PREFIX) || source.startsWith(ENTRY_PREFIX)) return source;
			if (resolveOptions.isEntry) {
				// The entry is replaced by a module that re-exports it with the build info on its default export.
				const entry = await this.resolve(source, importer, { ...resolveOptions, skipSelf: true });
				return entry && !entry.external ? ENTRY_PREFIX + entry.id : null;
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
		// Checks first, so a plugin that would run wrong never gets written; then one manifest per emitted JavaScript file.
		generateBundle(_, bundle) {
			const problems = [];
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk') continue;
				const externals = [];
				for (const specifier of [...chunk.imports, ...chunk.dynamicImports]) {
					if (isShared(specifier)) problems.push(`${chunk.fileName} still imports "${specifier}".`);
				}
				for (const id of Object.keys(chunk.modules)) {
					if (id.startsWith(PREFIX)) externals.push(id.slice(PREFIX.length).split(SEPARATOR)[0]);
					const specifier = specifierOfInstalledModule(id);
					// What of studio-ui may be bundled is for the contract to say (W4), so it is not checked here.
					if (
						specifier &&
						!studioUiSpecifier.test(specifier) &&
						(isShared(specifier) || isShared(packageName(specifier)))
					) {
						problems.push(`${chunk.fileName} bundles ${id}.`);
					}
				}
				// Studio reads this before importing the file: the build info and the shared imports the file reads at runtime.
				this.emitFile({
					type: 'asset',
					fileName: `${chunk.fileName}.stamp.json`,
					source: JSON.stringify({ ...build, externals: externals.sort() }, null, 2)
				});
			}
			if (problems.length) {
				this.error(
					`Studio provides these libraries at runtime, they must not end up in the plugin:\n${problems.join('\n')}\nIs this plugin listed before other resolvers (enforce: 'pre' in Vite, before node-resolve in Rollup), and are they missing from "external"?`
				);
			}
		}
	};
}
