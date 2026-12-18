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
 * Which export of a plugin's entry file is its descriptor: the named `plugin` export when it has a value, else the
 * default export. Studio has read `module.plugin || module.default` since 3.2 (craftercms/studio-ui f181a5777), and
 * the named form stays supported for teams whose lint rules ban default exports (import/no-default-export) or who
 * prefer named exports; `export default` is the form the examples use. `@craftercms/vite-plugin-studio` applies the same
 * rule (`pluginExportOf` in its src/runtime.mjs) so the build stamp lands on this export; pluginExport.test.ts checks
 * that the two agree (craftersoftware/craftercms#9655).
 */
export interface PluginModule {
	plugin?: unknown;
	default?: unknown;
}

export function pluginExportOf<T = unknown>(module: PluginModule): T {
	return (module.plugin ?? module.default) as T;
}

/**
 * Whether the module exports two different values as `plugin` and as default. Only `plugin` is loaded then, which is
 * worth telling the author: the default export is silently ignored.
 */
export function hasConflictingPluginExports(module: PluginModule): boolean {
	return module.plugin != null && module.default != null && module.plugin !== module.default;
}
