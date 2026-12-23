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

import type { ContentTypeField } from '../models/ContentType';

export function arrayFieldExtractor(value: unknown): unknown[] {
	// Controls needn't worry about packaging as `items: { item: [] }`, but when it first gets deserialised, it will have that format.
	return Array.isArray(value) ? value : ((value as Record<'item', unknown[]>)?.item ?? []);
}

/** True for a non-null, non-array object: the only item shape the repeat and node selector consumers accept. */
export function isJsonItemEntry(entry: unknown): entry is Record<string, unknown> {
	return entry !== null && typeof entry === 'object' && !Array.isArray(entry);
}

/**
 * Item-list retriever for controls whose default value can be a JSON string. A string is the field's default
 * value (see retrieveFieldValue). Stored XML deserializes to an object, or to ''.
 */
export function itemListWithJsonDefaultExtractor(
	value: unknown,
	ctx?: { readonly field?: Readonly<Pick<ContentTypeField, 'id' | 'type'>> }
): unknown[] {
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
