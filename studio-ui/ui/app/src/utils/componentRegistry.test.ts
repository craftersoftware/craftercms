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
// ids unchanged from when icons were registered eagerly, a committed table in sync with the installed
// @mui/icons-material (W11: fails when MUI is bumped without re-running the generator), one shared table load on the
// first `get()`, a warned-once fallback for unknown ids, and the exact `resolves()` answer that Widget uses to fall back
// to a widget's plugin.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { ComponentRegistry } = await import('./componentRegistry.ts');
const { default: iconLoaders } = await import('../env/iconLoaders.ts');
// The generator's own id list (the same module `node scripts/generateCode.js mui-icons` writes the table from).
const { generateCommand, installedIconIds } = await import('../../scripts/muiIconIds.mjs');

// Ids registered by registerRoundedIcons.ts and registerOutlinedIcons.ts at e03b2fc47 (develop), sorted.
const baselineIconIds: string[] = JSON.parse(
	readFileSync(new URL('./componentRegistry.baselineIconIds.json', import.meta.url), 'utf8')
);

const MissingIcon = () => null;
const createMissingIcon = () => MissingIcon;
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
		createMissingIcon,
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

	// The table is committed and generated from the installed @mui/icons-material (#9658 W11). Without this check, bumping
	// MUI and forgetting to regenerate is silent: the new icons just never resolve. Comparing ids (not the file text)
	// keeps the check independent of Prettier and of the header wording; the ids are the only part that comes from MUI.
	// It replaces an "only Rounded and Outlined ids" check: the generator applies that filter, so equality implies it.
	it('lists exactly the icons the installed @mui/icons-material has, so an MUI upgrade cannot leave it stale', () => {
		const committed = new Set(Object.keys(iconLoaders));
		const installed = new Set(installedIconIds());
		const missing = [...installed].filter((id) => !committed.has(id));
		const extra = [...committed].filter((id) => !installed.has(id));
		const examples = (ids: string[]) => (ids.length ? ` (e.g. ${ids.slice(0, 5).join(', ')})` : '');
		assert.ok(
			missing.length === 0 && extra.length === 0,
			`env/iconLoaders.ts is stale for the installed @mui/icons-material: ${missing.length} icon(s) missing${examples(missing)}, ` +
				`${extra.length} extra${examples(extra)}. Run \`${generateCommand}\` from studio-ui and commit the result.`
		);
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

	it('warns once and resolves a missing-icon component for an unknown id', async () => {
		const { registry } = createRegistry();
		const id = '@mui/icons-material/NopeRounded';
		assert.equal(await settle(registry.get(id)), MissingIcon);
		assert.equal(await settle(registry.get(id)), MissingIcon);
		await settle(registry.get('@mui/icons-material/NopeOutlined'));
		assert.equal(warn.mock.callCount(), 2);
		assert.match(String(warn.mock.calls[0].arguments[0]), /NopeRounded/);
	});

	it('retries the table load after a failure', async () => {
		let attempts = 0;
		const registry = new ComponentRegistry({
			createMissingIcon,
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

	it('creates the missing-icon component once per unknown id', async () => {
		const created: string[] = [];
		const registry = new ComponentRegistry({
			createMissingIcon: (id: string) => {
				created.push(id);
				return MissingIcon;
			},
			loadIconLoaders: async () => ({ default: loaders })
		});
		await settle(registry.get('@mui/icons-material/NopeRounded'));
		assert.deepEqual(created, ['@mui/icons-material/NopeRounded']);
	});

	it('renders the "not found" tooltip text for an unknown icon id', async () => {
		const { createElement } = await import('react');
		const { renderToStaticMarkup } = await import('react-dom/server');
		const { createMissingIcon: createRealMissingIcon } = await import('../components/SystemIcon/createMissingIcon.ts');
		const registry = new ComponentRegistry({
			createMissingIcon: createRealMissingIcon,
			loadIconLoaders: async () => ({ default: loaders })
		});
		const Missing = await settle(registry.get('@mui/icons-material/NopeRounded'));
		assert.equal(Missing.displayName, 'MissingIcon(@mui/icons-material/NopeRounded)');
		assert.match(
			renderToStaticMarkup(createElement(Missing)),
			/aria-label="Icon @mui\/icons-material\/NopeRounded not found. Check config."/
		);
	});

	describe('resolves', () => {
		it('is exact without loading the table for explicit entries and non-icon ids', () => {
			const { registry, loads } = createRegistry();
			registry.set('craftercms.components.X', () => null);
			registry.set('@mui/icons-material/CustomRounded', () => null);
			assert.equal(registry.resolves('craftercms.components.X'), true);
			assert.equal(registry.resolves('craftercms.components.Y'), false);
			assert.equal(registry.resolves('@mui/icons-material/CustomRounded'), true);
			assert.equal(loads(), 0);
		});

		it('returns the shared table load for icon ids until it settles, then answers by table membership', async () => {
			const { registry, loads } = createRegistry();
			const pending = registry.resolves('@mui/icons-material/AbcRounded');
			assert.ok(pending instanceof Promise);
			assert.equal(registry.resolves('@mui/icons-material/NopeRounded'), pending);
			await pending;
			assert.equal(registry.resolves('@mui/icons-material/AbcRounded'), true);
			assert.equal(registry.resolves('@mui/icons-material/NopeRounded'), false);
			assert.equal(loads(), 1);
		});

		// Widget passes the promise to use(): a rejection would skip the widget's plugin for the error boundary (#9658 W11).
		it('settles instead of rejecting when the table fails to load, then answers false until get() retries', async () => {
			let loads = 0;
			const registry = new ComponentRegistry({
				createMissingIcon,
				loadIconLoaders: async () => {
					if (++loads === 1) throw new Error('chunk failed');
					return { default: loaders };
				}
			});
			const id = '@mui/icons-material/AbcRounded';
			const pending = registry.resolves(id);
			assert.ok(pending instanceof Promise);
			assert.equal(registry.resolves(id), pending);
			await pending;
			assert.equal(registry.resolves(id), false);
			assert.equal(loads, 1);
			assert.equal(await settle(registry.get(id)), AbcIcon);
			assert.equal(registry.resolves(id), true);
			assert.equal(loads, 2);
		});
	});

	describe('explicit registration of an icon id', () => {
		const id = '@mui/icons-material/AbcRounded';

		it('is not reported by isRegistered until set, unlike the optimistic has()', async () => {
			const { registry } = createRegistry();
			assert.equal(registry.has(id), true);
			assert.equal(registry.isRegistered(id), false);
			assert.equal(registry.isRegistered('@mui/icons-material/NopeRounded'), false);
			registry.set(id, () => null);
			assert.equal(registry.isRegistered(id), true);
		});

		it('lets a plugin register its own component before the table loads', async () => {
			const { registry, loads } = createRegistry();
			const custom = () => null;
			registry.set(id, custom);
			assert.equal(registry.get(id), custom);
			assert.equal(loads(), 0);
		});

		it('lets a plugin register its own component after the table loads', async () => {
			const { registry } = createRegistry();
			const generated = registry.get(id);
			await settle(generated);
			assert.equal(registry.isRegistered(id), false);
			const custom = () => null;
			registry.set(id, custom);
			assert.equal(registry.get(id), custom);
			assert.notEqual(registry.get(id), generated);
			assert.equal(registry.has(id), true);
		});

		it('lets a plugin register an id that is not in the table', async () => {
			const { registry } = createRegistry();
			await settle(registry.get(id));
			const custom = () => null;
			registry.set('@mui/icons-material/CustomRounded', custom);
			assert.equal(registry.get('@mui/icons-material/CustomRounded'), custom);
			assert.equal(registry.has('@mui/icons-material/CustomRounded'), true);
		});
	});
});
