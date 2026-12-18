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
import { barrelThreshold, findBarrelImports, findEntries, relativeSpecifiers } from './checkStartupEntries.mjs';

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
// What components/index.ts looks like: many modules (barrelThreshold of them here) re-exported through one file.
// Its folders after A and B are plain modules, since only the number of re-exported modules matters.
const others = Array.from({ length: barrelThreshold - 2 }, (_, i) => `M${i}`);
const barrel = ['A', 'B', ...others].map((name) => `export * from './${name}';\n`).join('');
// What components/A/index.ts looks like: one module re-exported twice, which is a direct import
const componentIndex = "export { default } from './A';\nexport * from './A';\n";
const baseFiles = {
	'src/components/index.ts': barrel,
	'src/components/A/index.ts': componentIndex,
	'src/components/A/A.tsx': 'export default 1; export const a = 1;',
	'src/components/B/index.ts': componentIndex.replaceAll('./A', './B'),
	'src/components/B/B.tsx': 'export default 2;',
	...Object.fromEntries(others.map((name) => [`src/components/${name}.ts`, `export const ${name} = 1;`]))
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
			new RegExp(
				`src[\\\\/]main\\.settings\\.tsx imports '\\./components', a barrel that re-exports ${barrelThreshold} modules`
			)
		);
		assert.match(problems[0], /import the module you need directly, as in '\.\/components\/Name'$/);
	});

	test('suggests a <specifier>/Name path only for a folder import, not for a file barrel or an explicit index', () => {
		const dir = app({
			...baseFiles,
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import { x } from './utils';\nimport * as all from './index';",
			'src/utils.ts': "export * from './components';",
			'src/index.ts': "export * from './components';"
		});
		const problems = findBarrelImports(dir);
		assert.equal(problems.length, 2);
		problems.forEach((problem) =>
			assert.match(problem, /a barrel that re-exports another barrel: import the module you need directly$/)
		);
		assert.ok(!problems.some((problem) => problem.includes("'./index/Name'") || problem.includes("'./utils/Name'")));
	});

	test('reports a barrel of 39 modules, the size of the smallest real one (icons), whatever barrelThreshold is', () => {
		// A literal count, not one derived from barrelThreshold, so raising the threshold past the real barrels fails here
		const icons = Array.from({ length: 39 }, (_, i) => `Icon${i}`);
		const dir = app({
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import { Icon0 } from './icons';",
			'src/icons/index.ts': icons.map((name) => `export { default as ${name} } from './${name}';`).join('\n'),
			...Object.fromEntries(icons.map((name) => [`src/icons/${name}.tsx`, 'export default 1;']))
		});
		const problems = findBarrelImports(dir);
		assert.equal(problems.length, 1);
		assert.match(problems[0], /imports '\.\/icons', a barrel that re-exports 39 modules/);
	});

	test('reports a barrel file next to the entry, a parent folder barrel and the index.html entry', () => {
		const dir = app({
			...baseFiles,
			'index.html': page('main.tsx'),
			'pages/one.html': page('nested/main.one.tsx'),
			'src/main.tsx': "import { x } from './utils';",
			'src/utils.ts':
				others.map((name) => `export { ${name} } from './components/${name}';`).join('\n') +
				"\nexport * from './a';\nexport { b } from './b';",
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

	test('accepts a component folder index that re-exports the component and its utils, like ConfirmDialog', () => {
		const dir = app({
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import ConfirmDialog from './components/ConfirmDialog';",
			'src/components/ConfirmDialog/index.ts':
				"export { default } from './ConfirmDialog';\nexport * from './ConfirmDialog';\nexport * from './utils';",
			'src/components/ConfirmDialog/ConfirmDialog.tsx': 'export default 1;',
			'src/components/ConfirmDialog/utils.ts': 'export const u = 1;'
		});
		assert.deepEqual(findBarrelImports(dir), []);
	});

	test('accepts a component folder index that re-exports 8 sibling modules, like PathNavigator', () => {
		const siblings = ['PathNavigator', 'Header', 'List', 'Item', 'Breadcrumbs', 'Skeleton', 'UI', 'utils'];
		const dir = app({
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import PathNavigator from './components/PathNavigator';",
			'src/components/PathNavigator/index.ts':
				"export { default } from './PathNavigator';\n" +
				siblings.map((name) => `export * from './${name}';`).join('\n'),
			...Object.fromEntries(
				siblings.map((name) => [`src/components/PathNavigator/${name}.tsx`, 'export default 1; export const x = 1;'])
			)
		});
		assert.deepEqual(findBarrelImports(dir), []);
	});

	test('reports a small index that re-exports a barrel, saying why it is one', () => {
		const dir = app({
			...baseFiles,
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import { A } from './lib';",
			'src/lib/index.ts': "export * from '../components';\nexport const version = 1;"
		});
		const problems = findBarrelImports(dir);
		assert.equal(problems.length, 1);
		assert.match(problems[0], /imports '\.\/lib', a barrel that re-exports another barrel/);
	});

	test('ends on indexes that re-export each other', () => {
		const dir = app({
			'pages/settings.html': page('main.settings.tsx'),
			'src/main.settings.tsx': "import { a } from './a';",
			'src/a/index.ts': "export * from '../b';\nexport const a = 1;",
			'src/b/index.ts': "export * from '../a';\nexport const b = 1;"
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
