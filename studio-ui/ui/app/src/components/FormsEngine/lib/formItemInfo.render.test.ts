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
 * `craftercms.formsEngine.controls.useFormItemInfo()` (B16) as a plugin control calls it: the host's stand-in, backed by
 * the real hook once `hostMembersImpl` is installed (as it is whenever a form renders). It reads the form's item meta
 * from `ItemMetaContext`, returns the same frozen `{ path, pathInSite, mode }` across renders, follows a new meta
 * (a saved rename replaces it), and throws outside a form like the other form hooks.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { FormItemInfo } from './formItemInfo.ts';
import type { FormsEngineItemMetaContextProps } from './formsEngineContext.ts';

const React = await import('react');
const { act, Component, createElement: h } = React;
const { createRoot } = await import('react-dom/client');
const { ItemMetaContext } = await import('./formsEngineContext.ts');
const { formsEngineControlsHost } = await import('../dataSources/host.ts');
await import('./hostMembersImpl.ts');

const mountedRoots: Array<{ unmount(): void }> = [];
afterEach(async () => {
	await act(async () => {
		for (const root of mountedRoots.splice(0)) root.unmount();
	});
});

class Boundary extends Component<{ children?: React.ReactNode }, { error: Error | null }> {
	state = { error: null as Error | null };
	static getDerivedStateFromError(error: Error) {
		return { error };
	}
	render() {
		return this.state.error ? h('p', { id: 'failed' }, this.state.error.message) : this.props.children;
	}
}

const seen: FormItemInfo[] = [];
function PluginControl() {
	const item = formsEngineControlsHost.useFormItemInfo();
	seen.push(item);
	return h('span', { id: 'item' }, `${item.mode} ${item.path ?? '-'} ${item.pathInSite}`);
}

const itemMeta = (path: string | null, pathInSite: string, mode?: 'create' | 'edit') =>
	({ id: 'model-1', path, pathInSite, mode, contentObject: {}, contentXml: '' }) as FormsEngineItemMetaContextProps;

async function mount(tree: React.ReactElement) {
	const container = document.createElement('div');
	const root = createRoot(container);
	mountedRoots.push(root);
	await act(async () => {
		root.render(tree);
	});
	return { container, root };
}

describe('controls host useFormItemInfo', () => {
	it('gives a plugin control the form item, the same object on every render', async () => {
		seen.length = 0;
		const meta = itemMeta('/site/website/articles/a/index.xml', '/articles/a', 'edit');
		const tree = () => h(ItemMetaContext.Provider, { value: meta }, h(PluginControl));
		const { container, root } = await mount(tree());
		assert.equal(container.querySelector('#item')?.textContent, 'edit /site/website/articles/a/index.xml /articles/a');
		await act(async () => {
			root.render(tree());
		});
		assert.ok(seen.length >= 2);
		assert.ok(seen.every((item) => item === seen[0]));
		assert.equal(Object.isFrozen(seen[0]), true);
	});

	it('reports a create form, and follows a new meta', async () => {
		const { container, root } = await mount(
			h(ItemMetaContext.Provider, { value: itemMeta(null, '/articles', 'create') }, h(PluginControl))
		);
		assert.equal(container.querySelector('#item')?.textContent, 'create - /articles');
		await act(async () => {
			root.render(
				h(
					ItemMetaContext.Provider,
					{ value: itemMeta('/site/website/articles/b.xml', '/articles', 'edit') },
					h(PluginControl)
				)
			);
		});
		assert.equal(container.querySelector('#item')?.textContent, 'edit /site/website/articles/b.xml /articles');
	});

	it('throws outside a form', async () => {
		const original = console.error;
		console.error = () => {};
		try {
			const { container } = await mount(h(Boundary, null, h(PluginControl)));
			assert.match(container.querySelector('#failed')?.textContent ?? '', /useItemMetaContext must be used within/);
		} finally {
			console.error = original;
		}
	});
});
