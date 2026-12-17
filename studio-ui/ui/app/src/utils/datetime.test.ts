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
 * The timezone functions of `utils/datetime` used to be written with moment-timezone and are now written with `Intl`,
 * so that moment is not part of the startup bundle (craftersoftware/craftercms#9658). This test keeps the old behavior as
 * the reference: `reference` below is the previous moment-based code, and every function is compared against it for
 * several kinds of input, in several process timezones, and across daylight saving changes. moment-timezone stays a
 * dependency for the lazily loaded pickers, so it is available here.
 *
 * It also freezes the public surface of the module, which plugins use as `craftercms.utils.datetime`: the export
 * names, the number of declared parameters of each function, and that nothing became asynchronous. Parameter and
 * return types are checked at compile time by `datetime.signature.test.ts`.
 *
 * The comparisons use moment's bundled timezone data against the data of the Node.js version running the test (ICU),
 * and the two are released separately, so they can disagree about the current or coming rules of a zone. For example,
 * moment-timezone's 2026f data has America/Havana on UTC-4 all year while the 2026e data of Node 24 still switches it
 * to UTC-5 in winter. Every comparison is therefore made on dates of a past year (2025), whose rules no longer change:
 * the zone sweeps pass those dates, and `convertUtcTimeToTimezone`, which always uses today's date, runs with the
 * clock set to a day in January and a day in July of 2025 (`onDaysOf2025`), so both halves of the year are covered and
 * the result does not depend on the day the test runs.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import moment from 'moment-timezone';
import '../../test/registerTsLoader.mjs';

const datetime = await import('./datetime.ts');
const {
	convertUtcTimeToTimezone,
	createTransposedToTimezoneDate,
	get8601Pieces,
	getTimezones,
	getZDateOffset,
	getFormattedGmtOffsetFromTimezoneOffset
} = datetime;

const reference = {
	getZDateOffset: (date: moment.MomentInput, timezone: string) =>
		timezone ? moment(date).clone().tz(timezone).format('Z') : '',
	get8601Pieces: (date: moment.MomentInput) => {
		const pieces = moment(date)
			.format()
			.match(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(.{6}|.)/);
		return [pieces[1], pieces[2], pieces[3]];
	},
	createTransposedToTimezoneDate: (date: moment.MomentInput, timezone: string) => {
		const pieces = reference.get8601Pieces(date);
		return new Date(`${pieces[0]}T${pieces[1]}${reference.getZDateOffset(date, timezone)}`);
	},
	convertUtcTimeToTimezone: (utcTime: string, timezone: string) =>
		moment.utc(utcTime, 'HH:mm:ss').tz(timezone).format('HH:mm:ss')
};

// Zones with unusual offsets or daylight saving rules, plus aliases and UTC.
const trickyZones = [
	'UTC',
	'America/Costa_Rica',
	'America/New_York',
	'US/Eastern',
	'America/St_Johns',
	'Europe/Madrid',
	'Asia/Kolkata',
	'Asia/Kathmandu',
	'Australia/Lord_Howe',
	'Pacific/Chatham',
	'Pacific/Kiritimati'
];
// The process timezones the local-time functions run under.
const processZones = ['UTC', 'America/Costa_Rica', 'Europe/Madrid', 'Asia/Kolkata', 'Australia/Lord_Howe'];
const hourMs = 3600e3;
const startOf2025 = Date.UTC(2025, 0, 1);
// Every 5th hour of 2025 covers all the daylight saving changes with an offset of a few hours.
const hoursOf2025 = Array.from({ length: Math.ceil((365 * 24) / 5) }, (_, i) => startOf2025 + i * 5 * hourMs + 1234);
// One date per month of 2025 for the sweep over every zone.
const monthsOf2025 = Array.from({ length: 12 }, (_, month) => Date.UTC(2025, month, 15, 12));
const originalTimezone = process.env.TZ;

/** Runs `check` with the clock (`Date`) set to noon UTC of a day in January and of a day in July 2025 */
function onDaysOf2025(check: () => void) {
	for (const now of [Date.UTC(2025, 0, 15, 12), Date.UTC(2025, 6, 15, 12)]) {
		mock.timers.enable({ apis: ['Date'], now });
		try {
			check();
		} finally {
			mock.timers.reset();
		}
	}
}

function inputsFor(time: number) {
	return [
		new Date(time),
		time,
		new Date(time).toISOString(),
		moment(time),
		moment(time).tz('Asia/Tokyo'),
		moment.utc(time)
	];
}

function describeInput(input: unknown) {
	return moment.isMoment(input) ? `moment(${input.format()})` : String(input);
}

describe('datetime without moment', () => {
	afterEach(() => {
		if (originalTimezone === undefined) delete process.env.TZ;
		else process.env.TZ = originalTimezone;
	});

	it('getZDateOffset matches moment for every supported zone', () => {
		for (const zone of getTimezones().map((descriptor) => descriptor.name)) {
			for (const time of monthsOf2025) {
				assert.equal(getZDateOffset(new Date(time), zone), reference.getZDateOffset(time, zone), `${zone} ${time}`);
			}
		}
	});

	it('getZDateOffset matches moment around daylight saving changes, for every kind of input', () => {
		for (const zone of trickyZones) {
			for (const time of hoursOf2025) {
				for (const input of inputsFor(time)) {
					if (typeof input === 'string') continue;
					assert.equal(
						getZDateOffset(input as Date, zone),
						reference.getZDateOffset(input, zone),
						`${zone} ${describeInput(input)}`
					);
				}
			}
		}
	});

	it('getZDateOffset handles no zone, an invalid date and an unknown zone as moment did', () => {
		assert.equal(getZDateOffset(new Date(), ''), '');
		assert.equal(getZDateOffset(new Date(), undefined), '');
		assert.equal(getZDateOffset(new Date(NaN), 'Europe/Madrid'), 'Invalid date');
		assert.equal(getZDateOffset(moment.invalid(), 'Europe/Madrid'), 'Invalid date');
		const logged = mock.method(console, 'error', () => undefined);
		try {
			for (const zone of processZones) {
				process.env.TZ = zone;
				const date = new Date(Date.UTC(2025, 6, 1));
				assert.equal(getZDateOffset(date, 'Not/AZone'), reference.getZDateOffset(date, 'Not/AZone'), zone);
			}
		} finally {
			logged.mock.restore();
		}
	});

	it('getZDateOffset reads offsets that a browser words differently from Node.js', () => {
		// Some browsers word a zero offset as plain "GMT" (Node.js says "GMT+00:00"), and some use U+2212 as the minus sign.
		// The zones are not used by any other test, since a formatter is kept for each zone once it is built.
		const reported: Record<string, string> = { 'Etc/UCT': 'GMT', 'Etc/GMT+3': 'GMT\u221203:00' };
		const RealDateTimeFormat = Intl.DateTimeFormat;
		Intl.DateTimeFormat = class {
			timeZone: string;
			constructor(_locale: string, options: Intl.DateTimeFormatOptions) {
				this.timeZone = options.timeZone;
			}
			formatToParts() {
				return [{ type: 'timeZoneName', value: reported[this.timeZone] }];
			}
		} as unknown as typeof Intl.DateTimeFormat;
		try {
			assert.equal(getZDateOffset(new Date(0), 'Etc/UCT'), '+00:00');
			assert.equal(getZDateOffset(new Date(0), 'Etc/GMT+3'), '-03:00');
		} finally {
			Intl.DateTimeFormat = RealDateTimeFormat;
		}
	});

	it('get8601Pieces matches moment in every process timezone, for every kind of input', () => {
		for (const zone of processZones) {
			process.env.TZ = zone;
			for (const time of hoursOf2025) {
				for (const input of inputsFor(time)) {
					assert.deepEqual(
						get8601Pieces(input as Date),
						reference.get8601Pieces(input),
						`${zone} ${describeInput(input)}`
					);
				}
			}
		}
	});

	it('get8601Pieces reads date-only strings as local midnight, as moment did', () => {
		for (const zone of processZones) {
			process.env.TZ = zone;
			for (const input of ['2025-06-01', '2025-01-15', '2025-06', '2025']) {
				assert.deepEqual(get8601Pieces(input), reference.get8601Pieces(input), `${zone} ${input}`);
			}
		}
		process.env.TZ = 'America/New_York';
		assert.deepEqual(get8601Pieces('2025-06-01'), ['2025-06-01', '00:00:00', '-04:00']);
	});

	it('get8601Pieces keeps the offset of a moment and still throws on an invalid date', () => {
		assert.equal(get8601Pieces(moment(0).tz('Asia/Kolkata'))[2], '+05:30');
		assert.equal(get8601Pieces(moment(0).utcOffset(-90))[2], '-01:30');
		assert.throws(() => get8601Pieces(new Date(NaN)));
		assert.throws(() => reference.get8601Pieces(new Date(NaN)));
	});

	it('createTransposedToTimezoneDate matches moment in every process timezone', () => {
		for (const processZone of processZones) {
			process.env.TZ = processZone;
			for (const zone of trickyZones) {
				for (const time of hoursOf2025.filter((_, i) => i % 7 === 0)) {
					for (const input of inputsFor(time)) {
						if (typeof input === 'string') continue;
						assert.equal(
							createTransposedToTimezoneDate(input as Date, zone).getTime(),
							reference.createTransposedToTimezoneDate(input, zone).getTime(),
							`${processZone} ${zone} ${describeInput(input)}`
						);
					}
				}
			}
		}
	});

	it('convertUtcTimeToTimezone matches moment for every supported zone', () => {
		const times = ['00:00:00', '01:02:03', '1:2:3', '10:30', '12:00:00', '13:45:30', '23:59:59', '10:30:15.5'];
		const zones = getTimezones().map((descriptor) => descriptor.name);
		onDaysOf2025(() => {
			for (const zone of zones) {
				for (const time of times) {
					assert.equal(
						convertUtcTimeToTimezone(time, zone),
						reference.convertUtcTimeToTimezone(time, zone),
						`${zone} ${time} on ${new Date().toISOString()}`
					);
				}
			}
		});
	});

	it('convertUtcTimeToTimezone defaults to the local zone and handles invalid input as moment did', () => {
		onDaysOf2025(() => {
			for (const zone of processZones) {
				process.env.TZ = zone;
				assert.equal(convertUtcTimeToTimezone('10:30:00'), reference.convertUtcTimeToTimezone('10:30:00', zone), zone);
			}
		});
		for (const invalid of ['', 'abc', '25:00:00', '10:60:00', '10:30:61', undefined, null]) {
			assert.equal(convertUtcTimeToTimezone(invalid, 'Asia/Tokyo'), 'Invalid date', String(invalid));
			if (typeof invalid === 'string') {
				assert.equal(reference.convertUtcTimeToTimezone(invalid, 'Asia/Tokyo'), 'Invalid date', invalid);
			}
		}
		const logged = mock.method(console, 'error', () => undefined);
		try {
			assert.equal(convertUtcTimeToTimezone('10:30:15', 'Not/AZone'), '10:30:15');
			assert.equal(reference.convertUtcTimeToTimezone('10:30:15', 'Not/AZone'), '10:30:15');
		} finally {
			logged.mock.restore();
		}
	});

	it('getTimezones lists UTC and each standard zone once, sorted by offset, with its current offset', () => {
		const timezones = getTimezones();
		const names = timezones.map((descriptor) => descriptor.name);
		assert.equal(new Set(names).size, names.length);
		assert.ok(names.includes('UTC'));
		assert.ok(names.includes('America/Costa_Rica'));
		assert.ok(!names.includes('US/Eastern'));
		assert.equal(getTimezones(), timezones, 'built once');
		const hours = timezones.map((descriptor) => parseInt(descriptor.offset));
		assert.deepEqual(
			hours,
			[...hours].sort((a, b) => a - b)
		);
		const now = new Date();
		for (const { name, offset } of timezones) {
			assert.match(offset, /^[+-]\d{2}:\d{2}$/, name);
			assert.equal(offset, getZDateOffset(now, name), name);
		}
	});

	it('getFormattedGmtOffsetFromTimezoneOffset is the offset the local-time functions use', () => {
		assert.equal(getFormattedGmtOffsetFromTimezoneOffset(0), '+00:00');
		assert.equal(getFormattedGmtOffsetFromTimezoneOffset(360), '-06:00');
		assert.equal(getFormattedGmtOffsetFromTimezoneOffset(-330), '+05:30');
	});
});

describe('datetime public surface', () => {
	// The number of declared parameters before the first optional one, per exported function.
	const functions: Record<string, number> = {
		asDayMonthDateTime: 1,
		asLocalizedDate: 3,
		asLocalizedDateTime: 3,
		asRelativeTime: 1,
		convertUtcTimeToTimezone: 1,
		create8601String: 3,
		createAtLeastHalfHourInFutureDate: 0,
		createTransposedToTimezoneDate: 2,
		get8601Pieces: 1,
		getFormattedGmtOffsetFromTimezoneOffset: 1,
		getTimezones: 0,
		getUserLocaleCode: 0,
		getUserTimeZone: 0,
		getZDateOffset: 2,
		isSameDay: 2,
		isValidDate: 1
	};

	it('exports exactly the known names', () => {
		assert.deepEqual(Object.keys(datetime).sort(), Object.keys(functions).sort());
	});

	it('keeps the number of parameters of every function', () => {
		for (const [name, length] of Object.entries(functions)) {
			assert.equal(typeof datetime[name], 'function', name);
			assert.equal(datetime[name].length, length, name);
		}
	});

	it('returns plain values, never promises', () => {
		const date = new Date(Date.UTC(2025, 5, 1, 12));
		const results = [
			datetime.asLocalizedDate(date, 'en-US'),
			datetime.asLocalizedDateTime(date, 'en-US'),
			datetime.convertUtcTimeToTimezone('10:30:00', 'Asia/Tokyo'),
			datetime.create8601String('2025-06-01', '12:00:00', 'Z'),
			datetime.createAtLeastHalfHourInFutureDate(),
			datetime.createTransposedToTimezoneDate(date, 'Asia/Tokyo'),
			datetime.get8601Pieces(date),
			datetime.getFormattedGmtOffsetFromTimezoneOffset(0),
			datetime.getTimezones(),
			datetime.getUserLocaleCode(),
			datetime.getUserTimeZone(),
			datetime.getZDateOffset(date, 'Asia/Tokyo'),
			datetime.isSameDay(date, date),
			datetime.isValidDate(date)
		];
		for (const result of results) {
			assert.equal(typeof (result as { then?: unknown })?.then, 'undefined');
		}
	});
});
