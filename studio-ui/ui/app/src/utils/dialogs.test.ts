/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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
 * Covers the Promise-returning dialog helpers of `utils/dialogs` (craftersoftware/craftercms#9655, spec W5), through
 * their machinery in `utils/dialogSessions.ts` on a real Studio store. The rule every helper must keep: the promise
 * resolves exactly once, when the dialog leaves, with the dialog's result on confirm, and with `undefined` (`false` for
 * a confirm) on cancel, on close, and on navigation (anything else removing the dialog); it never rejects. Each helper
 * is driven the way its component would: calling the result callback the component gets, the close the dialog stack
 * gives it, or a pop from elsewhere. Also: the contract helpers resolve as dismissed when Studio's store is not there.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
// The store reads `window` when it loads.
import '../../test/stringListDomSetup.mjs';

const { createStoreSync } = await import('../state/store.ts');
const { popDialog } = await import('../state/actions/dialogStack.ts');
const { closeHistoryDialog, showHistoryDialog } = await import('../state/actions/dialogs.ts');
const { fetchItemVersions } = await import('../state/actions/versions.ts');
const sessions = await import('./dialogSessions.ts');
const dialogs = await import('./dialogs.ts');

type Store = ReturnType<typeof createStoreSync>;
// A signed-in user: closing the code editor checks whether the user holds the file's lock.
const createStore = (): Store => createStoreSync({ preloadedState: { user: { username: 'admin' } } });
type Props = Record<string, (...args: unknown[]) => void> & Record<string, unknown>;

/** Opens a helper's dialog on a fresh store; returns the promise, the dialog's stack props, and how many times it settled. */
function open(helper: keyof typeof sessions, options: unknown, store: Store = createStore()) {
	let settled = 0;
	const promise = sessions
		.openDialog(store, sessions[helper] as Parameters<typeof sessions.openDialog>[1], options)
		.then((value) => {
			settled++;
			return value;
		});
	const { ids, byId } = store.getState().dialogStack;
	const id = ids[ids.length - 1];
	return { store, promise, id, props: byId[id]?.props as Props, settled: () => settled };
}

/** The dialog stack's own close, as `DialogStackItemContainer` does it when the component has no `onClose`. */
const closeFromStack = (store: Store, id: string) => store.dispatch(popDialog({ id }));
/** A removal the helper did not ask for (e.g. a navigation clearing the stack). */
const navigateAway = closeFromStack;

const item = { path: '/site/website/index.xml', systemType: 'page' };
// Every helper, with options for it and, for helpers with a result, how the component reports it and what it resolves.
const cases: Array<{
	helper: keyof typeof sessions;
	options: unknown;
	confirm?: { callback: string; output?: unknown; result: unknown };
	dismissed?: unknown;
	onStack?: boolean;
}> = [
	{
		helper: 'openContentFormHelper',
		options: { path: item.path },
		confirm: {
			callback: 'formProps.onSave',
			output: { path: '/site/website/renamed/index.xml' },
			result: { saved: true, path: '/site/website/renamed/index.xml' }
		}
	},
	{
		helper: 'openConfirmDialogHelper',
		options: { title: 'Sure?' },
		confirm: { callback: 'onOk', result: true },
		dismissed: false
	},
	{ helper: 'openErrorDialogHelper', options: { code: 1000, message: 'Boom' } },
	{ helper: 'openCodeEditorHelper', options: { path: '/templates/web/page.ftl', mode: 'ftl' } },
	{ helper: 'openWidgetDialogHelper', options: { title: 'Widget', widget: { id: 'org.example.Widget' } } },
	{
		helper: 'openPublishDialogHelper',
		options: { items: [item] },
		confirm: { callback: 'onSuccess', output: { items: [item] }, result: { items: [item] } }
	},
	{ helper: 'openDependenciesDialogHelper', options: { item } },
	{ helper: 'openPreviewDialogHelper', options: { type: 'image', title: 'Logo', url: '/static-assets/logo.png' } },
	{
		helper: 'openPathSelectorHelper',
		options: { rootPath: '/site/website' },
		confirm: { callback: 'onOk', output: { path: '/site/website/about' }, result: '/site/website/about' }
	}
];

const callbackOf = (props: Props, path: string) =>
	path.split('.').reduce<unknown>((target, key) => (target as Record<string, unknown>)?.[key], props) as (
		...args: unknown[]
	) => void;

