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
 * Tests for the pure parts of `npm-release.mjs`: semver precedence and the dist-tag rule (D-46). They are what decides
 * whether a release moves `latest`, so a wrong answer publishes under the wrong tag; the rest of the script (npm,
 * git, Yarn calls) is exercised by its dry run. Run with `node --test scripts/npm-release.test.mjs` from `studio-ui/`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, distTagFor } from './npm-release.mjs';

test('compareVersions orders by semver precedence, prereleases before their release', () => {
	const ordered = [
		'5.0.4',
		'6.0.0-alpha.0',
		'6.0.0-alpha.2',
		'6.0.0-alpha.10',
		'6.0.0-alpha.beta',
		'6.0.0-beta',
		'6.0.0-rc.1',
		'6.0.0',
		'6.0.1',
		'6.1.0',
		'10.0.0'
	];
	for (let i = 1; i < ordered.length; i++)
		assert.ok(compareVersions(ordered[i - 1], ordered[i]) < 0, `${ordered[i - 1]} < ${ordered[i]}`);
	assert.equal(compareVersions('6.0.0', '6.0.0'), 0);
});

test('distTagFor: prerelease goes to next, stable to latest', () => {
	assert.deepEqual(distTagFor('6.0.0-alpha.1', null, '5.0.4'), { tag: 'next', error: null });
	assert.deepEqual(distTagFor('6.0.0', null, '5.0.4'), { tag: 'latest', error: null });
	assert.deepEqual(distTagFor('1.0.0', null, undefined), { tag: 'latest', error: null }); // first publish
});

test('distTagFor refuses to move latest backwards unless a line tag is given', () => {
	assert.match(distTagFor('5.0.5', null, '6.0.0').error, /lower than the current latest/);
	assert.deepEqual(distTagFor('5.0.5', 'product-4.7', '6.0.0'), { tag: 'product-4.7', error: null });
});

test('distTagFor never puts a prerelease on latest', () => {
	assert.match(distTagFor('6.0.0-rc.1', 'latest', '5.0.4').error, /can't be published as "latest"/);
});
