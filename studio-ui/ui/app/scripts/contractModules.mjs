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
 * The generator behind `src/env/contractModules.generated.ts` and the `legacy` section of `contract.json`
 * (craftersoftware/craftercms#9655; spec W4, decisions D1, D15 and D17, and the owner's decision of 14 Dec 2026).
 *
 * Why it exists: `craftercms.modules` (src/env/modules.ts) has to be synchronous, so every contract module must be
 * imported with a static `import`, which a table cannot do at runtime. Before this file the contract paths were written
 * twice, in src/env/pluginContract.mjs and as imports plus a table in modules.ts, and a test failed when they differed.
 * Now `pluginContract.mjs` is the only place a path is added, and this file derives the rest:
 * - {@link contractModulesSourceOf}: the text of the COMMITTED `src/env/contractModules.generated.ts` (the static imports
 *   and the table). It is committed, not a Vite virtual module, because Jest, `tsc` and the node:test runner must see
 *   it as an ordinary file. `src/env/pluginContract.test.ts` regenerates it in memory and fails when the committed copy
 *   is stale.
 * - {@link legacyOf}: the paths the registry answers from the legacy `craftercms.services`, `utils` and `components`
 *   global (src/env/studioUI.ts), for the `legacy` section of `contract.json` (see `contractJsonOf` in scripts/packageExports.mjs) and for the
 *   registry's own lookup table. The list is read from the TEXT of studioUI.ts, not by importing it: importing it would
 *   load Studio's whole service layer into Node, which needs a browser. The file is regular (one `import * as x from`
 *   per module, one `key: x` or `key: lazy(() => import('...'))` per member); {@link legacyOf} throws on anything else,
 *   so a new shape fails loudly instead of silently leaving a module out. Why not a folder scan: `generateCode.js studio-ui`
 *   would not write today's file (about 19 utils and 4 services are not on the global, and its exclusion list is stale;
 *   the owner has not decided how to fix it), so the source of truth is what studioUI.ts ACTUALLY exports.
 *   env/modules.test.ts checks the list against the keys of the runtime global.
 *
 * Plain JavaScript with no dependencies, like the contract file: run by the `contract` command of `studio-ui/scripts/generateCode.js`
 * (`yarn contract:generate` in ui/app, next to the other code generators), by `scripts/package.js` and by the tests.
 */

/** The command a developer runs to regenerate the file; quoted by the file header and by the stale-file test. */
export const generateCommand = 'yarn contract:generate';

/** Repo-relative location of the generated file (from `ui/app`). */
export const generatedFile = 'src/env/contractModules.generated.ts';

/**
 * The legacy global namespaces of studioUI.ts that the registry serves (decision of 14 Dec 2026: D15's "legacy bucket"
 * is pulled forward from W8 to before GA). `kind` says what a path of that namespace answers with:
 * - `module`: the real module namespace (services and utils are the module objects themselves);
 * - `component`: a module-shaped object `{ default, [Name]: wrapper }` around the `React.lazy` wrapper of the global.
 * `icons` is not served: it was never part of the request and plugins bundle `@mui/icons-material` on their own.
 */
export const legacyNamespaces = Object.freeze({
	services: { kind: 'module', folder: 'services' },
	utils: { kind: 'module', folder: 'utils' },
	components: { kind: 'component', folder: 'components' }
});

/**
 * Files the legacy global reaches through another module's `export *`, so a plugin imports them by their own path:
 * `services.content` is the file `services/contentApi`, which is `export * from './content'` and `'./contentUpload'`
 * (the Uppy-backed uploads, split off `services/content` in this release; see the CHANGELOG). `services/content` is
 * the path plugins have always imported, so without these rows it would be bundled and its requests would answer 401s. The registry answers each alias with the module of the member that re-exports it, which has every
 * name the alias has (and more, which the preset never reads: it takes the names the plugin imports).
 * `env/modules.test.ts` checks the table against the `export * from` lines of the re-exporting file.
 * @type {Readonly<Record<string, ReadonlyArray<string>>>}
 */
