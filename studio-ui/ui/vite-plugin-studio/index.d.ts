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
 * Types of `@craftercms/vite-plugin-studio` (craftersoftware/craftercms#9655). The implementation is plain ESM
 * (index.mjs), so these are written by hand; README.md explains each option.
 *
 * The plugin's entry file exports its descriptor as the default export (the form the examples use) or as a named
 * `plugin` export (for codebases that ban default exports). Studio loads `plugin` when it has a value, else the default
 * export, and the build stamps that same export. Exporting two different descriptors under the two names gives a build
 * warning and a runtime one, because the default export is then ignored.
 */
export interface StudioPluginOptions {
	/** Where the search for `craftercms-plugin.yaml` starts. Defaults to the Vite root, or the current directory. */
	root?: string;
	/**
	 * Replaces the contract map (which `@craftercms/studio-ui` imports are read from Studio, and their names; see
	 * `src/contract.mjs`). Defaults to the `contract.json` of the installed `@craftercms/studio-ui`.
	 */
	contractExports?: (specifier: string) => string[] | null | undefined;
	/**
	 * Replaces what the contract map says Studio serves from its legacy `services`, `utils` and `components` global (the
	 * `legacy` section of `contract.json`; see `src/contract.mjs`): `'module'` for a services or utils path, which is read
	 * from Studio whole, `'component'` for a component, read from Studio only when the plugin imports just its default
	 * and/or the export named like the file, and `undefined` for any other path. Only consulted for a path the contract
	 * map lists as `null` (outside the contract).
	 */
	contractLegacy?: (specifier: string) => 'module' | 'component' | undefined;
	/**
	 * Replaces the beta exports of the contract map (the per-module `beta` of `contract.json`; see `src/contract.mjs`): given
	 * a contract import specifier, the names it exports that may change within CrafterCMS 5.x (stability policy, decided 15 Dec 2026,
	 * #9655). Importing one prints a build warning, once per export per build; it never fails the build.
	 */
	contractBeta?: (specifier: string) => ReadonlyArray<string>;
	/**
	 * What to do with widget ids that start with neither `<descriptor id>.` (when the build can read the descriptor's
	 * `id`) nor `<pluginId>.` (the id in `craftercms-plugin.yaml`). Default
	 * `'warn'`: one build warning listing them. `'error'`: the build fails with the same list, to enforce the convention
	 * in CI. The build never renames them: the site's `ui.xml` references widgets by id and the build can't change it,
	 * so renaming would make the plugin source and the site configuration disagree.
	 */
	widgetIdPrefix?: 'warn' | 'error';
}

/**
 * The plugin object: a Rollup plugin that Vite runs too (`enforce: 'pre'`). Typed only as far as the `plugins` option
 * of Rollup 4, Vite 6, Vite 7 and Vite 8 needs to accept it, which each does as its own `Plugin`; its hooks are not part of the
 * API. Importing Rollup's `Plugin` type instead would make these declarations need the `rollup` package, which a Vite 8
 * project doesn't have (Vite 8 runs on Rolldown). Decision D-43.
 */
export interface StudioPlugin {
	name: string;
	enforce: 'pre';
}

export default function studioPlugin(options?: StudioPluginOptions): StudioPlugin;
