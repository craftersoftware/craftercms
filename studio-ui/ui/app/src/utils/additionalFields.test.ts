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
import '../../test/registerTsLoader.mjs';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.DOMParser = window.DOMParser;
globalThis.XMLSerializer = window.XMLSerializer;
globalThis.document = window.document;

const { fromString } = await import('./xml.ts');
const { parseContentXML, parseElementByContentType } = await import('./content.ts');
const { isCompanionFieldTag, mergeAdditionalFieldIds, projectFieldCompanionIds } =
	await import('./additionalFields.ts');

function captureConsoleErrors(run: () => void): string[] {
	const messages: string[] = [];
	const original = console.error;
	console.error = (...args: unknown[]) => {
		messages.push(args.map(String).join(' '));
	};
	try {
		run();
		return messages;
	} finally {
		console.error = original;
	}
}

function contentDoc(fieldsXml: string) {
	return fromString(`<?xml version="1.0" encoding="UTF-8"?>
<page>
	<objectId>01234567-89ab-cdef-0123-456789abcdef</objectId>
	<content-type>/page/article</content-type>
	<internal-name>Article</internal-name>
	<file-name>index.xml</file-name>
	${fieldsXml}
</page>`);
}

const path = '/site/website/articles/index.xml';

describe('mergeAdditionalFieldIds', () => {
	it('expands control-descriptor macros', () => {
		assert.deepEqual(mergeAdditionalFieldIds('publishDate_dt', ['{id}_tz']), ['publishDate_dt_tz']);
	});

	it('drops duplicate expanded ids', () => {
		assert.deepEqual(mergeAdditionalFieldIds('title_s', ['{id}_bk', '{id}_bk', '{id}_alt']), [
			'title_s_bk',
			'title_s_alt'
		]);
	});

	it('returns no ids when the descriptor has no templates', () => {
		assert.deepEqual(mergeAdditionalFieldIds('title_s', undefined), []);
	});
});

describe('projectFieldCompanionIds', () => {
	const controls = { 'backup-control': { metadata: { additionalFields: ['{id}_bk'] } } };
	const fields = {
		title_s: { id: 'title_s', type: 'backup-control', name: 'Title' },
		items_o: {
			id: 'items_o',
			type: 'repeat',
			name: 'Items',
			fields: {
				note_s: { id: 'note_s', type: 'backup-control', name: 'Note' }
			}
		}
	};

	it('expands root and nested fields and keeps the same lookup when run again', () => {
		const projected = projectFieldCompanionIds(fields as never, controls);
		assert.deepEqual(projected?.title_s.additionalFields, ['title_s_bk']);
		assert.deepEqual(projected?.items_o.fields?.note_s.additionalFields, ['note_s_bk']);
		assert.equal(projectFieldCompanionIds(projected, controls), projected);
	});

	it('replaces the previous expansion when controls change', () => {
		const projected = projectFieldCompanionIds(fields as never, controls);
		const next = projectFieldCompanionIds(projected, {
			'backup-control': { metadata: { additionalFields: ['{id}_alt'] } }
		});
		assert.deepEqual(next?.title_s.additionalFields, ['title_s_alt']);
		assert.deepEqual(next?.items_o.fields?.note_s.additionalFields, ['note_s_alt']);
	});
});

describe('isCompanionFieldTag', () => {
	it('recognizes field.additionalFields and the legacy _tz fallback', () => {
		const fields = {
			title_s: { id: 'title_s', type: 'backup-control' },
			publishDate_dt: { id: 'publishDate_dt', type: 'date-time' }
		} as never;
		assert.equal(isCompanionFieldTag('title_s_bk', fields), false);
		assert.equal(
			isCompanionFieldTag('title_s_bk', {
				title_s: { id: 'title_s', type: 'backup-control', additionalFields: ['title_s_bk'] }
			} as never),
			true
		);
		assert.equal(isCompanionFieldTag('publishDate_dt_tz', fields), true);
		assert.equal(isCompanionFieldTag('stale_prop', fields), false);
	});
});

