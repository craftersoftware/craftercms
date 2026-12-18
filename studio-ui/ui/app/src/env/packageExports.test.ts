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
 * Covers the npm `exports` map of `@craftercms/studio-ui` (scripts/packageExports.mjs, written by scripts/package.js;
 * craftersoftware/craftercms#9655, spec W4 and D15, ledger L114). The package had no `exports` before, so the map must
 * not break an import that resolved by plain file lookup. This is spec W4's resolution test: a fixture package laid out
 * the way the build lays out Studio's modules (a file is `<path>.js` and `<path>.d.ts`, a folder has an `index`, most
 * models only have a `.d.ts`) gets the map that `exportsMapOf` derives from its file list, and real resolvers resolve:
 * - the 25 deep imports in the JavaScript of @craftercms/experience-builder 5.0.3 (ledger L113, L114);
 * - imports plugins use: the contract paths, a component folder, action creators, the package root, files with an
 *   extension (an svg, a translation, a stylesheet);
 * - type-only imports of models (TypeScript only), and their declaration files by full name.
 * Resolvers: Node (`require.resolve` and `import.meta.resolve`), TypeScript (`moduleResolution` bundler and node16),
 * webpack's resolver (enhanced-resolve, with webpack's ESM conditions), and every build tool of the preset's test
 * helpers (Rollup with node-resolve, and each Vite they build with) building an entry that imports every runtime path. It also checks the map's rules on their own: the contract
 * entries, folder indexes, a file beating a folder of the same name, the two suffix patterns (Vite 7 misreads others),
 * and a contract path with no module failing.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, describe, it } from 'node:test';
// @ts-expect-error: plain JavaScript test harness of the preset package, without types.
import { codeOf, createProject, tools } from '../../../vite-plugin-studio/test/helpers.mjs';
import { contract, studioUiPackageName } from './pluginContract.mjs';
import { exportsMapOf } from '../../scripts/packageExports.mjs';

const require = createRequire(import.meta.url);
const srcDir = new URL('../', import.meta.url);

// The deep imports in the JavaScript files of @craftercms/experience-builder 5.0.3 (npm), all of them.
const experienceBuilderImports = [
	'components/GlobalStyles/typography',
	'hooks/useUnmount',
	'hooks/useUpdateRefs',
	'icons/ContentTypeField',
	'icons/Freemarker',
	'icons/Groovy',
	'icons/LevelDescriptor',
	'icons/Lock',
	'services/content',
	'services/sites',
	'state/actions/auth',
	'state/actions/content',
	'state/actions/dialogs',
	'state/actions/preview',
	'state/actions/system',
	'styles/palette',
	'utils/array',
	'utils/auth',
	'utils/constants',
	'utils/content',
	'utils/contentType',
	'utils/model',
	'utils/object',
	'utils/path',
	'utils/string'
];
// Paths plugins import, besides the contract: a component folder, the shared models index, a file by its full name.
// `env/hljs` ends in `js`, which Vite 7 would match with the `./*.js` pattern.
const pluginImports = ['components/DialogHeader', 'components/SystemIcon', 'models', 'utils/object.js', 'env/hljs'];
// Files imported with their extension, copied to the package as is.
const assetImports = ['assets/crafter-icon.svg', 'translations/de.json', 'styles/index.scss'];
// Models with only a `.d.ts` in the package: TypeScript resolves them, a runtime import does not.
const typeOnlyImports = ['models/ContentType', 'models/LookupTable'];

// Where the build puts a source module: `<path>.js` and `<path>.d.ts`, for a file or a folder's index.
function moduleBaseOf(path: string): string {
	if (/\.[a-z]+$/.test(path)) return path.replace(/\.[a-z]+$/, '');
	const isFile = ['.ts', '.tsx'].some((extension) => existsSync(new URL(`${path}${extension}`, srcDir)));
	return isFile ? path : `${path}/index`;
}

