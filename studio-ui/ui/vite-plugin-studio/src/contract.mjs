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

const legacyKinds = new Set(['module', 'component']);

/**
 * The contract map (craftersoftware/craftercms#9655, spec W4 and W6): which `@craftercms/studio-ui` imports a plugin reads
 * from Studio, and which names each one exports. It comes from the `contract.json` that the installed
 * `@craftercms/studio-ui` ships at its root (written from Studio's contract file, ui/app/src/env/pluginContract.mjs, by
 * ui/app/scripts/package.js), so the preset follows the Studio the plugin is built against, with no list of its own.
 *
 * `exportsOf`, given an import specifier, answers:
 * - `string[]`: the specifier is in the contract; these are all the names it exports. They are added to the names found
 *   in the importing modules, so a plugin may use a name no importer mentions (a namespace passed around).
 * - `null`: a `@craftercms/studio-ui` specifier outside the contract. It is not read from Studio as a contract module:
 *   it stays bundled, with a warning, unless `legacyOf` below says Studio still serves it from its legacy global.
 * - `undefined`: not a studio-ui specifier, or no map. A studio-ui without `contract.json` (published before the
 *   contract) leaves every studio-ui import read from Studio and nothing reported, as before the map existed.
 *
 * `legacyOf`, given an import specifier outside the contract, answers what Studio's registry serves for it from the legacy
 * `craftercms.services`, `utils` and `components` global (the file's `legacy` section, written by Studio's packaging;
 * owner's decision of 14 Dec 2026: the D15 "legacy bucket" is pulled forward from W8 to before GA):
 * - `'module'`: a `services/...` or `utils/...` path; the registry serves the whole module, so the preset reads it from
 *   Studio (a bundled copy would not carry Studio's auth, which is set on Studio's own `utils/ajax` only);
 * - `'component'`: a `components/...` path; the registry serves only `{ default, [Name] }` around Studio's lazy wrapper,
 *   so the preset reads it from Studio only when the plugin imports no other name;
 * - `undefined`: not served; the specifier keeps the behaviour of `exportsOf`. Also for a `contract.json` written before
 *   the section existed.
 *
 * `notProvided`: the subpaths of shared libraries that Studio's `craftercms.modules` does not serve (the file's
 * `notProvided`, D-56), such as `@mui/material/zero-styled`. They can't be bundled either (the plugin would carry a
 * second copy of the library's internals), so importing one is a build error. Empty without a map, or for a
 * `contract.json` written before the list existed.
 *
 * `bundled`: the subpaths of shared libraries that are bundled into the plugin instead of being read from Studio (the
 * file's `bundled`, D-58), such as `@mui/material/locale`: pure data, so a second copy is harmless. Studio owns the
 * list, which is why it comes from `contract.json` and not from a preset option: whether a subpath is safe to bundle
 * depends on the library version Studio ships, and an author option would turn off the check for a bundled copy of
 * the library's internals. Empty without a map, or for a `contract.json` written before the list existed.
 *
 * `betaOf`, given a contract import specifier, answers the names it exports that are beta: provided by Studio, but they
 * may change within CrafterCMS 5.x (stability policy, decided 15 Dec 2026, #9655, after Backstage's `@beta` release tag; the
 * file's per-module `beta`, from `beta` in Studio's contract file). Empty for a stable or unknown specifier, and for a
 * `contract.json` written before the field existed. The preset warns when a plugin imports one; it never fails the build.
 *
 * A `contract.json` that cannot be read is reported through `warn` and treated as no map, so the build goes on.
 * @param {string | null} studioUiFile the installed package.json (`findStudioUi` in src/build-info.mjs), or null.
 * @param {(message: string) => void} warn
 * @returns {{ file: string | undefined, text: string | null, exportsOf: (specifier: string) => string[] | null | undefined, legacyOf: (specifier: string) => 'module' | 'component' | undefined, betaOf: (specifier: string) => ReadonlyArray<string>, notProvided: ReadonlySet<string>, bundled: ReadonlySet<string> }}
 */
export function contractOf(studioUiFile, warn) {
	// `file` and `text` are what was read, so a caller that needs to know whether the contract changed (the preset's cache
	// check) uses this very read and cannot disagree with the parsed map (#9680, review). `text` is null without a file.
	const noMap = {
		file: undefined,
		text: null,
		exportsOf: () => undefined,
		legacyOf: () => undefined,
		betaOf: () => [],
		notProvided: new Set(),
		bundled: new Set()
	};
	const file = studioUiFile && join(dirname(studioUiFile), 'contract.json');
	if (!file || !existsSync(file)) return noMap;
	noMap.file = file;
	let text;
	let exportsBySpecifier;
	let betaBySpecifier;
	let legacyBySpecifier;
	let notProvided;
	let bundled;
	try {
		// Read inside the try: a `contract.json` that exists but can't be read (a directory, EACCES) is a warning like one
		// that can't be parsed, never a build failure. `text` stays null then (#9680, review).
		text = readFileSync(file, 'utf8');
		const { modules, legacy = {}, notProvided: unprovided = [], bundled: bundledSubpaths = [] } = JSON.parse(text);
		if (!modules || typeof modules !== 'object') throw new Error('it has no "modules" object');
		if (!legacy || typeof legacy !== 'object' || Object.values(legacy).some((kind) => !legacyKinds.has(kind))) {
			throw new Error('its "legacy" is not an object of "module" or "component" kinds');
		}
		for (const [key, list] of [
			['notProvided', unprovided],
			['bundled', bundledSubpaths]
		]) {
			if (!Array.isArray(list) || !list.every((specifier) => typeof specifier === 'string')) {
				throw new Error(`its "${key}" is not a list of specifiers`);
			}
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
		betaBySpecifier = new Map(
			Object.entries(modules).map(([specifier, module]) => {
				const beta = module.beta ?? [];
				if (!Array.isArray(beta) || !beta.every((name) => typeof name === 'string')) {
					throw new Error(`"${specifier}" has a "beta" that is not a list of names`);
				}
				return [specifier, beta];
			})
		);
		legacyBySpecifier = new Map(Object.entries(legacy));
		notProvided = new Set(unprovided);
		bundled = new Set(bundledSubpaths);
	} catch (error) {
		warn(
			`Could not read ${file}: ${error.message}. Every @craftercms/studio-ui import is read from Studio and none is checked against the contract.`
		);
		// Text that was read but is not a usable contract still counts for the cache check, so fixing it is a change.
		noMap.text = text ?? null;
		return noMap;
	}
	return {
		file,
		text,
		exportsOf: (specifier) => {
			if (!studioUiSpecifier.test(specifier)) return undefined;
			const names = exportsBySpecifier.get(specifier);
			return names ? [...names] : null;
		},
		legacyOf: (specifier) => legacyBySpecifier.get(specifier),
		betaOf: (specifier) => betaBySpecifier.get(specifier) ?? [],
		notProvided,
		bundled
	};
}
