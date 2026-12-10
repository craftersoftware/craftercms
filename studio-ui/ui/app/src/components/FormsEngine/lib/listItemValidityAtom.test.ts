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
 * Per-item validity is a cached fields array. A row is notified only when its own fields/messages change, not when
 * another item's status flips.
 */

import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { atom, createStore } = await import('jotai');
const { createFieldAtoms, createFormStackData, listItemValidityAtom } = await import('./formUtils.tsx');
const { carryReplacedItem, removeRepeatItem, repeatItemKeysFor, repeatOccurrenceKeys } =
	await import('./repeatItemKeys.ts');
import type { ContentTypeField } from '../../../models/ContentType';
import type { FieldValidityState, InvalidListItemField } from './validators.ts';

function validityAtoms(initial: FieldValidityState) {
	const base = atom(initial);
	const validationAtom = atom(async (get) => get(base));
	return { base, validationAtom };
}

const item = (key: string, message = 'required') => ({
	key,
	fields: [{ fieldId: 'title_s', fieldName: 'Title', messages: [message] }] as InvalidListItemField[]
});

const WAIT_TIMEOUT_MS = 2000;

/** Waits until the sync derived atom has failing fields (unwrap has settled on an invalid item). */
function waitUntilInvalid(store: ReturnType<typeof createStore>, itemAtom: ReturnType<typeof listItemValidityAtom>) {
	if (store.get(itemAtom).length > 0) return Promise.resolve();
	return new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			unsub();
			reject(
				new Error(
					`Timed out after ${WAIT_TIMEOUT_MS}ms waiting for item validity to become invalid (current length: ${store.get(itemAtom).length})`
				)
			);
		}, WAIT_TIMEOUT_MS);
		const unsub = store.sub(itemAtom, () => {
			if (store.get(itemAtom).length > 0) {
				clearTimeout(timer);
				unsub();
				resolve();
			}
		});
	});
}

describe('listItemValidityAtom', () => {
	it('caches per validation atom and item key', () => {
		const { validationAtom } = validityAtoms({ isValid: true, messages: [] });
		const aAtom = listItemValidityAtom(validationAtom, 'a');
		assert.equal(listItemValidityAtom(validationAtom, 'a'), aAtom);
		assert.notEqual(listItemValidityAtom(validationAtom, 'b'), aAtom);
		assert.equal(listItemValidityAtom(null, 'a'), listItemValidityAtom(undefined, 'b'));
	});

	it('keeps the previous fields array when only another item changes', async () => {
		const store = createStore();
		const { base, validationAtom } = validityAtoms({
			isValid: false,
			messages: [],
			invalidItems: [item('a'), item('b')]
		});
		const aAtom = listItemValidityAtom(validationAtom, 'a');
		const bAtom = listItemValidityAtom(validationAtom, 'b');
		await store.get(validationAtom);
		await waitUntilInvalid(store, aAtom);
		const firstA = store.get(aAtom);
		assert.deepEqual(firstA, item('a').fields);

		const bUpdated = new Promise<void>((resolve) => {
			const unsub = store.sub(bAtom, () => {
				if (JSON.stringify(store.get(bAtom)) === JSON.stringify(item('b', 'fixed').fields)) {
					unsub();
					resolve();
				}
			});
		});
		store.set(base, { isValid: false, messages: [], invalidItems: [item('a'), item('b', 'fixed')] });
		await store.get(validationAtom);
		await bUpdated;
		assert.equal(store.get(aAtom), firstA);
		assert.deepEqual(store.get(bAtom), item('b', 'fixed').fields);
	});

	it('does not notify a row that stays invalid when another item becomes invalid', async () => {
		const store = createStore();
		const { base, validationAtom } = validityAtoms({
			isValid: false,
			messages: [],
			invalidItems: [item('a')]
		});
		const aAtom = listItemValidityAtom(validationAtom, 'a');
		const bAtom = listItemValidityAtom(validationAtom, 'b');
		await store.get(validationAtom);
		await waitUntilInvalid(store, aAtom);
		const heard = { a: 0, b: 0 };
		store.sub(aAtom, () => {
			heard.a += 1;
		});
		store.sub(bAtom, () => {
			heard.b += 1;
		});

		store.set(base, { isValid: false, messages: [], invalidItems: [item('a'), item('b')] });
		await store.get(validationAtom);
		await waitUntilInvalid(store, bAtom);
		assert.equal(heard.a, 0);
		assert.equal(heard.b, 1);
		assert.deepEqual(store.get(aAtom), item('a').fields);
	});

	it('notifies only the row whose fields flip', async () => {
		const store = createStore();
		const { base, validationAtom } = validityAtoms({ isValid: true, messages: [] });
		const aAtom = listItemValidityAtom(validationAtom, 'a');
		const bAtom = listItemValidityAtom(validationAtom, 'b');
		await store.get(validationAtom);
		assert.deepEqual(store.get(aAtom), []);
		assert.deepEqual(store.get(bAtom), []);
		const heard = { a: 0, b: 0 };
		store.sub(aAtom, () => {
			heard.a += 1;
		});
		store.sub(bAtom, () => {
			heard.b += 1;
		});

		store.set(base, {
			isValid: false,
			messages: ['One or more items are invalid.'],
			invalidItems: [item('a')]
		});
		await store.get(validationAtom);
		await waitUntilInvalid(store, aAtom);
		assert.equal(heard.a, 1);
		assert.equal(heard.b, 0);
		assert.deepEqual(store.get(bAtom), []);
	});

	it('notifies only the row that transitions from invalid back to valid', async () => {
		const store = createStore();
		const { base, validationAtom } = validityAtoms({
			isValid: false,
			messages: ['One or more items are invalid.'],
			invalidItems: [item('a'), item('b')]
		});
		const aAtom = listItemValidityAtom(validationAtom, 'a');
		const bAtom = listItemValidityAtom(validationAtom, 'b');
		await store.get(validationAtom);
		await waitUntilInvalid(store, aAtom);
		await waitUntilInvalid(store, bAtom);

		const heard = { a: 0, b: 0 };
		const aValid = new Promise<void>((resolve) => {
			store.sub(aAtom, () => {
				heard.a += 1;
				if (store.get(aAtom).length === 0) resolve();
			});
		});
		store.sub(bAtom, () => {
			heard.b += 1;
		});

		store.set(base, {
			isValid: false,
			messages: ['One or more items are invalid.'],
			invalidItems: [item('b')]
		});
		await store.get(validationAtom);
		await aValid;
		assert.equal(heard.a, 1);
		assert.equal(heard.b, 0);
		assert.deepEqual(store.get(aAtom), []);
		assert.deepEqual(store.get(bAtom), item('b').fields);
	});
});

