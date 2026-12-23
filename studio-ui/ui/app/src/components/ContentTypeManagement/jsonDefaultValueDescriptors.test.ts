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
 * The node selector and repeat descriptors override the shared `defaultValue` field with a `json-custom-value`
 * control, so their default can be a JSON item list. Every other control keeps the shared textarea.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../test/registerTsLoader.mjs';
import { messageSource } from '../../../test/messageSource.mjs';
import type { ContentTypeField } from '../../models/ContentType';

const { commonPropertiesSectionId, createVirtualTypeForField } = await import('./utils.ts');
const { controlDescriptors } = await import('./descriptors/controls/index.ts');
const { commonControlFieldsDescriptors } = await import('./descriptors/controls/commonDescriptors.ts');
const { controlMap } = await import('./controlMap.ts');
const { retrieveFieldValue, valueRetrieverLookup } = await import('../FormsEngine/lib/valueRetrievers.ts');
const { valueSerializersLookup } = await import('../FormsEngine/lib/valueSerializers.ts');

// The test loader precompiles messages, so the source text comes from messageSource.
const formatMessage = (message: { defaultMessage?: unknown }) => messageSource(message.defaultMessage);
const jsonDefaultControls = ['node-selector', 'repeat'] as const;

describe('defaultValue field of the node selector and repeat descriptors', () => {
	for (const type of jsonDefaultControls) {
		describe(type, () => {
			const descriptor = controlDescriptors[type];

			it('declares a json-custom-value defaultValue field with its own rows', () => {
				const defaultValue = descriptor.fields.defaultValue;
				assert.ok(defaultValue, 'the descriptor has a defaultValue field');
				assert.equal(defaultValue.id, 'defaultValue');
				assert.equal(defaultValue.type, 'json-custom-value');
				assert.equal(messageSource((defaultValue.name as { defaultMessage: unknown }).defaultMessage), 'Default Value');
				assert.equal(defaultValue.defaultValue, undefined);
				assert.deepEqual(defaultValue.validations, {});
				assert.deepEqual(defaultValue.properties?.rows, { name: 'rows', type: 'int', value: 15 });
			});

			it('replaces the shared textarea in the Basic Properties section of the field form', () => {
				const virtualType = createVirtualTypeForField(descriptor, formatMessage as never);
				const section = virtualType.sections.find((item) => item.id === commonPropertiesSectionId);
				assert.ok(section?.fields.includes('defaultValue'), 'the common section lists defaultValue');
				assert.equal(virtualType.fields.defaultValue.type, 'json-custom-value');
				assert.equal(virtualType.fields.defaultValue.name, 'Default Value');
				assert.equal(virtualType.fields.defaultValue.properties?.rows?.value, 15);
				// The rest of the common fields are untouched.
				for (const id of Object.keys(commonControlFieldsDescriptors).filter((key) => key !== 'defaultValue')) {
					assert.equal(virtualType.fields[id].type, commonControlFieldsDescriptors[id].type, id);
				}
			});
		});
	}

	it('leaves the shared textarea for a control that does not override it', () => {
		const virtualType = createVirtualTypeForField(controlDescriptors['input'], formatMessage as never);
		assert.equal(commonControlFieldsDescriptors.defaultValue.type, 'textarea');
		assert.equal(virtualType.fields.defaultValue.type, 'textarea');
		assert.equal(virtualType.fields.defaultValue.properties, undefined);
	});
});

describe('json-custom-value control type', () => {
	const jsonField = { id: 'defaultValue', name: 'Default Value', type: 'json-custom-value' } as ContentTypeField;

	it('is registered in the Type Builder control map', () => {
		assert.ok(Object.hasOwn(controlMap, 'json-custom-value'));
	});

	it('reads and writes the JSON text as a plain string', () => {
		const json = '[{"key":"/site/components/a.xml","value":"A"}]';
		assert.equal(Object.hasOwn(valueRetrieverLookup, 'json-custom-value'), true);
		assert.equal(Object.hasOwn(valueSerializersLookup, 'json-custom-value'), true);
		assert.equal(retrieveFieldValue(jsonField, json), json);
		assert.equal(retrieveFieldValue(jsonField, undefined), '');
		assert.equal(valueSerializersLookup['json-custom-value'], undefined);
	});
});
