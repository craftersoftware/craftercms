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

// Covers `scanStudioUI` of generateCode.js (craftersoftware/craftercms#9655), the one walk of the folders behind the
// legacy global `src/env/studioUI.ts`: what it lists for services, utils, components and icons, and what it does when two
// component folders share a last name (`FormsEngine/components` and `ContentTypeManagement/components`). The generated
// object literal keeps the LAST such key, so the scan must report the path that survives (and not both), or the registry
// would serve a path whose module the global does not hold. It runs on a fixture `src` tree, not on Studio's own.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

const { scanStudioUI } = createRequire(import.meta.url)('./generateCode.js');
const src = mkdtempSync(join(tmpdir(), 'scan-'));
after(() => rmSync(src, { recursive: true, force: true }));
const files = [
	'services/index.ts',
	'services/audit.ts',
	'services/contentApi.ts',
	'services/audit.test.ts',
	'utils/index.ts',
	'utils/ajax.ts',
	'utils/ui.tsx',
	'utils/xml.ts',
	'utils/ajax.test.ts',
	'icons/index.ts',
	'icons/Sites.tsx',
	'components/index.ts',
	'components/Alpha/index.ts',
	'components/Zed/index.ts',
	'components/Alpha/lib/index.ts',
	'components/Zed/lib/index.ts',
	'components/Zed/Only/index.ts'
];
for (const file of files) {
	mkdirSync(dirname(join(src, file)), { recursive: true });
	writeFileSync(join(src, file), '');
}

describe('scanStudioUI', () => {
	const scan = scanStudioUI(src);

	it('lists services and utils by file, without index files, tests or the utils the global leaves out', () => {
		assert.deepEqual(scan.services, [
			{ key: 'audit', path: 'services/audit', kind: 'module' },
			{ key: 'contentApi', path: 'services/contentApi', kind: 'module' }
		]);
		assert.deepEqual(scan.utils, [
			{ key: 'ajax', path: 'utils/ajax', kind: 'module' },
			{ key: 'ui', path: 'utils/ui', kind: 'module' }
		]);
		assert.deepEqual(scan.icons, [{ key: 'Sites', path: 'icons/Sites', kind: 'component' }]);
	});

	it('lists components by folder and sub-folder, keyed by the last folder name', () => {
		assert.ok(scan.components.some(({ key, path }) => key === 'Alpha' && path === 'components/Alpha'));
		assert.ok(scan.components.some(({ key, path }) => key === 'Only' && path === 'components/Zed/Only'));
		assert.ok(scan.components.every(({ kind }) => kind === 'component'));
	});

	it('keeps only the path that survives when two folders share a last name: the later one', () => {
		const libs = scan.components.filter(({ key }) => key === 'lib');
		assert.deepEqual(libs, [{ key: 'lib', path: 'components/Zed/lib', kind: 'component' }]);
		assert.equal(new Set(scan.components.map(({ key }) => key)).size, scan.components.length, 'one entry per key');
	});
});
