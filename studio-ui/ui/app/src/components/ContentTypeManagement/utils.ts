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

import type {
	ContentTypeField,
	ContentTypeFieldValidation,
	ContentTypeSection,
	DataSource,
	FormDefinitionPlugin,
	LegacyDataSource,
	LegacyFormDefinitionField,
	LegacyFormDefinitionProperty,
	NewContentTypeField,
	NewDataSource,
	ValidationKeys
} from '../../models';
import type LookupTable from '../../models/LookupTable';
import type { ContentType, SerializeToXmlContentTypeStructure } from '../../models/ContentType';
import { createLookupTable, noOp, pluckProps } from '../../utils/object';
import {
	FieldUpdate,
	FormsEngineFormApiContextProps,
	FormsEngineItemMetaContextProps,
	StableFormContextProps,
	StableGlobalContextProps
} from '../FormsEngine/lib/formsEngineContext';
import {
	buildSectionExpandedStateAtoms,
	createChangedFieldIdsAtom,
	EMPTY_INVALID_FIELD_IDS,
	getAdditionalFieldsIdsFromDescriptor,
	resolveControlDescriptors,
	setFieldAtoms,
	type ValidatorsData
} from '../FormsEngine/lib/formUtils';
import { isValidElement, ReactNode, RefObject } from 'react';
import { Subject } from 'rxjs';
import { atom } from 'jotai';
import { createFormVisibilityAtoms } from '../FormsEngine/lib/formVisibility';
import { createFormLockReleaseSession } from '../FormsEngine/lib/unlockOnClose';
import { createParsedValueForField } from '../FormsEngine/lib/valueRetrievers';
import { toBooleanString, toColor } from '../../utils/string';
import { getXmlBuilder, valueSerializersLookup } from '../FormsEngine/lib/valueSerializers';
import { nanoid } from 'nanoid';
import { commonDataSourceDescriptors } from './descriptors/dataSources';
import { resolveDataSourceDescriptor } from './catalogDescriptorLookup';
import type { ControlProps } from '../FormsEngine/types';
import { defineMessage, IntlShape, type MessageDescriptor } from 'react-intl';
import TranslationOrText from '../../models/TranslationOrText';
import { getFileNameFromPath } from '../../utils/path';
import type { Dispatch } from 'redux';
import { editController, editTemplate } from '../../state/actions/misc';
import { popDialog, pushDialog } from '../../state/actions/dialogStack';
import type { BuiltInControlType } from '../FormsEngine/lib/controlMap';
import { asArray } from '../../utils/array';
import {
	componentsDataSourceContentTypesPropertyNames,
	normalizeThumbnailFileName,
	systemValidationsKeysMap
} from '../../utils/contentType';
import {
	countLimitEditorOverrides,
	countLimitValidationKeys,
	countLimitsFromEditorValues,
	getCountLimitStorage,
	storageRefreshesVirtualCount,
	virtualCountValidationIds,
	writeCountLimitXml,
	type ItemCountEditorSpec
} from '../../utils/countLimits';
import { XmlKeys } from '../FormsEngine/lib/formConsts';
import { getPossibleTranslation } from '../../utils/i18n';
import { FormatXMLElementFn, PrimitiveType } from 'intl-messageformat';
import { commonControlFieldsDescriptors, defaultDataSourcesSection } from './descriptors/controls/commonDescriptors';
import internalNameDescriptor from './descriptors/controls/internalName';

// TODO: assess which of the utils here should go to utils/contentType.ts, or other places (serializers, etc.)

export const DeserializerNullSymbol = Symbol(null);

export const NEW_FIELD_ID = '{NEW}';
export const NEW_DATASOURCE_ID = '{NEW}';
export const TYPE_TEMPLATE_BASE_PATH = '/templates/web';
export const CONTENT_TYPES_BASE_PATH = '/config/studio/content-types';

// Some properties in ContentTypeField differ from the name in the XML.
// Descriptors for controls, sections, data sources, etc., declare their form fields with the XML name,
// so when mapping a field to its form values, those props with different names need to get mapped.
const contentTypeFieldToXmlNameMap = { name: 'title', helpText: 'help' };

type ContentTypeFieldProperties = keyof ContentTypeField;
const ignoredContentTypeFieldProps: Array<ContentTypeFieldProperties> = [
	'sortable',
	'values',
	'type',
	'rawConstraints'
];

export type TypePropsToEdit = Pick<
	ContentType,
	| 'id'
	| 'name'
	| 'description'
	| 'type'
	| 'thumbnailFileName'
	| 'mergeStrategy'
	| 'quickCreate'
	| 'quickCreatePath'
	| 'hasJsController'
	| 'displayTemplate'
	| 'isHeadless'
	| 'paths'
	| 'allowedRoles'
	| 'sections'
	| 'delete-dependencies'
	| 'copy-dependencies'
	| 'previewable'
>;

type ContentTypeValuesObject = TypePropsToEdit;

export const typePropsToEdit: Array<keyof TypePropsToEdit> = [
	'id',
	'name',
	'description',
	'type',
	'thumbnailFileName',
	'mergeStrategy',
	'quickCreate',
	'quickCreatePath',
	'hasJsController',
	'displayTemplate',
	'isHeadless',
	'paths',
	'allowedRoles',
	'sections',
	'delete-dependencies',
	'copy-dependencies',
	'previewable'
];

// Some system fields resolve to other built-in controls, so we need to map them to the correct type
export const systemFieldsTypesMap: Partial<Record<BuiltInControlType, string>> = {
	[XmlKeys['disabled']]: 'checkbox',
	[XmlKeys['internalName']]: 'input'
};

/**
 * Whether the field is the Internal Name system field as Type Builder stores it: the reserved `internal-name` id with
 * type `input` (see {@link systemFieldsTypesMap}). Type Builder is strict here because it swaps the properties
 * descriptor and the constraints it keeps. FE2's required rules identify the field by id alone, as FE1 did
 * (`isInternalNameField` in FormsEngine/lib/minimumSaveRequirements.ts). See craftersoftware/craftercms#9505.
 */
export function isInternalNameSystemInput(field: Pick<ContentTypeField, 'id' | 'type'> | null | undefined): boolean {
	return field?.id === XmlKeys.internalName && field.type === systemFieldsTypesMap[XmlKeys.internalName];
}

