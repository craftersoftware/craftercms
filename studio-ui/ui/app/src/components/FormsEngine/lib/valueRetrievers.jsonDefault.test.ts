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
 * Node selectors and repeat groups can have a JSON default value. When the stored value is missing,
 * `retrieveFieldValue` hands the default string to the retriever, which parses it into the item list.
 * A stored value (`{ item: [...] }`, or `''` for an empty collection) always wins over the default.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import type { ContentTypeField } from '../../../models/ContentType';
import type ContentType from '../../../models/ContentType';
import type LookupTable from '../../../models/LookupTable';

const { createParsedValueForField, itemListWithJsonDefaultExtractor, retrieveFieldValue } =
	await import('./valueRetrievers.ts');

const noContentTypes = {} as LookupTable<ContentType>;

function field(id: string, type: string, extra: Partial<ContentTypeField> = {}): ContentTypeField {
	return { id, name: id, type, validations: {}, ...extra } as ContentTypeField;
}

const items = [
	{ key: '/site/components/a.xml', value: 'A', include: '/site/components/a.xml' },
	{ key: '/site/components/b.xml', value: 'B', include: '/site/components/b.xml' }
];

afterEach(() => mock.restoreAll());

for (const type of ['node-selector', 'repeat'] as const) {
	describe(`${type} JSON default value`, () => {
		const withDefault = (defaultValue: unknown) =>
			field('items_o', type, { defaultValue } as Partial<ContentTypeField>);

		it('uses a JSON array as the value when nothing is stored', () => {
			assert.deepEqual(retrieveFieldValue(withDefault(JSON.stringify(items)), undefined), items);
		});

		it('uses the { item: [...] } wrapper as the value when nothing is stored', () => {
			assert.deepEqual(retrieveFieldValue(withDefault(JSON.stringify({ item: items })), undefined), items);
		});

		it('gives an empty list for an empty or whitespace-only default', () => {
			for (const defaultValue of ['', ' ', '   \n\t ']) {
				assert.deepEqual(retrieveFieldValue(withDefault(defaultValue), undefined), []);
			}
			assert.deepEqual(retrieveFieldValue(withDefault(undefined), undefined), []);
		});

		it('gives an empty list and logs an error for invalid JSON', () => {
			const error = mock.method(console, 'error', () => undefined);
			for (const defaultValue of ['[{oops', '{"item":', 'not json']) {
				assert.deepEqual(retrieveFieldValue(withDefault(defaultValue), undefined), []);
			}
			assert.equal(error.mock.callCount(), 3);
			assert.match(String(error.mock.calls[0].arguments[0]), new RegExp(`${type} field "items_o"`));
		});

		it('gives an empty list for JSON that is not a list', () => {
			for (const defaultValue of ['null', '42', '"text"', 'true', '{"a":1}']) {
				assert.deepEqual(retrieveFieldValue(withDefault(defaultValue), undefined), []);
			}
		});

		it('gives an empty list and logs an error when "item" is not an array', () => {
			const error = mock.method(console, 'error', () => undefined);
			for (const defaultValue of ['{"item":{}}', '{"item":{"name_s":"x"}}', '{"item":"x"}', '{"item":1}']) {
				assert.deepEqual(retrieveFieldValue(withDefault(defaultValue), undefined), []);
			}
			assert.equal(error.mock.callCount(), 4);
			assert.match(String(error.mock.calls[0].arguments[1]), /"item" array/);
		});

		it('drops entries that are not objects, such as null', () => {
			assert.deepEqual(
				retrieveFieldValue(withDefault(JSON.stringify([null, items[0], 'a', 1, [], [items[0]], items[1]])), undefined),
				items
			);
			assert.deepEqual(retrieveFieldValue(withDefault('[null]'), undefined), []);
			assert.deepEqual(retrieveFieldValue(withDefault('[[]]'), undefined), []);
		});

		it('keeps the stored { item: [...] } over the default', () => {
			const stored = { item: [{ key: '/site/components/stored.xml', value: 'Stored' }] };
			assert.deepEqual(retrieveFieldValue(withDefault(JSON.stringify(items)), stored), stored.item);
		});

		it('keeps a stored empty collection (empty string) over the default', () => {
			assert.deepEqual(retrieveFieldValue(withDefault(JSON.stringify(items)), ''), []);
		});

		it('keeps a stored array over the default', () => {
			const stored = [{ key: '/site/components/stored.xml', value: 'Stored' }];
			assert.deepEqual(retrieveFieldValue(withDefault(JSON.stringify(items)), stored), stored);
		});
	});
}