describe('dialog helpers: each resolves exactly once', () => {
	for (const { helper, options, confirm, dismissed } of cases) {
		describe(helper, () => {
			it('pushes one dialog on the stack', () => {
				const { store, id } = open(helper, options);
				assert.equal(store.getState().dialogStack.ids.length, 1);
				assert.ok(id);
			});
			if (confirm) {
				it('resolves with the result on confirm', async () => {
					const { store, id, props, promise, settled } = open(helper, options);
					callbackOf(props, confirm.callback)(confirm.output);
					// Dialogs that do not close themselves after their result are closed by the helper; the others close on
					// their own (the content form does, from its checkboxes), simulated here.
					if (store.getState().dialogStack.byId[id]) closeFromStack(store, id);
					assert.deepEqual(await promise, confirm.result);
					assert.equal(settled(), 1);
				});
			}
			it('resolves as dismissed on close', async () => {
				const { store, id, props, promise, settled } = open(helper, options);
				// The component's own close: its onClose when the helper gave one (the code editor), else the stack's.
				if (typeof props.onClose === 'function') props.onClose();
				else closeFromStack(store, id);
				assert.equal(await promise, dismissed);
				assert.equal(settled(), 1);
			});
			it('resolves as dismissed on navigation', async () => {
				const { store, id, promise } = open(helper, options);
				navigateAway(store, id);
				assert.equal(await promise, dismissed);
			});
			it('does not settle again after it resolved', async () => {
				const { store, id, props, promise, settled } = open(helper, options);
				if (confirm) callbackOf(props, confirm.callback)(confirm.output);
				closeFromStack(store, id);
				await promise;
				// Late callbacks and further store changes do not resolve it again or throw.
				if (confirm) callbackOf(props, confirm.callback)(confirm.output);
				closeFromStack(store, id);
				await Promise.resolve();
				assert.equal(settled(), 1);
			});
		});
	}

	describe('openConfirmDialogHelper', () => {
		it('resolves false on cancel, and closes the dialog', async () => {
			const { store, props, promise } = open('openConfirmDialogHelper', { title: 'Sure?' });
			props.onCancel();
			assert.equal(await promise, false);
			assert.equal(store.getState().dialogStack.ids.length, 0);
		});
	});

	describe('openContentFormHelper', () => {
		it('opens the form for the given path, read-only when asked', () => {
			const { props } = open('openContentFormHelper', { path: item.path, readonly: true });
			const formProps = props.formProps as unknown as { update: { path: string }; readonly: boolean };
			assert.equal(formProps.update.path, item.path);
			assert.equal(formProps.readonly, true);
		});
		it('resolves undefined at once when a form for the path is already open, without a second form', async () => {
			const store = createStore();
			open('openContentFormHelper', { path: item.path }, store);
			const second = open('openContentFormHelper', { path: item.path }, store);
			assert.equal(await second.promise, undefined);
			assert.equal(store.getState().dialogStack.ids.length, 1);
		});
	});

	describe('openHistoryDialogHelper', () => {
		// The history dialog lives in its own state slice, not on the stack.
		it('opens the dialog as Studio\'s "History" item action does', () => {
			const actions = sessions.openHistoryDialogHelper.open({ item }, null, null);
			assert.deepEqual(actions, [fetchItemVersions({ item, rootPath: '/site/website' }), showHistoryDialog({})]);
		});
		it('resolves when the history dialog closes', async () => {
			const store = createStore();
			let settled = 0;
			// Without the versions fetch, which would go to the server.
			const helper = { ...sessions.openHistoryDialogHelper, open: () => showHistoryDialog({}) };
			const promise = sessions.openDialog(store, helper, { item }).then(() => settled++);
			assert.equal(store.getState().dialogs.history.open, true);
			store.dispatch(closeHistoryDialog());
			await promise;
			assert.equal(settled, 1);
		});
	});
});

describe('dialog helpers: contract module', () => {
	it('resolves as dismissed, without throwing, when Studio has not started', async () => {
		assert.equal(await dialogs.openConfirmDialog({ title: 'Sure?' }), false);
		assert.equal(await dialogs.openPathSelector({ rootPath: '/site/website' }), undefined);
	});
});
