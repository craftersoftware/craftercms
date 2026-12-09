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
 * The seam for the W4 contract map. Given a `@craftercms/studio-ui` specifier, return every name the contract
 * exports from it, or `undefined` while no contract map exists. Names returned here are added to the names read from
 * the importing modules, so the plugin may use a name no importer mentions (a namespace passed around, `export *`).
 * @param {string} specifier
 * @returns {string[] | undefined}
 */
// eslint-disable-next-line no-unused-vars
export function getContractExports(specifier) {
	return undefined;
}
