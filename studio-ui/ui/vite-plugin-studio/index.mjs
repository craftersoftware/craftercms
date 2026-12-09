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

import { collectImportedNames } from './src/importers.mjs';
import { getContractExports } from './src/contract.mjs';
import { applyBuildInfo } from './src/descriptor.mjs';
import { createBuildInfo } from './src/build-info.mjs';
import { defaultShared, specifierOfInstalledModule, studioUiSpecifier } from './src/shared.mjs';

const PREFIX = '\0studio-module:';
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

	return {
		name: 'craftercms-studio',
		// Vite only (Rollup ignores it). Without it Vite's own resolver runs first and silently bundles React and MUI.
		// In plain Rollup, list this plugin before any other plugin that resolves bare imports.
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
			// Rolldown exposes neither the importer's `code` nor its `ast` while resolving, so it is recorded here.
			order: 'post',
			handler(code, id) {
				transformed.set(id, code);
				return null;
			}
		},
		resolveId(source, importer) {
			if (source.startsWith(PREFIX)) return source;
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
		load(id) {
			if (!id.startsWith(PREFIX)) return null;
			const [specifier, names] = id.slice(PREFIX.length).split(SEPARATOR);
			const exportedNames = names.split(',').filter((name) => identifier.test(name));
			// The compile-time constant: the build wraps `definePlugin` of any studio-ui path that has it, so the
			// descriptor carries the build info (see applyBuildInfo) and Studio's public signature stays one argument.
			const wrapsDefinePlugin = studioUiSpecifier.test(specifier) && exportedNames.includes('definePlugin');
			// Runs when the plugin file evaluates. Studio creates the registry before it can import any plugin.
			return [
				...(wrapsDefinePlugin ? [`const __applyBuildInfo = ${applyBuildInfo};`] : []),
				`const __registry = globalThis.craftercms && globalThis.craftercms.modules;`,
				`if (!__registry) throw new Error('This plugin was built with @craftercms/vite-plugin-studio and needs a Studio that provides craftercms.modules (CrafterCMS 5+).');`,
				`const __module = __registry.get(${JSON.stringify(specifier)});`,
				`export default 'default' in __module ? __module.default : __module;`,
				...exportedNames.map((name) =>
					name === 'definePlugin' && wrapsDefinePlugin
						? `export const definePlugin = (descriptor) => __applyBuildInfo(__module.definePlugin(descriptor), ${JSON.stringify(build)});`
						: `export const ${name} = __module[${JSON.stringify(name)}];`
				)
			].join('\n');
		},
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
					// What of studio-ui may be bundled is for the contract to say, so it is not checked here.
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
