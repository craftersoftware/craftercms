/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import type { Moment } from 'moment-timezone';
import { defineMessages } from 'react-intl';
import type { IntlShape } from 'react-intl';
import { getCurrentIntl } from './i18n';
import type GlobalState from '../models/GlobalState';

/*
 * This module is part of the startup bundle: `uiConfig` reads the user's locale from it, and `env/studioUI.ts` exposes
 * the whole module to plugins as `craftercms.utils.datetime`. It must not import `moment` or `moment-timezone`, which
 * would add about 800 KB (58 KB gzip, mostly timezone data) to every page that loads Studio. The timezone functions
 * here use `Intl` instead, so they stay synchronous with unchanged signatures. The `Moment` type is imported as a
 * type only, and `Moment` arguments are used through their public `format()` and `valueOf()`.
 *
 * Rejected alternatives, which either leave moment in the startup bundle or break the public API:
 * - Loading moment-timezone lazily: the exports are synchronous and plugins call them directly, so they would need to
 *   become async or return wrong values until the load finishes.
 * - Moving the timezone functions to a second module: they are exports of this module and of the plugin global, so
 *   either they are re-exported (and moment is bundled again) or the public API breaks.
 * - A ready promise loaded at idle: the signatures stay the same but the behavior does not, since a call made too
 *   early would fail.
 *
 * Moment is still used by the lazily loaded date pickers and audit screens, which load it as a separate chunk.
 * `scripts/checkStartupGraph.mjs` fails if moment becomes reachable from an entry's static imports.
 *
 * See craftersoftware/craftercms#9658 (W12).
 */

const translations = defineMessages<{
	ordinals: { day: number | bigint };
}>({
	ordinals: {
		id: 'dateTime.ordinals',
		defaultMessage: '{day, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}'
	}
});

export interface TimezoneDescriptor {
	name: string;
	offset: string;
}

let sortedTimezones: TimezoneDescriptor[];

/**
 * Creates a lookup that builds one `Intl.DateTimeFormat` per timezone name, on first use. Constructing a formatter is
 * much more expensive than calling it, and the same few zones are formatted repeatedly. An unknown name throws a
 * `RangeError` when the formatter is built, which is cached as `null` so callers can fall back.
 **/
function createTimezoneFormatterLookup(create: (timeZone: string) => Intl.DateTimeFormat) {
	const formatters = new Map<string, Intl.DateTimeFormat | null>();
	return (timeZone: string): Intl.DateTimeFormat | null => {
		if (!formatters.has(timeZone)) {
			try {
				formatters.set(timeZone, create(timeZone));
			} catch {
				formatters.set(timeZone, null);
			}
		}
		return formatters.get(timeZone);
	};
}

