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
 * Show and close shims go through mappedDialogs.
 * A close leaves the item mounted with open: false so the exit transition can pop it.
 * Nested leftActions and rightActions onClick actions become dispatching functions.
 * Pushing the same shim again keeps both instances and their props.
 * An update* or close* after that duplicate show changes the newest instance, which is the one selectLatestLegacyDialog returns.
 * Closing the code editor and showing it again before the exit transition opens another instance.
 */

import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { configureStore } = await import('@reduxjs/toolkit');
const { combineEpics, createEpicMiddleware } = await import('redux-observable');
const { default: dialogStack } = await import('../reducers/dialogStack.ts');
const { default: mappedDialogs } = await import('./mappedDialogs.ts');
const {
	showConfirmDialog,
	closeConfirmDialog,
	showViewVersionDialog,
	showCodeEditorDialog,
	closeCodeEditorDialog,
	showDeleteDialog,
	updateDeleteDialog,
	closeDeleteDialog
} = await import('../actions/dialogs.ts');
const { generateDialogId, selectLatestLegacyDialog } = await import('../../utils/singletonKeys.ts');

type HeaderClick = { type?: string } | ((output?: unknown) => void);
type StackItem = {
	id: string;
	legacyKey?: string;
	props: {
		open?: boolean;
		body?: string;
		path?: string;
		isFetching?: boolean;
		onClose?: () => void;
		leftActions?: Array<{ onClick?: HeaderClick }>;
		rightActions?: Array<{ onClick?: HeaderClick }>;
	};
};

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
		reducer: { dialogStack },
		middleware: (getDefaultMiddleware) =>
			getDefaultMiddleware({ thunk: false, serializableCheck: false, immutableCheck: false }).concat(epicMiddleware)
	});
	epicMiddleware.run(combineEpics(...mappedDialogs));
	return store;
}

function stackItems(store: ReturnType<typeof createStore>): StackItem[] {
	const { ids, byId } = store.getState().dialogStack;
	return ids.map((id: string) => byId[id]);
}

describe('mapped dialog shims', () => {
	it('closes a show* shim with the exit transition instead of removing it', () => {
		const store = createStore();
		store.dispatch(showConfirmDialog({ body: 'Leave this?' }));
		const [item] = stackItems(store);
		assert.equal(item.props.open, true);
		item.props.onClose?.();
		const closed = store.getState().dialogStack.byId[item.id];
		assert.equal(closed.props.open, false);
		assert.deepEqual(store.getState().dialogStack.ids, [item.id]);
	});

	it('closes a close* shim with the exit transition instead of removing it', () => {
		const store = createStore();
		store.dispatch(showConfirmDialog({ body: 'Leave this?' }));
		const [item] = stackItems(store);
		store.dispatch(closeConfirmDialog());
		const closed = store.getState().dialogStack.byId[item.id];
		assert.equal(closed.props.open, false);
		assert.deepEqual(store.getState().dialogStack.ids, [item.id]);
	});

	it('turns nested leftActions and rightActions onClick actions into dispatchers', () => {
		const store = createStore();
		const seen: Array<{ type?: string; payload?: unknown }> = [];
		const next = store.dispatch;
		store.dispatch = (action) => {
			seen.push(action);
			return next(action);
		};
		store.dispatch(
			showViewVersionDialog({
				leftActions: [
					{
						icon: { id: '@mui/icons-material/ArrowBackRounded' },
						'aria-label': 'Back',
						onClick: { type: 'TEST_HEADER_CLICK', payload: { from: 'left' } }
					}
				],
				rightActions: [
					{
						icon: { id: '@mui/icons-material/ArrowForwardRounded' },
						'aria-label': 'Forward',
						onClick: { type: 'TEST_HEADER_RIGHT', payload: { from: 'right' } }
					}
				]
			})
		);
		const [item] = stackItems(store);
		const left = item.props.leftActions?.[0]?.onClick;
		const right = item.props.rightActions?.[0]?.onClick;
		assert.equal(typeof left, 'function');
		assert.equal(typeof right, 'function');
		if (typeof left === 'function') left();
		if (typeof right === 'function') right();
		assert.deepEqual(
			seen.filter((action) => action.type === 'TEST_HEADER_CLICK' || action.type === 'TEST_HEADER_RIGHT'),
			[
				{ type: 'TEST_HEADER_CLICK', payload: { from: 'left' } },
				{ type: 'TEST_HEADER_RIGHT', payload: { from: 'right' } }
			]
		);
	});

	it('opens another code editor while the previous one is still fading out', () => {
		const store = createStore();
		store.dispatch(showCodeEditorDialog({ path: '/templates/a.ftl' }));
		const [first] = stackItems(store);
		store.dispatch(closeCodeEditorDialog());
		assert.equal(store.getState().dialogStack.byId[first.id].props.open, false);
		store.dispatch(showCodeEditorDialog({ path: '/templates/a.ftl' }));
		const items = stackItems(store);
		assert.equal(items.length, 2);
		assert.equal(items[0].id, first.id);
		assert.equal(items[0].props.open, false);
		assert.notEqual(items[1].props.open, false);
		assert.equal(items[1].props.path, '/templates/a.ftl');
	});

	it('keeps both instances when the same shim is shown twice', () => {
		const store = createStore();
		const legacyKey = generateDialogId(showConfirmDialog.type);
		store.dispatch(showConfirmDialog({ body: 'First' }));
		store.dispatch(showConfirmDialog({ body: 'Second' }));
		const items = stackItems(store);
		assert.equal(items.length, 2);
		assert.equal(items[0].id, legacyKey);
		assert.notEqual(items[1].id, items[0].id);
		assert.equal(items[0].legacyKey, legacyKey);
		assert.equal(items[1].legacyKey, legacyKey);
		assert.deepEqual(
			items.map((item) => item.props.body),
			['First', 'Second']
		);
	});

	it('updates and closes the newest instance after the same shim is shown twice', () => {
		const store = createStore();
		const legacyKey = generateDialogId(showDeleteDialog.type);
		store.dispatch(showDeleteDialog({ isFetching: false }));
		store.dispatch(showDeleteDialog({ isFetching: false }));
		const items = stackItems(store);
		assert.equal(items.length, 2);
		assert.equal(selectLatestLegacyDialog(store.getState(), legacyKey)?.id, items[1].id);
		store.dispatch(updateDeleteDialog({ isFetching: true }));
		const updated = stackItems(store);
		assert.equal(updated[0].props.isFetching, false);
		assert.equal(updated[1].props.isFetching, true);
		assert.equal(selectLatestLegacyDialog(store.getState(), legacyKey)?.id, items[1].id);
		store.dispatch(closeDeleteDialog());
		const closed = stackItems(store);
		assert.equal(closed[0].props.open, true);
		assert.equal(closed[1].props.open, false);
		assert.equal(selectLatestLegacyDialog(store.getState(), legacyKey)?.id, items[0].id);
		store.dispatch(updateDeleteDialog({ isFetching: true }));
		assert.equal(stackItems(store)[0].props.isFetching, true);
		assert.deepEqual(
			closed.map((item) => item.id),
			items.map((item) => item.id)
		);
	});
});
