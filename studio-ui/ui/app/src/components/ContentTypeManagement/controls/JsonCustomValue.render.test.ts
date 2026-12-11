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

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { createRequire } from 'node:module';
import { atom } from 'jotai';

const { React, act, FormHost, baseItems, createEntry, createItemsStore, fieldFor, mountTree, unmountAll } =
	await import('../../FormsEngine/lib/formItemTestHarness');
const { default: JsonCustomValue } = await import('./JsonCustomValue');

// The real bundled Ace build. AceEditor looks for `window.ace` and calls `require(deps, callback)` on it.
const require = createRequire(import.meta.url);
const ace = require('ace-builds/src-noconflict/ace.js');

const originalAce = (window as unknown as { ace?: unknown }).ace;

/** Points AceEditor at the real Ace and returns a getter for the editor instance it created. */
function useRealAce() {
	let current: AceAjax.Editor | null = null;
	(window as unknown as { ace?: unknown }).ace = {
		require: (_deps: string[], callback: (loaded: unknown) => void) =>
			callback({
				...ace,
				edit: (element: HTMLElement, options?: unknown) => (current = ace.edit(element, options))
			})
	};
	return () => {
		assert.ok(current, 'Ace editor should have initialized');
		return current;
	};
}

afterEach(async () => {
	await unmountAll();
	mock.restoreAll();
	if (originalAce === undefined) {
		delete (window as unknown as { ace?: unknown }).ace;
	} else {
		(window as unknown as { ace?: unknown }).ace = originalAce;
	}
});

describe('JsonCustomValue', () => {
	it('places aria-invalid on Ace’s text input (not the group wrapper) and updates it with validity', async () => {
		const getEditor = useRealAce();
		const store = createItemsStore({ ...baseItems() });
		const entry = createEntry(['defaultValue']);
		entry.atoms.validationByFieldId.defaultValue = atom({ isValid: false, messages: ['Invalid JSON'] }) as never;

		const host = await mountTree(
			store,
			React.createElement(
				FormHost,
				{ entry },
				React.createElement(JsonCustomValue as never, {
					field: fieldFor('defaultValue', 'json-custom-value'),
					value: '{bad',
					setValue: () => undefined,
					readonly: false,
					autoFocus: false,
					inputId: 'json-input',
					labelId: 'json-label'
				})
			)
		);

		const group = host.querySelector('[role="group"]');
		assert.ok(group);
		assert.equal(group.getAttribute('aria-invalid'), null);
		assert.equal(getEditor().textInput.getElement().getAttribute('aria-invalid'), 'true');
		assert.equal(getEditor().renderer.scroller.getAttribute('aria-labelledby'), 'json-label');
		const describedByTokens = (getEditor().renderer.scroller.getAttribute('aria-describedby') ?? '').split(/\s+/);
		assert.ok(describedByTokens.some((id) => id.startsWith('craftercms-code-editor-hint')));
		assert.ok(describedByTokens.includes('json-label-error'));

		await unmountAll();
		const validEntry = createEntry(['defaultValue']);
		await mountTree(
			store,
			React.createElement(
				FormHost,
				{ entry: validEntry },
				React.createElement(JsonCustomValue as never, {
					field: fieldFor('defaultValue', 'json-custom-value'),
					value: '[]',
					setValue: () => undefined,
					readonly: false,
					autoFocus: false,
					inputId: 'json-input',
					labelId: 'json-label'
				})
			)
		);
		assert.equal(getEditor().textInput.getElement().getAttribute('aria-invalid'), null);
	});

	it('opens read-only in Ace and hides the cursor when read-only', async () => {
		const getEditor = useRealAce();
		const store = createItemsStore({ ...baseItems() });
		const entry = createEntry(['defaultValue']);

		await mountTree(
			store,
			React.createElement(
				FormHost,
				{ entry },
				React.createElement(JsonCustomValue as never, {
					field: fieldFor('defaultValue', 'json-custom-value'),
					value: '[]',
					setValue: () => undefined,
					readonly: true,
					autoFocus: false,
					inputId: 'json-input',
					labelId: 'json-label'
				})
			)
		);

		assert.equal(getEditor().getReadOnly(), true);
		assert.equal(getEditor().renderer.$cursorLayer.element.style.display, 'none');
	});

	it('does not reset Ace when the user types, but replaces the text on an external value change (e.g. form reset)', async () => {
		const getEditor = useRealAce();
		const store = createItemsStore({ ...baseItems() });
		const entry = createEntry(['defaultValue']);
		let setExternalValue!: (next: string) => void;
		const emitted: string[] = [];

		function Harness() {
			const [value, setValue] = React.useState('[{"a":1}]');
			React.useEffect(() => {
				setExternalValue = setValue;
			}, []);
			return React.createElement(JsonCustomValue as never, {
				field: fieldFor('defaultValue', 'json-custom-value'),
				value,
				setValue: (next: string) => {
					emitted.push(next);
					setValue(next);
				},
				readonly: false,
				autoFocus: false,
				inputId: 'json-input',
				labelId: 'json-label'
			});
		}

		await mountTree(store, React.createElement(FormHost, { entry }, React.createElement(Harness)));
		const editor = getEditor();
		assert.equal(editor.getValue(), '[{"a":1}]');
		const setValue = mock.method(editor, 'setValue');

		// Typing in Ace emits the new value. It echoes back as the `value` prop, and Ace must not be reset.
		await act(async () => {
			editor.navigateFileEnd();
			editor.navigateLeft();
			editor.insert('{"b":2}');
		});
		assert.equal(editor.getValue(), '[{"a":1}{"b":2}]');
		assert.deepEqual(emitted, ['[{"a":1}{"b":2}]']);
		assert.equal(setValue.mock.callCount(), 0);

		// An external change (such as a form reset) replaces the editor text.
		await act(async () => setExternalValue('[]'));
		assert.equal(setValue.mock.callCount(), 1);
		assert.equal(editor.getValue(), '[]');
	});
});
