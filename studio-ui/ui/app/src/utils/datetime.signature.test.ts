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
 * Compile-time check of the types of every export of `utils/datetime`, which plugins use as
 * `craftercms.utils.datetime`. It has no runtime behavior: the file is erased when Node.js runs the tests, and
 * `tsc -p tsconfig.signatures.json` (the `test:types` script, part of `test`) fails to compile if a parameter or return
 * type changes, if a function stops being synchronous, or if an export is added or removed. Adding or changing an
 * export means updating this list on purpose. The runtime half of the check is in `datetime.test.ts`.
 *
 * The module must be usable without moment-timezone, so only the `Moment` type is borrowed from it.
 */

import type { Moment } from 'moment-timezone';
import type { IntlShape } from 'react-intl';
import type GlobalState from '../models/GlobalState';
import type * as datetime from './datetime';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type LocaleOptions = GlobalState['uiConfig']['locale']['dateTimeFormatOptions'];

// prettier-ignore
export type Signatures = [
	Expect<Equal<typeof datetime.asDayMonthDateTime, (date: string) => string>>,
	Expect<Equal<typeof datetime.asLocalizedDate, (date: string | number | Date, localeCode: string, dateTimeFormatOptions?: LocaleOptions) => string>>,
	Expect<Equal<typeof datetime.asLocalizedDateTime, (date: string | number | Date, localeCode: string, dateTimeFormatOptions?: LocaleOptions) => string>>,
	Expect<Equal<typeof datetime.asRelativeTime, (date: string | number | Date, intl?: IntlShape, now?: number) => string>>,
	Expect<Equal<typeof datetime.convertUtcTimeToTimezone, (utcTime: string, targetTimezone?: string) => string>>,
	Expect<Equal<typeof datetime.create8601String, (date: string, time: string, offset: string) => string>>,
	Expect<Equal<typeof datetime.createAtLeastHalfHourInFutureDate, () => Date>>,
	Expect<Equal<typeof datetime.createTransposedToTimezoneDate, (date: Date | Moment, targetTimezone: string) => Date>>,
	Expect<Equal<typeof datetime.get8601Pieces, (date: string | Date | number | Moment) => string[]>>,
	Expect<Equal<typeof datetime.getFormattedGmtOffsetFromTimezoneOffset, (timezoneOffset: number) => string>>,
	Expect<Equal<typeof datetime.getTimezones, () => datetime.TimezoneDescriptor[]>>,
	Expect<Equal<typeof datetime.getUserLocaleCode, () => string>>,
	Expect<Equal<typeof datetime.getUserTimeZone, () => string>>,
	Expect<Equal<typeof datetime.getZDateOffset, (date: Date | Moment, timezone: string) => string>>,
	Expect<Equal<typeof datetime.isSameDay, (date1: Date, date2: Date) => boolean>>,
	Expect<Equal<typeof datetime.isValidDate, (date: Date) => boolean>>,
	Expect<Equal<keyof typeof datetime, 'asDayMonthDateTime' | 'asLocalizedDate' | 'asLocalizedDateTime' | 'asRelativeTime' | 'convertUtcTimeToTimezone' | 'create8601String' | 'createAtLeastHalfHourInFutureDate' | 'createTransposedToTimezoneDate' | 'get8601Pieces' | 'getFormattedGmtOffsetFromTimezoneOffset' | 'getTimezones' | 'getUserLocaleCode' | 'getUserTimeZone' | 'getZDateOffset' | 'isSameDay' | 'isValidDate'>>
];