/**
 * Resolves the properties-form descriptor for an existing field, giving the Internal Name system field its dedicated
 * descriptor instead of the generic `input` one.
 *
 * Internal Name is stored in the content type XML as `<type>input</type>` and that is intentional: every blueprint
 * stores it that way, and the stored type is what FE1/FE2 use to render it and what Engine/GraphQL and search expect.
 * Looking the descriptor up by field type alone would therefore hand Internal Name the `input` descriptor, which offers
 * options (e.g. a `required` toggle) that do not apply to it: the field is always required when the type defines it.
 * So, when editing an existing field, identity (`id === 'internal-name'` and stored type `input`) rather than type
 * selects the descriptor. This mirrors what inserting the field already does through {@link systemFieldsTypesMap}.
 * A field with the `internal-name` id but another type is not the system field, so it keeps its own type's descriptor.
 *
 * Alternatives that were considered and rejected: special-casing the Required checkbox in the generic properties form
 * (leaks field identity into a generic form and leaves the wrong descriptor in place), and migrating content types to a
 * new `internal-name` stored type through the Upgrade Manager (breaks the compatibility described above).
 * See craftersoftware/craftercms#9505.
 *
 * Call sites keep their own by-type lookup, and with it their own precedence between built-in and plugin descriptors
 * (it differs between call sites), by passing its result as `descriptorByType`. It is returned for every field that is
 * not the Internal Name system field.
 *
 * @param field The existing field (only `id` and `type` are used).
 * @param descriptorByType The descriptor the caller's lookup by `field.type` found, if any.
 */
export function resolveFieldControlDescriptor(
	field: Pick<ContentTypeField, 'id' | 'type'>,
	descriptorByType?: DescriptorContentType | null
): DescriptorContentType | undefined {
	if (isInternalNameSystemInput(field)) {
		return internalNameDescriptor;
	}
	return descriptorByType ?? undefined;
}

// Some system fields have a pre-set id which is not editable.
export type readOnlyFieldIdsType = 'disabled' | 'file-name' | 'internal-name' | 'placeInNav' | 'navLabel';
export const readOnlyFieldsIds: readOnlyFieldIdsType[] = [
	XmlKeys['disabled'],
	XmlKeys['fileName'],
	XmlKeys['internalName'],
	XmlKeys['placeInNav'],
	XmlKeys['navLabel']
];

// Some system fields have a pre-set id. This map is to map the built-in control type to the id.
export const systemFieldsIdsMap: Partial<Record<BuiltInControlType, readOnlyFieldIdsType>> = {
	[XmlKeys['disabled']]: 'disabled',
	[XmlKeys['fileName']]: 'file-name',
	'auto-filename': 'file-name',
	[XmlKeys['internalName']]: 'internal-name',
	'page-nav-order': 'placeInNav'
	// 'locale-selector: 'locale-selector' // This one doesn't have a pre-set id
};

/** True when the control may only live at the content-type root (`metadata.rootOnly`). */
export function isRootOnlyControl(descriptor?: Pick<PartialContentType, 'metadata'> | null): boolean {
	return Boolean(descriptor?.metadata?.rootOnly);
}

/** True when an existing field may only live at the content-type root: its control is rootOnly, or it uses a reserved system field id (system fields can be stored as plain input/checkbox). */
export function isFieldRootOnly(
	field: Pick<ContentTypeField, 'id'>,
	descriptor?: Pick<PartialContentType, 'metadata'> | null
): boolean {
	return isRootOnlyControl(descriptor) || (readOnlyFieldsIds as string[]).includes(field.id);
}

export function createTypeFormValuesObject(type: ContentType): ContentTypeValuesObject {
	return pluckProps(type, false, ...typePropsToEdit) as ContentTypeValuesObject;
}

/**
 * Creates the form values object for a content type field. It produces a FormsEngine values object
 * for the virtual content type produced for each field.
 **/
export function createTypeFieldValuesObject(field: ContentTypeField): LookupTable<unknown> {
	const values: LookupTable<unknown> = {};
	let property: ContentTypeFieldProperties;
	for (property in field) {
		if (ignoredContentTypeFieldProps.includes(property)) continue;
		if (property === 'fields') {
			values.fields = {};
			for (const fieldId in field.fields) {
				values.fields[fieldId] = createTypeFieldValuesObject(field.fields[fieldId]);
			}
		} else if (property === 'properties') {
			populateFieldPropertiesValues(values, field.properties);
		} else if (property === 'validations') {
			populateFieldValidationsValues(values, field.validations);
		} else {
			// See notes on `contentTypeFieldToXmlNameMap` declaration.
			values[contentTypeFieldToXmlNameMap[property] ?? property] = field[property];
		}
	}
	// Virtual editor fields (checkbox minSize) come from minCount. Property-backed bounds are already copied.
	Object.assign(values, countLimitEditorOverrides(getCountLimitStorage(field.type), field.validations));
	return values;
}

export function populateFieldPropertiesValues(
	values: LookupTable<unknown>,
	properties: ContentTypeField['properties']
): void {
	for (const property in properties ?? {}) {
		if (property === 'plugin') {
			values[property] = properties[property];
			continue;
		}
		const propObject = properties[property];
		values[property] = propObject.value;
	}
}

export function populateFieldValidationsValues(
	values: LookupTable<unknown>,
	validations: ContentTypeField['validations']
): void {
	let validationKey: ValidationKeys;
	for (validationKey in validations ?? {}) {
		// The maxlength property is mapped from properties to `field.validations.maxLength` when parsing the API
		// response to a content type, which makes it be present in both field.properties & field.validations.
		// We're skipping the validation since the properties is the rawest (has the raw XML name `maxlength`)
		// 	TODO: Should we use upgrade manager to remove from properties and into constraints?
		if (validationKey === 'maxLength') continue;
		const validationObject = validations[validationKey as ValidationKeys];
		values[validationKey] = validationObject.value;
	}
}

export function populateDataSourcePropertiesValues(
	values: LookupTable<unknown>,
	properties: ContentTypeField['properties']
): void {
	for (const property in properties ?? {}) {
		if (property === 'plugin') {
			values[property] = properties[property];
			continue;
		}
		values[property] = properties[property];
	}
}

export function createDataSourceValuesObject(datasource: DataSource): LookupTable<unknown> {
	const values: LookupTable<unknown> = {};
	for (const property in datasource) {
		if (property === 'properties') {
			populateDataSourcePropertiesValues(values, datasource.properties);
		} else {
			values[property] = datasource[property];
		}
	}
	return values;
}

