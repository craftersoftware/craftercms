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

import type { IntlShape } from 'react-intl';
import type { ContentTypeField } from '../../../models/ContentType';
import type { RepeatItem } from './Repeat';
import { formatFieldValue } from '../lib/fieldValueFormatters';
import { XML_ATTRIBUTE_PREFIX } from '../lib/formConsts';
import { nnou } from '../../../utils/object';
import { repeatOccurrenceKeys, type RepeatItemKeys } from '../lib/repeatItemKeys';

/** Longest title and longest summary line, in characters. Longer text ends in an ellipsis. */
const maxTitleLength = 80;
const maxSummaryLength = 120;
/** Most fields a summary lists. */
const maxSummaryFields = 3;
/** Most fields a summary lists when the title is the first `_s`/`_t` field: the three matches less the title. */
const maxTextPostfixSummaryFields = 2;

/** Controls with nothing to tell items apart: nested groups, display-only text and generated ids. */
const hiddenControlTypes: readonly string[] = ['repeat', 'label', 'uuid'];
/** Controls an author types text into. A required one is the best title among the fields named like a title. */
const textControlTypes: readonly string[] = ['input', 'textarea', 'rte'];

const titleLikeId = /title|name|label|heading/i;
const textPostfixId = /_[st]$/;

/** Configured child fields that may be shown, in declaration order. Prefixed XML attributes are not labels. */
export function repeatDisplayFields(fields: Record<string, ContentTypeField> | null | undefined): ContentTypeField[] {
	return Object.values(fields ?? {}).filter(
		(field) => !field.id.startsWith(XML_ATTRIBUTE_PREFIX) && !hiddenControlTypes.includes(field.type)
	);
}

function truncate(text: string, maxLength: number): string {
	// By code point, so an emoji is not cut in half.
	const characters = Array.from(text);
	return characters.length > maxLength
		? `${characters
				.slice(0, maxLength - 1)
				.join('')
				.trimEnd()}…`
		: text;
}

/**
 * The field that names an item, out of its filled fields. The first rule that matches wins:
 * 1. The id contains `title`, `name`, `label` or `heading`. A required text field goes before the others.
 * 2. The id is `key`.
 * 3. The id ends in `_s` or `_t`.
 * 4. Any field.
 * Booleans never name an item: an unset checkbox loads as `false`, which would title a blank item "No".
 */
function findTitleField(item: RepeatItem, filled: readonly ContentTypeField[]): ContentTypeField | undefined {
	const candidates = filled.filter((field) => typeof item[field.id] !== 'boolean');
	const titleLike = candidates.filter((field) => titleLikeId.test(field.id));
	return (
		titleLike.find((field) => textControlTypes.includes(field.type) && Boolean(field.validations?.required?.value)) ??
		titleLike[0] ??
		candidates.find((field) => /^key$/i.test(field.id)) ??
		candidates.find((field) => textPostfixId.test(field.id)) ??
		candidates[0]
	);
}

/** `fields` with the ones that match `idPattern` first. Each group keeps its order. */
function matchingFirst(fields: readonly ContentTypeField[], idPattern: RegExp): ContentTypeField[] {
	return [
		...fields.filter((field) => idPattern.test(field.id)),
		...fields.filter((field) => !idPattern.test(field.id))
	];
}

/**
 * Title and summary for a repeat item, both built from one pass over `fields`. `fields` come from
 * {@link repeatDisplayFields}. An item with nothing to show has a blank title, and the caller names it by position.
 * The summary is `Label: value` for the first filled fields other than the title. A `value` field goes first, as the
 * pair of a `key` title. When the title was picked only for its `_s`/`_t` postfix, the next fields with that postfix
 * go first instead.
 */
export function getRepeatItemDisplay(
	item: RepeatItem,
	fields: readonly ContentTypeField[],
	intl?: IntlShape
): { title: string; summary: string } {
	const formatted = new Map(fields.map((field) => [field, formatFieldValue(field, item, intl)]));
	// Show a checkbox when it is set, including `false`. Skip it when the value is missing.
	const filled = fields.filter((field) => formatted.get(field) !== '' && nnou(item[field.id]));
	const titleField = findTitleField(item, filled);
	const title = titleField ? truncate(formatted.get(titleField) ?? '', maxTitleLength) : '';
	// Exclude the title field from the summary.
	const rest = filled.filter((field) => field !== titleField);
	const isTextPostfixTitle =
		titleField &&
		!titleLikeId.test(titleField.id) &&
		!/^key$/i.test(titleField.id) &&
		textPostfixId.test(titleField.id);
	// The title was generated just picking the first text field (no title matches), so the summary is the next text fields.
	const summaryFields = isTextPostfixTitle
		? matchingFirst(rest, textPostfixId).slice(0, maxTextPostfixSummaryFields)
		: matchingFirst(rest, /^value$/i).slice(0, maxSummaryFields);
	const summary = summaryFields.map((field) => `${field.name || field.id}: ${formatted.get(field) ?? ''}`).join(' · ');
	return { title, summary: truncate(summary, maxSummaryLength) };
}

/**
 * Title for a repeat item. `fields` come from {@link repeatDisplayFields}. See {@link findTitleField} for the choice.
 * An item with nothing to show is blank, and the caller names it by position.
 */
export function getRepeatItemTitle(item: RepeatItem, fields: readonly ContentTypeField[], intl?: IntlShape): string {
	return getRepeatItemDisplay(item, fields, intl).title;
}

/**
 * Summary for a repeat item: `Label: value` for the first filled fields other than the title. `fields` come from
 * {@link repeatDisplayFields}. A `value` field goes first, as the pair of a `key` title. When the title was picked
 * only for its `_s`/`_t` postfix, the next fields with that postfix go first instead.
 */
export function getRepeatItemSummary(item: RepeatItem, fields: readonly ContentTypeField[], intl?: IntlShape): string {
	return getRepeatItemDisplay(item, fields, intl).summary;
}

/**
 * The array to store after a reorder, built from `current` (the stored array). Each sorted row's `key` is the
 * occurrence key of the item it showed, so a row finds its item even if the array moved since the list was built, and
 * both occurrences of an item stored twice are kept. A key that no longer matches an item is dropped, and an item the
 * list did not name stays at the end.
 * Returns `current` when the order is unchanged, so a no-op reorder does not mark the repeat dirty.
 */
export function reorderRepeatItems(
	current: readonly RepeatItem[],
	sorted: ReadonlyArray<{ key: string }>,
	keys: RepeatItemKeys<RepeatItem>
): RepeatItem[] {
	const rowKeys = repeatOccurrenceKeys(current, keys);
	const byKey = new Map<string, RepeatItem>();
	current.forEach((item, index) => byKey.set(rowKeys[index], item));
	const used = new Set<string>();
	const next: RepeatItem[] = [];
	for (const { key } of sorted) {
		if (!byKey.has(key) || used.has(key)) continue;
		used.add(key);
		next.push(byKey.get(key));
	}
	current.forEach((item, index) => {
		if (!used.has(rowKeys[index])) next.push(item);
	});
	return next.length === current.length && next.every((item, index) => item === current[index])
		? (current as RepeatItem[])
		: next;
}