describe('itemListWithJsonDefaultExtractor', () => {
	it('parses a JSON string and ignores anything that is not a string', () => {
		assert.deepEqual(itemListWithJsonDefaultExtractor(JSON.stringify(items)), items);
		assert.deepEqual(itemListWithJsonDefaultExtractor(items), items);
		assert.deepEqual(itemListWithJsonDefaultExtractor({ item: items }), items);
		assert.deepEqual(itemListWithJsonDefaultExtractor(undefined), []);
		assert.deepEqual(itemListWithJsonDefaultExtractor(null), []);
	});

	it('works without a context when the JSON is invalid', () => {
		mock.method(console, 'error', () => undefined);
		assert.deepEqual(itemListWithJsonDefaultExtractor('[{oops'), []);
	});
});

describe('repeat JSON default value with a nested repeat', () => {
	const nestedRepeat = (extra: Partial<ContentTypeField> = {}) =>
		field('children_o', 'repeat', {
			fields: { name_s: field('name_s', 'input') },
			...extra
		} as Partial<ContentTypeField>);
	const parentRepeat = (defaultValue: unknown, child = nestedRepeat()) =>
		field('groups_o', 'repeat', {
			defaultValue,
			fields: { title_s: field('title_s', 'input'), children_o: child }
		} as Partial<ContentTypeField>);

	it('parses the nested repeat of each item, given as a list or as the { item: [...] } wrapper', () => {
		const parent = parentRepeat(
			JSON.stringify([
				{ title_s: 'A', children_o: { item: [{ name_s: 'x' }] } },
				{ title_s: 'B', children_o: [{ name_s: 'y' }, { name_s: 'z' }] },
				{ title_s: 'C' }
			])
		);
		assert.deepEqual(createParsedValueForField(undefined, parent, noContentTypes), [
			{ title_s: 'A', children_o: [{ name_s: 'x' }] },
			{ title_s: 'B', children_o: [{ name_s: 'y' }, { name_s: 'z' }] },
			{ title_s: 'C', children_o: [] }
		]);
	});

	it('uses the default of the nested repeat for an item that has no value for it', () => {
		const parent = parentRepeat(
			JSON.stringify([{ title_s: 'A', children_o: [{ name_s: 'given' }] }, { title_s: 'B' }]),
			nestedRepeat({ defaultValue: JSON.stringify([{ name_s: 'fallback' }]) })
		);
		assert.deepEqual(createParsedValueForField(undefined, parent, noContentTypes), [
			{ title_s: 'A', children_o: [{ name_s: 'given' }] },
			{ title_s: 'B', children_o: [{ name_s: 'fallback' }] }
		]);
	});

	it('gives an empty list for the nested repeat when its own default is invalid JSON', () => {
		const error = mock.method(console, 'error', () => undefined);
		const parent = parentRepeat(
			JSON.stringify([{ title_s: 'A' }]),
			nestedRepeat({ defaultValue: '[{oops' } as Partial<ContentTypeField>)
		);
		assert.deepEqual(createParsedValueForField(undefined, parent, noContentTypes), [{ title_s: 'A', children_o: [] }]);
		assert.equal(error.mock.callCount(), 1);
	});

	it('does not throw when the default has a null entry', () => {
		const parent = parentRepeat(JSON.stringify([null, { title_s: 'A' }]));
		assert.deepEqual(createParsedValueForField(undefined, parent, noContentTypes), [{ title_s: 'A', children_o: [] }]);
	});

	it('keeps the stored items, and their nested repeat, over the parent default', () => {
		const parent = parentRepeat(JSON.stringify([{ title_s: 'Default', children_o: [{ name_s: 'default' }] }]));
		const stored = {
			item: [
				{ title_s: 'Stored', children_o: { item: [{ name_s: 'one' }, { name_s: 'two' }] } },
				{ title_s: 'Stored without children', children_o: '' }
			]
		};
		assert.deepEqual(createParsedValueForField(stored, parent, noContentTypes), [
			{ title_s: 'Stored', children_o: [{ name_s: 'one' }, { name_s: 'two' }] },
			{ title_s: 'Stored without children', children_o: [] }
		]);
		assert.deepEqual(createParsedValueForField('', parent, noContentTypes), []);
	});
});
