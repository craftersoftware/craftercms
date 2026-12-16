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
import { describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { deprecated } = await import('./deprecated.ts');

describe('deprecated', () => {
	const info = { since: '5.0', removedIn: '6.0', alternative: '`openContentForm` from `utils/dialogs`' };
	const base =
		'is deprecated since 5.0 and will be removed in 6.0. Use `openContentForm` from `utils/dialogs` instead.';

	// Each row is a sequence of calls and the messages that must come out; names are unique per row because the set of
	// warned names lives as long as the module, like the page session.
	const rows: { what: string; calls: [string, object][]; messages: string[] }[] = [
		{ what: 'the uniform message', calls: [['format-name', info]], messages: [`format-name ${base}`] },
		{
			what: 'the hint after the message',
			calls: [['hint-name', { ...info, hint: 'See the migration guide.' }]],
			messages: [`hint-name ${base} See the migration guide.`]
		},
		{
			what: 'one warning per name however often it is called',
			calls: Array.from({ length: 5 }, () => ['once-name', info] as [string, object]),
			messages: [`once-name ${base}`]
		},
		{
			what: 'a separate warning for each name',
			calls: [
				['first-name', info],
				['second-name', info],
				['first-name', info]
			],
			messages: [`first-name ${base}`, `second-name ${base}`]
		}
	];

	it('warns with console.warn: the uniform message and optional hint, once per name, each name apart', () => {
		for (const { what, calls, messages } of rows) {
			const warn = mock.method(console, 'warn', () => {});
			try {
				for (const [name, details] of calls) deprecated(name, details as Parameters<typeof deprecated>[1]);
				assert.deepEqual(
					warn.mock.calls.map((call) => call.arguments[0]),
					messages,
					what
				);
			} finally {
				warn.mock.restore();
			}
		}
	});
});