// values is a lookup table of values which needs to be set
export function reverseTypeFieldValuesObject(
	field: ContentTypeField,
	values: LookupTable<unknown>,
	descriptor: DescriptorContentType
): ContentTypeField {
	const fieldWithReversedValues: ContentTypeField = { ...field };
	let property: ContentTypeFieldProperties;
	for (property in field) {
		if (ignoredContentTypeFieldProps.includes(property)) continue;

		// It may happen that the original XML doesn't have some properties/validations that the field has (in the descriptor).
		// So we need to ge the defaults from the descriptor to ensure we don't drop them when retrieving the values.
		const defaults = getPropertiesAndValidationsFromDescriptor(descriptor);
		if (property === 'fields') {
			if (values.fields) {
				for (const fieldId in field.fields) {
					fieldWithReversedValues.fields[fieldId] = reverseTypeFieldValuesObject(
						field.fields[fieldId],
						values.fields[fieldId],
						descriptor
					);
				}
			}
		} else if (property === 'properties') {
			fieldWithReversedValues.properties = {};
			const properties = fieldWithReversedValues.properties;
			// 'field.properties' is the result of mapping the content type field (parseLegacyFormDefinitionFields)
			const mergedProperties = { ...defaults.properties, ...(field.properties ?? {}) };
			const datasourceFields = descriptor.fields;

			for (const property in mergedProperties) {
				// A stored property that's no longer in the descriptor would get cleaned/dropped up by this check.
				if (property !== 'plugin' && !(property in values)) {
					continue;
				}
				if (property === 'plugin') {
					properties[property] = mergedProperties[property];
					continue;
				}
				const fieldDescriptor = datasourceFields[property];
				if (!fieldDescriptor) {
					// Drop unknown/obsolete property not present in descriptor. The stored property is no longer defined by the
					// control, so there is nothing to serialize it with; it is dropped on purpose, and silently.
					// Known lossy collision: a stored property named like one of commonControlFieldsDescriptors (title, id,
					// description, help, defaultValue) is also a form value, so it reaches this branch and is deleted on save.
					// Tracked under #9288 (RT-1).
					continue;
				}
				properties[property] = { ...mergedProperties[property] };
				// Serialize field properties
				const serializer = valueSerializersLookup[fieldDescriptor.type];
				properties[property].value = serializer
					? serializer(values[property], { field: fieldDescriptor, contentTypesById: {} })
					: (values[property] as never);
			}
		} else if (property === 'validations') {
			fieldWithReversedValues.validations = { ...field.validations };
			const validations = fieldWithReversedValues.validations;
			const mergedValidations = { ...defaults.validations, ...(field.validations ?? {}) };
			let validationKey: ValidationKeys;
			const countLimitKeys = new Set(countLimitValidationKeys(getCountLimitStorage(field.type)));
			for (validationKey in mergedValidations) {
				// A count-limit constraint is not a runtime validation. Save writes it from minCount.
				if (countLimitKeys.has(validationKey)) continue;
				// The maxlength property is mapped from properties to `field.validations` as `maxLength`.
				const valueKey = validationKey === 'maxLength' ? 'maxlength' : validationKey;
				validations[validationKey as ValidationKeys] = { ...mergedValidations[validationKey as ValidationKeys] };
				// Scoped to Internal Name: its descriptor no longer lists `required` (it is always required, see #9505), so
				// the form has no value for a stored `required`. Keep the stored constraint as is instead of clearing it.
				// Every other control keeps clearing a constraint that has no form value.
				if (isInternalNameSystemInput(field) && !(valueKey in values)) continue;
				validations[validationKey as ValidationKeys].value =
					// TODO: Should we use upgrade manager to remove from properties and into constraints?
					values[valueKey];
			}
		} else {
			// See notes on `contentTypeFieldToXmlNameMap` declaration.
			// @ts-expect-error: TS is unable to determine the match between types here
			fieldWithReversedValues[property] = values[contentTypeFieldToXmlNameMap[property] ?? property];
		}
	}
	// Rebuild virtual minCount/maxCount from editor fields that are not stored as properties.
	const countStorage = getCountLimitStorage(field.type);
	if (countStorage && storageRefreshesVirtualCount(countStorage)) {
		const limits = countLimitsFromEditorValues(countStorage, values);
		const validations = { ...(fieldWithReversedValues.validations ?? {}) };
		for (const name of countLimitValidationKeys(countStorage)) {
			delete validations[name as keyof typeof validations];
		}
		fieldWithReversedValues.validations = validations;
		if (countStorage.min && (countStorage.min.editorFromVirtual || countStorage.min.sources.includes('constraint'))) {
			if (limits.minCount == null) delete validations.minCount;
			else validations.minCount = { id: 'minCount', value: limits.minCount, level: 'required' };
		}
		if (countStorage.max && (countStorage.max.editorFromVirtual || countStorage.max.sources.includes('constraint'))) {
			if (limits.maxCount == null) delete validations.maxCount;
			else validations.maxCount = { id: 'maxCount', value: limits.maxCount, level: 'required' };
		}
	}
	return fieldWithReversedValues;
}

export type DescriptorContentTypeMetadata = {
	suffixes?: string[];
	additionalFields?: string[];
	/** When true, control may only be inserted at the content-type root (not inside repeats/nested fields). E.g. placeInNav / orderDefault_f should not be nested/ */
	rootOnly?: boolean;
};

/**
 * A string, a message descriptor, or a `[descriptor, values]` tuple. Same shape as a field validity message:
 * the tuple's second entry is passed to `formatMessage`, so a tag such as `<a>` can render.
 */
export type DescriptorMessage =
	TranslationOrText | [MessageDescriptor, Record<string, PrimitiveType | FormatXMLElementFn<ReactNode, ReactNode>>?];

export type PartialContentType = Omit<
	Pick<ContentType, 'id' | 'name' | 'description' | 'sections' | 'fields'>,
	'description'
> & {
	dataSources?: DataSource[];
	metadata?: DescriptorContentTypeMetadata;
	/** Plain text, or rich text when `description` was a `[descriptor, values]` tuple. */
	description: ReactNode;
};

export type DescriptorContentType = Pick<ContentType, 'id'> & {
	dataSources?: DataSource[];
	name: TranslationOrText;
	description: DescriptorMessage;
	sections: DescriptorSection[];
	fields: LookupTable<DescriptorField>;
	type?: 'image' | 'item' | 'audio' | 'flash' | 'video' | 'transcoded-video';
	metadata?: DescriptorContentTypeMetadata;
};

export type DescriptorSection = Omit<ContentTypeSection, 'title' | 'description'> & {
	title: TranslationOrText;
	description: TranslationOrText;
};

