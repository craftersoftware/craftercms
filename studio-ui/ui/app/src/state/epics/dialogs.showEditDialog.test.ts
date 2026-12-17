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
 * Covers `showEditDialog` (`SHOW_EDIT_DIALOG`), restored for 4.x plugins (craftersoftware/craftercms#9655, spec W13;
 * ledger L57, L58, L62), on a real Studio store. Dispatching it must open exactly one content form, for the given path,
 * read-only when asked, on the Redux path (a plugin's `dispatch`) and on the bus path (a message posted to the preview
 * window, which `PreviewConcierge` turns into the same dispatch through `editDialogRequestFromGuest`). 4.x callbacks given
 * as Redux actions (Bulk Edit's `onSaveSuccess` and `onClose`) must fire; the FE1 dialog fields must be ignored.
 */

import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import '../../../test/registerTsLoader.mjs';
// The store reads `window` when it loads.
import '../../../test/stringListDomSetup.mjs';

const { createStoreSync } = await import('../store.ts');
const dialogActions = await import('../actions/dialogs.ts');
const previewActions = await import('../actions/preview.ts');
const { pushDialog } = await import('../actions/dialogStack.ts');
const { editDialogRequestFromGuest } = await import('../../utils/contentFormLaunch.ts');

const { showEditDialog } = dialogActions;
const path = '/site/website/articles/index.xml';
type FormDialog = {
	component: string;
	props: {
		open: boolean;
		isMinimized: boolean;
		onClosed?(): void;
		formProps: { update: { path: string }; readonly: boolean; onSave(result: unknown): void };
	};
};

const forms = (store: ReturnType<typeof createStoreSync>) =>
	Object.values(store.getState().dialogStack.byId).filter(
		(dialog) => dialog.component === 'craftercms.components.FormsEngineDialog'
	) as unknown as FormDialog[];
/** An action whose effect is visible in state: a stack entry under `id`. Stands in for a plugin's callback action. */
const probe = (id: string) => pushDialog({ id, component: 'probe' });

describe('showEditDialog: deprecation notice', () => {
	it('tells the plugin once, with the uniform message of deprecated(), however often it is dispatched', () => {
		const warn = mock.method(console, 'warn', () => {});
		try {
			const store = createStoreSync();
			store.dispatch(showEditDialog({ path }));
			store.dispatch(showEditDialog({ path: '/site/website/other/index.xml' }));
			const messages = warn.mock.calls.map((call) => String(call.arguments[0]));
			assert.equal(
				messages.filter((message) => message.startsWith('showEditDialog (SHOW_EDIT_DIALOG) is deprecated')).length,
				1
			);
			assert.match(messages[0], /since 5\.0 and will be removed in 6\.0\. Use .*openContentForm.* instead\./);
		} finally {
			warn.mock.restore();
		}
	});
});

describe('showEditDialog: Redux path', () => {
	it('is one action, also exported from actions/preview', () => {
		assert.equal(previewActions.showEditDialog, showEditDialog);
		assert.equal(showEditDialog.type, 'SHOW_EDIT_DIALOG');
	});

	it('opens exactly one form, for the given path, read-only when asked', () => {
		const store = createStoreSync();
		store.dispatch(showEditDialog({ path, readonly: true }));
		const [form, ...others] = forms(store);
		assert.equal(others.length, 0);
		assert.equal(form.props.formProps.update.path, path);
		assert.equal(form.props.formProps.readonly, true);
	});

	it('keeps one form when dispatched again for the same path', () => {
		const store = createStoreSync();
		store.dispatch(showEditDialog({ path }));
		store.dispatch(showEditDialog({ path }));
		assert.equal(forms(store).length, 1);
	});

	it('ignores the FE1 dialog fields', () => {
		const store = createStoreSync();
		store.dispatch(
			showEditDialog({ path, open: false, isMinimized: true, isHidden: true, dialogId: 'x', inProgress: true })
		);
		const [form] = forms(store);
		assert.equal(form.props.open, true);
		assert.equal(form.props.isMinimized, false);
		assert.equal(store.getState().dialogStack.byId.x, undefined);
	});

	it('fires action-style success and close callbacks, the save result merged into the success one', () => {
		const store = createStoreSync();
		store.dispatch(showEditDialog({ path, onSaveSuccess: probe('saved'), onClose: probe('closed') }));
		const [form] = forms(store);
		form.props.formProps.onSave({ path, draft: false, action: 'saveAndClose' });
		const saved = store.getState().dialogStack.byId.saved as unknown as { component: string; path: string };
		assert.equal(saved.component, 'probe');
		assert.equal(saved.path, path);
		// EnhancedDialog calls onClosed when the stack removes the dialog.
		form.props.onClosed();
		assert.ok(store.getState().dialogStack.byId.closed);
	});

	it('fires function callbacks', () => {
		const store = createStoreSync();
		const calls: string[] = [];
		store.dispatch(
			showEditDialog({ path, onSaveSuccess: () => calls.push('saved'), onClose: () => calls.push('closed') })
		);
		const [form] = forms(store);
		form.props.formProps.onSave({ path });
		form.props.onClosed();
		assert.deepEqual(calls, ['saved', 'closed']);
	});
});

describe('showEditDialog: bus path (a message posted to the preview window)', () => {
	it('opens exactly one form, for the posted path, read-only when asked', () => {
		const store = createStoreSync();
		store.dispatch(showEditDialog(editDialogRequestFromGuest({ path, readonly: true }, '/site/website/index.xml')));
		const [form, ...others] = forms(store);
		assert.equal(others.length, 0);
		assert.equal(form.props.formProps.update.path, path);
		assert.equal(form.props.formProps.readonly, true);
	});

	it('opens the previewed page when no path is posted', () => {
		const store = createStoreSync();
		store.dispatch(showEditDialog(editDialogRequestFromGuest({}, '/site/website/index.xml')));
		assert.equal(forms(store)[0].props.formProps.update.path, '/site/website/index.xml');
	});

	it('does not forward callbacks from the message', () => {
		const payload = { path, onSaveSuccess: probe('saved') } as Parameters<typeof editDialogRequestFromGuest>[0];
		assert.deepEqual(Object.keys(editDialogRequestFromGuest(payload, '/')), ['path', 'readonly', 'selectedFields']);
	});
});
