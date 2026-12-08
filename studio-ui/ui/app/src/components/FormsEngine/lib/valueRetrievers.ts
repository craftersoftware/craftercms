/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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

import LookupTable from '../../../models/LookupTable';
import ContentType, { ContentTypeField } from '../../../models/ContentType';
import type { BuiltInControlType } from './controlMap';
import type { RepeatItem } from '../controls/Repeat';
import type { NodeSelectorItem } from '../controls/NodeSelector';
import { getPluginControlValueRetriever, getRegisteredControlContribution } from '../controls/registry';
import { freezeForPlugin } from './pluginHooks';
import { preservedElements, systemFieldsNotInType, xmlAttributePrefix, XmlKeys } from './formConsts';
import { deserialize, getParsedField, unescapeXml } from '../../../utils/xml';
import type { DescriptorControlType } from '../../ContentTypeManagement/controlMap';
import type { DescriptorContentType } from '../../ContentTypeManagement/utils';
import { nnou } from '../../../utils/object';
import { v4 as uuid } from 'uuid';
import { getAdditionalFieldsIdsFromDescriptor, resolveControlDescriptors } from './formUtils';
import type { ValueRetriever, ValueRetrieverContext } from './controlValueTypes';

export type { ValueRetriever } from './controlValueTypes';

export const valueRetrieverLookup: Record<BuiltInControlType | DescriptorControlType, ValueRetriever | null> = {
	'auto-filename': textFieldExtractor,
	'aws-file-upload': awsFileExtractor,
	'checkbox-group': arrayFieldExtractor,
	checkbox: booleanFieldExtractor,
	boolean: booleanFieldExtractor,
	'date-time': null,
	'expired-date': null,
	disabled: booleanFieldExtractor,
	dropdown: textFieldExtractor,
	'file-name': textFieldExtractor,
	forcehttps: booleanFieldExtractor,
	'image-picker': textFieldExtractor,
	input: textFieldExtractor,
	string: textFieldExtractor,
	'internal-name': textFieldExtractor,
	label: textFieldExtractor,
	'locale-selector': textFieldExtractor,
	repeat: itemListWithJsonDefaultExtractor,
	'node-selector': itemListWithJsonDefaultExtractor,
	'numeric-input': numberFieldExtractor,
	int: numberFieldExtractor,
	'page-nav-order': booleanFieldExtractor,
	rte: textFieldExtractor,
	textarea: textFieldExtractor,
	time: null,
	'transcoded-video-picker': arrayFieldExtractor,
	uuid: uuidExtractor,
	'video-picker': textFieldExtractor,
	colorPicker: textOrNullExtractor,
	'content-path-input': textFieldExtractor,
	contentTypes: (value) => contentTypesExtractor(value as string),
	'dropdown-static-values': (value) => objectArrayExtractor(value as string),
	'template-selector': textFieldExtractor,
	'type-image-selector': textFieldExtractor,
	'read-only-value': textFieldExtractor,
	range: (value) => objectExtractor(value as string),
	'type-controller-selector': textFieldExtractor,
	'key-value-map': (value) => objectArrayExtractor(value as string),
	'type-destination-paths-selector': null,
	'type-allowed-roles-selector': null,
	'path-with-macro-creator': textFieldExtractor,
	'merge-strategy-selector': textFieldExtractor,
	'datasource:image': (value) => stringArrayExtractor(value as string),
	'datasource:video': (value) => stringArrayExtractor(value as string),
	'datasource:audio': (value) => stringArrayExtractor(value as string),
	'datasource:item': (value) => stringArrayExtractor(value as string),
	'datasource:transcoded-video': (value) => stringArrayExtractor(value as string),
	'datasource:image:singleSelection': textFieldExtractor,
	'datasource:video:singleSelection': textFieldExtractor,
	'datasource:audio:singleSelection': textFieldExtractor,
	'datasource:item:singleSelection': textFieldExtractor,
	variable: textFieldExtractor,
	'date-time-expression-input': textFieldExtractor,
	'input-email': textFieldExtractor,
	'input-link': textFieldExtractor,
	'input-phone': textFieldExtractor,
	'delete-dependencies': null,
	'copy-dependencies': null,
	'sort-dropdown': textFieldExtractor,
	'json-custom-value': textFieldExtractor
};

/**
 * Takes in the raw deserialized values from a content XML and returns a "clean" JSON-style object
 * with the values returned by the field value retrievers.
 * @param contentTypeFields The fields of the content type
 * @param xmlDeserializedValues The raw deserialized values from the content XML
 * @param contentTypesLookup A lookup table of content types
 * @param fieldCallback A callback to run for each field
 * @param customControls A lookup table with custom controls to extend the OOB controls descriptors
 **/
