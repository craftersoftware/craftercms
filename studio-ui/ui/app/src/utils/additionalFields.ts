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

import LookupTable from '../models/LookupTable';
import { ContentTypeField } from '../models/ContentType';

/** Control descriptors that may declare `metadata.additionalFields` (ui.xml plugin controls). */
export type AdditionalFieldsControlLookup = LookupTable<{
	metadata?: { additionalFields?: readonly string[] | null };
}>;

/** uiConfig has finished loading for the active site (controls may still be empty). */
export function isUiConfigReadyForCompanions(uiConfig: {
	isFetching: boolean | null;
	currentSite?: string | null;
}): boolean {
	return uiConfig.isFetching === false && Boolean(uiConfig.currentSite);
}

/**
 * Guest XML must not be parsed until content types exist and uiConfig has settled.
 * A failed uiConfig fetch counts as settled so Preview is not stuck; companions then rely on the `_tz` fallback.
 */
export function canParseGuestContent(
	contentTypesById: object | null | undefined,
	uiConfig: { isFetching: boolean | null; currentSite?: string | null; error?: unknown }
): boolean {
	if (!contentTypesById) return false;
	if (uiConfig.isFetching !== false) return false;
	return Boolean(uiConfig.currentSite) || uiConfig.error != null;
}

/** Replaces every `{id}` in an additionalFields template with the parent field id. Text without `{id}` is kept verbatim. */
export function processAdditionalFieldMacro(parentFieldId: string, fieldId: string): string {
	return fieldId.replaceAll('{id}', parentFieldId);
}

/** Expands descriptor `metadata.additionalFields` values for one field id. */
export function expandAdditionalFieldTemplates(
	fieldId: string,
	descriptorAdditionalFields: readonly string[] | null | undefined
): string[] {
	if (!descriptorAdditionalFields?.length) return [];
	return descriptorAdditionalFields.map((additionalField) => processAdditionalFieldMacro(fieldId, additionalField));
}

/**
 * Form-definition ids are authoritative. Descriptor additionalFields only backfill ids that were never
 * persisted; an empty descriptor does not clear stored ids, and a persisted id that differs from
 * the descriptor is kept.
 */
export function mergeAdditionalFieldIds(
	fieldId: string,
	persisted: readonly string[] | null | undefined,
	descriptorAdditionalFields: readonly string[] | null | undefined
): string[] {
	const persistedAdditionalFields = persisted ?? [];
	const expandedAdditionalFields = expandAdditionalFieldTemplates(fieldId, descriptorAdditionalFields);
	if (expandedAdditionalFields.length === 0) return [...persistedAdditionalFields];
	const seen = new Set(persistedAdditionalFields);
	const missingAdditionalFields: string[] = [];
	for (const additionalFieldId of expandedAdditionalFields) {
		if (seen.has(additionalFieldId)) continue;
		seen.add(additionalFieldId);
		missingAdditionalFields.push(additionalFieldId);
	}
	if (missingAdditionalFields.length === 0) return [...persistedAdditionalFields];
	return [...persistedAdditionalFields, ...missingAdditionalFields];
}

/**
 * True when `tagName` is a companion of a sibling field (not a content-type field itself).
 * `field.additionalFields` is filled in the store from uiConfig control templates.
 * Also accepts legacy `{id}_tz` when a sibling `{id}` exists, so date-time stays quiet when
 * uiConfig has no date-time descriptor (built-in `{id}_tz` lives on the code descriptor, not in controls).
 */
export function isCompanionFieldTag(tagName: string, fields: LookupTable<ContentTypeField> | undefined): boolean {
	if (!fields) return false;
	for (const field of Object.values(fields)) {
		if (field.additionalFields?.includes(tagName)) return true;
	}
	return tagName.endsWith('_tz') && Boolean(fields[tagName.replace(/_tz$/, '')]);
}

function sameIds(current: readonly string[] | undefined, next: readonly string[] | undefined): boolean {
	if (current === next) return true;
	const left = current ?? [];
	const right = next ?? [];
	return left.length === right.length && left.every((id, index) => id === right[index]);
}

/**
 * Expands each field's control templates into `additionalFields`, including repeat groups and other
 * nested fields. The list is replaced from the current controls (a later uiConfig wins). Ids already
 * on the field are not consulted: form-definition does not supply them.
 * Returns the same lookup when nothing changed.
 */
export function projectFieldCompanionIds(
	fields: LookupTable<ContentTypeField> | undefined,
	controls: AdditionalFieldsControlLookup | null | undefined
): LookupTable<ContentTypeField> | undefined {
	if (!fields) return fields;
	let changed = false;
	const next: LookupTable<ContentTypeField> = {};
	for (const [key, field] of Object.entries(fields)) {
		const nested = projectFieldCompanionIds(field.fields, controls);
		const templates = field.id ? controls?.[field.type]?.metadata?.additionalFields : undefined;
		const merged = field.id ? mergeAdditionalFieldIds(field.id, undefined, templates) : [];
		const additionalFields = merged.length > 0 ? merged : undefined;
		if (sameIds(field.additionalFields, additionalFields) && nested === field.fields) {
			next[key] = field;
			continue;
		}
		changed = true;
		const projected: ContentTypeField = { ...field, fields: nested ?? field.fields };
		if (additionalFields) projected.additionalFields = additionalFields;
		else delete projected.additionalFields;
		next[key] = projected;
	}
	return changed ? next : fields;
}

/**
 * Root-reducer step: when content types and uiConfig are both loaded, `byId` carries expanded companion ids.
 * Same state reference when nothing changed, so `useContentTypes()` stays stable apart from real changes.
 */
export function applyCompanionFields<
	T extends { byId: LookupTable<{ fields?: LookupTable<ContentTypeField> }> | null }
>(
	contentTypes: T,
	uiConfig: {
		isFetching: boolean | null;
		currentSite?: string | null;
		controls?: AdditionalFieldsControlLookup | null;
	}
): T {
	if (!contentTypes.byId || !isUiConfigReadyForCompanions(uiConfig)) return contentTypes;
	const byId = projectContentTypeLookup(contentTypes.byId, uiConfig.controls);
	if (!byId || byId === contentTypes.byId) return contentTypes;
	return { ...contentTypes, byId };
}

/** Projects companion ids onto every content type. Same `byId` reference when nothing changed. */
export function projectContentTypeLookup<T extends { fields?: LookupTable<ContentTypeField> }>(
	byId: LookupTable<T> | null | undefined,
	controls: AdditionalFieldsControlLookup | null | undefined
): LookupTable<T> | null | undefined {
	if (!byId) return byId;
	let changed = false;
	const next: LookupTable<T> = {};
	for (const [id, contentType] of Object.entries(byId)) {
		const fields = projectFieldCompanionIds(contentType.fields, controls);
		if (fields === contentType.fields) {
			next[id] = contentType;
			continue;
		}
		changed = true;
		next[id] = { ...contentType, fields };
	}
	return changed ? next : byId;
}