describe('parseContentXML additionalFields skip logic', () => {
	it('does not log for a companion id stored on the field', () => {
		const messages = captureConsoleErrors(() => {
			parseContentXML(
				contentDoc('<title_s>Hello</title_s><title_s_bk>Backup</title_s_bk>'),
				path,
				{
					'/page/article': {
						fields: {
							title_s: {
								id: 'title_s',
								type: 'backup-control',
								properties: { plugin: { pluginId: 'p' } },
								additionalFields: ['title_s_bk']
							}
						}
					}
				} as never,
				{}
			);
		});
		assert.equal(
			messages.some((message) => message.includes('title_s_bk') && message.includes('was not found')),
			false
		);
	});

	it('does not log for a legacy _tz companion when additionalFields is absent', () => {
		const messages = captureConsoleErrors(() => {
			parseContentXML(
				contentDoc(
					'<publishDate_dt>2024-01-01T00:00:00.000Z</publishDate_dt><publishDate_dt_tz>UTC</publishDate_dt_tz>'
				),
				path,
				{ '/page/article': { fields: { publishDate_dt: { id: 'publishDate_dt', type: 'date-time' } } } } as never,
				{}
			);
		});
		assert.equal(
			messages.some((message) => message.includes('publishDate_dt_tz') && message.includes('was not found')),
			false
		);
	});

	it('still logs for a genuinely missing field', () => {
		const messages = captureConsoleErrors(() => {
			parseContentXML(
				contentDoc('<title_s>Hello</title_s><stale_prop>leftover</stale_prop>'),
				path,
				{ '/page/article': { fields: { title_s: { id: 'title_s', type: 'input' } } } } as never,
				{}
			);
		});
		assert.equal(
			messages.some(
				(message) =>
					message.includes('[parseContentXML]') &&
					message.includes('stale_prop') &&
					message.includes('was not found') &&
					message.includes('/page/article')
			),
			true
		);
	});

	it('reads companion ids from an embedded component content type inside a repeat', () => {
		const messages = captureConsoleErrors(() => {
			parseContentXML(
				contentDoc(`<sections_o>
		<item>
			<cards_o item-list="true">
				<item inline="true">
					<key>11111111-2222-3333-4444-555555555555</key>
					<value>Card</value>
					<component>
						<objectId>11111111-2222-3333-4444-555555555555</objectId>
						<content-type>/component/card</content-type>
						<internal-name>Card</internal-name>
						<title_s>Hello</title_s>
						<title_s_bk>Backup</title_s_bk>
					</component>
				</item>
			</cards_o>
		</item>
	</sections_o>`),
				path,
				{
					'/page/article': {
						fields: {
							sections_o: {
								id: 'sections_o',
								type: 'repeat',
								fields: { cards_o: { id: 'cards_o', type: 'node-selector' } }
							}
						}
					},
					'/component/card': {
						fields: {
							title_s: {
								id: 'title_s',
								type: 'backup-control',
								properties: { plugin: { pluginId: 'p' } },
								additionalFields: ['title_s_bk']
							}
						}
					}
				} as never,
				{}
			);
		});
		assert.equal(
			messages.some((message) => message.includes('title_s_bk') && message.includes('was not found')),
			false
		);
	});

	it('does not silence a root tag via a nested field companion of the same name', () => {
		let instance: { items_o?: Array<{ note_s?: string; note_s_bk?: string }> };
		const messages = captureConsoleErrors(() => {
			instance = parseContentXML(
				contentDoc(`<note_s_bk>Root leftover</note_s_bk>
	<items_o>
		<item>
			<note_s>Hello</note_s>
			<note_s_bk>Backup</note_s_bk>
		</item>
	</items_o>`),
				path,
				{
					'/page/article': {
						fields: {
							items_o: {
								id: 'items_o',
								type: 'repeat',
								fields: {
									note_s: {
										id: 'note_s',
										type: 'backup-control',
										properties: { plugin: { pluginId: 'p' } },
										additionalFields: ['note_s_bk']
									}
								}
							}
						}
					}
				} as never,
				{}
			) as never;
		});
		assert.equal(instance.items_o?.[0]?.note_s, 'Hello');
		assert.equal(instance.items_o?.[0]?.note_s_bk, 'Backup');
		assert.equal(
			messages.some(
				(message) =>
					message.includes('[parseContentXML]') &&
					message.includes('note_s_bk') &&
					message.includes('was not found') &&
					message.includes('/page/article')
			),
			true
		);
	});
});

describe('parseElementByContentType plugin fallthrough', () => {
	it('does not log a missing type for a plugin control, but still does for an unknown built-in', () => {
		const element = contentDoc('<x_s>v</x_s>').documentElement.querySelector('x_s');
		const logs: string[] = [];
		const original = console.log;
		console.log = (...args: unknown[]) => void logs.push(args.map(String).join(' '));
		try {
			parseElementByContentType(
				element,
				{ id: 'x_s', type: 'backup-control', properties: { plugin: { pluginId: 'p' } } } as never,
				{},
				{}
			);
			assert.equal(
				logs.some((message) => message.includes('Missing type')),
				false
			);
			parseElementByContentType(element, { id: 'x_s', type: 'not-a-control', properties: {} } as never, {}, {});
			assert.equal(
				logs.some((message) => message.includes('Missing type "not-a-control"')),
				true
			);
		} finally {
			console.log = original;
		}
	});
});

describe('parseElementByContentType text controls', () => {
	// Preview models read these as text. A phone or link must not be coerced to a number, which drops a leading +.
	['input', 'input-link', 'input-email', 'input-phone'].forEach((type) =>
		it(`keeps ${type} values as text`, () => {
			const element = contentDoc('<x_s>+15550100</x_s>').documentElement.querySelector('x_s');
			assert.equal(
				parseElementByContentType(element, { id: 'x_s', type, properties: {} } as never, {}, {}),
				'+15550100'
			);
		})
	);
});
