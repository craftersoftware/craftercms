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
 * `asRelativeTime` replaced moment's `fromNow()` in the login view (the "try again" time of a locked account), the
 * activity dashlets, and nothing else (craftersoftware/craftercms#9658). Two things are checked: that it picks the same unit
 * and amount as `fromNow()` would, using moment as the reference, and the exact wording in each language Studio ships
 * (en, es, de, ko). The strings are the ones `Intl.RelativeTimeFormat` produces with `numeric: 'auto'`, which differ from
 * moment's ("in 1 minute" instead of "in a minute", "tomorrow" instead of "in a day"), so a change in them is a visible
 * change of wording and has to be made on purpose.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import moment from 'moment';
import type { IntlShape } from 'react-intl';
import '../../test/registerTsLoader.mjs';
import { createTestIntl } from '../../test/createTestIntl.mjs';

const { asRelativeTime } = await import('./datetime.ts');

const now = Date.UTC(2026, 11, 9, 12, 0, 0);
const second = 1e3;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;

// Offsets from now, with the wording of each locale.
const cases: Array<{ offset: number; en: string; es: string; de: string; ko: string }> = [
	{ offset: 0, en: 'now', es: 'ahora', de: 'jetzt', ko: '지금' },
	{ offset: 10 * second, en: 'in 10 seconds', es: 'dentro de 10 segundos', de: 'in 10 Sekunden', ko: '10초 후' },
	{ offset: -10 * second, en: '10 seconds ago', es: 'hace 10 segundos', de: 'vor 10 Sekunden', ko: '10초 전' },
	{ offset: 61 * second, en: 'in 1 minute', es: 'dentro de 1 minuto', de: 'in 1 Minute', ko: '1분 후' },
	{ offset: 5 * minute, en: 'in 5 minutes', es: 'dentro de 5 minutos', de: 'in 5 Minuten', ko: '5분 후' },
	{ offset: -30 * minute, en: '30 minutes ago', es: 'hace 30 minutos', de: 'vor 30 Minuten', ko: '30분 전' },
	{ offset: 60 * minute, en: 'in 1 hour', es: 'dentro de 1 hora', de: 'in 1 Stunde', ko: '1시간 후' },
	{ offset: -3 * hour, en: '3 hours ago', es: 'hace 3 horas', de: 'vor 3 Stunden', ko: '3시간 전' },
	{ offset: day, en: 'tomorrow', es: 'mañana', de: 'morgen', ko: '내일' },
	{ offset: -day, en: 'yesterday', es: 'ayer', de: 'gestern', ko: '어제' },
	{ offset: 3 * day, en: 'in 3 days', es: 'dentro de 3 días', de: 'in 3 Tagen', ko: '3일 후' },
	{ offset: -40 * day, en: 'last month', es: 'el mes pasado', de: 'letzten Monat', ko: '지난달' },
	{ offset: 400 * day, en: 'next year', es: 'el próximo año', de: 'nächstes Jahr', ko: '내년' }
];

describe('asRelativeTime', () => {
	for (const locale of ['en', 'es', 'de', 'ko'] as const) {
		it(`words the time in ${locale}`, () => {
			const intl = createTestIntl({ locale });
			for (const { offset, [locale]: expected } of cases) {
				assert.equal(asRelativeTime(now + offset, intl, now), expected, `${locale} ${offset / second}s`);
			}
		});
	}

	it('accepts a Date, a number or a date string', () => {
		const intl = createTestIntl({ locale: 'en' });
		const target = now + 5 * minute;
		assert.equal(asRelativeTime(new Date(target), intl, now), 'in 5 minutes');
		assert.equal(asRelativeTime(target, intl, now), 'in 5 minutes');
		assert.equal(asRelativeTime(new Date(target).toISOString(), intl, now), 'in 5 minutes');
	});

	it('uses the locale of the intl it is given, so the lockout message is not mixed with English', () => {
		const text = asRelativeTime(now + 5 * minute, createTestIntl({ locale: 'de' }), now);
		assert.equal(text, 'in 5 Minuten');
		assert.doesNotMatch(text, /minutes/);
	});

	it('picks the unit and amount moment picks, at every boundary and up to 40 days each way', () => {
		// A moment locale that words an amount as "<sign><amount> <unit>", and an intl that only formats the same way.
		moment.defineLocale('relative-time-probe', {
			relativeTime: {
				future: '+%s',
				past: '-%s',
				s: '%d second',
				ss: '%d second',
				m: '%d minute',
				mm: '%d minute',
				h: '%d hour',
				hh: '%d hour',
				d: '%d day',
				dd: '%d day',
				M: '%d month',
				MM: '%d month',
				y: '%d year',
				yy: '%d year'
			}
		});
		const probe = {
			formatRelativeTime: (value: number, unit: string) => `${value + 0} ${unit}`
		} as unknown as IntlShape;
		const fromMoment = (offset: number) => {
			const [, sign, amount, unit] = moment(now + offset)
				.locale('relative-time-probe')
				.from(moment(now))
				.match(/^([+-])(\d+) (\w+)$/);
			return `${Number(sign + amount) + 0} ${unit}`;
		};
		// Where each unit gives way to the next: 44.5 seconds rounds to 45, and so on. Months are not compared further than
		// that: moment counts calendar months, so its answer depends on the dates, while `asRelativeTime` uses the
		// average month (see the cases above for the wording of months and years).
		const boundaries = [44.5 * second, 44.5 * minute, 21.5 * hour, 25.5 * day];
		const offsets = new Set<number>();
		for (let magnitude = second; magnitude <= 40 * day; magnitude *= 1.003) offsets.add(Math.round(magnitude));
		for (const boundary of boundaries)
			for (const nudge of [-1000, -1, 0, 1, 1000]) offsets.add(Math.round(boundary) + nudge);
		for (const magnitude of offsets) {
			for (const offset of [magnitude, -magnitude]) {
				assert.equal(asRelativeTime(now + offset, probe, now), fromMoment(offset), `${offset / second} seconds`);
			}
		}
	});
});
