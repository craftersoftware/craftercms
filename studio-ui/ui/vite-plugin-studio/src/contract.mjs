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
 * The seam for the contract map (craftersoftware/craftercms#9655, spec W4: what `@craftercms/studio-ui` exports to plugins: the contract and the legacy
 * paths). Given a `@craftercms/studio-ui` specifier it returns:
 * - `string[]`: the specifier is in the contract or legacy; these are all the names it exports. They are added to the
 *   names found in the importing modules, so a plugin may use a name no importer mentions.
 * - `null`: the specifier is outside the contract. It is not read from Studio: it stays bundled, with a warning.
 * - `undefined`: there is no contract map (today). Every studio-ui import is read from Studio and nothing is warned.
 * @param {string} specifier
 * @returns {string[] | null | undefined}
 */
// eslint-disable-next-line no-unused-vars
export function getContractExports(specifier) {
	return undefined;
}
