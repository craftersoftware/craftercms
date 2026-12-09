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
 * Options → Undo keeps the last change for a control with no Ctrl+Z.
 * A text input does not show it. A node-selector move uses the move's own reversal.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { Subject } from 'rxjs';

const { React, act, FormHost, createEntry, createItemsStore, baseItems, fieldFor, mountTree, settle, unmountAll } =
	await import('../lib/formItemTestHarness');
const { Provider: JotaiProvider, createStore } = await import('jotai');
const { createFieldAtoms } = await import('../lib/formUtils');
const { FormsEngineField } = await import('./FormsEngineField.tsx');
const { registerMoveUndo } = await import('../lib/fieldUndo');

afterEach(() => {
	unmountAll();
});

async function renderField(type: string, initial: unknown) {
	const id = 'choice_s';
	const field = fieldFor(id, type);
	const entry = createEntry([id]);
	entry.originalValues = { [id]: initial };
	entry.fieldUpdates$ = new Subject();
	const ref = { current: entry };
	const [valueAtom] = createFieldAtoms(field, initial, ref as never);
	entry.atoms.valueByFieldId[id] = valueAtom;
	const store = createStore();
	const host = await mountTree(
		createItemsStore(baseItems()),
		React.createElement(
			JotaiProvider,
			{ store },
			React.createElement(
				FormHost,
				{ entry },
				React.createElement(FormsEngineField, { field, htmlFor: `${id}-input`, isValid: true })
			)
		)
	);
	await settle();
	return { host, id, store, valueAtom, entry };
}

const menuItems = () =>
	Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).map((item) => item.textContent);
const openMenu = (host: HTMLElement, id: string) =>
	act(async () => {
		host.querySelector<HTMLButtonElement>(`[data-field-id="${id}"] button[aria-haspopup]`)!.click();
	});

describe('FormsEngineField Undo', () => {
	it('restores only the last change on a control that has no Ctrl+Z', async () => {
		const { host, id, store, valueAtom } = await renderField('dropdown', 'a');
		await act(async () => {
			store.set(valueAtom, 'b');
		});
		await act(async () => {
			store.set(valueAtom, 'c');
		});
		await openMenu(host, id);
		assert.ok(menuItems().includes('Undo'));
		const undo = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
			(item) => item.textContent === 'Undo'
		);
		await act(async () => {
			undo!.click();
		});
		assert.equal(store.get(valueAtom), 'b');
		await openMenu(host, id);
		assert.equal(menuItems().includes('Undo'), false);
	});

	it('does not offer Undo on a text input', async () => {
		const { host, id, store, valueAtom } = await renderField('input', 'a');
		await act(async () => {
			store.set(valueAtom, 'b');
		});
		await openMenu(host, id);
		assert.equal(menuItems().includes('Undo'), false);
		assert.ok(menuItems().includes('Reset changes'));
	});

	it('runs the node-selector move reversal instead of restoring the previous list', async () => {
		const { host, id, store, valueAtom, entry } = await renderField('node-selector', ['kept']);
		let ran = false;
		await act(async () => {
			registerMoveUndo([{ form: entry, fieldId: id }], () => {
				ran = true;
			});
			store.set(valueAtom, ['kept', 'moved']);
		});
		await openMenu(host, id);
		const undo = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
			(item) => item.textContent === 'Undo'
		);
		assert.ok(undo);
		await act(async () => {
			undo!.click();
		});
		assert.equal(ran, true);
		assert.deepEqual(store.get(valueAtom), ['kept', 'moved']);
	});
});
