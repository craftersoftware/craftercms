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

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { violatesPattern } from './inlinePattern.ts';

describe('violatesPattern', () => {
	const phone = '^\\+?[\\s\\-()]*([0-9][\\s\\-()]*){7,15}$';
	it('accepts values that match', () => {
		assert.equal(violatesPattern('+1 (555) 0100', phone), false);
	});
	it('rejects values that do not match', () => {
		assert.equal(violatesPattern('call me', phone), true);
		assert.equal(violatesPattern('-------', phone), true);
	});
	it('matches unanchored, like the form validation', () => {
		assert.equal(violatesPattern('a@b.co', '@'), false);
	});
	it('never flags an empty value', () => {
		assert.equal(violatesPattern('', phone), false);
		assert.equal(violatesPattern('   ', phone), false);
	});
	it('does nothing without a pattern', () => {
		assert.equal(violatesPattern('anything', ''), false);
		assert.equal(violatesPattern('anything', undefined), false);
	});
	it('ignores a pattern that is not a valid regular expression', () => {
		assert.equal(violatesPattern('anything', '([unclosed'), false);
	});
});
