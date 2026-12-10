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

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { studioUiSpecifier } from './shared.mjs';

/**
 * The contract map (craftersoftware/craftercms#9655, spec W4 and W6): which `@craftercms/studio-ui` imports a plugin reads
 * from Studio, and which names each one exports. It comes from the `contract.json` that the installed
 * `@craftercms/studio-ui` ships at its root (written from Studio's contract file, ui/app/src/env/pluginContract.mjs, by
 * ui/app/scripts/package.js), so the preset follows the Studio the plugin is built against, with no list of its own.
 *
 * `exportsOf`, given an import specifier, answers:
 * - `string[]`: the specifier is in the contract; these are all the names it exports. They are added to the names found
 *   in the importing modules, so a plugin may use a name no importer mentions (a namespace passed around).
 * - `null`: a `@craftercms/studio-ui` specifier outside the contract. It is not read from Studio: it stays bundled, with
 *   a warning. That includes the modules behind the legacy `craftercms.services`, `utils` and `components` namespaces
 *   until spec W8 serves them from the registry and adds them to the contract file.
 * - `undefined`: not a studio-ui specifier, or no map. A studio-ui without `contract.json` (published before the
 *   contract) leaves every studio-ui import read from Studio and nothing reported, as before the map existed.
 *
 * `notProvided`: the subpaths of shared libraries that Studio's `craftercms.modules` does not serve (the file's
 * `notProvided`, D-56), such as `@mui/material/locale`. They can't be bundled either (the plugin would carry a second
 * copy of the library's internals), so importing one is a build error. Empty without a map, or for a `contract.json`
 * written before the list existed.
 *
 * A `contract.json` that cannot be read is reported through `warn` and treated as no map, so the build goes on.
 * @param {string | null} studioUiFile the installed package.json (`findStudioUi` in src/build-info.mjs), or null.
 * @param {(message: string) => void} warn
 * @returns {{ exportsOf: (specifier: string) => string[] | null | undefined, notProvided: ReadonlySet<string> }}
 */
export function contractOf(studioUiFile, warn) {
	const noMap = { exportsOf: () => undefined, notProvided: new Set() };
	const file = studioUiFile && join(dirname(studioUiFile), 'contract.json');
	if (!file || !existsSync(file)) return noMap;
	let exportsBySpecifier;
	let notProvided;
	try {
		const { modules, notProvided: unprovided = [] } = JSON.parse(readFileSync(file, 'utf8'));
		if (!modules || typeof modules !== 'object') throw new Error('it has no "modules" object');
		if (!Array.isArray(unprovided) || !unprovided.every((specifier) => typeof specifier === 'string')) {
			throw new Error('its "notProvided" is not a list of specifiers');
		}
		// A Map, so a specifier such as `@craftercms/studio-ui/constructor` is not found on an object's prototype.
		exportsBySpecifier = new Map(
			Object.entries(modules).map(([specifier, module]) => {
				const names = module?.exports;
				if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')) {
					throw new Error(`"${specifier}" has no list of exported names`);
				}
				return [specifier, names];
			})
		);
		notProvided = new Set(unprovided);
	} catch (error) {
		warn(
			`Could not read ${file}: ${error.message}. Every @craftercms/studio-ui import is read from Studio and none is checked against the contract.`
		);
		return noMap;
	}
	return {
		exportsOf: (specifier) => {
			if (!studioUiSpecifier.test(specifier)) return undefined;
			const names = exportsBySpecifier.get(specifier);
			return names ? [...names] : null;
		},
		notProvided
	};
}