export function createParsedValuesObject(
	contentTypeFields: LookupTable<ContentTypeField> | ContentTypeField[],
	xmlDeserializedValues: LookupTable<unknown>,
	contentTypesLookup: LookupTable<ContentType>,
	fieldCallback?: (fieldId: string, value: unknown, isAdditionalField?: boolean) => void,
	customControls?: LookupTable<DescriptorContentType>
): LookupTable<unknown> {
	const values = {};
	systemFieldsNotInType.forEach((systemFieldId) => {
		const rawValue = getParsedField(xmlDeserializedValues, systemFieldId);
		if (rawValue !== undefined) {
			values[systemFieldId] = rawValue ?? '';
			fieldCallback?.(systemFieldId, values[systemFieldId]);
		}
	});
	const descriptors = resolveControlDescriptors(customControls);
	(Array.isArray(contentTypeFields) ? contentTypeFields : Object.values(contentTypeFields)).forEach((field) => {
		const descriptor = descriptors[field.type];
		const additionalFieldIds = descriptor ? getAdditionalFieldsIdsFromDescriptor(field.id, descriptor) : [];

		additionalFieldIds.forEach((additionalFieldId) => {
			const additionalField: ContentTypeField = {
				...field,
				id: additionalFieldId,
				type: additionalFieldControlType(additionalFieldId),
				defaultValue: undefined
			};
			values[additionalFieldId] = createParsedValueForField(
				getParsedField(xmlDeserializedValues, additionalFieldId),
				additionalField,
				contentTypesLookup
			);
			fieldCallback?.(additionalFieldId, values[additionalFieldId], true);
		});
		values[field.id] = createParsedValueForField(
			getParsedField(xmlDeserializedValues, field.id),
			field,
			contentTypesLookup
		);
		fieldCallback?.(field.id, values[field.id]);
	});
	preservedElements.forEach((elementId) => {
		if (!(elementId in values) && nnou(xmlDeserializedValues[elementId])) {
			values[elementId] = xmlDeserializedValues[elementId];
		}
	});
	return values;
}

/** Maps additional-field id conventions (e.g. `orderDefault_f`) to a retriever-backed control type. */
function additionalFieldControlType(additionalFieldId: string): BuiltInControlType {
	if (/_(?:f|i|l)$/.test(additionalFieldId)) return 'numeric-input';
	if (/_b$/.test(additionalFieldId)) return 'checkbox';
	return 'input';
}

export function createParsedValueForField<T = unknown>(
	xmlDeserializedValue: unknown,
	field: ContentTypeField,
	contentTypesLookup: LookupTable<ContentType>
): T {
	const value = retrieveFieldValue<T>(field, xmlDeserializedValue);
	const controlType = field.type as BuiltInControlType;
	switch (controlType) {
		case 'repeat': {
			const childFields = field.fields ?? ({} as LookupTable<ContentTypeField>);
			// Item children without a field are kept, as FE1 did, e.g. a taxonomy item's `unicode`.
			// A child the parser renamed (e.g. `valueOf` read as `__valueOf`) is a field, not an unknown child.
			return (value as Array<RepeatItem>).map((item) => {
				const unknownChildren = { ...item };
				Object.keys(childFields).forEach((fieldId) => {
					if (!Object.hasOwn(item, fieldId) && getParsedField(item, fieldId) !== undefined) {
						delete unknownChildren[`__${fieldId}`];
					}
				});
				return { ...unknownChildren, ...createParsedValuesObject(childFields, item, contentTypesLookup) };
			}) as T;
		}
		case 'node-selector': {
			return (value as Array<NodeSelectorItem>).map((item) => {
				try {
					return item.component
						? {
								...item,
								component: createParsedValuesObject(
									contentTypesLookup[(item.component[XmlKeys.contentTypeId] as string).trim()].fields,
									item.component,
									contentTypesLookup
								)
							}
						: item;
				} catch (e) {
					console.error(e);
					return item;
				}
			}) as T;
		}
	}
	return value;
}

export function retrieveFieldValue<T = unknown>(field: ContentTypeField, value: unknown): T {
	// Prefer the built-in map when the type is known there (including explicit `null` = no conversion).
	// Only consult plugin contributions for types absent from the built-in map.
	const isBuiltIn = Object.hasOwn(valueRetrieverLookup, field.type);
	const retriever: ValueRetriever<T> | null | undefined = isBuiltIn
		? (valueRetrieverLookup[field.type] as ValueRetriever<T> | null)
		: (getPluginControlValueRetriever(field.type) as ValueRetriever<T> | undefined);
	const defaultValue = field.defaultValue as string;
	// Value considering the defaultValue
	const fieldValue = value ?? (nnou(defaultValue) && defaultValue !== '' ? defaultValue : undefined);
	// Built-in `null` and omitted plugin `valueRetriever` both mean identity (pass-through).
	if (!retriever) {
		return fieldValue as T;
	}
	if (isBuiltIn) {
		return retriever(fieldValue, { field });
	}
	// A plugin's retriever fails on its own field only. The rest of the form still loads.
	try {
		return retriever(fieldValue, { field: freezeForPlugin(field) });
	} catch (error) {
		console.error(
			`The valueRetriever of plugin "${getRegisteredControlContribution(field.type)?.pluginId}" for field ` +
				`"${field.id}" (control type "${field.type}") threw. The raw value is used for that field.`,
			error
		);
		return fieldValue as T;
	}
}

