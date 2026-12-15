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
 * The `json-custom-value` control holds the JSON default of a node selector or a repeat group. An empty value
 * means there is no default, so it is valid. Anything else must parse as JSON.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import { messageSource } from '../../../../test/messageSource.mjs';
import type { ContentTypeField } from '../../../models/ContentType';
import type { FieldValidityMessage } from './validators.ts';

const { jsonCustomValueValidator, validateFieldValue } = await import('./validators.ts');

const meta = { siteId: 'editorial', itemMeta: { path: '/site/website/index.xml' } };
const jsonField = {
	id: 'defaultValue',
	name: 'Default Value',
	type: 'json-custom-value',
	validations: {}
} as ContentTypeField;

function messageText(message: FieldValidityMessage): string | undefined {
	const descriptor = Array.isArray(message) ? message[0] : message;
	return typeof descriptor === 'string' ? descriptor : messageSource(descriptor.defaultMessage);
}

const emptyValues = [undefined, null, '', ' ', '  \n\t  '];
const validValues = [
	'[]',
	'{"item":[]}',
	'[{"key":"/site/components/a.xml","value":"A","include":"/site/components/a.xml"}]',
	'{"item":[{"title_s":"A","children_o":[{"name_s":"x"}]}]}',
	' [{}] '
];
const wrongShapeValues = [
	'{}',
	'{"title_s":"a"}',
	'{"item":{}}',
	'{"item":{"name_s":"x"}}',
	'[null]',
	'[[]]',
	'["a"]',
	' [1, 2] ',
	'5',
	'null',
	'true',
	'"text"'
];
const invalidValues = ['[{oops', '{"item":', 'not json', "{'key': 'single quotes'}", '[1, 2,]'];

describe('jsonCustomValueValidator', () => {
	it('is valid for an empty value (no default)', () => {
		for (const value of emptyValues) {
			assert.deepEqual(jsonCustomValueValidator(value as string), { valid: true }, JSON.stringify(value));
		}
	});

	it('is valid for an array of item objects or an { item: [...] } envelope', () => {
		for (const value of validValues) {
			assert.deepEqual(jsonCustomValueValidator(value), { valid: true }, value);
		}
	});

	it('is invalid for well-formed JSON that is not an item list', () => {
		for (const value of wrongShapeValues) {
			const result = jsonCustomValueValidator(value);
			assert.equal(result.valid, false, value);
			assert.deepEqual(
				result.messages?.map(messageText),
				['The value must be a JSON array of objects, one per item.'],
				value
			);
		}
	});

	it('is invalid for malformed JSON and explains why', () => {
		for (const value of invalidValues) {
			const result = jsonCustomValueValidator(value);
			assert.equal(result.valid, false, value);
			assert.equal(result.messages?.length, 1, value);
			const [descriptor, values] = result.messages[0] as [{ defaultMessage: unknown }, { error: string }];
			assert.equal(messageSource(descriptor.defaultMessage), 'The value is not valid JSON: {error}');
			assert.equal(typeof values.error, 'string');
			assert.notEqual(values.error, '');
		}
	});
});

describe('validateFieldValue for json-custom-value', () => {
	it('runs the JSON validator for the control', async () => {
		for (const value of emptyValues) {
			assert.equal((await validateFieldValue(jsonField, value as string, meta)).isValid, true, JSON.stringify(value));
		}
		for (const value of validValues) {
			assert.equal((await validateFieldValue(jsonField, value, meta)).isValid, true, value);
		}
		for (const value of wrongShapeValues) {
			const result = await validateFieldValue(jsonField, value, meta);
			assert.equal(result.isValid, false, value);
			assert.deepEqual(
				result.messages.map(messageText),
				['The value must be a JSON array of objects, one per item.'],
				value
			);
		}
		for (const value of invalidValues) {
			const result = await validateFieldValue(jsonField, value, meta);
			assert.equal(result.isValid, false, value);
			assert.deepEqual(result.messages.map(messageText), ['The value is not valid JSON: {error}'], value);
		}
	});
});
