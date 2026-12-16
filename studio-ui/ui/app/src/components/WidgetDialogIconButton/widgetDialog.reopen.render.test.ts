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
 * A closed widget stays on the stack with open: false until onTransitionExited pops it.
 * Both buttons push with singletonKey, so a second push restores that same item.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { IntlProvider } = await import('react-intl');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { configureStore } = await import('@reduxjs/toolkit');
const { default: dialogStack } = await import('../../state/reducers/dialogStack.ts');
const { closeDialog } = await import('../../state/actions/dialogStack.ts');
const { WidgetDialogIconButton } = await import('./WidgetDialogIconButton.tsx');
const { ToolsPanelEmbeddedAppViewButton } =
	await import('../ToolsPanelEmbeddedAppViewButton/ToolsPanelEmbeddedAppViewButton.tsx');

const theme = createTheme();
const widget = { id: 'craftercms.components.Search' };
const mounted: Array<{ unmount: () => void; host: HTMLElement }> = [];

afterEach(() => {
	while (mounted.length) {
		const { unmount, host } = mounted.pop();
		act(() => unmount());
		host.remove();
	}
});

function createStore() {
	return configureStore({
		reducer: { dialogStack },
		middleware: (getDefaultMiddleware) =>
			getDefaultMiddleware({ thunk: false, serializableCheck: false, immutableCheck: false })
	});
}

function stackItems(store: ReturnType<typeof createStore>) {
	const { ids, byId } = store.getState().dialogStack;
	return ids.map((id: string) => byId[id]);
}

async function mount(store: ReturnType<typeof createStore>, node: React.ReactElement) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store },
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: {} },
					React.createElement(ThemeProvider, { theme }, node)
				)
			)
		);
	});
	return host;
}

async function reopenWhileFading(node: React.ReactElement) {
	const store = createStore();
	const host = await mount(store, node);
	const button = host.querySelector<HTMLElement>('button, [role="button"]');
	assert.ok(button, 'widget button was not rendered');
	await act(async () => {
		button.click();
	});
	const [opened] = stackItems(store);
	assert.equal(opened.id, widget.id);
	assert.equal(opened.singletonKey, widget.id);
	assert.equal(opened.props.open, true);
	// closeDialog is the default close. The item stays until onTransitionExited, which this test does not run.
	store.dispatch(closeDialog({ id: opened.id }));
	assert.equal(store.getState().dialogStack.byId[widget.id].props.open, false);
	assert.deepEqual(store.getState().dialogStack.ids, [widget.id]);
	await act(async () => {
		button.click();
	});
	const items = stackItems(store);
	assert.equal(items.length, 1);
	assert.equal(items[0].id, widget.id);
	assert.equal(items[0].props.open, true);
	assert.equal(items[0].props.isMinimized, false);
}

describe('widget dialog reopen while fading', () => {
	it('reopens a fading widget from the toolbar button', async () => {
		await reopenWhileFading(
			React.createElement(WidgetDialogIconButton, {
				title: 'Search',
				icon: { class: 'fa-search' },
				widget
			})
		);
	});

	it('reopens a fading widget from the Tools panel button', async () => {
		await reopenWhileFading(
			React.createElement(ToolsPanelEmbeddedAppViewButton, {
				title: 'Project Tools',
				widget
			})
		);
	});
});
