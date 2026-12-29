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
import { JSDOM } from 'jsdom';
import '../../../../test/registerTsLoader.mjs';
import type { ContentTypeField } from '../../../models/ContentType';

// node --test has no DOMParser. rteValueFormatter parses HTML via DOMParser.
globalThis.DOMParser = new JSDOM('').window.DOMParser;

const { createIntl } = await import('react-intl');
const { fieldValueFormatterLookup, formatFieldValue } = await import('./fieldValueFormatters.ts');

const intl = createIntl({ locale: 'en-US', messages: {}, onError: () => undefined });

function field(id: string, type: string, properties?: Record<string, { value: unknown }>): ContentTypeField {
	return { id, name: id, type, validations: {}, properties } as unknown as ContentTypeField;
}

describe('fieldValueFormatters', () => {
	it('formats text-like controls and collapses whitespace', () => {
		assert.equal(formatFieldValue(field('a', 'input'), { a: '  hello\n  world  ' }, intl), 'hello world');
		assert.equal(formatFieldValue(field('a', 'textarea'), { a: 'line 1\tline 2' }, intl), 'line 1 line 2');
		assert.equal(formatFieldValue(field('a', 'dropdown'), { a: 'opt-1' }, intl), 'opt-1');
		assert.equal(formatFieldValue(field('a', 'input'), { a: '   ' }, intl), '');
	});

	it('formats numeric-input without digit grouping and omits non-finite values', () => {
		assert.equal(formatFieldValue(field('y', 'numeric-input'), { y: 2026 }, intl), '2026');
		assert.equal(formatFieldValue(field('z', 'numeric-input'), { z: 0 }, intl), '0');
		assert.equal(formatFieldValue(field('n', 'numeric-input'), { n: Number.NaN }, intl), '');
		assert.equal(formatFieldValue(field('n', 'numeric-input'), { n: null }, intl), '');
	});

	it('strips HTML from rte values using DOMParser', () => {
		const html = '<p>Hello <strong>world</strong></p><p>Second &amp; line</p>';
		assert.equal(formatFieldValue(field('body', 'rte'), { body: html }, intl), 'Hello world Second & line');
		assert.equal(formatFieldValue(field('body', 'rte'), { body: '<p>   </p>' }, intl), '');
	});

	it('separates rte blocks and <br> with spaces and drops <style>/<script> content', () => {
		assert.equal(
			formatFieldValue(
				field('body', 'rte'),
				{ body: '<p>Hello <strong>world</strong></p><p>Second</p><ul><li>a</li><li>b</li></ul>' },
				intl
			),
			'Hello world Second a b'
		);
		assert.equal(formatFieldValue(field('body', 'rte'), { body: 'line1<br>line2' }, intl), 'line1 line2');
		assert.equal(
			formatFieldValue(
				field('body', 'rte'),
				{ body: '<table><tr><th>Name</th><th>Age</th></tr><tr><td>Ann</td><td>3</td></tr></table>' },
				intl
			),
			'Name Age Ann 3'
		);
		assert.equal(
			formatFieldValue(field('body', 'rte'), { body: '<dl><dt>Term</dt><dd>Def</dd></dl>' }, intl),
			'Term Def'
		);
		assert.equal(
			formatFieldValue(
				field('body', 'rte'),
				{ body: '<style>p{}</style><script>x()</script><p>ok</p><style>.a{}</style><script>y()</script>' },
				intl
			),
			'ok'
		);
	});

	it('formats boolean controls as localized Yes/No', () => {
		assert.equal(formatFieldValue(field('flag', 'checkbox'), { flag: true }, intl), 'Yes');
		assert.equal(formatFieldValue(field('flag', 'checkbox'), { flag: false }, intl), 'No');
		assert.equal(formatFieldValue(field('flag', 'checkbox'), { flag: undefined }, intl), '');
	});

	it('formats date-time honoring showDate, showTime and companion timezone', () => {
		const iso = '2026-06-15T14:30:00.000Z';
		const dateOnly = field('d', 'date-time', { showDate: { value: true }, showTime: { value: false } });
		assert.equal(formatFieldValue(dateOnly, { d: iso, d_tz: 'UTC' }, intl), 'Jun 15, 2026');

		const dateAndTime = field('d', 'date-time', { showDate: { value: true }, showTime: { value: true } });
		assert.match(formatFieldValue(dateAndTime, { d: iso, d_tz: 'UTC' }, intl), /Jun 15, 2026.*2:30\s*PM/);

		// Omitted showTime matches the editor default: date only. Time-only when showTime is true and showDate is not.
		assert.equal(formatFieldValue(field('d', 'date-time'), { d: iso, d_tz: 'UTC' }, intl), 'Jun 15, 2026');
		assert.match(
			formatFieldValue(field('d', 'date-time', { showTime: { value: true } }), { d: iso, d_tz: 'UTC' }, intl),
			/^2:30\s*PM$/
		);

		// Invalid timezone falls back instead of throwing; invalid date returns empty.
		assert.ok(formatFieldValue(dateOnly, { d: iso, d_tz: 'Not/A_Zone' }, intl).includes('2026'));
		assert.equal(formatFieldValue(dateOnly, { d: 'not-a-date' }, intl), '');
	});

	it('formats time strings and omits invalid ones', () => {
		assert.match(formatFieldValue(field('t', 'time'), { t: '14:30:00' }, intl), /2:30\s*PM/);
		assert.equal(formatFieldValue(field('t', 'time'), { t: '99:99:00' }, intl), '');
		assert.equal(formatFieldValue(field('t', 'time'), { t: null }, intl), '');
	});

	it('formats checkbox-group values', () => {
		const f = field('tags', 'checkbox-group');
		assert.equal(
			formatFieldValue(f, {
				tags: [
					{ key: 'a', value_smv: 'Alpha' },
					{ key: 'b', value_smv: 'Beta' }
				]
			}),
			'Alpha, Beta'
		);
	});

	it('formats media controls as file names', () => {
		assert.equal(
			formatFieldValue(field('img', 'image-picker'), { img: '/static-assets/images/hero.png?v=1' }),
			'hero.png'
		);
		assert.equal(formatFieldValue(field('vid', 'video-picker'), { vid: '/static-assets/clip.mp4' }), 'clip.mp4');
		assert.equal(
			formatFieldValue(field('aws', 'aws-file-upload'), { aws: { bucket: 'b', key: 'folder/doc.pdf', url: '' } }),
			'doc.pdf'
		);
		assert.equal(
			formatFieldValue(field('tv', 'transcoded-video-picker'), {
				tv: [{ url: 'https://cdn.example/a/720p.mp4' }, { url: 'https://cdn.example/a/1080p.mp4' }]
			}),
			'720p.mp4 +1'
		);
	});

	it('formats node-selector values as the first item name plus remaining count', () => {
		const f = field('items', 'node-selector');
		assert.equal(
			formatFieldValue(f, { items: [{ key: '/site/components/hero.xml', value: 'Hero Banner' }] }),
			'Hero Banner'
		);
		assert.equal(
			formatFieldValue(f, {
				items: [
					{ key: '/site/components/a.xml', value: 'First' },
					{ key: '/site/components/b.xml', value: 'Second' },
					{ key: '/site/components/c.xml', value: 'Third' }
				]
			}),
			'First +2'
		);
		assert.equal(formatFieldValue(f, { items: [{ key: '/site/components/hero.xml', value: '' }] }), 'hero.xml');
		assert.equal(formatFieldValue(f, { items: [] }), '');
	});

	it('does not register repeat, label or uuid controls', () => {
		assert.equal(fieldValueFormatterLookup.repeat, undefined);
		assert.equal(fieldValueFormatterLookup.label, undefined);
		assert.equal(fieldValueFormatterLookup.uuid, undefined);
	});

	it('falls back to primitive formatting for unknown/plugin controls and omits objects', () => {
		const plugin = field('custom', 'my-plugin-control');
		assert.equal(formatFieldValue(plugin, { custom: '  value  ' }, intl), 'value');
		assert.equal(formatFieldValue(plugin, { custom: 42 }, intl), '42');
		assert.equal(formatFieldValue(plugin, { custom: true }, intl), 'Yes');
		assert.equal(formatFieldValue(plugin, { custom: { nested: 1 } }, intl), '');
	});
});