const runtimePaths = [...experienceBuilderImports, ...pluginImports, ...contract.map(({ path }) => path)];
const packageDir = 'node_modules/@craftercms/studio-ui';
const files: Record<string, string> = {};
for (const path of runtimePaths) {
	const base = moduleBaseOf(path);
	// Each module names its own file, so a bundle shows which file every import resolved to.
	files[`${base}.js`] = `export default ${JSON.stringify(`resolved:${base}.js`)};`;
	files[`${base}.d.ts`] = `declare const value: string;\nexport default value;`;
}
files['index.js'] = `export default 'resolved:index.js';`;
files['index.d.ts'] = `declare const value: string;\nexport default value;`;
for (const path of typeOnlyImports) files[`${path}.d.ts`] = `export interface Model { id: string }`;
for (const path of assetImports) files[path] = path.endsWith('.json') ? '{}' : '';

const exportsMap = exportsMapOf({ contract, files: Object.keys(files) });
const project = createProject({
	...Object.fromEntries(Object.entries(files).map(([file, content]) => [`${packageDir}/${file}`, content])),
	[`${packageDir}/package.json`]: JSON.stringify({ name: studioUiPackageName, version: '6.0.0', exports: exportsMap }),
	[`${packageDir}/contract.json`]: '{}',
	'src/index.js':
		runtimePaths.map((path, i) => `import m${i} from '${studioUiPackageName}/${path}';`).join('\n') +
		`\nimport root from '${studioUiPackageName}';\nexport default [root, ${runtimePaths.map((_, i) => `m${i}`).join(', ')}];`,
	'src/types.ts': [...runtimePaths, ...typeOnlyImports]
		.map((path, i) => `import type * as t${i} from '${studioUiPackageName}/${path}';`)
		.concat(`export type All = [${[...runtimePaths, ...typeOnlyImports].map((_, i) => `typeof t${i}`).join(', ')}];`)
		.join('\n')
});
after(() => project.dispose());

// Node and webpack often return the symlink target (/private/var/...) on macOS while join() uses /var/...
function canonicalPath(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return path;
	}
}

const consumer = join(project.root, 'src', 'index.js');
const installed = (file: string) => join(project.root, packageDir, file);
const expectedFileOf = (path: string) =>
	/\.[a-z]+$/.test(path) && !path.endsWith('.js') ? installed(path) : installed(`${moduleBaseOf(path)}.js`);
const everyImport = [...runtimePaths, ...assetImports];

describe('the exports map', () => {
	it('lists the contract paths, the folders with an index and the wildcard', () => {
		for (const { path } of contract) assert.ok(`./${path}` in exportsMap, path);
		assert.deepEqual(exportsMap['./components/DialogHeader'], {
			types: './components/DialogHeader/index.d.ts',
			default: './components/DialogHeader/index.js'
		});
		assert.deepEqual(exportsMap['./*'], { types: './*.d.ts', default: './*.js' });
		assert.equal(exportsMap['./assets/crafter-icon.svg'], './assets/crafter-icon.svg');
		assert.equal(exportsMap['./*.js'], './*.js');
		assert.equal(exportsMap['./*.d.ts'], './*.d.ts');
		// Vite 7 reads pattern keys as unescaped regular expressions, so a suffix pattern such as `./*.ts` would take
		// `utils/constants`; the only suffix patterns are `./*.js` and `./*.d.ts`, whose lookalikes get exact entries.
		assert.deepEqual(
			Object.keys(exportsMap).filter((key) => key.includes('*')),
			['./*', './*.js', './*.d.ts']
		);
		assert.equal(exportsMap['./contract.json'], './contract.json');
	});

	it('leaves a folder to the file of the same name next to it, as plain file lookup does', () => {
		const map = exportsMapOf({ contract: [], files: ['a.js', 'a/index.js', 'b/index.js'] });
		assert.ok(!('./a' in map));
		assert.deepEqual(map['./b'], { default: './b/index.js' });
	});

	it('gives an exact entry to a module path that Vite 7 would match with ./*.js or ./*.d.ts', () => {
		const map = exportsMapOf({
			contract: [],
			files: ['env/hljs.js', 'env/hljs.d.ts', 'utils/odsts.js', 'utils/object.js', 'models/ContentType.d.ts']
		});
		assert.deepEqual(map['./env/hljs'], { types: './env/hljs.d.ts', default: './env/hljs.js' });
		assert.deepEqual(map['./utils/odsts'], { default: './utils/odsts.js' });
		assert.ok(!('./utils/object' in map));
		assert.ok(!('./models/ContentType' in map));
	});

	it('fails for a contract path with no module, instead of publishing it', () => {
		assert.throws(
			() => exportsMapOf({ contract: [{ path: 'hooks/useMissing' }], files: ['index.js'] }),
			/hooks\/useMissing/
		);
	});
});