export const legacyReexports = Object.freeze({
	'services/contentApi': ['services/content', 'services/contentUpload']
});

const importLine = /^import \* as (\w+) from '\.\.\/([^']+)';$/gm;
const blockOf = (source, namespace) =>
	new RegExp(`^export const ${namespace} = \\{\\n([\\s\\S]*?)^\\};$`, 'm').exec(source)?.[1];

/**
 * The legacy paths studioUI.ts publishes, one per module: `path` is the import path inside the package
 * (`services/contentApi`), `namespace` and `key` where the global has it (`services.content`). A row with `of` is an
 * alias (see {@link legacyReexports}): `path` is a file that the member of path `of` re-exports.
 *
 * The global's keys are NOT file names (`services.content` is `services/contentApi`, `components.BrowseExternalAssetDialog`
 * is `components/BrowseS3Dialog`), so the path comes from the import in studioUI.ts, never from the key. Nested files
 * (`components/FormsEngine/FormsEngine`) are plain paths. A path that is in the plugin contract is left out: the
 * contract answers it, and with a stable, named export list (`utils/subjects`).
 * @param {string} studioUISource the text of src/env/studioUI.ts
 * @param {ReadonlyArray<{ path: string }>} contract
 * @returns {Array<{ path: string, namespace: string, key: string, kind: 'module' | 'component', of?: string }>}
 */
export function legacyOf(studioUISource, contract) {
	const inContract = new Set(contract.map(({ path }) => path));
	const pathOfIdentifier = new Map([...studioUISource.matchAll(importLine)].map(([, id, path]) => [id, path]));
	const legacy = [];
	for (const [namespace, { kind, folder }] of Object.entries(legacyNamespaces)) {
		const block = blockOf(studioUISource, namespace);
		if (block === undefined) throw new Error(`studioUI.ts has no "export const ${namespace} = {" block.`);
		const members =
			kind === 'module' ? /^\t(\w+): (\w+),?$/gm : /^\t(\w+): lazy\(\(\) => import\('\.\.\/([^']+)'\)\),?$/gm;
		const entries = [...block.matchAll(members)];
		// Every line of the block must be a member we understood; otherwise a member would be silently left out.
		if (entries.length !== block.split('\n').filter((line) => line.trim()).length) {
			throw new Error(`studioUI.ts: a member of "${namespace}" is not written as \`key: value\` in the expected form.`);
		}
		for (const [, key, target] of entries) {
			const path = kind === 'module' ? pathOfIdentifier.get(target) : target;
			if (!path?.startsWith(`${folder}/`)) {
				throw new Error(`studioUI.ts: "${namespace}.${key}" does not come from a module under ${folder}/.`);
			}
			if (!inContract.has(path)) legacy.push({ path, namespace, key, kind });
		}
	}
	for (const row of [...legacy]) {
		for (const alias of legacyReexports[row.path] ?? []) {
			if (!inContract.has(alias)) legacy.push({ ...row, path: alias, of: row.path });
		}
	}
	const seen = new Set();
	for (const { path } of legacy) {
		if (seen.has(path))
			throw new Error(`studioUI.ts publishes "${path}" under two keys; the registry could not tell them apart.`);
		seen.add(path);
	}
	return legacy;
}

const identifierOf = (path) => path.replace(/[^\w$]/g, '_');
const quote = (text) => `'${text}'`;
const propertyKey = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name));
const license = `/*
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
 */`;

/**
 * The text of `src/env/contractModules.generated.ts`: the table of contract modules (`contractModules`, which
 * env/modules.ts serves), the exceptions to the legacy global's naming (`legacyFiles`, which it uses to serve
 * the global's members by path) and the files those members re-export (`legacyAliases`).
 *
 * A normal entry is a static `import * as` plus a row, so the module is in Studio's main bundle and a plugin reads it
 * synchronously. A `lazy: true` entry (spec W4's lazy flag, owner's decision of 14 Dec 2026) emits NO import: its row is
 * a module-shaped object whose exports are `React.lazy` wrappers that `import()` the module on first render, so the
 * component code stays out of the startup bundle. That is only sound for components (a hook or a function cannot be
 * lazy: it is called while the plugin renders), which `env/pluginContract.test.ts` enforces.
 * @param {{ contract: ReadonlyArray<{ path: string, exports: ReadonlyArray<string>, lazy?: boolean }>, legacy: ReadonlyArray<{ path: string, namespace: string, key: string, of?: string }> }} options
 */