/** Takes in the CrafterCMS content XML and returns a JS object with the values */
export function deserializeContentDoc(contentDom: XMLDocument | Element): LookupTable<unknown> {
	if (!contentDom) return null;
	try {
		return deserialize(contentDom, {
			// Values are text. Typed fields convert theirs in their value retriever.
			parseTagValue: false,
			// Only collection item attributes (e.g. `datasource`) are kept, so other values stay plain.
			ignoreAttributes: (attributeName, jPathOrMatcher) =>
				typeof jPathOrMatcher !== 'string' || !jPathOrMatcher.endsWith('.item'),
			attributeNamePrefix: xmlAttributePrefix,
			// Ideally, we would extract all collection types (item selector, repeat) that have
			// this sort of syntax to avoid false positives.
			// e.g.collectionFieldIds.map((fieldId) => `${rootTagName}.${fieldId}.item`).includes(jPath);
			isArray: (tagName, jPathOrMatcher) => {
				return typeof jPathOrMatcher === 'string' && jPathOrMatcher.endsWith('.item');
			}
		})[(contentDom as XMLDocument).documentElement?.tagName ?? (contentDom as Element).tagName];
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (message.includes('[SECURITY] Invalid name')) {
			throw new Error(
				`Cannot read this content document: an element or attribute is named constructor, prototype, or __proto__. ${message}`,
				{ cause: error }
			);
		}
		throw error;
	}
}

export function stringArrayExtractor(value: string): string[] {
	return value ? (value as string)?.split(',') : [];
}

export function arrayFieldExtractor(value: unknown): unknown[] {
	// Controls needn't worry about packaging as `items: { item: [] }`, but when it first gets deserialised, it will have that format.
	return Array.isArray(value) ? value : ((value as Record<'item', unknown[]>)?.item ?? []);
}

/**
 * Item-list retriever for controls whose default value can be a JSON string. A string is the field's default
 * value (see retrieveFieldValue). Stored XML deserializes to an object, or to ''.
 */
export function itemListWithJsonDefaultExtractor(value: unknown, ctx?: ValueRetrieverContext): unknown[] {
	if (typeof value === 'string') {
		if (value.trim() === '') return [];
		try {
			const parsed = JSON.parse(value);
			const list = arrayFieldExtractor(parsed);
			if (!Array.isArray(list)) {
				throw new Error('The default value must be an array of items, or an object with an "item" array.');
			}
			// Entries that are not plain objects (e.g. null or a nested array) would break the form when it is built, so they are dropped.
			return list.filter(isJsonItemEntry);
		} catch (e) {
			console.error(`Invalid JSON default value for ${ctx?.field?.type} field "${ctx?.field?.id}"`, e);
			return [];
		}
	}
	return arrayFieldExtractor(value);
}

/** True for a non-null, non-array object: the only item shape the repeat and node selector consumers accept. */
export function isJsonItemEntry(entry: unknown): entry is Record<string, unknown> {
	return entry !== null && typeof entry === 'object' && !Array.isArray(entry);
}

export function textFieldExtractor(value: unknown, ctx?: ValueRetrieverContext): string {
	const escapeContent = (ctx?.field?.properties?.escapeContent?.value as boolean) ?? false;
	const rawValue: string = nnou(value) ? (value as string) : '';
	return escapeContent ? unescapeXml(rawValue) : rawValue;
}

export function textOrNullExtractor(value: unknown): string | null {
	return (value && String(value)) || null;
}

export function numberFieldExtractor(value: unknown): number | null {
	return nnou(value) && value !== '' ? Number(value) : null;
}

/** Handles boolean values that may come as actual booleans or as strings. An empty string or null/undefined becomes (no value set). */
export function booleanFieldExtractor(value: unknown): boolean {
	return value === true || value === 'true';
}

export function contentTypesExtractor(value: string): string[] | '*' {
	return value === '*' ? '*' : stringArrayExtractor(value);
}

export function objectArrayExtractor(value: string): object[] {
	try {
		return value ? JSON.parse(value) : [];
	} catch (e) {
		console.error('Invalid JSON', e);
		return [];
	}
}

export function objectExtractor(value: string): object {
	try {
		return value ? JSON.parse(value) : {};
	} catch (e) {
		console.error('Invalid JSON', e);
		return {};
	}
}

export function uuidExtractor(value: unknown): string {
	return textOrNullExtractor(value) ?? uuid();
}

export function awsFileExtractor(value) {
	return arrayFieldExtractor(value)[0];
}
