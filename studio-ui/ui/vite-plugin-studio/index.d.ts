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
import type { Plugin } from 'rollup';

export interface StudioPluginOptions {
	/** Where the search for `craftercms-plugin.yaml` starts. Defaults to the Vite root, or the current directory. */
	root?: string;
	/**
	 * The contract map (what Studio provides to plugins, from the contract in craftersoftware/craftercms#9655): see
	 * `src/contract.mjs`. Defaults to `getContractExports` there, which has no map yet.
	 */
	contractExports?: (specifier: string) => string[] | null | undefined;
	/**
	 * What to do with widget ids that don't start with `<pluginId>.` (the id in `craftercms-plugin.yaml`). Default
	 * `'warn'`: one build warning listing them. `'error'`: the build fails with the same list, to enforce the convention
	 * in CI. The build never renames them: the site's `ui.xml` references widgets by id and the build can't change it,
	 * so renaming would make the plugin source and the site configuration disagree.
	 */
	widgetIdPrefix?: 'warn' | 'error';
}

/** Rollup plugin; Vite runs it too (`enforce: 'pre'`). */
export default function studioPlugin(options?: StudioPluginOptions): Plugin & { enforce: 'pre' };
