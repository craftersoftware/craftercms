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
 * Repeat items keep unknown children and prefixed attributes for save, but the
 * list title and summary only read the group's configured fields. Reorder uses
 * that same title and still carries the whole item.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import type { ContentTypeField } from '../../../models/ContentType';

const { XML_ATTRIBUTE_PREFIX } = await import('../lib/formConsts.ts');
const { getRepeatItemSummary, getRepeatItemTitle, repeatDisplayFields } = await import('./repeatItemDisplay.ts');

/** A field per id, in order. The label is the id in capitals, so a summary shows that it used the label. */
function fieldsOf(...definitions: Array<string | { id: string; type?: string; required?: boolean; name?: string }>) {
	const entries = definitions.map((definition) => {
		const { id, type = 'input', required, name } = typeof definition === 'string' ? { id: definition } : definition;
		const field = {
			id,
			name: name ?? id.toUpperCase(),
			type,
			validations: required ? { required: { value: true } } : {}
		};
		return [id, field as unknown as ContentTypeField] as const;
	});
	return repeatDisplayFields(Object.fromEntries(entries));
}

const attribute = `${XML_ATTRIBUTE_PREFIX}source`;
const keyValue = fieldsOf('key', 'value');

describe('repeatDisplayFields', () => {
	it('leaves out item attributes, nested repeats, display-only labels and generated ids', () => {
		const fields = fieldsOf(
			attribute,
			{ id: 'rows_o', type: 'repeat' },
			{ id: 'help_title', type: 'label' },
			{ id: 'id_s', type: 'uuid' },
			'text_s'
		);
		assert.deepEqual(
			fields.map((field) => field.id),
			['text_s']
		);
	});

	it('is empty when the group has no fields', () => {
		assert.deepEqual(repeatDisplayFields(undefined), []);
	});
});

describe('repeat item title', () => {
	it('ignores unknown children and item attributes stored first', () => {
		const item = { unicode: 'U+0041', [attribute]: 'legacy', key: 'alpha', value: 'Alpha' };
		assert.equal(getRepeatItemTitle(item, keyValue), 'alpha');
	});

	for (const id of ['title_t', 'name_s', 'label_s', 'heading_t', 'pageTitle_s']) {
		it(`prefers ${id} over key and earlier fields`, () => {
			const item = { other_s: 'other', key: 'alpha', [id]: 'The title' };
			assert.equal(getRepeatItemTitle(item, fieldsOf('other_s', 'key', id)), 'The title');
		});
	}

	it('prefers a required text field among the title-like ids', () => {
		const fields = fieldsOf(
			'label_s',
			{ id: 'name_i', type: 'numeric-input', required: true },
			{ id: 'title_t', required: true }
		);
		assert.equal(getRepeatItemTitle({ label_s: 'Label', name_i: 1, title_t: 'Title' }, fields), 'Title');
		assert.equal(getRepeatItemTitle({ label_s: 'Label', name_i: 1, title_t: '' }, fields), 'Label');
	});

	it('uses key before text fields, and does not take keywords or key_s for a key', () => {
		assert.equal(getRepeatItemTitle({ text_s: 'text', key: 'k' }, fieldsOf('text_s', 'key')), 'k');
		assert.equal(getRepeatItemTitle({ text_s: 'text', key_s: 'k' }, fieldsOf('text_s', 'key_s')), 'text');
		assert.equal(getRepeatItemTitle({ text_s: 'text', keywords_t: 'a, b' }, fieldsOf('text_s', 'keywords_t')), 'text');
	});

	it('uses the first _s or _t field, then any field', () => {
		const fields = fieldsOf({ id: 'count_i', type: 'numeric-input' }, 'network_s', 'bio_t');
		assert.equal(getRepeatItemTitle({ count_i: 5, network_s: 'facebook', bio_t: 'Bio' }, fields), 'facebook');
		assert.equal(getRepeatItemTitle({ count_i: 0, network_s: '', bio_t: ' ' }, fields), '0');
	});

	it('uses a node-selector child as the title when it is the only filled field', () => {
		const fields = fieldsOf('key', { id: 'items_o', type: 'node-selector' });
		const item = {
			key: '',
			items_o: [
				{ key: '/site/components/a.xml', value: 'Hero Banner' },
				{ key: '/site/components/b.xml', value: 'Promo' }
			]
		};
		assert.equal(getRepeatItemTitle(item, fields), 'Hero Banner +1');
	});

	it('is blank when no field has text, including an unset checkbox and an empty selector', () => {
		const fields = fieldsOf({ id: 'title_b', type: 'checkbox' }, { id: 'name_o', type: 'node-selector' }, 'key');
		assert.equal(getRepeatItemTitle({ unicode: 'U+0041', title_b: false, name_o: [], key: ' ' }, fields), '');
	});

	it('is one line, cut at 80 characters', () => {
		assert.equal(getRepeatItemTitle({ key: ' a\n b ' }, keyValue), 'a b');
		assert.equal(getRepeatItemTitle({ key: 'x'.repeat(80) }, keyValue), 'x'.repeat(80));
		assert.equal(getRepeatItemTitle({ key: 'x'.repeat(81) }, keyValue), `${'x'.repeat(79)}…`);
	});
});