export type DescriptorField = Omit<ContentTypeField, 'name' | 'description' | 'fields'> & {
	name: TranslationOrText;
	description?: TranslationOrText;
	helpText?: TranslationOrText;
	fields?: LookupTable<DescriptorField>;
	validations: Partial<DescriptorFieldValidations>;
};

export type DescriptorFieldValidationKeys = ValidationKeys | 'root' | 'regex' | 'type' | 'itemCount';

export type DescriptorContentTypeFieldValidation = Omit<ContentTypeFieldValidation, 'id'> & {
	id: DescriptorFieldValidationKeys;
};

export type DescriptorFieldValidations = Record<DescriptorFieldValidationKeys, DescriptorContentTypeFieldValidation>;

export interface TypeBuilderControl<V = unknown> extends Omit<ControlProps<V>, 'field'> {
	field: ContentTypeField & {
		validations: Partial<DescriptorFieldValidations>;
	};
}

export function createEmptyTypeStructure(mixin?: Partial<ContentType>): ContentType {
	return {
		id: null,
		type: undefined,
		name: null,
		description: null,
		dataSources: null,
		displayTemplate: null,
		mergeStrategy: null,
		quickCreate: null,
		quickCreatePath: null,
		hasJsController: null,
		thumbnailFileName: null,
		isHeadless: null,
		paths: null,
		'delete-dependencies': null,
		'copy-dependencies': null,
		previewable: false,
		allowedRoles: [],
		fields: {},
		sections: [],
		...mixin
	};
}

/**
 * The plain-text form of a translated descriptor, for building a `ContentType` from it. `ContentType.description` is a
 * string, while a translated descriptor's may be rich text (e.g. with a link), so it's flattened to its text.
 */
export function toContentTypeMixin(translated: PartialContentType): Partial<ContentType> {
	const { description } = translated;
	return {
		...translated,
		description:
			typeof description === 'string'
				? description
				: description == null || typeof description === 'boolean'
					? null
					: reactNodeToText(description) || null
	};
}

/**
 * Id of the "Basic Properties" section that field and data source panels prepend to the descriptor's own sections.
 * It must differ from the descriptors' `properties` section id, since section ids key the accordions and their
 * expanded state.
 */
export const commonPropertiesSectionId = 'commonProperties';

export function createVirtualTypeForField(
	controlDescriptor: DescriptorContentType,
	formatMessage: IntlShape['formatMessage']
): ContentType {
	const translatedControlDescriptor = applyTranslations(
		{
			...controlDescriptor,
			fields: {
				...commonControlFieldsDescriptors,
				...controlDescriptor.fields
			},
			sections: [
				{
					id: commonPropertiesSectionId,
					color: null,
					title: defineMessage({ defaultMessage: 'Basic Properties' }),
					description: '',
					fields: Object.keys(commonControlFieldsDescriptors),
					expandByDefault: true
				},
				...(controlDescriptor.sections ?? [])
			]
		},
		formatMessage
	);
	return createEmptyTypeStructure(toContentTypeMixin(translatedControlDescriptor));
}

export function createVirtualTypeForSection(
	descriptor: DescriptorContentType,
	formatMessage: IntlShape['formatMessage']
): ContentType {
	const translatedDescriptor = applyTranslations(
		{
			...descriptor,
			fields: descriptor.fields,
			sections: descriptor.sections
		},
		formatMessage
	);
	return createEmptyTypeStructure(toContentTypeMixin(translatedDescriptor));
}

export function createVirtualTypeForDataSource(
	dataSourceDescriptor: DescriptorContentType,
	formatMessage: IntlShape['formatMessage']
): ContentType {
	const translatedDataSourceDescriptor = applyTranslations(
		{
			...dataSourceDescriptor,
			fields: {
				...commonDataSourceDescriptors,
				...dataSourceDescriptor.fields
			},
			sections: [
				{
					id: commonPropertiesSectionId,
					color: null,
					title: defineMessage({ defaultMessage: 'Basic Properties' }),
					description: '',
					fields: Object.keys(commonDataSourceDescriptors),
					expandByDefault: true
				},
				...(dataSourceDescriptor.sections ?? [])
			]
		},
		formatMessage
	);
	return createEmptyTypeStructure(toContentTypeMixin(translatedDataSourceDescriptor));
}

/** Builds a section, filling in the defaults. An id is generated when the given data has none. */
export function createVirtualSection<K extends ContentTypeSection | DescriptorSection>(
	sectionData: Partial<K> & Pick<K, 'title' | 'fields'>
): K {
	const title = JSON.stringify(
		typeof sectionData.title === 'object' ? sectionData.title.defaultMessage : sectionData.title
	);
	return {
		description: '',
		expandByDefault: true,
		...sectionData,
		id: sectionData?.id || nanoid(),
		color: sectionData?.color ?? toColor(title)
	} as K;
}

type VirtualDataSourceFields = (ContentTypeField & { validations: Partial<DescriptorFieldValidations> }) &
	Partial<NewContentTypeField>;
export function createVirtualDataSourceFields(type: ContentType): LookupTable<VirtualDataSourceFields> {
	const dataSourceFields: LookupTable<VirtualDataSourceFields> = {};
	for (const dataSource of type.dataSources ?? []) {
		dataSourceFields[dataSource.id] = {
			...((dataSource as NewDataSource).NEW && { NEW: true }),
			id: dataSource.id,
			type: dataSource.type,
			name: dataSource.title,
			defaultValue: undefined,
			validations: {
				type: createValidation('type', dataSource.interface)
			}
		};
	}
	return dataSourceFields;
}

export const fooStableGlobalContext: StableGlobalContextProps = Object.freeze<StableGlobalContextProps>({
	formsStackData: [],
	api: {
		pushForm: noOp,
		popForm: noOp,
		updateProps: noOp,
		setStateCache: noOp
	},
	rootFormActions: {
		save: () => Promise.resolve()
	},
	lockReleaseSession: createFormLockReleaseSession<StableFormContextProps>()
});

/**
 * A form context for a content type's own definition, as the Type Builder edits it: one value and validity atom per type
 * field, a changed-ids atom of its own, and `originalValues` as the checkpoint. `mixin.fieldUpdates$` lets the caller
 * share an existing stream of {@link FieldUpdate}s; otherwise a new one is created.
 */
