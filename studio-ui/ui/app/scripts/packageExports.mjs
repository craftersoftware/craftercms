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
 * What scripts/package.js derives from the plugin contract (src/env/pluginContract.mjs) for the published
 * `@craftercms/studio-ui` package (craftersoftware/craftercms#9655; spec W4, decisions D1 and D15; ledger L84, L114):
 * the npm `exports` map and `contract.json`. Pure functions of the contract and the package's file list, so the tests
 * run them on a fixture package (env/packageExports.test.ts) and the packaging script runs them on the real build.
 */

/**
 * `contract.json`, shipped at the package root and read by `@craftercms/vite-plugin-studio` (its src/contract.mjs):
 * - `modules`: per import specifier, the version that added it and the names it exports. Keyed by the full specifier so
 *   that a reader needs no knowledge of the package layout. `lazy: true` is added for a lazy entry (see the contract
 *   file): it only exports React components, which Studio loads on first render.
 * - `legacy`: per import specifier outside the contract that the registry still answers from the legacy global
 *   (`legacyOf` in scripts/contractModules.mjs; owner's decision of 14 Dec 2026, D15 pulled forward from W8), the kind
 *   of module it is: `"module"` (services and utils: the full module, every export) or `"component"` (a module-shaped
 *   object with only the default export and the export named like the file). The preset reads `module` paths from
 *   Studio, and `component` paths only when the plugin imports no other name.
 * - `notProvided`: the shared-library subpaths `craftercms.modules` does not serve (`unprovidedSubpaths` in the contract
 *   file, D-56), which the preset turns into a build error instead of a plugin that fails at load.
 * - `bundled`: the shared-library subpaths the preset bundles into the plugin instead of reading them from Studio
 *   (`bundledSubpaths` in the contract file, D-58).
 * @param {{ contract: ReadonlyArray<{ path: string, since: string, exports: ReadonlyArray<string>, lazy?: boolean }>, legacy?: ReadonlyArray<{ path: string, kind: string }>, unprovidedSubpaths: ReadonlyArray<string>, bundledSubpaths: ReadonlyArray<string>, packageName: string, version: string }} options
 */
export function contractJsonOf({ contract, legacy = [], unprovidedSubpaths, bundledSubpaths, packageName, version }) {
	return {
		name: packageName,
		version,
		modules: Object.fromEntries(
			contract.map(({ path, since, exports, lazy }) => [
				`${packageName}/${path}`,
				{ since, exports: [...exports], ...(lazy && { lazy: true }) }
			])
		),
		legacy: Object.fromEntries(legacy.map(({ path, kind }) => [`${packageName}/${path}`, kind])),
		notProvided: [...unprovidedSubpaths],
		bundled: [...bundledSubpaths]
	};
}

// Files that are modules or their types: imported without an extension, through the folder or `./*` entries.
const moduleFile = /\.(?:js|mjs|d\.ts|d\.mts|map)$/;

/**
 * The npm `exports` map of the package, from its file list (paths relative to the package root, `/` separated).
 *
 * The package had no `exports` before 5.0 (ledger L113), so every deep import resolved by plain file lookup: an
 * extensionless path found `<path>.js` or `<path>/index.js`. An `exports` map turns that lookup off (Node, Vite,
 * webpack and TypeScript only resolve what the map lists, and do not add extensions or `index` to its targets), so the
 * map has to keep every import that worked working through 5.x (ledger L114: XB 5.0.3's 25 deep imports and plugins'):
 * - `.`, `./package.json` and `./contract.json`;
 * - the contract paths (spec D1), listed one by one so the map documents what the contract is; a contract path with no
 *   module in the package fails the packaging instead of publishing a contract that cannot resolve;
 * - every folder with an `index` (`components/DialogHeader`, `models`), because a wildcard target cannot fall back from
 *   `<path>.js` to `<path>/index.js`; a folder that has a file of the same name next to it is left to the file, as plain
 *   file lookup did;
 * - every file that is not a module (`assets/x.svg`, `translations/de.json`, `styles/index.scss`), as is;
 * - the `./*` wildcard for extensionless paths (`utils/object` is `utils/object.js`, typed by `utils/object.d.ts`), the
 *   D15 bucket of everything outside the contract, which stays importable for all of 5.x, and `./*.js` for a module
 *   imported by its file name (`utils/object.js`), and `./*.d.ts` for a declaration file imported by its file name
 *   (`models/ContentType.d.ts`, types only). Exact keys win over patterns, and of two matching patterns the longer key
 *   wins, so `./*.js` takes `utils/object.js` from `./*`.
 * `types` comes first in each entry, as TypeScript requires; a module with only a `.d.ts` (most of `models/`) gets only
 * `types`, so a runtime import of it still fails as it did.
 *
 * No other pattern has a suffix, because Vite 7 (resolve.exports 2.0.3) matches pattern keys as regular expressions
 * without escaping them: `./*.ts` would also match `utils/constants` ("consta" + any character + "ts") and win over `./*`,
 * so XB's import of it would fail. For the same reason `./*.js` would take an extensionless path that ends in any character
 * plus `js` (`env/hljs` as `env/h.js`), and `./*.d.ts` one that ends in any character, `d`, any character and `ts`, so
 * those modules get exact entries, which every resolver checks before patterns.
 * @param {{ contract: ReadonlyArray<{ path: string }>, files: ReadonlyArray<string> }} options
 * @returns {Record<string, string | Record<string, string>>}
 */
export function exportsMapOf({ contract, files }) {
	const present = new Set(files);
	const isModule = (base) => present.has(`${base}.js`) || present.has(`${base}.d.ts`);
	const entryOf = (base) => ({
		...(present.has(`${base}.d.ts`) && { types: `./${base}.d.ts` }),
		...(present.has(`${base}.js`) && { default: `./${base}.js` })
	});
	// Where an extensionless path resolves by plain file lookup: the file first, then the folder's index.
	const moduleOf = (path) => (isModule(path) ? path : isModule(`${path}/index`) ? `${path}/index` : null);

	const contractEntries = contract.map(({ path }) => {
		const base = moduleOf(path);
		if (!base) throw new Error(`The plugin contract lists "${path}", but the package has no module there.`);
		return [`./${path}`, entryOf(base)];
	});
	const folders = [
		...new Set(
			files.map((file) => /^(.+)\/index\.(?:js|d\.ts)$/.exec(file)?.[1]).filter((folder) => folder && !isModule(folder))
		)
	].sort();
	const otherFiles = files.filter((file) => !moduleFile.test(file) && file !== 'package.json').sort();
	// Extensionless module paths that Vite 7 would match with `./*.js` (`env/hljs`) or `./*.d.ts`, given exact entries
	// (see above). The dots in `.js` and `d.ts` are any character, as Vite 7 reads them.
	const lookalikes = [
		...new Set(
			files
				.map((file) => /^(.+js|.*.d.ts)\.(?:js|d\.ts)$/.exec(file)?.[1])
				.filter((base) => base && !folders.includes(base))
		)
	].sort();

	return Object.fromEntries([
		['.', entryOf('index')],
		['./package.json', './package.json'],
		['./contract.json', './contract.json'],
		...contractEntries,
		...folders.map((folder) => [`./${folder}`, entryOf(`${folder}/index`)]),
		...lookalikes.map((base) => [`./${base}`, entryOf(base)]),
		...otherFiles.map((file) => [`./${file}`, `./${file}`]),
		['./*', { types: './*.d.ts', default: './*.js' }],
		['./*.js', './*.js'],
		['./*.d.ts', './*.d.ts']
	]);
}
