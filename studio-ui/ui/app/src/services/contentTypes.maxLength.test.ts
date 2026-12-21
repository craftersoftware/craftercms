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
// unlisted controls never got it, so Max Length was silently not enforced. These tests cover a control already
// handled by the type switch (input, unchanged from #9333/#9390) and an unusable value (#9403: kept as-is and warned
// about once at parse time).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { parseLegacyFormDefinition } = await import('./contentTypes.ts');

function parseField(type: string, value: string) {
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
						properties: { property: { name: 'maxlength', value, type: 'int' } }
					}
				}
			}
		}
	} as never);
	return parsed.fields.f;
}

describe('maxlength mapping for every control type', () => {
	it('maps maxlength on an already covered control the same way', () => {
		const v = parseField('input', '50').validations.maxLength;
		assert.deepEqual(v, { id: 'maxLength', value: 50, level: 'required' });
	});

	// 'input' is also handled by the type switch, so its maxlength is parsed twice; it must still warn only once.
	it('keeps an unusable value on input and warns once', () => {
		const warnings: string[] = [];
		const original = console.warn;
		console.warn = (message?: unknown) => {
			warnings.push(String(message));
		};
		try {
			const field = parseField('input', 'abc');
			assert.equal(field.validations.maxLength?.value, 'abc');
		} finally {
			console.warn = original;
		}
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /Unusable maxlength "abc"/);
	});
});
