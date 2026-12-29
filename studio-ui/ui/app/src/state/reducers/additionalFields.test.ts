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
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import '../../../test/registerTsLoader.mjs';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.DOMParser = window.DOMParser;
globalThis.XMLSerializer = window.XMLSerializer;
globalThis.document = window.document;
globalThis.Node = window.Node;

const { fetchContentTypesComplete } = await import('../actions/preview.ts');
const { fetchSiteUiConfig, fetchSiteUiConfigComplete, fetchSiteUiConfigFailed } =
	await import('../actions/configuration.ts');
const contentTypesReducer = (await import('./contentTypes.ts')).default;
const uiConfigReducer = (await import('./uiConfig.ts')).default;
const { applyAdditionalFields, canParseGuestContent } = await import('../../utils/additionalFields.ts');
const { fromString } = await import('../../utils/xml.ts');
const { parseContentXML } = await import('../../utils/content.ts');

function controlsXml(template: string) {
	return `<?xml version="1.0" encoding="UTF-8"?>
<siteUi>
	<widget id="craftercms.components.ContentTypeManagement">
		<configuration>
			<controls>
				<control>
					<descriptor>
						<id>backup-control</id>
						<metadata>
							<additionalFields>${template}</additionalFields>
						</metadata>
					</descriptor>
				</control>
			</controls>
		</configuration>
	</widget>
</siteUi>`;
}

const article = {
	id: '/page/article',
	name: 'Article',
	fields: {
		title_s: { id: 'title_s', name: 'Title', type: 'backup-control', properties: { plugin: { pluginId: 'p' } } },
		publishDate_dt: { id: 'publishDate_dt', name: 'Publish Date', type: 'date-time' },
		items_o: {
			id: 'items_o',
			name: 'Items',
			type: 'repeat',
			fields: {
				note_s: { id: 'note_s', name: 'Note', type: 'backup-control', properties: { plugin: { pluginId: 'p' } } }
			}
		}
	}
};

/** Same order as the root reducer: slice reducers, then additional-field projection on the two actions that replace either input. */
function step(contentTypes, uiConfig, action) {
	const nextContentTypes = contentTypesReducer(contentTypes, action);
	const nextUiConfig = uiConfigReducer(uiConfig, action);
	if (action.type !== fetchContentTypesComplete.type && action.type !== fetchSiteUiConfigComplete.type) {
		return { contentTypes: nextContentTypes, uiConfig: nextUiConfig };
	}
	return { contentTypes: applyAdditionalFields(nextContentTypes, nextUiConfig), uiConfig: nextUiConfig };
}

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

