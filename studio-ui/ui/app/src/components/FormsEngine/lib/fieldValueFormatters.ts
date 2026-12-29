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

import { defineMessages, type IntlShape } from 'react-intl';
import type { ContentTypeField } from '../../../models/ContentType';
import { getFileNameFromPath } from '../../../utils/path';
import type { BuiltInControlType } from './controlMap';

const messages = defineMessages({
	yes: { id: 'words.yes', defaultMessage: 'Yes' },
	no: { id: 'words.no', defaultMessage: 'No' }
});

export interface FieldValueFormatterContext {
	field: ContentTypeField;
	item?: Record<string, unknown>;
	intl?: IntlShape;
}

export type FieldValueFormatter = (value: unknown, ctx: FieldValueFormatterContext) => string;

/**
 * Per-control display formatters used to render field values as short single-line text (e.g. repeat item titles and
 * summaries).
 */
export const fieldValueFormatterLookup: Partial<Record<BuiltInControlType, FieldValueFormatter>> = {
	'aws-file-upload': awsFileValueFormatter,
	checkbox: booleanValueFormatter,
	'checkbox-group': checkboxGroupValueFormatter,
	colorPicker: textValueFormatter,
	'date-time': dateTimeValueFormatter,
	dropdown: textValueFormatter,
	'image-picker': mediaFileNameFormatter,
	input: textValueFormatter,
	'node-selector': nodeSelectorValueFormatter,
	'numeric-input': numberValueFormatter,
	rte: rteValueFormatter,
	textarea: textValueFormatter,
	time: timeValueFormatter,
	'transcoded-video-picker': transcodedVideoValueFormatter,
	'video-picker': mediaFileNameFormatter
};

/**
 * Formats a field's value in `item` as single-line display text, or `''` when there is nothing to show.
 * Registered controls use {@link fieldValueFormatterLookup}; other controls fall back to primitive formatting.
 */
export function formatFieldValue(field: ContentTypeField, item: Record<string, unknown>, intl?: IntlShape): string {
	const formatter = Object.hasOwn(fieldValueFormatterLookup, field.type)
		? fieldValueFormatterLookup[field.type as BuiltInControlType]
		: undefined;
	return (formatter ?? defaultValueFormatter)(item[field.id], { field, item, intl });
}

function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

function fileNameFromPath(path: string): string {
	return normalizeWhitespace(getFileNameFromPath(path.split(/[?#]/, 1)[0].replace(/\/+$/, '')));
}

export function textValueFormatter(value: unknown): string {
	return typeof value === 'string' ? normalizeWhitespace(value) : '';
}

export function numberValueFormatter(value: unknown): string {
	return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

export function booleanValueFormatter(value: unknown, { intl }: FieldValueFormatterContext): string {
	if (typeof value !== 'boolean') return '';
	if (intl) return intl.formatMessage(value ? messages.yes : messages.no);
	return value ? 'Yes' : 'No';
}

const rteBlockSelector =
	'address, article, aside, blockquote, caption, dd, details, dialog, div, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hgroup, hr, li, main, menu, nav, ol, p, pre, section, summary, table, td, th, tr, ul';

export function rteValueFormatter(value: unknown): string {
	if (typeof value !== 'string' || !value.trim()) return '';
	const doc = new DOMParser().parseFromString(value, 'text/html');
	doc.body.querySelectorAll('script, style').forEach((node) => node.remove());
	doc.body.querySelectorAll('br').forEach((br) => br.replaceWith(' '));
	doc.body.querySelectorAll(rteBlockSelector).forEach((el) => {
		el.before(' ');
		el.after(' ');
	});
	return normalizeWhitespace(doc.body.textContent ?? '');
}

export function dateTimeValueFormatter(value: unknown, { field, item, intl }: FieldValueFormatterContext): string {
	if (typeof value !== 'string' || !value.trim()) return '';
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return '';
	// Match DateTime.tsx: time only when showTime is true; date when showDate is true, or when time is off.
	const showTime = field.properties?.showTime?.value === true;
	const showDate = field.properties?.showDate?.value === true || !showTime;
	const rawTimeZone = item?.[`${field.id}_tz`];
	const timeZone = typeof rawTimeZone === 'string' && rawTimeZone.trim() ? rawTimeZone.trim() : undefined;
	const options: Intl.DateTimeFormatOptions = {
		...(showDate ? { dateStyle: 'medium' } : {}),
		...(showTime ? { timeStyle: 'short' } : {})
	};
	try {
		return new Intl.DateTimeFormat(intl?.locale, timeZone ? { ...options, timeZone } : options).format(date);
	} catch {
		return new Intl.DateTimeFormat(intl?.locale, options).format(date);
	}
}

export function timeValueFormatter(value: unknown, { intl }: FieldValueFormatterContext): string {
	if (typeof value !== 'string') return '';
	const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
	if (!match) return '';
	const date = new Date();
	date.setHours(Number(match[1]), Number(match[2]), Number(match[3] ?? 0), 0);
	return new Intl.DateTimeFormat(intl?.locale, { timeStyle: 'short' }).format(date);
}

export function checkboxGroupValueFormatter(value: unknown): string {
	if (!Array.isArray(value) || value.length === 0) return '';
	return value
		.map((entry) => {
			if (!entry || typeof entry !== 'object') return '';
			const record = entry as Record<string, unknown>;
			const raw = record.value_smv ?? record.key;
			return typeof raw === 'string' ? normalizeWhitespace(raw) : '';
		})
		.filter(Boolean)
		.join(', ');
}

export function mediaFileNameFormatter(value: unknown): string {
	return typeof value === 'string' && value.trim() ? fileNameFromPath(value) : '';
}

export function awsFileValueFormatter(value: unknown): string {
	const file = value as { key?: string; url?: string } | null | undefined;
	return mediaFileNameFormatter(file?.key) || mediaFileNameFormatter(file?.url);
}

export function transcodedVideoValueFormatter(value: unknown): string {
	const videos = value as Array<{ url?: string }> | null | undefined;
	const name = mediaFileNameFormatter(videos?.[0]?.url);
	return name && videos.length > 1 ? `${name} +${videos.length - 1}` : name;
}

export function nodeSelectorValueFormatter(value: unknown): string {
	const items = value as Array<{ key?: string; value?: string }> | null | undefined;
	if (!Array.isArray(items) || items.length === 0) return '';
	const first = items[0];
	const name = textValueFormatter(first?.value) || mediaFileNameFormatter(first?.key);
	return name && items.length > 1 ? `${name} +${items.length - 1}` : name;
}

export function defaultValueFormatter(value: unknown, ctx: FieldValueFormatterContext): string {
	if (typeof value === 'string') return textValueFormatter(value);
	if (typeof value === 'number') return numberValueFormatter(value);
	if (typeof value === 'boolean') return booleanValueFormatter(value, ctx);
	return '';
}
