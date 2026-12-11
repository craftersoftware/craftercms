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

// Covers the global menu icons that are registered as plain entries (env/globalMenuIcons.ts, W11, L180): they are the
// ids `fetchGlobalMenuItems` can give the Projects page sidebar, they are the very components the lazy icon table
// would give, and a registry that has them never loads the table for them, which is the point of registering them.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { accountMenuIconId, legacyToNextMenuIconMap } = await import('../utils/globalMenuIconIds.ts');
const { components } = await import('../utils/constants.ts');
const { registerComponents } = await import('./registerComponents.ts');
const { globalMenuIcons } = await import('./globalMenuIcons.ts');
const { default: iconLoaders } = await import('./iconLoaders.ts');

const menuMuiIconIds = [...Object.values(legacyToNextMenuIconMap), accountMenuIconId].filter((id) =>
	id.startsWith('@mui/icons-material/')
);

describe('globalMenuIcons', () => {
	it('has exactly the MUI icon ids the global menu can render', () => {
		assert.ok(menuMuiIconIds.length >= 10);
		assert.deepEqual(Object.keys(globalMenuIcons).sort(), [...menuMuiIconIds].sort());
	});

	it('has the same component as the lazy icon table for each id', async () => {
		for (const id of menuMuiIconIds) {
			assert.equal((await iconLoaders[id]()).default, globalMenuIcons[id], id);
		}
	});

	// A table icon is a `lazy()` wrapper and `resolves()` is a promise until the table is loaded, so getting the
	// component itself and a plain `true` means the table is not involved.
	it('is registered by registerComponents, so the registry serves it without the icon table', () => {
		registerComponents();
		for (const id of menuMuiIconIds) {
			assert.equal(components.get(id), globalMenuIcons[id], id);
			assert.equal(components.has(id), true, id);
			assert.equal(components.resolves(id), true, id);
			assert.equal(components.isRegistered(id), true, id);
		}
	});

	it('leaves every other icon id to the lazy table', async () => {
		registerComponents();
		const pending = components.resolves('@mui/icons-material/AbcRounded');
		assert.ok(pending instanceof Promise);
		assert.equal(components.isRegistered('@mui/icons-material/AbcRounded'), false);
		await pending;
	});
});
