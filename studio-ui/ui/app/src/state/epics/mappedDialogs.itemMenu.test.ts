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
 * SHOW_ITEM_MENU and CLOSE_ITEM_MENU are aliases of the mega menu actions.
 * They must not push ItemActionsMenu onto the dialog stack.
 */

import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.endsWith('.scss') || specifier.endsWith('.css')) {
			return { url: 'data:text/javascript,export default {}', shortCircuit: true };
		}
		return nextResolve(specifier, context);
	}
});

const { configureStore } = await import('@reduxjs/toolkit');
const { combineEpics, createEpicMiddleware } = await import('redux-observable');
const { default: dialogStack } = await import('../reducers/dialogStack.ts');
const { default: itemMegaMenu } = await import('../reducers/dialogs/itemMegaMenu.ts');
const { default: mappedDialogs } = await import('./mappedDialogs.ts');
const { showItemMenu, closeItemMenu, showItemMegaMenu, closeItemMegaMenu, itemMegaMenuClosed } =
	await import('../actions/dialogs.ts');
const { batchActions, dispatchDOMEvent } = await import('../actions/misc.ts');

function createStore() {
	const epicMiddleware = createEpicMiddleware({
		dependencies: {
			getIntl: () => ({ formatMessage: () => '' }),
			get store() {
				return store;
			}
		}
	});
	const store = configureStore({
		reducer: { dialogStack, itemMegaMenu },
		middleware: (getDefaultMiddleware) =>
			getDefaultMiddleware({ thunk: false, serializableCheck: false, immutableCheck: false }).concat(epicMiddleware)
	});
	epicMiddleware.run(combineEpics(...mappedDialogs));
	return store;
}

describe('SHOW_ITEM_MENU', () => {
	it('opens and closes the mega menu and does not push a stack dialog', () => {
		const store = createStore();
		store.dispatch(
			showItemMenu({
				path: '/site/website/index.xml',
				anchorReference: 'anchorPosition',
				anchorPosition: { top: 40, left: 12 }
			})
		);
		const opened = store.getState();
		assert.deepEqual(opened.dialogStack.ids, []);
		assert.equal(opened.itemMegaMenu.open, true);
		assert.equal(opened.itemMegaMenu.path, '/site/website/index.xml');
		assert.deepEqual(opened.itemMegaMenu.anchorPosition, { top: 40, left: 12 });

		store.dispatch(closeItemMenu());
		const closed = store.getState();
		assert.deepEqual(closed.dialogStack.ids, []);
		assert.equal(closed.itemMegaMenu.open, false);
		assert.equal(closed.itemMegaMenu.path, '/site/website/index.xml');
	});

	it('drops a previous onClosed override when the menu is shown again before the slice resets', () => {
		const store = createStore();
		const previewOnClosed = batchActions([itemMegaMenuClosed(), dispatchDOMEvent({ id: 'xbItemMegaMenuClosed' })]);
		store.dispatch(
			showItemMegaMenu({
				path: '/site/website/index.xml',
				onClosed: previewOnClosed
			})
		);
		assert.equal(store.getState().itemMegaMenu.onClosed, previewOnClosed);

		store.dispatch(closeItemMegaMenu());
		store.dispatch(showItemMegaMenu({ path: '/site/website/about.xml' }));
		assert.equal(store.getState().itemMegaMenu.open, true);
		assert.equal(store.getState().itemMegaMenu.path, '/site/website/about.xml');
		assert.equal(store.getState().itemMegaMenu.onClosed, undefined);
	});
});