export function createVirtualTypeFormContext(
	type: ContentType,
	values: LookupTable<unknown>,
	contentTypesLookup: LookupTable<ContentType>,
	mixin?: Partial<StableFormContextProps>,
	validatorsData?: ValidatorsData
): StableFormContextProps {
	const context = createStableFormContextProps({ type });
	const contextRef: RefObject<StableFormContextProps> = { current: context };
	const contentTypeFields = type.fields;
	const formValues: LookupTable<unknown> = {};
	context.atoms.valueByFieldId = {};
	context.atoms.validationByFieldId = {};
	context.changedFieldIds = createChangedFieldIdsAtom();
	context.originalValues = values;
	context.fieldUpdates$ = mixin?.fieldUpdates$ ?? new Subject<FieldUpdate>();
	Object.values(contentTypeFields).forEach((field) => {
		formValues[field.id] = createParsedValueForField(values[field.id], field, contentTypesLookup);
		setFieldAtoms(contextRef, type, type.fields, field.id, context.atoms, formValues[field.id], validatorsData);
	});
	return context;
}

export function createFieldFormContextApi(): FormsEngineFormApiContextProps {
	const api: FormsEngineFormApiContextProps = {
		rollback() {},
		rollbackField() {},
		setValuesCheckpoint() {}
	};
	return api;
}

export function createFieldItemMetaContext(type: ContentType): FormsEngineItemMetaContextProps {
	const context: FormsEngineItemMetaContextProps = {
		id: '',
		path: '',
		sourceMap: null,
		pathInSite: '',
		contentType: type,
		contentObject: {},
		contentXml: null
	};
	return context;
}

export const createStableFormContextProps = (
	{
		type
	}: {
		type: ContentType;
	},
	createRootTypeSections: boolean = false
) => {
	const context: StableFormContextProps = {
		atoms: {
			expandedStateBySectionId: buildSectionExpandedStateAtoms(type.sections),
			isSubmitting: undefined,
			hasPendingChanges: undefined,
			readonly: undefined,
			lockResult: undefined,
			valueByFieldId: undefined,
			validationByFieldId: undefined,
			versionComment: undefined,
			collapseToC: undefined,
			useCollapsedToC: undefined,
			isLargeContainer: undefined,
			tableOfContentsDrawerOpen: undefined,
			closeAfterSave: undefined,
			minimizeAfterSave: undefined,
			releaseLockOnClose: undefined,
			saveAsDraft: undefined,
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			// Field validation atoms always read this, even where no form controller attaches.
			relevanceVersion: atom(0),
			...createFormVisibilityAtoms()
		},
		itemFormMode: null,
		changedFieldIds: null,
		fieldUpdates$: null,
		itemMeta: createFieldItemMetaContext(type), // TODO: Property may be removed from this context altogether
		originalValues: null,
		props: null,
		state: null,
		affectedPluginControlFields: [],
		formControllerState: null,
		// The virtual form has no content item. It also leaves `dataSourceServices` unset, so each control builds its own.
		getItem: () => null
	};
	if (createRootTypeSections) {
		Object.assign(
			context.atoms.expandedStateBySectionId,
			buildSectionExpandedStateAtoms([defaultDataSourcesSection as ContentTypeSection])
		);
	}
	return context;
};

export function makeIntoTypeFieldStructPath(fieldPath: string): string {
	return fieldPath
		.split('.')
		.map((piece) => `${piece}.fields`)
		.join('.')
		.replace(/.fields$/, '');
}

/**
 * The three form properties Type Builder edits. A parsed type updates those entries in place and
 * keeps every other property where it was. A new type (no snapshot) still writes all three.
 */
function buildFormProperties(type: ContentType): LegacyFormDefinitionProperty[] {
	const canonical: LegacyFormDefinitionProperty[] = [
		{
			label: 'Display Template',
			name: XmlKeys.displayTemplate,
			type: 'template',
			value: type.displayTemplate
		},
		{
			label: 'No Template Required',
			name: XmlKeys.templateNotRequired,
			type: 'boolean',
			value: toBooleanString(type.isHeadless)
		},
		{
			label: 'Merge Strategy',
			name: XmlKeys.mergeStrategy,
			type: 'string',
			value: type.mergeStrategy
		}
	];
	if (!type.formProperties) return canonical;

	const byName = new Map(canonical.map((property) => [property.name, property]));
	const seen = new Set<string>();
	const written = type.formProperties.map((property) => {
		const next = byName.get(property.name);
		if (!next) return property;
		seen.add(property.name);
		const original = typeof property.value === 'string' ? property.value.trim() : '';
		const unchanged =
			property.name === XmlKeys.templateNotRequired
				? (original === 'true') === Boolean(type.isHeadless)
				: (original || null) === (next.value || null);
		// Keep label and type. Only the value changes, and only when the model disagrees.
		return unchanged ? property : { ...property, value: next.value };
	});
	for (const property of canonical) {
		if (seen.has(property.name)) continue;
		const hasValue = property.name === XmlKeys.templateNotRequired ? Boolean(type.isHeadless) : Boolean(property.value);
		if (hasValue) written.push(property);
	}
	return written;
}

/** undefined, or a blank string. A string constraint editor clears to '', not undefined. */
function isClearedConstraintValue(value: unknown): boolean {
	return value === undefined || (typeof value === 'string' && value.trim() === '');
}

/** A stored count of blank or 0 is already "no limit". Leaving it unchanged must not drop the constraint. */
function isUnchangedUnlimitedCount(value: unknown): boolean {
	if (isClearedConstraintValue(value)) return true;
	if (typeof value === 'number') return value === 0;
	return typeof value === 'string' && value.trim() === '0';
}

/** Keep the stored `<type>` when the new value still fits it. A string type fits any value. */
function updatedConstraintType(raw: { type?: string }, update: { type?: string; value: unknown }): string | undefined {
	if (raw.type && valueFitsStoredType(raw.type, update.value)) return raw.type;
	return update.type || raw.type;
}

/** Count-limit constraints always write the storage `constraintType` (checkbox minSize → int). */
function countLimitConstraintType(storage: ReturnType<typeof getCountLimitStorage>, name: string): string | undefined {
	for (const bound of [storage?.min, storage?.max]) {
		if (bound?.name === name && bound.constraintType) return bound.constraintType;
	}
	return undefined;
}

function valueFitsStoredType(storedType: string, value: unknown): boolean {
	if (storedType === 'string') return true;
	if (storedType === 'boolean') {
		return value === true || value === false || value === 'true' || value === 'false';
	}
	if (storedType === 'int' || storedType === 'number') {
		if (typeof value === 'number') return Number.isFinite(value);
		return typeof value === 'string' && value.trim() !== '' && /^-?\d+$/.test(value.trim());
	}
	return true;
}

