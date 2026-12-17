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

// The guest only starts in-place editing when validations.readOnly is off, so the legacy form-definition parser must map
// the `readonly` property to `field.validations.readOnly` for the input-email/link/phone controls like it does for input.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { parseLegacyFormDefinition } = await import('./contentTypes.ts');

function parseField(type: string, extra: Record<string, unknown> = {}) {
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
					field: { id: 'f', title: 'F', description: '', type, ...extra }
				}
			}
		}
	} as never);
	return parsed.fields.f;
}

describe('readonly mapping for input-email/link/phone', () => {
	for (const type of ['input', 'input-email', 'input-link', 'input-phone']) {
		it(`maps readonly on ${type}`, () => {
			const field = parseField(type, {
				properties: { property: { name: 'readonly', value: 'true', type: 'boolean' } }
			});
			assert.deepEqual(field.validations.readOnly, { id: 'readOnly', value: true, level: 'required' });
		});
	}
});