describe('resolving the published package through its exports map', () => {
	it('on Node (require.resolve)', () => {
		const resolve = createRequire(consumer).resolve;
		for (const path of everyImport) {
			assert.equal(
				canonicalPath(resolve(`${studioUiPackageName}/${path}`)),
				canonicalPath(expectedFileOf(path)),
				path
			);
		}
	});

	it('a declaration file by its full name, on Node, as plain file lookup did', () => {
		const resolve = createRequire(consumer).resolve;
		for (const path of typeOnlyImports) {
			assert.equal(
				canonicalPath(resolve(`${studioUiPackageName}/${path}.d.ts`)),
				canonicalPath(installed(`${path}.d.ts`)),
				path
			);
		}
	});

	it('on Node (import.meta.resolve, ESM conditions)', () => {
		const specifiers = everyImport.map((path) => `${studioUiPackageName}/${path}`);
		const result = spawnSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`console.log(JSON.stringify(${JSON.stringify(specifiers)}.map((s) => import.meta.resolve(s))))`
			],
			{ cwd: join(project.root, 'src'), encoding: 'utf8' }
		);
		assert.equal(result.status, 0, result.stderr);
		const resolved: string[] = JSON.parse(result.stdout);
		everyImport.forEach((path, i) =>
			assert.equal(resolved[i], pathToFileURL(canonicalPath(expectedFileOf(path))).href, path)
		);
	});

	it("on webpack's resolver (enhanced-resolve)", () => {
		const { ResolverFactory, CachedInputFileSystem } = require('enhanced-resolve');
		const resolver = ResolverFactory.createResolver({
			fileSystem: new CachedInputFileSystem(require('node:fs'), 0),
			useSyncFileSystemCalls: true,
			// What webpack 5 uses for an `import` in a web build.
			conditionNames: ['webpack', 'import', 'module', 'browser', 'development', 'default'],
			mainFields: ['browser', 'module', 'main'],
			extensions: ['.js', '.json', '.wasm']
		});
		for (const path of everyImport) {
			const resolved = resolver.resolveSync({}, join(project.root, 'src'), `${studioUiPackageName}/${path}`);
			assert.equal(
				canonicalPath(resolved),
				canonicalPath(expectedFileOf(path)),
				path
			);
		}
	});

	for (const moduleResolution of ['bundler', 'node16']) {
		it(`on TypeScript (moduleResolution ${moduleResolution}), types included`, () => {
			const tsc = join(require.resolve('typescript/package.json'), '..', 'bin', 'tsc');
			const module = moduleResolution === 'bundler' ? 'esnext' : 'node16';
			const args = ['--noEmit', '--strict', '--skipLibCheck', 'false', '--module', module];
			args.push('--moduleResolution', moduleResolution, '--target', 'es2022', join(project.root, 'src', 'types.ts'));
			// tsc prints the unresolved imports (TS2307) on stdout and exits non-zero.
			const result = spawnSync(process.execPath, [tsc, ...args], { cwd: project.root, encoding: 'utf8' });
			assert.equal(result.status, 0, result.stdout + result.stderr);
		});
	}

	type Build = (root: string, entry: string, plugins: unknown[]) => Promise<unknown[]>;
	for (const [name, build] of Object.entries(tools) as Array<[string, Build]>) {
		it(`on ${name === 'rollup' ? 'Rollup with node-resolve' : name}`, async () => {
			const code = codeOf(await build(project.root, 'src/index.js', []));
			for (const path of runtimePaths) {
				assert.ok(code.includes(`resolved:${moduleBaseOf(path)}.js`), path);
			}
			assert.ok(code.includes('resolved:index.js'));
		});
	}
});
