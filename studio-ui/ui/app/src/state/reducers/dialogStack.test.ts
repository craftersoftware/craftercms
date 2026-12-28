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
 * Covers how the dialog stack reducer treats a second content form (craftersoftware/craftercms#9655, spec W5 and W13:
 * `showContentForm`, `showEditDialog` and `openContentForm` all push a `FormsEngineDialog`). An edit form for the same
 * item path brings the open form up instead of stacking another. Create-mode pushes are not deduplicated, so each
 * creation opens its own dialog with its own callbacks.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../test/registerTsLoader.mjs';
// The loader above has to be registered before the reducer's extensionless imports are resolved.
const { default: reducer } = await import('./dialogStack.ts');
const { popDialog, pushDialog, pushNonDialog, updateDialogState, updateNonDialogState } =
	await import('../actions/dialogStack.ts');

const form = (id: string, formProps: Record<string, unknown>) =>
	pushDialog({
		id,
		component: 'craftercms.components.FormsEngineDialog',
		props: { formProps }
	});
const edit = (id: string, path: string) => form(id, { update: { path } });
const create = (id: string, path: string, contentTypeId: string) => form(id, { create: { path, contentTypeId } });
const stackOf = (...actions: ReturnType<typeof pushDialog>[]) =>
	actions.reduce((state, action) => reducer(state, action), reducer(undefined, { type: '@@init' }));

describe('dialogStack: a second form for the same target', () => {
	it('brings the open edit form up instead of stacking another, and stacks an edit of another item', () => {
		const same = stackOf(edit('a', '/site/website/a.xml'), edit('b', '/site/website/a.xml'));
		assert.deepEqual(same.ids, ['a']);
		const other = stackOf(edit('a', '/site/website/a.xml'), edit('b', '/site/website/b.xml'));
		assert.deepEqual(other.ids, ['a', 'b']);
	});

	it('stacks a second creation form even when one for the same folder and content type is already open', () => {
		const state = stackOf(create('a', '/site/website', '/page/article'), create('b', '/site/website', '/page/article'));
		assert.deepEqual(state.ids, ['a', 'b']);
	});

	it('stacks a creation for another folder or another content type', () => {
		const folder = stackOf(
			create('a', '/site/website', '/page/article'),
			create('b', '/site/website/blog', '/page/article')
		);
		assert.deepEqual(folder.ids, ['a', 'b']);
		const type = stackOf(create('a', '/site/website', '/page/article'), create('b', '/site/website', '/page/home'));
		assert.deepEqual(type.ids, ['a', 'b']);
	});

	it('does not mistake a creation for an edit of the item at its folder path', () => {
		const state = stackOf(edit('a', '/site/website'), create('b', '/site/website', '/page/article'));
		assert.deepEqual(state.ids, ['a', 'b']);
	});

	it('stacks a CodeEditorDialog while a FormsEngineDialog is open without throwing', () => {
		const codeEditor = pushDialog({
			id: 'code',
			component: 'craftercms.components.CodeEditorDialog',
			props: { path: '/scripts/rest/hello.get.groovy' }
		});
		const state = stackOf(edit('form', '/site/website/a.xml'), codeEditor);
		assert.deepEqual(state.ids, ['form', 'code']);
	});
});