const getOffsetFormatter = createTimezoneFormatterLookup(
	(timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
);

const getClockFormatter = createTimezoneFormatterLookup(
	(timeZone) =>
		new Intl.DateTimeFormat('en-GB', {
			timeZone,
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hourCycle: 'h23'
		})
);

/**
 * Returns the list of all timezones with their current offset, sorted by offset. The list is built on first call
 * (not at module evaluation) since building it formats every timezone name, which is costly for something that is
 * not needed to render the first page.
 *
 * The names are the standard IANA names the browser supports (`Intl.supportedValuesOf('timeZone')`) plus `UTC`. Legacy
 * aliases such as `US/Eastern` are not listed, although they are still accepted wherever a timezone name is an input.
 **/
export const getTimezones = (): TimezoneDescriptor[] => {
	if (!sortedTimezones) {
		const now = new Date();
		const names = new Set(['UTC', ...Intl.supportedValuesOf('timeZone')]);
		const timeZones: TimezoneDescriptor[] = Array.from(names, (name) => ({
			name,
			offset: getZDateOffset(now, name)
		}));
		sortedTimezones = timeZones.sort((a, b) => (parseInt(a.offset) > parseInt(b.offset) ? 1 : -1));
	}
	return sortedTimezones;
};

export function asDayMonthDateTime(date: string): string {
	const parts = getCurrentIntl().formatDateToParts(date, {
		month: 'long',
		day: 'numeric',
		weekday: 'long',
		year: 'numeric'
	});
	return `${parts[0].value} ${parts[2].value} ${getCurrentIntl().formatMessage(translations.ordinals, {
		day: Number(parts[4].value)
	})} ${parts[6].value} @ ${getCurrentIntl().formatTime(date)}`;
}

export function asLocalizedDateTime(
	date: string | number | Date,
	localeCode: string,
	dateTimeFormatOptions?: GlobalState['uiConfig']['locale']['dateTimeFormatOptions']
): string {
	return new Intl.DateTimeFormat(localeCode, dateTimeFormatOptions).format(new Date(date));
}

/**
 * Same as `asLocalizedDateTime`, but discarding the time portion of the configured format options.
 **/
export function asLocalizedDate(
	date: string | number | Date,
	localeCode: string,
	dateTimeFormatOptions?: GlobalState['uiConfig']['locale']['dateTimeFormatOptions']
): string {
	return asLocalizedDateTime(date, localeCode, {
		...dateTimeFormatOptions,
		timeStyle: undefined,
		hour: undefined,
		minute: undefined,
		second: undefined,
		fractionalSecondDigits: undefined,
		dayPeriod: undefined,
		timeZoneName: undefined
	});
}

export function getUserTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function getUserLocaleCode(): string {
	return Intl.DateTimeFormat().resolvedOptions().locale;
}

/**
 * Create ISO 8601 string
 **/
export const create8601String = (date: string, time: string, offset: string) => `${date}T${time}${offset}`;

/**
 * Returns an array as ['yyyy-mm-dd', 'hh:mm:ss', '+/-nn:nn'] out of a ISO 8601 date string
 **/
export const get8601Pieces = (date: string | Date | number | Moment) => {
	// A Moment keeps the offset it carries (e.g. one set with `tz()`). Anything else is expressed in local time.
	const format = isMoment(date) ? date.format() : toLocal8601(toDate(date));
	// Trying to match either:
	//  - 2024-10-31T10:30:00+01:00
	//  - 2024-10-31T09:30:00Z
	const pieces = format.match(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(.{6}|.)/);
	return [pieces[1], pieces[2], pieces[3]];
};

// ISO 8601 date-only forms: `2025`, `2025-06`, `2025-06-01`.
const isoDateOnly = /^\d{4}(?:-\d{2}){0,2}$/;

/**
 * `new Date(value)`, except that a date-only ISO string is read as local midnight. `Date` reads it as UTC midnight (the
 * ES date-time string format), which is the day before west of UTC, while moment, which this module used before
 * (craftersoftware/craftercms#9658), read it as local, as `Date` does for a date-time without an offset. Adding the time
 * keeps that reading; strings with a time or an offset, numbers and `Date`s are unchanged.
 */
function toDate(value: string | Date | number): Date {
	return typeof value === 'string' && isoDateOnly.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
}

function isMoment(value: unknown): value is Moment {
	return typeof (value as Moment)?.format === 'function';
}

/**
 * Formats a date as ISO 8601 in the local timezone with its offset (e.g. 2024-10-31T10:30:00+01:00).
 **/
function toLocal8601(date: Date): string {
	const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
	return `${local.toISOString().slice(0, 19)}${getFormattedGmtOffsetFromTimezoneOffset(date.getTimezoneOffset())}`;
}

export function isSameDay(date1: Date, date2: Date) {
	return (
		date1.getFullYear() === date2.getFullYear() &&
		date1.getMonth() === date2.getMonth() &&
		date1.getDate() === date2.getDate()
	);
}

/**
 * Returns the Z offset (e.g. +01:00) from the offset number that represents the difference,
 * in minutes, between this date as evaluated in the UTC time zone, and the same date as evaluated
 * in the local time zone
 **/
export function getFormattedGmtOffsetFromTimezoneOffset(timezoneOffset: number): string {
	const offsetHours = Math.floor(Math.abs(timezoneOffset) / 60);
	const offsetMinutes = Math.abs(timezoneOffset) % 60;
	const sign = timezoneOffset <= 0 ? '+' : '-';
	return `${sign}${String(offsetHours).padStart(2, '0')}:${String(offsetMinutes).padStart(2, '0')}`; // e.g., "+02:00"
}

/**
 * Returns true if the date object is a valid date, false otherwise
 **/
export function isValidDate(date: Date): boolean {
	return date instanceof Date && !isNaN(date.getTime());
}

/**
 * Returns the Z offset (e.g. +01:00) of a timezone name, considering daylight savings of the date. An invalid date
 * returns 'Invalid date'. An unknown timezone name returns the offset of the local timezone.
 **/
export function getZDateOffset(date: Date | Moment, timezone: string): string {
	if (!timezone) return '';
	const instant = new Date(date.valueOf());
	if (!isValidDate(instant)) return 'Invalid date';
	const formatter = getOffsetFormatter(timezone);
	if (!formatter) return getFormattedGmtOffsetFromTimezoneOffset(instant.getTimezoneOffset());
	// The offset part is 'GMT' for UTC, otherwise 'GMT+05:30'. Some locales use U+2212 as the minus sign.
	const name = formatter.formatToParts(instant).find((part) => part.type === 'timeZoneName').value;
	return name === 'GMT' ? '+00:00' : name.slice(3).replace('\u2212', '-');
}

/**
 * Creates a Date object that's the same moment in time as the original date but expressed in the target timezone
 **/
export function createTransposedToTimezoneDate(date: Date | Moment, targetTimezone: string): Date {
	const pieces = get8601Pieces(date);
	const targetOffset = getZDateOffset(date, targetTimezone);
	const dateString = create8601String(pieces[0], pieces[1], targetOffset);
	return new Date(dateString);
}

/**
 * Creates a date that's at least half hour from now.
 **/
export function createAtLeastHalfHourInFutureDate(): Date {
	const reference = new Date();
	const date = new Date();
	date.setHours(date.getHours() + 1);
	date.setMinutes(0, 0, 0);
	const diffMs = date.getTime() - reference.getTime();
	if (diffMs < 1800000) {
		date.setMinutes(date.getMinutes() + 30);
	}
	return date;
}

/**
 * Convert a time string from UTC to a custom timezone. The time is placed on today's date, so the timezone's current
 * daylight savings rule applies. An unknown timezone name leaves the time as it is (UTC).
 * @param utcTime {string} The time string in HH:MM:SS format.
 * @param targetTimezone {string} The target timezone.
 * @returns {string} The time string in the target timezone, or 'Invalid date' if `utcTime` is not a valid time.
 */
export function convertUtcTimeToTimezone(utcTime: string, targetTimezone: string = getUserTimeZone()): string {
	const [, hours, minutes, seconds = '0'] = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/.exec(utcTime ?? '') ?? [];
	if (hours == null || Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return 'Invalid date';
	const date = new Date();
	date.setUTCHours(Number(hours), Number(minutes), Number(seconds), 0);
	return (getClockFormatter(targetTimezone) ?? getClockFormatter('UTC')).format(date);
}

/**
 * Describes how far a date is from now in the words of the locale of `intl` (e.g. "in 5 minutes", "2 hours ago",
 * "tomorrow"). The unit is picked with the same cut-offs moment's `fromNow()` uses: under 45 seconds is seconds, under
 * 45 minutes is minutes, under 22 hours is hours, under 26 days is days, under 11 months is months, and anything
 * longer is years. Like `fromNow()`, each amount is rounded to the nearest whole unit. Unlike `fromNow()`, months and
 * years are of average length (moment counts calendar months), and the wording comes from the locale data of the
 * browser, so it differs from moment's (e.g. "in 1 minute" instead of "in a minute") and is translated into every
 * language `Intl` supports.
 * @param date The date to describe, in the past or the future.
 * @param intl The IntlShape that provides the locale, defaults to Studio's current one.
 * @param now The reference time in milliseconds, defaults to the current time.
 **/
export function asRelativeTime(
	date: string | number | Date,
	intl: IntlShape = getCurrentIntl(),
	now: number = Date.now()
): string {
	const difference = new Date(date).getTime() - now;
	const elapsed = Math.abs(difference);
	const seconds = Math.round(elapsed / 1e3);
	const minutes = Math.round(elapsed / 6e4);
	const hours = Math.round(elapsed / 3.6e6);
	const days = Math.round(elapsed / 8.64e7);
	const months = Math.round(elapsed / 2629746e3);
	const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] =
		seconds < 45
			? [seconds, 'second']
			: minutes < 45
				? [minutes, 'minute']
				: hours < 22
					? [hours, 'hour']
					: days < 26
						? [days, 'day']
						: months < 11
							? [months, 'month']
							: [Math.round(elapsed / 31556952e3), 'year'];
	return intl.formatRelativeTime(Math.sign(difference) * amount, unit, { numeric: 'auto' });
}
