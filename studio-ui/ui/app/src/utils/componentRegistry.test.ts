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

// Covers the lazy icon table behind the component registry (craftersoftware/craftercms#9658):
// ids unchanged from when icons were registered eagerly, one shared table load on the first `get()`, and a warned-once
// fallback for unknown ids.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { ComponentRegistry } = await import('./componentRegistry.ts');
const { default: iconLoaders } = await import('../env/iconLoaders.ts');

// Ids registered by registerRoundedIcons.ts and registerOutlinedIcons.ts at e03b2fc47 (develop), sorted.
const baselineIconIds: string[] = JSON.parse(
	readFileSync(new URL('./componentRegistry.baselineIconIds.json', import.meta.url), 'utf8')
);

const FallbackIcon = () => null;
const AbcIcon = () => null;
const loaders = { '@mui/icons-material/AbcRounded': async () => ({ default: AbcIcon }) };

// React.lazy has no public way to await it outside a renderer. Reading it the way React does suspends with a thenable.
async function settle(component: { _init: (payload: unknown) => unknown; _payload: unknown }) {
	for (;;) {
		try {
			return component._init(component._payload);
		} catch (thrown) {
			if (typeof thrown?.then !== 'function') throw thrown;
			await thrown;
		}
	}
}

function createRegistry() {
	let loads = 0;
	const registry = new ComponentRegistry({
		fallbackIcon: FallbackIcon,
		loadIconLoaders: async () => {
			loads++;
			return { default: loaders };
		}
	});
	return { registry, loads: () => loads };
}

describe('iconLoaders', () => {
	it('keeps every icon id that was registered eagerly', () => {
		const ids = new Set(Object.keys(iconLoaders));
		const missing = baselineIconIds.filter((id) => !ids.has(id));
		assert.deepEqual(missing, []);
		assert.ok(baselineIconIds.length > 4000);
	});

	it('only has Rounded and Outlined icon ids', () => {
		const unexpected = Object.keys(iconLoaders).filter(
			(id) => !id.startsWith('@mui/icons-material/') || !/Rounded|Outlined/.test(id)
		);
		assert.deepEqual(unexpected, []);
	});
});

describe('ComponentRegistry', () => {
	let warn: ReturnType<typeof mock.method>;
	beforeEach(() => {
		warn = mock.method(console, 'warn', () => {});
	});
	afterEach(() => mock.restoreAll());

	it('behaves like a Map for non-icon ids and does not load the table', () => {
		const { registry, loads } = createRegistry();
		const widget = () => null;
		assert.equal(registry.get('craftercms.components.X'), undefined);
		assert.equal(registry.has('craftercms.components.X'), false);
		registry.set('craftercms.components.X', widget);
		assert.equal(registry.get('craftercms.components.X'), widget);
		assert.equal(registry.has('craftercms.components.X'), true);
		assert.deepEqual([...registry.keys()], ['craftercms.components.X']);
		assert.equal(loads(), 0);
	});

	it('does not load the table until an icon id is read', async () => {
		const { registry, loads } = createRegistry();
		registry.get('@mui/icons-material/AbcRounded');
		assert.equal(loads(), 0);
	});

	it('loads the table once and resolves the icon on the first get', async () => {
		const { registry, loads } = createRegistry();
		const component = registry.get('@mui/icons-material/AbcRounded');
		assert.equal(await settle(component), AbcIcon);
		assert.equal(loads(), 1);
		assert.equal(registry.get('@mui/icons-material/AbcRounded'), component);
	});

	it('shares one table load between concurrent first gets', async () => {
		const { registry, loads } = createRegistry();
		const a = registry.get('@mui/icons-material/AbcRounded');
		const b = registry.get('@mui/icons-material/AbcRounded');
		const c = registry.get('@mui/icons-material/NopeRounded');
		await Promise.all([settle(a), settle(b), settle(c)]);
		assert.equal(loads(), 1);
	});

	it('warns once and renders the fallback icon for an unknown id', async () => {
		const { registry } = createRegistry();
		const id = '@mui/icons-material/NopeRounded';
		assert.equal(await settle(registry.get(id)), FallbackIcon);
		assert.equal(await settle(registry.get(id)), FallbackIcon);
		await settle(registry.get('@mui/icons-material/NopeOutlined'));
		assert.equal(warn.mock.callCount(), 2);
		assert.match(String(warn.mock.calls[0].arguments[0]), /NopeRounded/);
	});

	it('retries the table load after a failure', async () => {
		let attempts = 0;
		const registry = new ComponentRegistry({
			fallbackIcon: FallbackIcon,
			loadIconLoaders: async () => {
				if (++attempts === 1) throw new Error('network');
				return { default: loaders };
			}
		});
		const failed = registry.get('@mui/icons-material/AbcRounded');
		await assert.rejects(settle(failed), /network/);
		const retried = registry.get('@mui/icons-material/AbcRounded');
		assert.notEqual(retried, failed);
		assert.equal(await settle(retried), AbcIcon);
		assert.equal(attempts, 2);
	});

	it('reports icon ids as present before the table loads and exactly after', async () => {
		const { registry } = createRegistry();
		assert.equal(registry.has('@mui/icons-material/NopeRounded'), true);
		await settle(registry.get('@mui/icons-material/AbcRounded'));
		assert.equal(registry.has('@mui/icons-material/AbcRounded'), true);
		assert.equal(registry.has('@mui/icons-material/NopeRounded'), false);
	});

	it('lets an explicit entry win over the icon table', () => {
		const { registry } = createRegistry();
		const custom = () => null;
		registry.set('@mui/icons-material/AbcRounded', custom);
		assert.equal(registry.get('@mui/icons-material/AbcRounded'), custom);
	});
});