describe('dialogStack reducer', () => {
	it('ignores updateDialogState for an unknown id without throwing', () => {
		const initial = reducer(undefined, { type: '@@INIT' });
		const next = reducer(initial, updateDialogState({ id: 'missing', props: { open: false } }));
		assert.deepEqual(next, initial);
	});

	it('ignores updateNonDialogState for an unknown id without throwing', () => {
		const initial = reducer(undefined, { type: '@@INIT' });
		const next = reducer(initial, updateNonDialogState({ id: 'missing', props: { title: 'x' } }));
		assert.deepEqual(next, initial);
	});

	it('keeps a repeated pushDialog id and leaves the first item', () => {
		const warnings: string[] = [];
		const originalWarn = console.warn;
		console.warn = (...args: unknown[]) => {
			warnings.push(args.map(String).join(' '));
		};
		const previousEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = 'development';
		try {
			let state = reducer(undefined, { type: '@@INIT' });
			state = reducer(
				state,
				pushDialog({
					id: 'CONFIRM_DIALOG',
					component: 'craftercms.components.ConfirmDialog',
					props: { body: 'first' }
				})
			);
			state = reducer(
				state,
				pushDialog({
					id: 'CONFIRM_DIALOG',
					component: 'craftercms.components.ConfirmDialog',
					props: { body: 'second' }
				})
			);
			assert.deepEqual(state.ids, ['CONFIRM_DIALOG']);
			assert.equal(state.byId['CONFIRM_DIALOG'].legacyKey, undefined);
			assert.equal((state.byId['CONFIRM_DIALOG'].props as { body?: string }).body, 'first');
			assert.equal(
				warnings.some((warning) => warning.includes('CONFIRM_DIALOG')),
				true
			);
		} finally {
			console.warn = originalWarn;
			process.env.NODE_ENV = previousEnv;
		}
	});

	it('stores legacyKey only when the push provides it', () => {
		let state = reducer(undefined, { type: '@@INIT' });
		state = reducer(
			state,
			pushDialog({
				id: 'CONFIRM_DIALOG:abc',
				legacyKey: 'CONFIRM_DIALOG',
				component: 'craftercms.components.ConfirmDialog',
				props: { body: 'second' }
			})
		);
		state = reducer(state, pushDialog({ id: 'plain', component: 'craftercms.components.ConfirmDialog', props: {} }));
		assert.equal(state.byId['CONFIRM_DIALOG:abc'].legacyKey, 'CONFIRM_DIALOG');
		assert.equal(state.byId.plain.legacyKey, undefined);
	});

	it('does not duplicate an id in state.ids when pushNonDialog reuses an id', () => {
		let state = reducer(undefined, { type: '@@INIT' });
		state = reducer(state, pushNonDialog({ id: 'w-1', component: 'widget.A', props: {} }));
		state = reducer(state, pushNonDialog({ id: 'w-1', component: 'widget.A', props: { a: 1 } }));
		assert.deepEqual(state.ids, ['w-1']);
	});

	it('restores and un-minimizes an existing dialog when singletonKey matches', () => {
		let state = reducer(undefined, { type: '@@INIT' });
		state = reducer(
			state,
			pushDialog({
				id: 'ce-1',
				component: 'craftercms.components.CodeEditorDialog',
				singletonKey: 'CodeEditorDialog:/a.ftl',
				props: { path: '/a.ftl' }
			})
		);
		state = reducer(state, updateDialogState({ id: 'ce-1', props: { isMinimized: true, open: false } }));
		state = reducer(
			state,
			pushDialog({
				id: 'ce-2',
				component: 'craftercms.components.CodeEditorDialog',
				singletonKey: 'CodeEditorDialog:/a.ftl',
				props: { path: '/a.ftl' }
			})
		);
		assert.deepEqual(state.ids, ['ce-1']);
		assert.equal((state.byId['ce-1'].props as { isMinimized?: boolean }).isMinimized, false);
		assert.equal((state.byId['ce-1'].props as { open?: boolean }).open, true);
	});

	it('focuses the same code editor when a legacy push and a direct push open the same path', () => {
		const path = '/a.ftl';
		const legacy = (id: string) =>
			pushDialog({
				id,
				legacyKey: 'CODE_EDITOR_DIALOG',
				component: 'craftercms.components.CodeEditorDialog',
				props: { path }
			});
		const direct = (id: string) =>
			pushDialog({
				id,
				component: 'craftercms.components.CodeEditorDialog',
				singletonKey: `CodeEditorDialog:${path}`,
				props: { path }
			});

		let legacyThenDirect = reducer(undefined, { type: '@@INIT' });
		legacyThenDirect = reducer(legacyThenDirect, legacy('legacy-editor'));
		legacyThenDirect = reducer(
			legacyThenDirect,
			updateDialogState({ id: 'legacy-editor', props: { isMinimized: true } })
		);
		legacyThenDirect = reducer(legacyThenDirect, direct('direct-editor'));
		assert.deepEqual(legacyThenDirect.ids, ['legacy-editor']);
		assert.equal((legacyThenDirect.byId['legacy-editor'].props as { open?: boolean }).open, true);
		assert.equal((legacyThenDirect.byId['legacy-editor'].props as { isMinimized?: boolean }).isMinimized, false);

		let directThenLegacy = reducer(undefined, { type: '@@INIT' });
		directThenLegacy = reducer(directThenLegacy, direct('direct-editor'));
		directThenLegacy = reducer(
			directThenLegacy,
			updateDialogState({ id: 'direct-editor', props: { isMinimized: true } })
		);
		directThenLegacy = reducer(directThenLegacy, legacy('legacy-editor'));
		assert.deepEqual(directThenLegacy.ids, ['direct-editor']);
		assert.equal((directThenLegacy.byId['direct-editor'].props as { open?: boolean }).open, true);
		assert.equal((directThenLegacy.byId['direct-editor'].props as { isMinimized?: boolean }).isMinimized, false);
		assert.equal(directThenLegacy.byId['direct-editor'].legacyKey, 'CODE_EDITOR_DIALOG');
	});

	it('pushes another code editor for the same path while the existing one is fading out', () => {
		let state = reducer(undefined, { type: '@@INIT' });
		state = reducer(
			state,
			pushDialog({
				id: 'legacy-editor',
				legacyKey: 'CODE_EDITOR_DIALOG',
				component: 'craftercms.components.CodeEditorDialog',
				props: { path: '/a.ftl' }
			})
		);
		state = reducer(state, updateDialogState({ id: 'legacy-editor', props: { open: false } }));
		state = reducer(
			state,
			pushDialog({
				id: 'legacy-editor:again',
				legacyKey: 'CODE_EDITOR_DIALOG',
				component: 'craftercms.components.CodeEditorDialog',
				props: { path: '/a.ftl' }
			})
		);
		assert.deepEqual(state.ids, ['legacy-editor', 'legacy-editor:again']);
		assert.equal((state.byId['legacy-editor'].props as { open?: boolean }).open, false);
		assert.equal((state.byId['legacy-editor:again'].props as { open?: boolean }).open, true);
	});

	it('allows multiple instances when singletonKey is omitted or distinct', () => {
		let state = reducer(undefined, { type: '@@INIT' });
		state = reducer(
			state,
			pushDialog({
				id: 'ce-1',
				component: 'craftercms.components.CodeEditorDialog',
				singletonKey: 'CodeEditorDialog:/a.ftl',
				props: { path: '/a.ftl' }
			})
		);
		state = reducer(
			state,
			pushDialog({
				id: 'ce-2',
				component: 'craftercms.components.CodeEditorDialog',
				singletonKey: 'CodeEditorDialog:/b.ftl',
				props: { path: '/b.ftl' }
			})
		);
		state = reducer(state, pushDialog({ id: 'd-1', component: 'craftercms.components.HistoryDialog', props: {} }));
		state = reducer(state, pushDialog({ id: 'd-2', component: 'craftercms.components.HistoryDialog', props: {} }));
		assert.deepEqual(state.ids, ['ce-1', 'ce-2', 'd-1', 'd-2']);
		state = reducer(state, popDialog({ id: 'ce-1' }));
		assert.deepEqual(state.ids, ['ce-2', 'd-1', 'd-2']);
	});
});
