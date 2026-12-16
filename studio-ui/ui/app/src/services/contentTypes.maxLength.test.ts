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

// craftersoftware/craftercms#9776: the legacy form-definition parser must map the `maxlength` property to
// `field.validations.maxLength` for every control type, not only the ones in its type switch. Before the fix,
// input-email/link/phone and plugin controls never got it, so Max Length was silently not enforced. These tests cover
// the three built-in controls the ticket reports (input-email, input-link, input-phone), one of them nested in a repeat
// group (the parser's recursive call), a plugin control type (including one with a non-JSON width property that
// must not be parsed), a control already covered (input, unchanged from #9333/#9390) and an unusable value (#9403:
// kept as-is and warned about once at parse time).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { parseLegacyFormDefinition } = await import('./contentTypes.ts');

function parseFields(type: string, value: string, extra: Record<string, unknown> = {}) {
	const parsed = parseLegacyFormDefinition({
		'content-type': '/page/article',
		title: 'Article',
		description: '',
		objectType: 'page',
		sections: {
			section: {
				title: 'Main',
				description: '',
				defaultOpen: 'true',
				fields: {
					field: {
						id: 'f',
						title: 'F',
						description: '',
						type,
						properties: { property: { name: 'maxlength', value, type: 'int' } },
						...extra
					}
				}
			}
		}
	} as never);
	return parsed.fields;
}

function parseField(type: string, value: string, extra: Record<string, unknown> = {}) {
	return parseFields(type, value, extra).f;
}

describe('maxlength mapping for every control type', () => {
	for (const type of ['input-email', 'input-link', 'input-phone']) {
		it(`maps maxlength on ${type}`, () => {
			const v = parseField(type, '10').validations.maxLength;
			assert.deepEqual(v, { id: 'maxLength', value: 10, level: 'required' });
		});
	}

	it('maps maxlength on an input-email nested in a repeat group', () => {
		// Repeat items are parsed by the recursive parseLegacyFormDefinitionFields call, which must normalize them too.
		const fields = parseFields('repeat', '', {
			id: 'r',
			properties: undefined,
			fields: {
				field: {
					id: 'f',
					title: 'F',
					description: '',
					type: 'input-email',
					properties: { property: { name: 'maxlength', value: '10', type: 'int' } }
				}
			}
		});
		assert.deepEqual(fields.r.fields.f.validations.maxLength, { id: 'maxLength', value: 10, level: 'required' });
	});

	it('maps maxlength on a plugin control type the type switch does not know', () => {
		const field = parseField('acme-url-slug', '25', { plugin: { type: 'control', name: 'acme-url-slug' } });
		assert.equal(field.validations.maxLength?.value, 25);
	});

	it('maps maxlength on a plugin control without parsing its other properties', () => {
		// Only the type-agnostic names reach getFieldValidations: it JSON.parses width/height, and a plugin's own
		// non-JSON width (e.g. "100px") must not make the whole form definition fail to parse.
		const field = parseField('acme-url-slug', '25', {
			plugin: { type: 'control', name: 'acme-url-slug' },
			properties: {
				property: [
					{ name: 'width', value: '100px', type: 'string' },
					{ name: 'maxlength', value: '25', type: 'int' }
				]
			}
		});
		assert.equal(field.validations.maxLength?.value, 25);
		assert.equal(field.validations.width, undefined);
	});

	it('maps maxlength on an already covered control the same way', () => {
		const v = parseField('input', '50').validations.maxLength;
		assert.deepEqual(v, { id: 'maxLength', value: 50, level: 'required' });
	});

	for (const type of ['input-phone', 'input']) {
		// 'input' is also handled by the type switch, so its maxlength is parsed twice; it must still warn only once.
		it(`keeps an unusable value on ${type} and warns once`, () => {
			const warnings: string[] = [];
			const original = console.warn;
			console.warn = (message?: unknown) => {
				warnings.push(String(message));
			};
			try {
				const field = parseField(type, 'abc');
				assert.equal(field.validations.maxLength?.value, 'abc');
			} finally {
				console.warn = original;
			}
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Unusable maxlength "abc"/);
		});
	}
});
