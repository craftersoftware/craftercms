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
 * Tests for the pure parts of `npm-release.mjs`: semver precedence, the dist-tag rule (D-46), the repository check
 * that npm provenance needs and the check that a built manifest's `main` file exists. The first two decide
 * whether a release moves `latest`, so a wrong answer publishes under the wrong tag; the rest of the script (npm,
 * git, Yarn calls) is exercised by its dry run. Run with `node --test scripts/npm-release.test.mjs` from `studio-ui/`.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareVersions, distTagFor, missingMainFile, repositoryError } from './npm-release.mjs';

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

test('distTagFor refuses an older stable version under latest or next unless a line tag is given', () => {
	assert.match(distTagFor('5.0.5', null, '6.0.0').error, /lower than the current latest/);
	assert.deepEqual(distTagFor('5.0.5', 'product-4.7', '6.0.0'), { tag: 'product-4.7', error: null });
	// \`next\` is the head of the prereleases, so an older stable version doesn't belong there either, whatever the tag was
	// asked for by hand.
	assert.match(distTagFor('5.0.5', 'next', '6.0.0').error, /lower than the current latest \(6\.0\.0\).*"next"/);
	// A stable version at or above latest may still be published under another tag by hand.
	assert.deepEqual(distTagFor('6.0.1', 'next', '6.0.0'), { tag: 'next', error: null });
});

test('distTagFor never puts a prerelease on latest', () => {
	assert.match(distTagFor('6.0.0-rc.1', 'latest', '5.0.4').error, /can't be published as "latest"/);
});

test('repositoryError accepts the monorepo as npm writes it, and nothing else', () => {
	const url = 'https://github.com/craftersoftware/craftercms';
	for (const repository of [
		{ type: 'git', url: `git+${url}.git`, directory: 'studio-ui/ui/app/src' },
		{ type: 'git', url: `${url}.git` },
		{ url },
		url
	])
		assert.equal(repositoryError({ repository }), null);
	// The archived repository the packages used to name, a case difference (provenance compares case-sensitively), and
	// a missing field.
	for (const repository of [
		{ type: 'git', url: 'git+https://github.com/craftercms/studio-ui.git' },
		{ type: 'git', url: 'https://github.com/CrafterSoftware/craftercms.git' },
		undefined
	])
		assert.match(repositoryError({ repository }), /expected https:\/\/github\.com\/craftersoftware\/craftercms/);
});

// `--skip-build` reuses what is on disk: uppy's `lib/index.js` is generated and git-ignored, so a package.json beside no
// build output must not pass (#9655).
test('missingMainFile names a main entry the build did not produce, resolving it as Node does', () => {
	const dir = mkdtempSync(join(tmpdir(), 'npm-release-main-'));
	try {
		assert.equal(missingMainFile({ main: 'lib/index.js' }, dir), 'lib/index.js');
		mkdirSync(join(dir, 'lib'));
		// A folder is not the entry; its index.js is.
		assert.equal(missingMainFile({ main: 'lib' }, dir), 'lib');
		writeFileSync(join(dir, 'lib', 'index.js'), '');
		assert.equal(missingMainFile({ main: 'lib/index.js' }, dir), null);
		assert.equal(missingMainFile({ main: './lib/index' }, dir), null, 'without the extension');
		assert.equal(missingMainFile({ main: 'lib' }, dir), null, 'a folder with an index.js');
		assert.equal(missingMainFile({ main: 'lib/other.js' }, dir), 'lib/other.js');
		// No `main`: nothing declared to check.
		assert.equal(missingMainFile({}, dir), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// Package names after `--` are never options (#9661, review): `--publish` there is an unknown package, so a caller that
// splits untrusted input into arguments cannot turn a dry run into a publish. The arguments are chosen so that the script
// stops at argument parsing, before any registry, build or npm call, whether or not the `--` handling works: with it,
// `--publish` is an unknown package; without it, `--` itself is an unknown option. No valid package name is used. The
// second call checks that an unknown option (`--bogus`) is still refused.
test('a package name after -- is never read as an option', () => {
	const run = (...args) =>
		spawnSync(process.execPath, [fileURLToPath(new URL('./npm-release.mjs', import.meta.url)), ...args], {
			encoding: 'utf8'
		});
	const result = run('--', '--publish');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr + result.stdout, /Unknown package\(s\): --publish/);
	assert.match(run('--publish', '--bogus').stderr + '', /Unknown option "--bogus"/);
});
