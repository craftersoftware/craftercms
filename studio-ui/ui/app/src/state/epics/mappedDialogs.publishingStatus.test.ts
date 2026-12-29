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
 * UPDATE_PUBLISHING_STATUS and HIDE_PUBLISHING_STATUS_DIALOG keep their type strings and change the
 * SHOW_PUBLISHING_STATUS_DIALOG item. Close leaves it mounted for the exit transition.
 */

import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { configureStore } = await import('@reduxjs/toolkit');
const { combineEpics, createEpicMiddleware } = await import('redux-observable');
const { default: dialogStack } = await import('../reducers/dialogStack.ts');
const { default: mappedDialogs } = await import('./mappedDialogs.ts');
const { showPublishingStatusDialog, closePublishingStatusDialog } = await import('../actions/dialogs.ts');
const { updatePublishingStatus } = await import('../actions/publishingStatus.ts');
const { generateDialogId } = await import('../../utils/singletonKeys.ts');

const publishingStatusId = generateDialogId(showPublishingStatusDialog.type);

const openPublishingStatus = {
	id: publishingStatusId,
	component: 'craftercms.components.PublishingStatusDialog',
	props: { open: true, isFetching: true }
};

function createStore(
	dialogStackState: { ids: string[]; byId: Record<string, unknown> } = {
		ids: [publishingStatusId],
		byId: { [publishingStatusId]: openPublishingStatus }
	}
) {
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
		preloadedState: {
			dialogStack: dialogStackState
		},
		middleware: (getDefaultMiddleware) =>
			getDefaultMiddleware({ thunk: false, serializableCheck: false, immutableCheck: false }).concat(epicMiddleware)
	});
	epicMiddleware.run(combineEpics(...mappedDialogs));
	return store;
}

describe('Publishing Status dialog ids', () => {
	it('updates the open Publishing Status item', () => {
		assert.equal(updatePublishingStatus.type, 'UPDATE_PUBLISHING_STATUS');
		const store = createStore();
		store.dispatch(updatePublishingStatus({ isFetching: false }));
		const { ids, byId } = store.getState().dialogStack;
		assert.deepEqual(ids, [publishingStatusId]);
		assert.equal(byId[publishingStatusId].props.isFetching, false);
		assert.equal(byId[publishingStatusId].props.open, true);
	});

	it('maps SHOW_PUBLISHING_STATUS_DIALOG onto the shared id, then update and close', () => {
		const store = createStore({ ids: [], byId: {} });
		store.dispatch(showPublishingStatusDialog());
		const opened = store.getState().dialogStack;
		assert.deepEqual(opened.ids, [publishingStatusId]);
		assert.equal(opened.byId[publishingStatusId].component, 'craftercms.components.PublishingStatusDialog');

		store.dispatch(updatePublishingStatus({ isFetching: false }));
		assert.equal(store.getState().dialogStack.byId[publishingStatusId].props.isFetching, false);

		store.dispatch(closePublishingStatusDialog());
		const closed = store.getState().dialogStack;
		assert.deepEqual(closed.ids, [publishingStatusId], 'close keeps the item for its exit transition');
		assert.equal(closed.byId[publishingStatusId].props.open, false);
	});

	it('closes the open Publishing Status item', () => {
		assert.equal(closePublishingStatusDialog.type, 'HIDE_PUBLISHING_STATUS_DIALOG');
		const store = createStore();
		store.dispatch(closePublishingStatusDialog());
		const { ids, byId } = store.getState().dialogStack;
		assert.deepEqual(ids, [publishingStatusId], 'the item stays until its exit transition');
		assert.equal(byId[publishingStatusId].props.open, false);
	});
});
