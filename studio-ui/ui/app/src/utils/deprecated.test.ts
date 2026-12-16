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
 * Covers `deprecated()` (utils/deprecated.ts, craftersoftware/craftercms#9655; decided 15 Dec 2026): the one shared
 * deprecation notice for plugin-facing APIs scheduled for removal at 6.0. It checks that the notice
 * - has the uniform message, with the optional hint appended;
 * - is given once per name per page session, however often the deprecated API is used;
 * - is given separately for each name, so two deprecated APIs both get told;
 * - is a plain `console.warn` (the style of Studio's other plugin notices) and never throws.
 * Each test uses names of its own because the set of warned names lives as long as the module, like the page session.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { deprecated } = await import('./deprecated.ts');

describe('deprecated', () => {
	let warn: ReturnType<typeof mock.method>;
	beforeEach(() => {
		warn = mock.method(console, 'warn', () => {});
	});
	afterEach(() => mock.restoreAll());

	const info = { since: '5.0', removedIn: '6.0', alternative: '`openContentForm` from `utils/dialogs`' };

	it('writes the uniform message', () => {
		deprecated('format-name', info);
		assert.equal(warn.mock.callCount(), 1);
		assert.equal(
			warn.mock.calls[0].arguments[0],
			'format-name is deprecated since 5.0 and will be removed in 6.0. Use `openContentForm` from `utils/dialogs` instead.'
		);
	});

	it('appends the hint after the message', () => {
		deprecated('hint-name', { ...info, hint: 'See the migration guide.' });
		assert.equal(
			warn.mock.calls[0].arguments[0],
			'hint-name is deprecated since 5.0 and will be removed in 6.0. Use `openContentForm` from `utils/dialogs` instead. See the migration guide.'
		);
	});

	it('warns once per name, however often it is called', () => {
		for (let i = 0; i < 5; i++) deprecated('once-name', info);
		assert.equal(warn.mock.callCount(), 1);
	});

	it('warns separately for each name', () => {
		deprecated('first-name', info);
		deprecated('second-name', info);
		deprecated('first-name', info);
		assert.equal(warn.mock.callCount(), 2);
		assert.match(warn.mock.calls[0].arguments[0], /^first-name /);
		assert.match(warn.mock.calls[1].arguments[0], /^second-name /);
	});
});
