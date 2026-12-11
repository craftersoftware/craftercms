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
 * a confirm) on cancel, on close, and on navigation (anything else removing the dialog); none of those reject. Each
 * helper is driven the way its component would: calling the result callback the component gets, the close the dialog
 * stack gives it, or a pop from elsewhere. Also: the contract helpers resolve as dismissed when Studio's store is not
 * there.
 *
 * `openContentForm`, the W8 reference example (D-61), also has narrowed options and rejects real failures with a typed
 * `ContentFormError` before any form opens: bad options, an item that is missing, not permitted or locked by another
 * user, and a failed request. Its item fetch is stubbed (no server here), with an item the admin user may edit unless a
 * test says otherwise.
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

// An item the signed-in admin may read and edit, unlocked; what the stubbed fetch returns unless a test passes another.
const editable = { path: '/site/website/index.xml', availableActionsMap: { view: true, edit: true }, lockOwner: null };
const fetchEditable = async () => editable as never;
// Lets a helper's async check (the content form fetches the item first) finish and push its dialog.
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Opens a helper's dialog on a fresh store; returns the promise, the dialog's stack props, and how many times it settled.
 * The content form helper uses `fetch` for its item (by default the editable item above).
 */
async function open(
	helper: keyof typeof sessions,
	options: unknown,
	store: Store = createStore(),
	fetch: Parameters<typeof sessions.createContentFormHelper>[0] = fetchEditable
) {
	let settled = 0;
	const target = helper === 'openContentFormHelper' ? sessions.createContentFormHelper(fetch) : sessions[helper];
	const promise = sessions
		.openDialog(store, target as Parameters<typeof sessions.openDialog>[1], options)
		.then((value) => {
			settled++;
			return value;
		});
	// A check that rejects does so while this waits; the test asserts on `promise` afterwards, so mark it handled here.
	promise.catch(() => {});
	await settle();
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
			it('pushes one dialog on the stack', async () => {
				const { store, id } = await open(helper, options);
				assert.equal(store.getState().dialogStack.ids.length, 1);
				assert.ok(id);
			});
			if (confirm) {
				it('resolves with the result on confirm', async () => {
					const { store, id, props, promise, settled } = await open(helper, options);
					callbackOf(props, confirm.callback)(confirm.output);
					// Dialogs that do not close themselves after their result are closed by the helper; the others close on
					// their own (the content form does, from its checkboxes), simulated here.
					if (store.getState().dialogStack.byId[id]) closeFromStack(store, id);
					assert.deepEqual(await promise, confirm.result);
					assert.equal(settled(), 1);
				});
			}
			it('resolves as dismissed on close', async () => {
				const { store, id, props, promise, settled } = await open(helper, options);
				// The component's own close: its onClose when the helper gave one (the code editor), else the stack's.
				if (typeof props.onClose === 'function') props.onClose();
				else closeFromStack(store, id);
				assert.equal(await promise, dismissed);
				assert.equal(settled(), 1);
			});
			it('resolves as dismissed on navigation', async () => {
				const { store, id, promise } = await open(helper, options);
				navigateAway(store, id);
				assert.equal(await promise, dismissed);
			});
			it('does not settle again after it resolved', async () => {
				const { store, id, props, promise, settled } = await open(helper, options);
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
			const { store, props, promise } = await open('openConfirmDialogHelper', { title: 'Sure?' });
			props.onCancel();
			assert.equal(await promise, false);
			assert.equal(store.getState().dialogStack.ids.length, 0);
		});
	});

	describe('openContentFormHelper', () => {
		it('opens the form for the given path, read-only when asked', async () => {
			const { props } = await open('openContentFormHelper', { path: item.path, readonly: true });
			const formProps = props.formProps as unknown as { update: { path: string }; readonly: boolean };
			assert.equal(formProps.update.path, item.path);
			assert.equal(formProps.readonly, true);
		});
		it('resolves undefined at once when a form for the path is already open, without a second form', async () => {
			const store = createStore();
			await open('openContentFormHelper', { path: item.path }, store);
			const second = await open('openContentFormHelper', { path: item.path }, store);
			assert.equal(await second.promise, undefined);
			assert.equal(store.getState().dialogStack.ids.length, 1);
		});
	});

	describe('openContentFormHelper: narrowed options (D-61)', () => {
		it('passes selectedFields to the form and fetches the item from the given site', async () => {
			const fetched: string[][] = [];
			const fetch = async (site: string, path: string) => (fetched.push([site, path]), editable) as never;
			const options = { path: item.path, site: 'other', selectedFields: ['title_t'] };
			const { props } = await open('openContentFormHelper', options, createStore(), fetch);
			assert.deepEqual((props.formProps as unknown as { fieldIds: string[] }).fieldIds, ['title_t']);
			assert.deepEqual(fetched, [['other', item.path]]);
		});

		it('opens on the site it checked when the user switches sites during the fetch', async () => {
			// Without a `site` option the active site is used. It is read once, before the fetch: the user may switch
			// sites while the fetch is in flight, and the launch must not pick up a site whose item was never checked.
			// The switch is simulated on the state the store reports: a real site change also runs Studio's site-change
			// epics, which go to the server.
			const store = createStore();
			const getState = store.getState;
			let active = 'editorial';
			store.getState = () => ({ ...getState(), sites: { ...getState().sites, active } });
			const fetched: string[] = [];
			const fetch = async (site: string) => {
				fetched.push(site);
				active = 'other';
				return editable as never;
			};
			const helper = sessions.createContentFormHelper(fetch);
			const launched: string[] = [];
			const spy = {
				...helper,
				open: (props, session, state) => (launched.push(props.site), helper.open(props, session, state))
			};
			sessions.openDialog(store, spy as typeof helper, { path: item.path });
			await settle();
			assert.equal(store.getState().sites.active, 'other');
			assert.deepEqual(fetched, ['editorial']);
			assert.deepEqual(launched, ['editorial']);
		});

		// Each rejects with code `invalid-options`, before fetching or opening anything.
		const invalid: Array<[string, unknown]> = [
			['an option outside the narrowed set', { path: item.path, isNewContent: true }],
			['no path', {}],
			['a relative path', { path: 'site/website/index.xml' }],
			['an empty site', { path: item.path, site: '' }],
			['a readonly that is not a boolean', { path: item.path, readonly: 'yes' }],
			['selectedFields that are not strings', { path: item.path, selectedFields: [1] }],
			['options that are not an object', null]
		];
		for (const [what, options] of invalid) {
			it(`rejects ${what}`, async () => {
				let fetches = 0;
				const fetch = async () => (fetches++, editable) as never;
				const { store, promise } = await open('openContentFormHelper', options, createStore(), fetch);
				await assert.rejects(promise, { name: 'ContentFormError', code: 'invalid-options' });
				assert.equal(fetches, 0);
				assert.equal(store.getState().dialogStack.ids.length, 0);
			});
		}
	});

	describe('openContentFormHelper: failures reject with a typed error (D-61)', () => {
		const failing = (status: number) => async () => {
			throw Object.assign(new Error(`HTTP ${status}`), { status });
		};
		const returning = (overrides: object) => async () => ({ ...editable, ...overrides }) as never;
		const failures: Array<[string, unknown, Parameters<typeof sessions.createContentFormHelper>[0], string]> = [
			['an item that does not exist', { path: item.path }, failing(404), 'not-found'],
			['a request the server refuses', { path: item.path }, failing(403), 'no-permission'],
			['a request that fails', { path: item.path }, failing(500), 'request-failed'],
			[
				'an item the user cannot read',
				{ path: item.path, readonly: true },
				returning({ availableActionsMap: {} }),
				'no-permission'
			],
			[
				'an item the user cannot edit',
				{ path: item.path },
				returning({ availableActionsMap: { view: true } }),
				'no-permission'
			],
			[
				'an item another user holds the lock of',
				{ path: item.path },
				returning({ lockOwner: { username: 'jane' } }),
				'locked'
			]
		];
		for (const [what, options, fetch, code] of failures) {
			it(`rejects ${what} with code ${code}, without opening a form`, async () => {
				const { store, promise } = await open('openContentFormHelper', options, createStore(), fetch);
				const error = await promise.then(
					() => assert.fail('resolved'),
					(reason) => reason
				);
				assert.ok(error instanceof sessions.ContentFormError);
				assert.equal(error.code, code);
				assert.equal(error.path, item.path);
				assert.equal(store.getState().dialogStack.ids.length, 0);
			});
		}
		it('keeps the failed request as the cause and the lock owner on the error', async () => {
			const notFound = await (
				await open('openContentFormHelper', { path: item.path }, createStore(), failing(404))
			).promise.catch((e) => e);
			assert.equal(notFound.cause.status, 404);
			const locked = await (
				await open(
					'openContentFormHelper',
					{ path: item.path },
					createStore(),
					returning({ lockOwner: { username: 'jane' } })
				)
			).promise.catch((e) => e);
			assert.equal(locked.lockOwner.username, 'jane');
		});
		// Outcomes the form handles itself are not failures: read-only takes no lock and needs no edit permission, and the
		// user's own lock is theirs to edit under.
		const opens: Array<[string, unknown, object]> = [
			[
				'read-only, an item another user holds the lock of',
				{ path: item.path, readonly: true },
				{ lockOwner: { username: 'jane' } }
			],
			[
				'read-only, an item the user can only read',
				{ path: item.path, readonly: true },
				{ availableActionsMap: { view: true } }
			],
			['an item the signed-in user holds the lock of', { path: item.path }, { lockOwner: { username: 'admin' } }]
		];
		for (const [what, options, overrides] of opens) {
			it(`opens the form for ${what}`, async () => {
				const { store } = await open('openContentFormHelper', options, createStore(), returning(overrides));
				assert.equal(store.getState().dialogStack.ids.length, 1);
			});
		}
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
	it('openContentForm resolves undefined when Studio has not started, but still rejects bad options', async () => {
		assert.equal(await dialogs.openContentForm({ path: '/site/website/index.xml' }), undefined);
		await assert.rejects(dialogs.openContentForm({ path: 'index.xml' }), (error) => {
			assert.ok(error instanceof dialogs.ContentFormError);
			assert.equal(error.code, 'invalid-options');
			return true;
		});
	});
});
