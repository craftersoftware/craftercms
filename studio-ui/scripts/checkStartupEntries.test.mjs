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
 * Tests for checkStartupEntries.mjs: a page entry must import the modules it needs directly, never a barrel.
 * Each test builds a tiny app (index.html, pages/, src/) in a temp folder and runs the check over it.
 * Run with `node --test scripts/checkStartupEntries.test.mjs` from studio-ui.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { findBarrelImports, findEntries, relativeSpecifiers } from './checkStartupEntries.mjs';

const dirs = [];
afterEach(() => dirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

// Writes { 'relative/path': 'contents' } into a new temp app folder and returns it
function app(files) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-entries-'));
	dirs.push(dir);
	for (const [name, contents] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), contents);
	}
	return dir;
}

const page = (entry) => `<html><body><script type="module" src="/src/${entry}"></script></body></html>`;
// What components/index.ts looks like: many modules re-exported through one file
const barrel = "export * from './A';\nexport * from './B';\n";
// What components/A/index.ts looks like: one module re-exported twice, which is a direct import
const componentIndex = "export { default } from './A';\nexport * from './A';\n";
const baseFiles = {
	'src/components/index.ts': barrel,
	'src/components/A/index.ts': componentIndex,
	'src/components/A/A.tsx': 'export default 1; export const a = 1;',
	'src/components/B/index.ts': componentIndex.replaceAll('./A', './B'),
	'src/components/B/B.tsx': 'export default 2;'
};

describe('findBarrelImports', () => {
	test('reports an entry that imports a folder barrel, naming the entry and the import', () => {
		const dir = app({
			...baseFiles,
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import { A, B } from './components';"
		});
		const problems = findBarrelImports(dir);
		assert.equal(problems.length, 1);
		assert.match(
			problems[0],
			/src[\\/]main\.settings\.tsx imports '\.\/components', a barrel that re-exports 2 modules/
		);
	});

	test('reports a barrel file next to the entry, a parent folder barrel and the index.html entry', () => {
		const dir = app({
			...baseFiles,
			'index.html': page('main.tsx'),
			'pages/one.html': page('nested/main.one.tsx'),
			'src/main.tsx': "import { x } from './utils';",
			'src/utils.ts': "export * from './a';\nexport { b } from './b';",
			'src/a.ts': 'export const a = 1;',
			'src/b.ts': 'export const b = 1;',
			'src/nested/main.one.tsx': "import { A } from '../components';"
		});
		assert.equal(findBarrelImports(dir).length, 2);
	});

	test('accepts direct imports, a component index.ts and modules that merely export', () => {
		const dir = app({
			...baseFiles,
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx':
				"import A from './components/A';\nimport { B } from './components/B/B';\nimport { util } from './util';",
			'src/util.ts': "export const util = 1;\nexport { default as a } from './components/A';"
		});
		assert.deepEqual(findBarrelImports(dir), []);
	});

	test('ignores type-only, dynamic, package and alias imports', () => {
		const dir = app({
			...baseFiles,
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': [
				"import type { A } from './components';",
				"import { type B } from 'react';",
				"const lazy = () => import('./components');",
				"import 'studio-main';",
				"// import { A } from './components';",
				"/* import { A } from './components'; */"
			].join('\n')
		});
		assert.deepEqual(findBarrelImports(dir), []);
	});

	test('reports an entry that does not exist', () => {
		const dir = app({ 'pages/settings.html': page('main.missing.tsx') });
		assert.match(findBarrelImports(dir)[0], /main\.missing\.tsx does not exist/);
	});
});

describe('findEntries', () => {
	test('finds the module scripts of index.html and of the pages, however deep', () => {
		const dir = app({
			'index.html': page('main.tsx'),
			'pages/a.html': page('main.a.tsx'),
			'pages/deep/b.html': page('main.b.tsx'),
			'pages/plain.html': '<script src="/js/classic.js"></script>'
		});
		assert.deepEqual(
			findEntries(dir)
				.map(({ entry }) => path.basename(entry))
				.sort(),
			['main.a.tsx', 'main.b.tsx', 'main.tsx']
		);
	});
});

describe('relativeSpecifiers', () => {
	test('reads multi-line imports and side-effect imports', () => {
		const source =
			"import {\n\ta,\n\tb\n} from './multi';\nimport './effect';\nexport * as ns from '../up';\nimport x from 'pkg';";
		assert.deepEqual(relativeSpecifiers(source), ['./multi', './effect', '../up']);
		assert.deepEqual(relativeSpecifiers(source, { reexportsOnly: true }), ['../up']);
	});
});