function allowedRolesXml(roles: string[] | null | undefined): { role: string[] } | undefined {
	const seen = new Set<string>();
	const role: string[] = [];
	for (const entry of roles ?? []) {
		if (typeof entry !== 'string') continue;
		const trimmed = entry.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		role.push(trimmed);
	}
	return role.length > 0 ? { role } : undefined;
}

export function prepareSerializeToXmlTypeObject(
	type: ContentType,
	configDescriptors?: {
		controlDescriptors: LookupTable<DescriptorContentType>;
		dataSourceDescriptors: LookupTable<DescriptorContentType>;
	}
): SerializeToXmlContentTypeStructure {
	const imageThumbnail = normalizeThumbnailFileName(type.thumbnailFileName);
	const allowedRoles = allowedRolesXml(type.allowedRoles);
	return {
		'content-type': type.id,
		title: type.name,
		controller: toBooleanString(type.hasJsController),
		description: type.description,
		objectType: type.type,
		quickCreate: toBooleanString(type.quickCreate),
		quickCreatePath: type.quickCreatePath,
		...(imageThumbnail ? { imageThumbnail } : {}),
		paths: type.paths,
		'delete-dependencies': type['delete-dependencies'],
		'copy-dependencies': type['copy-dependencies'],
		previewable: type.previewable,
		...(allowedRoles ? { 'allowed-roles': allowedRoles } : {}),
		properties: {
			property: buildFormProperties(type)
		},
		sections: {
			section: type.sections.map((section) => ({
				id: section.id,
				title: section.title,
				description: section.description,
				defaultOpen: toBooleanString(section.expandByDefault),
				fields: {
					field: section.fields.map((fieldId) => convertFieldStructToXmlStruct(type.fields[fieldId]))
				},
				color: section.color
			}))
		},
		datasources:
			type.dataSources?.length > 0
				? {
						datasource: type.dataSources?.map((ds) =>
							convertDataSourceStructToXmlStruct(ds, configDescriptors?.dataSourceDescriptors)
						)
					}
				: null
	};
}

export function buildContentTypeXml(serializeTypeStructureObject: SerializeToXmlContentTypeStructure): string {
	const builder = getXmlBuilder({ suppressEmptyNode: true });
	return builder.build({ form: serializeTypeStructureObject });
}

function convertFieldStructToXmlStruct(field: ContentTypeField): Required<LegacyFormDefinitionField> {
	// Count-limit XML comes from the storage table: elements, property types, and positive constraints.
	const countXml = (() => {
		const storage = getCountLimitStorage(field.type);
		return storage ? writeCountLimitXml(storage, field) : undefined;
	})();
	const minOccurs = countXml?.elements.minOccurs ?? (field.properties?.minOccurs?.value as string);
	const maxOccurs = countXml?.elements.maxOccurs ?? (field.properties?.maxOccurs?.value as string);
	const propertiesSource =
		countXml && Object.keys(countXml.properties).length > 0
			? {
					...field.properties,
					...Object.fromEntries(
						Object.entries(countXml.properties).map(([name, written]) => [
							name,
							{ ...field.properties?.[name], ...written }
						])
					)
				}
			: field.properties;

	// 'plugin' comes in 'field.properties'. (see ContentTypeField['properties'], but it's a separate object in the XML.
	let plugin: LegacyFormDefinitionField['plugin'];
	const properties: LegacyFormDefinitionField['properties'] = propertiesSource
		? ({
				property: Object.entries(propertiesSource)
					.filter(([key, value]) => {
						if (key === 'plugin') plugin = value as LegacyFormDefinitionField['plugin'];
						return key !== 'plugin';
					})
					.map(([, value]) => value)
			} as LegacyFormDefinitionField['properties'])
		: undefined;

	const strippedValidationNames = [
		...Object.values(systemValidationsKeysMap),
		...virtualCountValidationIds,
		...componentsDataSourceContentTypesPropertyNames,
		...(countXml?.stripConstraints ?? [])
	];

	const handledConstraints =
		field.validations && Object.keys(field.validations).length > 0
			? Object.values(field.validations)
					.map((validation) => ({
						name: validation.id,
						value: validation.value,
						type: typeof validation.value
					}))
					.filter((validation) => validation.name && !strippedValidationNames.includes(validation.name))
			: [];
	for (const constraint of countXml?.constraints ?? []) {
		const existing = handledConstraints.findIndex((item) => item.name === constraint.name);
		// The table stores the constraint name as a string. The list's name is the validation-id union.
		const written = {
			name: constraint.name as (typeof handledConstraints)[number]['name'],
			value: constraint.value,
			type: constraint.type as (typeof handledConstraints)[number]['type']
		};
		if (existing === -1) handledConstraints.push(written);
		else if (handledConstraints[existing].value === undefined) handledConstraints[existing] = written;
	}
	// Original constraint order. Handled names are updated in place. undefined and a blank string are cleared.
	const handledByName = new Map<string, (typeof handledConstraints)[number]>(
		handledConstraints.map((item) => [item.name, item])
	);
	const countStorage = getCountLimitStorage(field.type);
	// stripConstraints (e.g. repeat `required`) are always dropped. The blank-or-0 keep rule
	// applies only to count-limit constraint names the editor is not writing back.
	const stripConstraintNames = new Set<string>(countStorage?.stripConstraints ?? []);
	const omittedCountConstraintNames = new Set<string>(
		countLimitValidationKeys(countStorage).filter((name) => !handledByName.has(name))
	);
	const seenConstraintNames = new Set<string>();
	const constraintList: Array<(typeof handledConstraints)[number] | LegacyFormDefinitionProperty> = [];
	for (const raw of field.rawConstraints ?? []) {
		if (!raw?.name) continue;
		if (stripConstraintNames.has(raw.name)) continue;
		// A count-limit the editor is not writing back. Keep the stored constraint when this save
		// did not change it: a blank value or 0 already means no limit. A positive stored value
		// with no editor value was cleared, so it is omitted.
		if (omittedCountConstraintNames.has(raw.name) && !isUnchangedUnlimitedCount(raw.value)) continue;
		const update = handledByName.get(raw.name);
		// A cleared editor value must not bring the stored constraint back, or write type "undefined".
		if (update && isClearedConstraintValue(update.value)) continue;
		seenConstraintNames.add(raw.name);
		constraintList.push(
			update
				? {
						...raw,
						value: update.value,
						type: countLimitConstraintType(countStorage, raw.name) ?? updatedConstraintType(raw, update)
					}
				: { ...raw }
		);
	}
	for (const constraint of handledConstraints) {
		if (
			seenConstraintNames.has(constraint.name) ||
			stripConstraintNames.has(constraint.name) ||
			omittedCountConstraintNames.has(constraint.name)
		) {
			continue;
		}
		if (isClearedConstraintValue(constraint.value)) continue;
		constraintList.push(constraint);
	}
	const constraints = constraintList.length > 0 ? { constraint: constraintList } : undefined;

	// Note: `undefined` suppresses nodes in the XML, empty strings doesn't.
	return {
		id: field.id,
		title: field.name,
		description: field.description,
		defaultValue: field.defaultValue,
		type: field.type,
		help: field.helpText,
		// region Repeat Groups
		maxOccurs,
		minOccurs,
		fields: field.fields
			? {
					field: Object.values(field.fields).map((value) => convertFieldStructToXmlStruct(value))
				}
			: undefined,
		// endregion
		plugin,
		properties,
		constraints
	};
}