describe('createFieldAtoms + Repeat rowKeys wiring', () => {
	const repeatField = {
		id: 'features_o',
		name: 'Features',
		type: 'repeat',
		validations: {},
		fields: {
			title_s: {
				id: 'title_s',
				name: 'Title',
				type: 'input',
				validations: { required: { id: 'required', value: true, level: 'required' } }
			}
		}
	} as unknown as ContentTypeField;

	function waitUntilValid(store: ReturnType<typeof createStore>, itemAtom: ReturnType<typeof listItemValidityAtom>) {
		if (store.get(itemAtom).length === 0) return Promise.resolve();
		return new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				unsub();
				reject(
					new Error(
						`Timed out after ${WAIT_TIMEOUT_MS}ms waiting for item validity to become valid (current length: ${store.get(itemAtom).length})`
					)
				);
			}, WAIT_TIMEOUT_MS);
			const unsub = store.sub(itemAtom, () => {
				if (store.get(itemAtom).length === 0) {
					clearTimeout(timer);
					unsub();
					resolve();
				}
			});
		});
	}

	it('keeps rowKeys aligned with invalidItems across reorder, delete, and item-form edit', async () => {
		const store = createStore();
		const good = { title_s: 'Good' };
		const bad = { title_s: '' };
		const extra = { title_s: 'Extra' };
		const initial = [good, bad, extra];
		const formContextRef = { current: createFormStackData({ originalValues: { features_o: initial } }) };
		const [valueAtom, validationAtom] = createFieldAtoms(repeatField, initial, formContextRef as never);
		const itemKeys = repeatItemKeysFor<Record<string, unknown>>(valueAtom);

		const initialKeys = repeatOccurrenceKeys([good, bad, extra], itemKeys);
		const [goodKey, badKey, extraKey] = initialKeys;
		const goodAtom = listItemValidityAtom(validationAtom, goodKey);
		const badAtom = listItemValidityAtom(validationAtom, badKey);
		const extraAtom = listItemValidityAtom(validationAtom, extraKey);

		await store.get(validationAtom);
		await waitUntilInvalid(store, badAtom);
		assert.equal(store.get(goodAtom).length, 0);
		assert.equal(store.get(badAtom).length, 1);
		assert.equal(store.get(extraAtom).length, 0);

		// Reorder: move bad item to index 0. Its rowKey stays badKey and validity follows it.
		const reordered = [bad, extra, good];
		store.set(valueAtom, reordered);
		const afterReorderValidity = await store.get(validationAtom);
		assert.deepEqual(
			afterReorderValidity.invalidItems?.map((i) => i.key),
			[badKey]
		);
		assert.deepEqual(repeatOccurrenceKeys(reordered, itemKeys), [badKey, extraKey, goodKey]);
		assert.equal(store.get(badAtom).length, 1);
		assert.equal(store.get(goodAtom).length, 0);
		assert.equal(store.get(extraAtom).length, 0);

		// Delete: remove extra (index 1). Remaining rows keep their keys and validity.
		const afterDelete = removeRepeatItem(reordered, 1);
		store.set(valueAtom, afterDelete);
		const afterDeleteValidity = await store.get(validationAtom);
		assert.deepEqual(
			afterDeleteValidity.invalidItems?.map((i) => i.key),
			[badKey]
		);
		assert.deepEqual(repeatOccurrenceKeys(afterDelete, itemKeys), [badKey, goodKey]);
		assert.equal(store.get(badAtom).length, 1);
		assert.equal(store.get(goodAtom).length, 0);

		// Item-form edit: replace bad with a fixed copy using carryReplacedItem; badKey becomes valid.
		const fixed = { title_s: 'Fixed' };
		const afterEdit = [fixed, ...afterDelete.slice(1)];
		carryReplacedItem(itemKeys, afterDelete, afterEdit, 0);
		store.set(valueAtom, afterEdit);
		const afterEditValidity = await store.get(validationAtom);
		assert.equal(afterEditValidity.invalidItems?.length ?? 0, 0);
		await waitUntilValid(store, badAtom);
		assert.deepEqual(repeatOccurrenceKeys(afterEdit, itemKeys), [badKey, goodKey]);
		assert.equal(store.get(badAtom).length, 0);
		assert.equal(store.get(goodAtom).length, 0);
	});
});
