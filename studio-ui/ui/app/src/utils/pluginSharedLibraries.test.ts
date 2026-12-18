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
 * What the preset's output reads is the `craftercms.modules` registry (`env/modules.ts`, spec W4), so that registry is
 * the source of truth for "Studio provides it", for each library and for each runtime subpath of a library the preset
 * shares with its subpaths (`@emotion/styled/base`). `craftercms.libs` (`env/craftercms.ts`) is the 4.x plugin global: every
 * library it holds must also be shared by the preset, or be listed below as bundled on purpose.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import '../../test/registerTsLoader.mjs';
// The registry's `utils/dialogs` reaches the Redux store, which reads `window` when it loads.
import '../../test/stringListDomSetup.mjs';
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

// In `craftercms.libs` for 4.x plugins, and deliberately not shared: Studio's global only has `createAction` of it,
// so a plugin using `createSlice` has to bundle its own.
const providedButBundled = new Set(['@reduxjs/toolkit']);

// Subpaths of shared packages that are not runtime modules a plugin imports: Babel macros (replaced at build time),
// Emotion's internal `_isolated-hnrs`, type-only entries, and `rxjs/testing`, test code kept out of Studio's startup
// bundle (a plugin that imports it fails at load, naming it).
const notRuntimeModules = new Set([
	'@emotion/react/macro',
	'@emotion/react/_isolated-hnrs',
	'@emotion/react/types/css-prop',
	'@emotion/styled/macro',
	'@emotion/css/macro',
	'rxjs/testing'
]);

const { modules } = await import('../env/modules.ts');

const matchesPreset = (specifier: string) => defaultShared.some((matcher: RegExp) => matcher.test(specifier));

describe('the preset shared library list and what Studio provides', () => {
	const legacy = legacyLibSpecifiers();

	it('reads the keys of craftercms.libs', () => {
		for (const specifier of ['react', 'react-dom/client', 'react/jsx-runtime', 'react-intl', 'react-redux', 'rxjs']) {
			assert.ok(legacy.has(specifier), `${specifier} is a key of craftercms.libs`);
		}
		assert.ok(!legacy.has('React'), 'namespace names are not specifiers');
	});

	it('is provided by Studio: the registry has every shared library', () => {
		for (const { specifier } of sharedLibraries as Array<{ specifier: string }>) {
			assert.ok(modules.has(specifier), `${specifier} is on the preset's shared list but craftercms.modules lacks it`);
		}
	});

	it('is provided by Studio: the registry has every runtime subpath the preset shares', () => {
		// The subpaths in each shared package's `exports`. MUI's are answered from its barrel (env/modules.test.ts checks
		// them file by file), so they are left out here.
		const require = createRequire(import.meta.url);
		for (const { specifier, subpaths } of sharedLibraries as Array<{ specifier: string; subpaths?: boolean }>) {
			if (!subpaths || specifier.startsWith('@mui/')) continue;
			const exportsMap = require(`${specifier}/package.json`).exports as Record<string, unknown>;
			for (const key of Object.keys(exportsMap).filter((key) => /^\.\/[^*]+$/.test(key) && key !== './package.json')) {
				const subpath = `${specifier}/${key.slice(2)}`;
				if (notRuntimeModules.has(subpath)) continue;
				assert.ok(modules.has(subpath), `the preset shares ${subpath} but craftercms.modules lacks it`);
			}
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