const propertiesSimpleTypes = ['checkbox', 'input', 'numeric-input'];
function convertDataSourceStructToXmlStruct(
	dataSource: DataSource,
	configDataSourceDescriptors?: LookupTable<DescriptorContentType>
): Required<LegacyDataSource> {
	const descriptor = resolveDataSourceDescriptor(dataSource.type, configDataSourceDescriptors?.[dataSource.type]);
	return {
		id: dataSource.id,
		interface: dataSource.interface,
		title: dataSource.title,
		type: dataSource.type,
		plugin: dataSource.plugin,
		properties: {
			// TODO: Ideally, suppress these objects into simple key-value pairs.
			//   <properties>
			//     <property>
			//       <name>enableSearchExisting</name>
			//       <value>true</value>
			//       <type>boolean</type>
			//     </property>
			//  ===>
			//    <properties>
			//      <enableSearchExisting>true</enableSearchExisting>
			// TODO: note type usage in `services/contentTypes.ts, parseLegacyFormDefinition when parsing the data sources`
			property: Object.entries(dataSource?.properties ?? {}).map(([name, value]) => {
				let type = descriptor?.fields?.[name]?.type ?? typeof value;
				// some properties are simple types, so we need to get the proper type.
				if (propertiesSimpleTypes.includes(type)) {
					type = typeof value;
				}
				return { name, value, type };
			})
		}
	};
}

/** An `itemCount` validation carries its role and, when the control has two bounds, its partner field id. */
export function createValidation(
	key: 'itemCount',
	value: ItemCountEditorSpec,
	level?: ContentTypeFieldValidation['level']
): DescriptorContentTypeFieldValidation;
export function createValidation<T = unknown>(
	key: DescriptorFieldValidationKeys,
	value: T,
	level?: ContentTypeFieldValidation['level']
): DescriptorContentTypeFieldValidation;
export function createValidation<T = unknown>(
	key: DescriptorFieldValidationKeys,
	value: T,
	level?: ContentTypeFieldValidation['level']
): DescriptorContentTypeFieldValidation {
	return {
		id: key,
		value,
		level: level ?? 'required'
	};
}

export function applyTranslations(
	descriptor: DescriptorContentType,
	formatMessage: IntlShape['formatMessage']
): PartialContentType {
	const translatedSections = descriptor.sections.map((section) => ({
		...section,
		title: translateIfMessageDescriptor(section['title'], formatMessage),
		description: translateIfMessageDescriptor(section['description'], formatMessage)
	}));

	const translatedFieldsArray = Object.values(descriptor.fields).map((field) => {
		return {
			...field,
			name: translateIfMessageDescriptor(field['name'], formatMessage),
			description: translateIfMessageDescriptor(field['description'], formatMessage)
		};
	});
	const translatedFieldsLookup = createLookupTable(translatedFieldsArray, 'id');

	return {
		...descriptor,
		name: translateIfMessageDescriptor(descriptor['name'], formatMessage),
		description: formatDescriptorMessage(descriptor.description, formatMessage),
		sections: translatedSections,
		fields: translatedFieldsLookup as unknown as LookupTable<ContentTypeField>
	};
}

/** A string, a descriptor, or a `[descriptor, values]` tuple. Values are passed to `formatMessage`. */
function formatDescriptorMessage(message: DescriptorMessage, formatMessage: IntlShape['formatMessage']): ReactNode {
	if (Array.isArray(message)) {
		const [descriptor, values] = message;
		return formatMessage(descriptor, values);
	}
	return getPossibleTranslation(message, formatMessage) ?? '';
}

export function reactNodeToText(node: ReactNode): string {
	if (typeof node === 'string' || typeof node === 'number') return String(node);
	if (Array.isArray(node)) return node.map(reactNodeToText).join('');
	if (isValidElement<{ children?: ReactNode }>(node)) return reactNodeToText(node.props.children);
	return '';
}

export function translateIfMessageDescriptor(
	titleOrDescriptor: TranslationOrText,
	formatMessage: IntlShape['formatMessage'],
	// TODO: Fix FormatXMLElementFn generics
	values?: Record<string, PrimitiveType | FormatXMLElementFn<any, any>>
): string {
	const value = getPossibleTranslation(titleOrDescriptor, formatMessage, values);
	// TODO: Ignoring non string values. Must adjust to not ignore and actually handle either here or at the consumer level.
	return typeof value === 'string' ? value : '';
}

export function editTypeTemplate(path: string, dispatch: Dispatch) {
	const fileName = getFileNameFromPath(path);
	const pathNoFileName = path.slice(0, path.lastIndexOf(fileName));

	dispatch(
		editTemplate({
			path: pathNoFileName,
			fileName,
			mode: 'ftl',
			openOnSuccess: true
		})
	);
}

export function createTypeTemplate(basePath: string, dispatch, onCreated: (item) => void) {
	const id = nanoid();
	dispatch(
		pushDialog({
			id,
			component: 'craftercms.components.CreateFileDialog',
			props: {
				path: basePath,
				type: 'template',
				onClose: () => dispatch(popDialog({ id })),
				onCreated: (item) => {
					onCreated(item);
					dispatch(popDialog({ id }));
				}
			}
		})
	);
}

export function editTypeController(
	basePath: string,
	contentTypeId: string,
	dispatch: Dispatch,
	type: 'groovy' | 'javascript',
	onSaveSuccess?: () => void
) {
	const fileName = type === 'groovy' ? 'controller.groovy' : 'form-controller.js';
	// If the file is missing, CodeEditor opens empty and creates it on Save (unless createBeforeOpen is set).
	dispatch(
		editController({
			path: `${basePath}${contentTypeId}/`,
			fileName,
			mode: type,
			contentType: contentTypeId,
			openOnSuccess: true,
			onSaveSuccess
		})
	);
}