export function contractModulesSourceOf({ contract, legacy }) {
	const members = legacy.filter(({ of }) => !of);
	const aliases = legacy.filter(({ of }) => of);
	const eager = contract.filter(({ lazy }) => !lazy);
	const hasLazy = eager.length !== contract.length;
	const rowOf = ({ path, exports, lazy }) => {
		if (!lazy) return `\t${quote(path)}: ${identifierOf(path)}`;
		const wrappers = exports.map(
			(name) =>
				`\t\t${propertyKey(name)}: lazy(() => import(${quote(`../${path}`)}).then((module) => ({ default: module.${name} })))`
		);
		return `\t${quote(path)}: {\n${wrappers.join(',\n')}\n\t}`;
	};
	return [
		license,
		'',
		'// DO NOT EDIT: generated from src/env/pluginContract.mjs (the contract) and src/env/studioUI.ts (the legacy global)',
		'// by scripts/contractModules.mjs.',
		`// Regenerate with \`${generateCommand}\` (ui/app) after changing either file; env/pluginContract.test.ts fails while`,
		'// this file is stale. See the "Adding to the contract" section of ui/vite-plugin-studio/README.md.',
		'',
		...(hasLazy ? [`import { lazy } from 'react';`] : []),
		...eager.map(({ path }) => `import * as ${identifierOf(path)} from ${quote(`../${path}`)};`),
		`import type { PluginModule } from './modules';`,
		'',
		'/**',
		' * The module of each contract path (spec D1). Eager entries are static imports, so they are in the main bundle and',
		' * a plugin reads them synchronously; `lazy` entries are `React.lazy` wrappers (see the generator).',
		' */',
		'export const contractModules: Readonly<Record<string, PluginModule>> = {',
		contract.map(rowOf).join(',\n'),
		'};',
		'',
		'/**',
		' * The legacy members (`craftercms.services`, `utils` and `components`, src/env/studioUI.ts) whose file is not the',
		' * one their key says: `<namespace>/<key>` maps to the path a plugin imports (`services/content` is the file',
		' * `services/contentApi`). Every other member is at `<namespace>/<key>`, which the registry derives from the global',
		' * itself, so the main bundle carries only these exceptions. Decision of 14 Dec 2026 (D15 pulled forward from W8).',
		' */',
		'export const legacyFiles: Readonly<Record<string, string>> = {',
		members
			.filter(({ path, namespace, key }) => path !== `${namespace}/${key}`)
			.map(({ path, namespace, key }) => `\t${quote(`${namespace}/${key}`)}: ${quote(path)}`)
			.join(',\n'),
		'};',
		'',
		'/**',
		' * Files that a legacy member re-exports (`services/content` is part of `services/contentApi`): alias path to the path',
		' * of that member. The registry serves the member for each alias; see `legacyReexports` in scripts/contractModules.mjs.',
		' */',
		'export const legacyAliases: Readonly<Record<string, string>> = {',
		aliases.map(({ path, of }) => `\t${quote(path)}: ${quote(of)}`).join(',\n'),
		'};',
		''
	].join('\n');
}

/**
 * Everything derived from the two source files, in one call, for the CLI, the packaging script and the tests.
 * @param {{ contract: ReadonlyArray<{ path: string }>, studioUISource: string }} options
 */
export function generatedOf({ contract, studioUISource }) {
	const legacy = legacyOf(studioUISource, contract);
	return { legacy, source: contractModulesSourceOf({ contract, legacy }) };
}
