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
 * `@craftercms/vite-plugin-studio` never bundles the libraries on its shared list (its `sharedLibraries`, in
 * src/shared.mjs) and reads them from Studio at runtime, so Studio has to provide every one of them, and a library
 * Studio provides to plugins has to be on the list or a plugin would bundle a second copy of it (craftersoftware/craftercms#9655;
 * found when react-intl and react-redux, which Studio provides, were bundled into craftercms/authoring-ui-plugin-examples#7).
 * This test is what keeps the two from drifting apart.
 *
 * What Studio provides today is `craftercms.libs` (`env/craftercms.ts`), the 4.x plugin global. The `craftercms.modules`
 * registry that the preset's output reads is created by the contract and registry change of the same ticket (spec W4),
 * which is not part of this branch. Until it lands, the specifiers only that registry will provide are listed in
 * `registryOnly` below, and the change that adds the registry has to replace this file's source of truth with the
 * registry itself (`modules.has(specifier)` for every `sharedLibraries` entry) and empty `registryOnly`. The test fails
 * when an entry of `registryOnly` is already provided by `craftercms.libs`, so the list can't go stale quietly.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error: plain JavaScript of the preset package, without types.
import { defaultShared, sharedLibraries } from '../../../vite-plugin-studio/src/shared.mjs';

// Import specifiers `craftercms.libs` answers to: the keys that are package names (`react`, `'react-dom/client'`), not
// the namespace names (`React`, `MaterialUI`, `createEmotion`).
function legacyLibSpecifiers(): Set<string> {
	const source = readFileSync(fileURLToPath(new URL('../env/craftercms.ts', import.meta.url)), 'utf8');
	const start = source.indexOf('export const libs');
	const body = source.slice(source.indexOf('{', start), source.indexOf('\n};', start));
	const specifiers = new Set<string>();
	for (const [, quoted, bare] of body.matchAll(/^\t(?:'([^']+)'|([a-z]+))\s*[:,]/gm)) {
		specifiers.add(quoted ?? bare);
	}
	return specifiers;
}

// Provided only by the `craftercms.modules` registry (spec W4), not by `craftercms.libs`.
const registryOnly = new Set([
	'react/jsx-dev-runtime',
	'@mui/system',
	'@mui/utils',
	'@emotion/react',
	'@emotion/styled',
	'@emotion/css',
	'@emotion/cache'
]);
// In `craftercms.libs` for 4.x plugins, and deliberately not shared: Studio's global only has `createAction` of it,
// so a plugin using `createSlice` has to bundle its own.
const providedButBundled = new Set(['@reduxjs/toolkit']);

const matchesPreset = (specifier: string) => defaultShared.some((matcher: RegExp) => matcher.test(specifier));

describe('the preset shared library list and what Studio provides', () => {
	const legacy = legacyLibSpecifiers();

	it('reads the keys of craftercms.libs', () => {
		for (const specifier of ['react', 'react-dom/client', 'react/jsx-runtime', 'react-intl', 'react-redux', 'rxjs']) {
			assert.ok(legacy.has(specifier), `${specifier} is a key of craftercms.libs`);
		}
		assert.ok(!legacy.has('React'), 'namespace names are not specifiers');
	});

	it('is provided by Studio: every shared library is in craftercms.libs or listed as registry-only', () => {
		for (const { specifier } of sharedLibraries as Array<{ specifier: string }>) {
			assert.ok(
				legacy.has(specifier) || registryOnly.has(specifier),
				`${specifier} is on the preset's shared list but Studio provides it nowhere`
			);
		}
	});

	it('keeps registryOnly honest: only shared libraries, and none that craftercms.libs already provides', () => {
		const shared = new Set((sharedLibraries as Array<{ specifier: string }>).map(({ specifier }) => specifier));
		for (const specifier of registryOnly) {
			assert.ok(shared.has(specifier), `${specifier} is not on the preset's shared list`);
			assert.ok(!legacy.has(specifier), `${specifier} is in craftercms.libs now: remove it from registryOnly`);
		}
	});

	it('shares every library Studio provides to 4.x plugins, bar the ones left bundled on purpose', () => {
		for (const specifier of legacy) {
			assert.ok(
				matchesPreset(specifier) || providedButBundled.has(specifier),
				`${specifier} is in craftercms.libs but the preset would bundle it: add it to sharedLibraries`
			);
		}
	});
});