describe('repeat item summary', () => {
	it('labels the value and does not repeat the title', () => {
		assert.equal(getRepeatItemSummary({ key: 'alpha', value: 'Alpha' }, keyValue), 'VALUE: Alpha');
		assert.equal(getRepeatItemSummary({ key: 'alpha' }, keyValue), '');
		assert.equal(getRepeatItemSummary({}, keyValue), '');
	});

	it('keeps another field that holds the same text as the title', () => {
		assert.equal(getRepeatItemSummary({ key: 'same', value: 'same' }, keyValue), 'VALUE: same');
	});

	it('uses the id when the field has no label', () => {
		assert.equal(getRepeatItemSummary({ key: 'a', url: '#' }, fieldsOf('key', { id: 'url', name: '' })), 'url: #');
	});

	it('puts value first and stops at three fields', () => {
		const fields = fieldsOf('key', 'a_s', 'b_s', 'c_s', 'value');
		const item = { key: 'k', a_s: 'a', b_s: 'b', c_s: 'c', value: 'v' };
		assert.equal(getRepeatItemSummary(item, fields), 'VALUE: v · A_S: a · B_S: b');
	});

	it('uses the first three _s and _t fields for the title and summary when nothing else matches', () => {
		const fields = fieldsOf('a_s', { id: 'count_i', type: 'numeric-input' }, 'b_t', 'c_s', 'd_s');
		const item = { a_s: 'a', count_i: 5, b_t: 'b', c_s: 'c', d_s: 'd' };
		assert.equal(getRepeatItemTitle(item, fields), 'a');
		assert.equal(getRepeatItemSummary(item, fields), 'B_T: b · C_S: c');
	});

	it('fills in with other fields when there are too few _s and _t fields', () => {
		const fields = fieldsOf({ id: 'count_i', type: 'numeric-input' }, 'a_s', 'b_t');
		assert.equal(getRepeatItemSummary({ count_i: 5, a_s: 'a', b_t: 'b' }, fields), 'B_T: b · COUNT_I: 5');
	});

	it('formats values by control type', () => {
		const fields = fieldsOf(
			'key',
			{ id: 'active_b', type: 'checkbox' },
			{ id: 'photo_s', type: 'image-picker' },
			{ id: 'related_o', type: 'node-selector' }
		);
		const item = {
			key: 'k',
			active_b: true,
			photo_s: '/static-assets/images/hero.png',
			related_o: [
				{ key: '/site/components/a.xml', value: 'First' },
				{ key: '/site/components/b.xml', value: 'Second' },
				{ key: '/site/components/c.xml', value: 'Third' }
			]
		};
		assert.equal(getRepeatItemSummary(item, fields), 'ACTIVE_B: Yes · PHOTO_S: hero.png · RELATED_O: First +2');
	});

	it('still lists a checkbox when the item has no title', () => {
		const fields = fieldsOf('key', { id: 'active_b', type: 'checkbox' });
		assert.equal(getRepeatItemTitle({ key: '', active_b: true }, fields), '');
		assert.equal(getRepeatItemSummary({ key: '', active_b: true }, fields), 'ACTIVE_B: Yes');
	});

	it('lists a set checkbox, including false, and skips a missing one', () => {
		const fields = fieldsOf({ id: 'active_b', type: 'checkbox' }, 'url_s', 'title_s');
		assert.equal(getRepeatItemSummary({ active_b: false, url_s: '', title_s: '' }, fields), 'ACTIVE_B: No');
		assert.equal(getRepeatItemSummary({ active_b: null, url_s: '#', title_s: 'Home' }, fields), 'URL_S: #');
		assert.equal(getRepeatItemSummary({ url_s: '#', title_s: 'Home' }, fields), 'URL_S: #');
	});

	it('cuts the total summary at 120 characters', () => {
		const item = { key: 'k', value: 'x'.repeat(120), other_s: 'after' };
		assert.equal(getRepeatItemSummary(item, fieldsOf('key', 'value', 'other_s')), `VALUE: ${'x'.repeat(112)}…`);
	});
});
