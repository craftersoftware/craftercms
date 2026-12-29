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
 * Save rejects a sibling pair such as toString / __toString. Those names land on one parsed content
 * key. Data source ids are stored as <id> text, so the same pair is allowed there.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../test/registerTsLoader.mjs';

const { createEmptyTypeStructure, findContentTypeParserRenamedTwin } = await import('./utils.ts');

function inputField(id: string) {
	return { id, name: id, type: 'input', fields: {}, properties: {}, validations: {} };
}

function repeatField(id: string, children: Record<string, ReturnType<typeof inputField>>) {
	return { id, name: id, type: 'repeat', fields: children, properties: {}, validations: {} };
}

describe('parser-renamed twin check on save', () => {
	it('rejects save when sibling fields are a parser-renamed pair', () => {
		const type = createEmptyTypeStructure({
			fields: {
				toString: inputField('toString'),
				__toString: inputField('__toString')
			}
		});
		assert.equal(findContentTypeParserRenamedTwin(type.fields), '__toString');
	});

	it('rejects save when a repeat group holds the pair', () => {
		const type = createEmptyTypeStructure({
			fields: {
				group_o: repeatField('group_o', {
					toString: inputField('toString'),
					__toString: inputField('__toString')
				})
			}
		});
		assert.equal(findContentTypeParserRenamedTwin(type.fields), '__toString');
	});

	it('allows the pair in different scopes, and allows a lone parser-renamed name', () => {
		const split = createEmptyTypeStructure({
			fields: {
				toString: inputField('toString'),
				group_o: repeatField('group_o', { __toString: inputField('__toString') })
			}
		});
		assert.equal(findContentTypeParserRenamedTwin(split.fields), undefined);
		const lone = createEmptyTypeStructure({
			fields: { toString: inputField('toString'), title_s: inputField('title_s') }
		});
		assert.equal(findContentTypeParserRenamedTwin(lone.fields), undefined);
	});

	it('does not treat data source ids as a parser-renamed pair', () => {
		const type = createEmptyTypeStructure({
			fields: { title_s: inputField('title_s') },
			dataSources: [
				{ id: 'toString', title: 'toString', type: 'components', interface: '', properties: {} },
				{ id: '__toString', title: '__toString', type: 'components', interface: '', properties: {} }
			]
		});
		assert.equal(findContentTypeParserRenamedTwin(type.fields), undefined);
	});
});