export const isComposedPath = (path: string): boolean => {
	return path.includes('.');
};

function getSubFieldFromType(parentField: ContentTypeField, fieldIdPath: string): ContentTypeField {
	if (isComposedPath(fieldIdPath)) {
		// If still composed, we need to find the root field and get the field recursively
		const rootFieldId = fieldIdPath.split('.').shift();
		return getSubFieldFromType(parentField.fields[rootFieldId], fieldIdPath.replace(`${rootFieldId}.`, ''));
	} else {
		return parentField.fields[fieldIdPath];
	}
}

export function getFieldFromType(type: ContentType, fieldIdPath: string): ContentTypeField {
	if (isComposedPath(fieldIdPath)) {
		const rootFieldId = fieldIdPath.split('.').shift();
		return getSubFieldFromType(type.fields[rootFieldId], fieldIdPath.replace(`${rootFieldId}.`, ''));
	} else {
		return type.fields[fieldIdPath];
	}
}

/**
 * Returns field IDs that share the same parent as `fieldIdPath` (root or repeat-group siblings),
 * including IDs generated from each sibling's `descriptor.metadata.additionalFields`.
 */
export function getSiblingFieldIds(
	type: ContentType,
	fieldIdPath: string,
	customControlDescriptors?: LookupTable<DescriptorContentType>
): string[] {
	const siblingFields: LookupTable<ContentTypeField> = isComposedPath(fieldIdPath)
		? (getFieldFromType(type, fieldIdPath.split('.').slice(0, -1).join('.'))?.fields ?? {})
		: (type.fields ?? {});
	const descriptors = resolveControlDescriptors(customControlDescriptors);
	const ids: string[] = [];
	for (const [key, field] of Object.entries(siblingFields)) {
		// New drafts are keyed as `{NEW}` while `field.id` is still null; prefer the explicit id when set.
		ids.push(field.id ?? key);
		if (!field.id) continue;
		const descriptor = descriptors[field.type];
		if (descriptor) {
			ids.push(...getAdditionalFieldsIdsFromDescriptor(field.id, descriptor));
		}
	}
	return ids;
}

/** Explicit field ID plus any IDs generated from the control descriptor's additionalFields. */
export function getFieldIdSet(
	fieldId: string,
	fieldType: string,
	customControlDescriptors?: LookupTable<DescriptorContentType>
): string[] {
	if (!fieldId) return [];
	const descriptor = resolveControlDescriptors(customControlDescriptors)[fieldType];
	return descriptor ? [fieldId, ...getAdditionalFieldsIdsFromDescriptor(fieldId, descriptor)] : [fieldId];
}

/**
 * Type used when opening the next artefact form after closing the previous one.
 * Prefer `overrideType` (move/reorder already computed the next type); otherwise use the
 * post-commit type from closeAndCleanup — not the pre-commit React state closure alone.
 */
export function typeForNextArtefactForm(
	overrideType: ContentType | undefined,
	postCloseType: ContentType
): ContentType {
	return overrideType ?? postCloseType;
}

/** Data source IDs used as siblingIds for duplicate variable-name validation. */
export function getDataSourceSiblingIds(type: ContentType): string[] {
	return (type.dataSources ?? []).map((ds) => ds.id);
}

export function getSectionFromType(type: ContentType, sectionId: string): ContentTypeSection | undefined {
	return type.sections.find((section) => section.id === sectionId);
}

export function getPropertiesAndValidationsFromDescriptor(descriptor: DescriptorContentType): {
	properties: ContentTypeField['properties'];
	validations: ContentTypeField['validations'];
} {
	const properties = {};
	const validations = {};
	if (!descriptor || !descriptor.sections || !descriptor.fields) {
		return { properties, validations };
	}

	const sections = createLookupTable(descriptor.sections);
	const propertiesFieldIds = sections.properties?.fields ?? [];
	propertiesFieldIds.forEach((field) => {
		const fieldDescriptor = descriptor.fields?.[field];
		if (!fieldDescriptor) return;
		properties[field] = {
			name: field,
			value: descriptor.fields[field]?.defaultValue,
			type: fieldDescriptor.type
		};
	});

	const constraintsFieldIds = (asArray(sections.constraints?.fields) as DescriptorFieldValidationKeys[]) ?? [];
	constraintsFieldIds.forEach((field) => {
		validations[field] = {
			...createValidation(field, descriptor.fields[field]?.defaultValue)
		};
	});

	return { properties, validations };
}

export function getNewFieldFromDescriptor(
	fieldType: string,
	descriptor: DescriptorContentType,
	configEntry?: { plugin?: FormDefinitionPlugin; descriptor?: DescriptorContentType }
): NewContentTypeField {
	const newField: NewContentTypeField = {
		NEW: true,
		id: systemFieldsIdsMap[fieldType] ?? null,
		name: '',
		helpText: '',
		description: '',
		type: systemFieldsTypesMap[fieldType] ?? fieldType,
		validations: {},
		defaultValue: '',
		properties: {}
	};
	if (!descriptor) return newField;

	if (descriptor.id === 'repeat') newField.fields = {};
	const { properties, validations } = getPropertiesAndValidationsFromDescriptor(descriptor);

	newField.properties = properties;
	newField.validations = validations;
	const plugin = extractPluginLocatorFromConfigEntry(configEntry);
	if (plugin) {
		Object.assign(newField.properties, { plugin });
	}

	return newField;
}

export function extractPluginLocatorFromConfigEntry(
	configEntry?: { plugin?: FormDefinitionPlugin | Record<string, unknown> } & Record<string, unknown>
): FormDefinitionPlugin | undefined {
	if (!configEntry?.plugin || typeof configEntry.plugin !== 'object') return undefined;
	const raw = configEntry.plugin as Record<string, unknown>;
	// ui.xml attribute form: <plugin id type name fileName />; form-definition uses pluginId/filename.
	const type = raw.type;
	const name = raw.name;
	const filename = raw.filename ?? raw.fileName ?? raw.file;
	const pluginId = raw.pluginId ?? raw.id;
	// Same rule as the Forms Engine preload (isControlPluginLocator): type, name and filename are enough. Entries
	// without an id are plugins in the site's plugin folder, which FE1 and the backend always supported (#9656, W10).
	if (
		typeof type === 'string' &&
		typeof name === 'string' &&
		typeof filename === 'string' &&
		type &&
		name &&
		filename
	) {
		return { type, name, filename, ...(typeof pluginId === 'string' && pluginId ? { pluginId } : {}) };
	}
	return undefined;
}