describe('additional fields in the content-type store', () => {
	it('root reducer projects additional field ids when content types or uiConfig are replaced', () => {
		const source = readFileSync(new URL('./root.ts', import.meta.url), 'utf8');
		assert.match(source, /applyAdditionalFields\(next\.contentTypes, next\.uiConfig\)/);
		assert.match(source, /fetchContentTypesComplete\.type/);
		assert.match(source, /fetchSiteUiConfigComplete\.type/);
	});

	it('waits for uiConfig, then expands templates, and recomputes when controls change', () => {
		let contentTypes = contentTypesReducer(undefined, { type: '@@INIT' });
		let uiConfig = uiConfigReducer(undefined, { type: '@@INIT' });
		({ contentTypes, uiConfig } = step(contentTypes, uiConfig, fetchContentTypesComplete([article] as never)));
		const fetched = contentTypes.byId;
		assert.equal(fetched['/page/article'].fields.title_s.additionalFields, undefined);
		assert.equal(canParseGuestContent(fetched, uiConfig), false);

		const beforeUiConfig = captureConsoleErrors(() => {
			parseContentXML(
				fromString(`<?xml version="1.0" encoding="UTF-8"?>
<page>
	<objectId>01234567-89ab-cdef-0123-456789abcdef</objectId>
	<content-type>/page/article</content-type>
	<internal-name>Article</internal-name>
	<file-name>index.xml</file-name>
	<title_s>Hello</title_s>
	<title_s_bk>Backup</title_s_bk>
</page>`),
				'/site/website/index.xml',
				fetched,
				{}
			);
		});
		assert.equal(
			beforeUiConfig.some((message) => message.includes('title_s_bk') && message.includes('was not found')),
			true
		);

		({ contentTypes, uiConfig } = step(contentTypes, uiConfig, fetchSiteUiConfig({ site: 'editorial' })));
		assert.equal(canParseGuestContent(contentTypes.byId, uiConfig), false);
		assert.equal(contentTypes.byId, fetched);

		({ contentTypes, uiConfig } = step(
			contentTypes,
			uiConfig,
			fetchSiteUiConfigComplete({ site: 'editorial', config: controlsXml('{id}_bk') })
		));
		const projected = contentTypes.byId;
		assert.notEqual(projected, fetched);
		assert.deepEqual(projected['/page/article'].fields.title_s.additionalFields, ['title_s_bk']);
		assert.deepEqual(projected['/page/article'].fields.items_o.fields.note_s.additionalFields, ['note_s_bk']);
		assert.equal(canParseGuestContent(projected, uiConfig), true);

		const afterUiConfig = captureConsoleErrors(() => {
			parseContentXML(
				fromString(`<?xml version="1.0" encoding="UTF-8"?>
<page>
	<objectId>01234567-89ab-cdef-0123-456789abcdef</objectId>
	<content-type>/page/article</content-type>
	<internal-name>Article</internal-name>
	<file-name>index.xml</file-name>
	<title_s>Hello</title_s>
	<title_s_bk>Backup</title_s_bk>
	<publishDate_dt>2024-01-01T00:00:00.000Z</publishDate_dt>
	<publishDate_dt_tz>UTC</publishDate_dt_tz>
</page>`),
				'/site/website/index.xml',
				projected,
				{}
			);
		});
		assert.equal(
			afterUiConfig.some((message) => message.includes('was not found')),
			false
		);

		const again = step(
			contentTypes,
			uiConfig,
			fetchSiteUiConfigComplete({ site: 'editorial', config: controlsXml('{id}_bk') })
		);
		assert.equal(again.contentTypes.byId, projected);

		const replaced = step(
			contentTypes,
			uiConfig,
			fetchSiteUiConfigComplete({ site: 'editorial', config: controlsXml('{id}_alt') })
		);
		assert.deepEqual(replaced.contentTypes.byId['/page/article'].fields.title_s.additionalFields, ['title_s_alt']);
		assert.deepEqual(replaced.contentTypes.byId['/page/article'].fields.items_o.fields.note_s.additionalFields, [
			'note_s_alt'
		]);
	});

	it('projects on a content-type refetch that arrives after uiConfig', () => {
		let contentTypes = contentTypesReducer(undefined, { type: '@@INIT' });
		let uiConfig = uiConfigReducer(undefined, { type: '@@INIT' });
		({ contentTypes, uiConfig } = step(contentTypes, uiConfig, fetchSiteUiConfig({ site: 'editorial' })));
		({ contentTypes, uiConfig } = step(
			contentTypes,
			uiConfig,
			fetchSiteUiConfigComplete({ site: 'editorial', config: controlsXml('{id}_bk') })
		));
		assert.equal(contentTypes.byId, null);
		({ contentTypes } = step(contentTypes, uiConfig, fetchContentTypesComplete([article] as never)));
		assert.deepEqual(contentTypes.byId['/page/article'].fields.title_s.additionalFields, ['title_s_bk']);
	});

	it('lets Preview proceed after a failed uiConfig fetch without inventing additional field ids', () => {
		let contentTypes = contentTypesReducer(undefined, { type: '@@INIT' });
		let uiConfig = uiConfigReducer(undefined, { type: '@@INIT' });
		({ contentTypes, uiConfig } = step(contentTypes, uiConfig, fetchContentTypesComplete([article] as never)));
		({ contentTypes, uiConfig } = step(contentTypes, uiConfig, fetchSiteUiConfig({ site: 'editorial' })));
		({ contentTypes, uiConfig } = step(contentTypes, uiConfig, fetchSiteUiConfigFailed({ message: 'nope' } as never)));
		assert.equal(canParseGuestContent(contentTypes.byId, uiConfig), true);
		assert.equal(contentTypes.byId['/page/article'].fields.title_s.additionalFields, undefined);
	});
});
