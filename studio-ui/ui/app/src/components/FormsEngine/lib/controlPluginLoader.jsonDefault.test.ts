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
 * Plugin discovery reads embedded node-selector components and repeat items from the JSON default
 * when nothing is stored, so their control plugins are preloaded before the form is parsed.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import type { ContentTypeField, FormDefinitionPlugin } from '../../../models/ContentType';
import type ContentType from '../../../models/ContentType';
import type LookupTable from '../../../models/LookupTable';

const { collectControlPluginLocators } = await import('./controlPluginLoader.ts');

function field(id: string, type: string, extra: Partial<ContentTypeField> = {}): ContentTypeField {
	return { id, name: id, type, validations: {}, ...extra } as ContentTypeField;
}

const pluginA: FormDefinitionPlugin = { pluginId: 'org.example.a', type: 'apps', name: 'a', filename: 'a.js' };
const pluginB: FormDefinitionPlugin = { pluginId: 'org.example.b', type: 'apps', name: 'b', filename: 'b.js' };

const contentTypesLookup = {
	'/component/card': {
		id: '/component/card',
		fields: {
			customA_s: field('customA_s', 'custom-a', { properties: { plugin: pluginA } } as Partial<ContentTypeField>)
		}
	},
	'/component/banner': {
		id: '/component/banner',
		fields: {
			customB_s: field('customB_s', 'custom-b', { properties: { plugin: pluginB } } as Partial<ContentTypeField>)
		}
	}
} as unknown as LookupTable<ContentType>;

describe('collectControlPluginLocators with JSON defaults', () => {
	it('discovers plugins of components embedded in a node-selector JSON default', () => {
		const selector = field('items_o', 'node-selector', {
			defaultValue: JSON.stringify([{ component: { 'content-type': '/component/card' } }])
		} as Partial<ContentTypeField>);

		assert.deepEqual(collectControlPluginLocators('editorial', [selector], {}, contentTypesLookup), [pluginA]);
		assert.deepEqual(collectControlPluginLocators('editorial', [selector], undefined, contentTypesLookup), [pluginA]);
	});

	it('discovers plugins of components embedded in a repeat JSON default', () => {
		const repeat = field('groups_o', 'repeat', {
			defaultValue: JSON.stringify({
				item: [{ items_o: [{ component: { 'content-type': '/component/card' } }] }]
			}),
			fields: {
				items_o: field('items_o', 'node-selector')
			}
		} as Partial<ContentTypeField>);

		assert.deepEqual(collectControlPluginLocators('editorial', [repeat], {}, contentTypesLookup), [pluginA]);
	});

	it('uses the stored value instead of the JSON default when a value is stored', () => {
		const selector = field('items_o', 'node-selector', {
			defaultValue: JSON.stringify([{ component: { 'content-type': '/component/card' } }])
		} as Partial<ContentTypeField>);
		const storedValues = {
			items_o: { item: [{ component: { 'content-type': '/component/banner' } }] }
		};

		assert.deepEqual(collectControlPluginLocators('editorial', [selector], storedValues, contentTypesLookup), [
			pluginB
		]);
	});

	it('does not recurse forever when a default embeds its own content type', () => {
		const selfEmbedding = {
			'/component/self': {
				id: '/component/self',
				fields: {
					items_o: field('items_o', 'node-selector', {
						defaultValue: JSON.stringify([{ component: { 'content-type': '/component/self' } }])
					} as Partial<ContentTypeField>)
				}
			}
		} as unknown as LookupTable<ContentType>;
		const selector = field('root_o', 'node-selector', {
			defaultValue: JSON.stringify([{ component: { 'content-type': '/component/self' } }])
		} as Partial<ContentTypeField>);

		assert.deepEqual(collectControlPluginLocators('editorial', [selector], {}, selfEmbedding), []);
	});
});
