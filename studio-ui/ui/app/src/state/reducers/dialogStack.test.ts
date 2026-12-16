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

import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { default: reducer } = await import('./dialogStack.ts');
const { popDialog, pushDialog, pushNonDialog, updateDialogState, updateNonDialogState } =
	await import('../actions/dialogStack.ts');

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
