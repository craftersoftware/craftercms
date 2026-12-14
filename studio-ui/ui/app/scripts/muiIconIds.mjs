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
 * The icon ids of the lazy icon table, `src/env/iconLoaders.ts` (craftersoftware/craftercms#9658, W11).
 *
 * Why it exists: the table is generated from whatever the installed `@mui/icons-material` exports, and it is committed
 * (so an MUI upgrade shows up as a reviewable diff and builds stay deterministic). Nothing used to tell anyone to
 * regenerate it: bump MUI, forget `mui-icons`, and the new icons never resolve, with no error. So the id list lives here,
 * in one place, used by both
 * - the `mui-icons` command of `studio-ui/scripts/generateCode.js`, which writes the table from {@link installedIconIds};
 * - `src/utils/componentRegistry.test.ts`, which compares the committed table with {@link installedIconIds} and fails,
 *   quoting {@link generateCommand}, when they differ (the same stale-file check `yarn contract:generate` has in #9655).
 *
 * Plain JavaScript with no dependencies, so the CommonJS generator can `import()` it and the node:test runner can load it.
 */

import { existsSync, readFileSync } from 'node:fs';

/** The command that regenerates the table, run from `studio-ui`; quoted by the stale-table test. */
export const generateCommand = 'node scripts/generateCode.js mui-icons';

// Icon sets that get an entry in the lazy icon table. The match is a substring on purpose: it keeps every id that was
// registered when icons were eager, including ids such as `RoundedCorner` or `OutlinedFlag`.
const iconSets = ['Rounded', 'Outlined'];

// studio-ui/, where yarn hoists the workspace dependencies (this file is studio-ui/ui/app/scripts/muiIconIds.mjs).
const studioUiRoot = new URL('../../../', import.meta.url);

/**
 * The ids the table lists for an `@mui/icons-material` index file: every Rounded or Outlined icon, as
 * `@mui/icons-material/{Name}`, sorted, each once (`RoundedCornerOutlined` matches both sets).
 * @param {string} indexSource The text of the package's index (`export { default as Abc } from "./Abc.mjs";` lines).
 * @returns {string[]}
 */
export function iconIdsOf(indexSource) {
	const names = Array.from(indexSource.matchAll(/export \{ default as (\w+) \} from /g), (match) => match[1]).filter(
		(iconName) => iconSets.some((iconSetName) => iconName.includes(iconSetName))
	);
	return Array.from(new Set(names.map((iconName) => `@mui/icons-material/${iconName}`))).sort();
}

/**
 * The table's ids for the `@mui/icons-material` installed in `studio-ui/node_modules`.
 * @returns {string[]}
 */
export function installedIconIds() {
	// MUI 9 ships `index.mjs` (`export { default as Abc } from "./Abc.mjs";`). Older versions had `esm/index.js`.
	const indexFile = ['index.mjs', 'esm/index.js']
		.map((file) => new URL(`node_modules/@mui/icons-material/${file}`, studioUiRoot))
		.find((file) => existsSync(file));
	if (!indexFile) {
		throw new Error(`No @mui/icons-material index under ${studioUiRoot.pathname}node_modules. Run yarn install.`);
	}
	return iconIdsOf(readFileSync(indexFile, 'utf8'));
}
