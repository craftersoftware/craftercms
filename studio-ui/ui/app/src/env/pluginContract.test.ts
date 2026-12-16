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
 * Covers the plugin contract file (`env/pluginContract.mjs`, craftersoftware/craftercms#9655, spec W4) as the one source
 * of the contract: it fails when what is derived from it drifts.
 * - The registry (`craftercms.modules`, env/modules.ts) serves every contract path, from the committed table
 *   `env/contractModules.generated.ts`, which `yarn contract:generate` writes from the contract (and the legacy global,
 *   env/studioUI.ts). The test regenerates it in memory and fails, naming the command, when the committed copy is
 *   stale; it replaces the hand-kept second list that used to live in modules.ts.
 * - A `lazy: true` entry (owner's decision of 14 Dec 2026) may only list React components: each listed export of the
 *   real module must be a component, checked by `lazyViolationsOf` below, and the generated table has no static import
 *   for it but `React.lazy` wrappers that load the real module on first render (checked on a fixture, because the real
 *   contract has no lazy entry yet).
 * - Each contract module exports exactly the names the contract lists (spec W4's export-name test for the contract;
 *   the names behind the legacy namespaces are not promised, so they are not listed or tested here). The preset declares these names on Studio's module, so a name missing from
 *   the list is missing in plugins built with Rolldown, and an extra one is a name plugins cannot get.
 * - Each path is a module of the package, under the package name the contract uses, and `contract.json` lists the
 *   same specifiers with the same names, the shared-library subpaths the registry does not serve (D-56) and the ones the
 *   preset bundles instead (D-58).
 * The `exports` map and its resolution by real tools are covered in env/packageExports.test.ts.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
// The registry reaches the Redux store through the hooks, which reads `window` when it loads.
import '../../test/stringListDomSetup.mjs';
import { bundledSubpaths, contract, studioUiPackageName, unprovidedSubpaths } from './pluginContract.mjs';
import { contractJsonOf, contractTableOf } from '../../scripts/packageExports.mjs';
import {
	contractModulesSourceOf,
	generateCommand,
	generatedFile,
	generatedOf,
	legacyOf
} from '../../scripts/contractModules.mjs';

const React = await import('react');
const { modules } = await import('./modules.ts');
const { contractModules } = await import('./contractModules.generated.ts');
const srcDir = new URL('../', import.meta.url);
const specifierOf = (path: string) => `${studioUiPackageName}/${path}`;

describe('the plugin contract file', () => {
	it('lists each path once, with an npm version and its exported names', () => {
		const paths = contract.map(({ path }) => path);
		assert.equal(new Set(paths).size, paths.length);
		for (const { path, since, exports } of contract) {
			assert.match(since, /^\d+\.\d+\.\d+$/, path);
			assert.ok(exports.length > 0, path);
			assert.equal(new Set(exports).size, exports.length, path);
		}
	});

	// Stability policy, decided 15 Dec 2026 (#9655): `beta` marks exports that may change in 5.x; the rest are stable.
	it('lists beta names that are real exports of their entry, once each, and no others than the decided ones', () => {
		for (const { path, exports, beta = [] } of contract) {
			assert.equal(new Set(beta).size, beta.length, path);
			for (const name of beta) assert.ok(exports.includes(name), `${path}: beta "${name}" is not in its exports`);
			assert.ok(beta.length < exports.length || !beta.length, `${path}: an entry with no stable export is not beta`);
		}
		const betaOf = Object.fromEntries(
			contract.filter(({ beta }) => beta?.length).map(({ path, beta }) => [path, beta])
		);
		assert.deepEqual(betaOf, { 'utils/dialogs': ['openContentForm', 'ContentFormError'] });
		assert.ok(
			contract.find(({ path }) => path === 'utils/dialogs')!.exports.length - 2 === 11,
			'eleven stable exports'
		);
	});

	it('tags the source of each beta entry with @beta, so editors show it on the export', () => {
		for (const { path, beta } of contract.filter(({ beta }) => beta?.length)) {
			const source = readFileSync(new URL(`${path}.ts`, srcDir), 'utf8');
			assert.ok((source.match(/@beta/g) ?? []).length >= beta!.length, `${path} has fewer @beta tags than beta names`);
		}
	});

	it('names modules of this package: the package name matches, and every path is a file or a folder index', () => {
		const { name } = JSON.parse(readFileSync(new URL('../package.json', srcDir), 'utf8'));
		assert.equal(studioUiPackageName, name);
		const candidates = (path: string) =>
			['.ts', '.tsx', '/index.ts', '/index.tsx'].map((suffix) => new URL(`${path}${suffix}`, srcDir));
		for (const { path } of contract) {
			assert.ok(
				candidates(path).some((file) => existsSync(file)),
				`${path} is not a module under src/`
			);
		}
	});
});

describe('craftercms.modules and the contract file', () => {
	it('serves every contract path', () => {
		for (const { path } of contract) assert.ok(modules.has(specifierOf(path)), path);
	});

	it('has a module for exactly the contract paths in the generated table, which is not stale', () => {
		assert.deepEqual(Object.keys(contractModules).sort(), contract.map(({ path }) => path).sort());
		const { source } = generatedOf({
			contract,
			studioUISource: readFileSync(new URL('./studioUI.ts', import.meta.url), 'utf8')
		});
		assert.equal(
			readFileSync(new URL(generatedFile, srcDir.href.replace(/src\/$/, '')), 'utf8'),
			source,
			`${generatedFile} is stale: pluginContract.mjs or studioUI.ts changed. Run \`${generateCommand}\` in ui/app and commit the result.`
		);
	});

	it('serves modules that export exactly the names the contract lists', () => {
		for (const { path, exports } of contract) {
			assert.deepEqual(Object.keys(modules.get(specifierOf(path))).sort(), [...exports].sort(), path);
		}
	});
});

/**
 * What makes an entry unfit to be lazy: the names of the exports of `module` (the real, imported module) that are not
 * React components. A lazy entry is served as `React.lazy` wrappers, which can only be rendered, so a hook, a helper or
 * a constant behind one would break at the plugin's first call. A runtime check on the real module is the most robust
 * one that needs no parser: a component is a function whose name starts with a capital (React's convention, and what
 * the rules of hooks lint relies on) or a React exotic component (`memo`, `forwardRef` and `lazy` return objects with a
 * `$$typeof`); everything else (`useX`, `getX`, `DEFAULT_X`, a plain object) is a violation. A function named
 * `createStore` or an object constant fails; a capitalised helper such as `Foo()` that is not a component would pass,
 * because nothing at runtime tells it apart from a component: whoever adds a `lazy: true` entry decides, and review checks it.
 */
function lazyViolationsOf(module: Record<string, unknown>, names: ReadonlyArray<string>) {
	const isComponent = (value: unknown, name: string) =>
		typeof value === 'function'
			? /^[A-Z]/.test(name === 'default' ? (value as { name: string }).name : name)
			: typeof value === 'object' && value !== null && typeof (value as { $$typeof?: unknown }).$$typeof === 'symbol';
	return names.filter((name) => !isComponent(module[name], name));
}

describe('lazy contract entries', () => {
	const lazyEntries = contract.filter(({ lazy }) => lazy);

	it('only list components, checked on the real module', async () => {
		for (const { path, exports } of lazyEntries) {
			const real = await import(new URL(path, srcDir).href.replace(/\/(index)?$/, ''));
			assert.deepEqual(
				Object.keys(real).sort(),
				[...exports].sort(),
				`${path} exports exactly what the contract lists`
			);
			assert.deepEqual(
				lazyViolationsOf(real, exports),
				[],
				`${path} is lazy but lists exports that are not components`
			);
		}
	});

	it('recognises components and rejects hooks, helpers and constants', () => {
		function Panel() {
			return null;
		}
		const module = {
			default: Panel,
			Panel,
			Memoized: React.memo(Panel),
			Forwarded: React.forwardRef(() => null),
			Lazily: React.lazy(() => Promise.resolve({ default: Panel })),
			useThing: () => 1,
			getThing: function getThing() {},
			CONSTANT: 3,
			Settings: { a: 1 },
			Nothing: undefined
		};
		assert.deepEqual(lazyViolationsOf(module, Object.keys(module)), [
			'useThing',
			'getThing',
			'CONSTANT',
			'Settings',
			'Nothing'
		]);
		assert.deepEqual(
			lazyViolationsOf({ default: () => null }, ['default']),
			['default'],
			'an anonymous default is not named'
		);
	});

	describe('in the generated table', () => {
		const fixtureContract = [
			{ path: 'utils/fixtureEager', since: '6.0.0', exports: ['fixtureEager'] },
			{ path: 'components/FixtureLazy', since: '6.0.0', exports: ['default', 'FixtureLazy'], lazy: true }
		];
		const source = contractModulesSourceOf({ contract: fixtureContract, legacy: [] });

		it('has no static import for a lazy entry, only wrappers that import() it', () => {
			assert.match(source, /import \* as utils_fixtureEager from '..\/utils\/fixtureEager';/);
			assert.doesNotMatch(source, /import \* as components_FixtureLazy/);
			assert.match(source, /import \{ lazy \} from 'react';/);
			assert.match(
				source,
				/default: lazy\(\(\) => import\('..\/components\/FixtureLazy'\)\.then\(\(module\) => \(\{ default: module\.default \}\)\)\)/
			);
			assert.match(
				source,
				/FixtureLazy: lazy\(\(\) => import\('..\/components\/FixtureLazy'\)\.then\(\(module\) => \(\{ default: module\.FixtureLazy \}\)\)\)/
			);
			assert.doesNotMatch(
				contractModulesSourceOf({ contract: fixtureContract.slice(0, 1), legacy: [] }),
				/import \{ lazy \}/
			);
		});

		// The fixture module sets this flag when it evaluates, which is how the test sees WHEN the wrapper loads it.
		const fixtureFlag = globalThis as unknown as { fixtureLazyEvaluated?: boolean };

		it('loads the real module only when a wrapper first renders, then renders that export', async () => {
			// The generated file written next to a fixture module in a scratch folder under test/, so that `react` resolves
			// and the module loader of the test run handles the TypeScript; removed afterwards.
			const scratch = mkdtempSync(new URL('../../test/lazy-', import.meta.url).pathname);
			try {
				mkdirSync(`${scratch}/env`);
				mkdirSync(`${scratch}/components`);
				mkdirSync(`${scratch}/utils`);
				writeFileSync(`${scratch}/env/contractModules.generated.ts`, source);
				writeFileSync(`${scratch}/utils/fixtureEager.ts`, `export const fixtureEager = 1;\n`);
				writeFileSync(
					`${scratch}/components/FixtureLazy.ts`,
					`(globalThis as Record<string, unknown>).fixtureLazyEvaluated = true;\nexport function FixtureLazy() { return 'named export rendered'; }\nexport default function Other() { return 'default export rendered'; }\n`
				);
				const { contractModules: table } = await import(`${scratch}/env/contractModules.generated.ts`);
				assert.equal(table['utils/fixtureEager'].fixtureEager, 1);
				assert.equal(fixtureFlag.fixtureLazyEvaluated, undefined, 'not loaded by importing the table');
				assert.deepEqual(Object.keys(table['components/FixtureLazy']), ['default', 'FixtureLazy']);
				// Server rendering waits for a lazy component in `renderToReadableStream`; `Suspense` is required by lazy.
				const render = async (Component: React.ComponentType) => {
					const stream = await (
						await import('react-dom/server')
					).renderToReadableStream(
						React.createElement(React.Suspense, { fallback: 'loading' }, React.createElement(Component))
					);
					await stream.allReady;
					return new Response(stream).text();
				};
				assert.match(await render(table['components/FixtureLazy'].FixtureLazy), /named export rendered/);
				assert.equal(fixtureFlag.fixtureLazyEvaluated, true, 'loaded on first render');
				assert.match(await render(table['components/FixtureLazy'].default), /default export rendered/);
			} finally {
				rmSync(scratch, { recursive: true, force: true });
				delete fixtureFlag.fixtureLazyEvaluated;
			}
		});
	});
});

describe('contract.json', () => {
	it('lists the contract specifiers with their version and names', () => {
		const {
			name,
			version,
			modules: listed
		} = contractJsonOf({
			contract,
			unprovidedSubpaths,
			bundledSubpaths,
			packageName: studioUiPackageName,
			version: '6.0.0'
		});
		assert.equal(name, studioUiPackageName);
		assert.equal(version, '6.0.0');
		assert.deepEqual(
			listed,
			Object.fromEntries(
				contract.map(({ path, since, exports, beta }) => [
					specifierOf(path),
					{ since, exports, ...(beta?.length && { beta }) }
				])
			)
		);
	});

	it('carries the beta exports of an entry, and only of an entry that has some', () => {
		const { modules: listed } = contractJsonOf({
			contract: [
				{ path: 'a/stable', since: '6.0.0', exports: ['x'] },
				{ path: 'a/empty', since: '6.0.0', exports: ['x'], beta: [] },
				{ path: 'a/mixed', since: '6.0.0', exports: ['x', 'y'], beta: ['y'] }
			],
			unprovidedSubpaths,
			bundledSubpaths,
			packageName: studioUiPackageName,
			version: '6.0.0'
		});
		assert.deepEqual(listed[specifierOf('a/stable')], { since: '6.0.0', exports: ['x'] });
		assert.deepEqual(listed[specifierOf('a/empty')], { since: '6.0.0', exports: ['x'] });
		assert.deepEqual(listed[specifierOf('a/mixed')], { since: '6.0.0', exports: ['x', 'y'], beta: ['y'] });
	});

	it('lists the subpaths the registry does not serve, which the preset rejects at build time', () => {
		const { notProvided } = contractJsonOf({
			contract,
			unprovidedSubpaths,
			bundledSubpaths,
			packageName: studioUiPackageName,
			version: '6.0.0'
		});
		assert.deepEqual(notProvided, [...unprovidedSubpaths]);
		for (const specifier of notProvided) assert.equal(modules.has(specifier), false, specifier);
	});

	it('lists the subpaths the preset bundles into a plugin; the registry serves none of them (D-58)', () => {
		const { bundled, notProvided } = contractJsonOf({
			contract,
			unprovidedSubpaths,
			bundledSubpaths,
			packageName: studioUiPackageName,
			version: '6.0.0'
		});
		assert.deepEqual(bundled, [...bundledSubpaths]);
		assert.ok(bundled.includes('@mui/material/locale'));
		for (const specifier of bundled) {
			assert.equal(modules.has(specifier), false, `${specifier} is not served`);
			// One or the other: a path that is bundled can't also be an error to import.
			assert.equal(notProvided.includes(specifier), false, `${specifier} is also listed as not provided`);
		}
	});
});

// Item 3 of the 15 Dec 2026 decision (#9655): the published typings declare the global from the type it is built from.
// The emitted `.d.ts` is checked by hand in the PR (`yarn build:tsc`, then a consumer program); this guards the sources
// that produce it, so a refactor cannot drop the declaration or turn it into a second, hand-kept type.
describe('the typings of the craftercms global', () => {
	const read = (file: string) => readFileSync(new URL(file, srcDir), 'utf8');

	it('declares window.craftercms and craftercms as the type the global is built from, and ships it from the root', () => {
		const source = read('env/craftercms.ts');
		assert.match(source, /declare global \{[^}]*interface Window \{\s*craftercms: CrafterCMSGlobal;/s);
		assert.match(source, /var craftercms: CrafterCMSGlobal;/);
		assert.match(source, /export const craftercms: CrafterCMSGlobal = /);
		assert.match(read('index.tsx'), /export type \{ CrafterCMSGlobal \} from '\.\/env\/craftercms';/);
	});
});

describe('CONTRACT.md', () => {
	it('has a row per entry with its since version, and marks only the beta exports', () => {
		const table = contractTableOf({ contract, packageName: studioUiPackageName });
		for (const { path, since } of contract) {
			assert.match(table, new RegExp(`\\| \`${specifierOf(path)}\` \\| ${since.replace(/\./g, '\\.')} \\|`));
		}
		assert.equal(table.match(/\(beta\)/g)?.length, 2);
		assert.match(table, /`openContentForm` \(beta\)/);
		assert.match(table, /`ContentFormError` \(beta\)/);
		assert.doesNotMatch(table, /`openErrorDialog` \(beta\)/);
	});
});

describe('contract.json: lazy and legacy sections', () => {
	const studioUISource = readFileSync(new URL('./studioUI.ts', import.meta.url), 'utf8');
	const options = { unprovidedSubpaths, bundledSubpaths, packageName: studioUiPackageName, version: '6.0.0' };

	it('marks a lazy entry, and only a lazy entry', () => {
		const { modules: listed } = contractJsonOf({
			...options,
			contract: [
				{ path: 'a/eager', since: '6.0.0', exports: ['x'] },
				{ path: 'a/Lazy', since: '6.0.0', exports: ['Lazy'], lazy: true }
			]
		});
		assert.deepEqual(listed[specifierOf('a/eager')], { since: '6.0.0', exports: ['x'] });
		assert.deepEqual(listed[specifierOf('a/Lazy')], { since: '6.0.0', exports: ['Lazy'], lazy: true });
	});

	it('lists the legacy paths of studioUI.ts by specifier, with the file path (not the global key) and the kind', () => {
		const legacy = legacyOf(studioUISource, contract);
		const { legacy: listed } = contractJsonOf({ ...options, contract, legacy });
		assert.equal(listed[specifierOf('services/contentApi')], 'module');
		// The files `services/contentApi` re-exports are listed too (legacyReexports): `services/content` is the usual import.
		assert.equal(listed[specifierOf('services/content')], 'module');
		assert.equal(listed[specifierOf('services/contentUpload')], 'module');
		assert.equal(listed[specifierOf('utils/contentType')], 'module');
		assert.equal(listed[specifierOf('components/BrowseS3Dialog')], 'component');
		assert.equal(listed[specifierOf('components/FormsEngine/FormsEngine')], 'component');
		assert.equal(specifierOf('services/notAService') in listed, false, 'a key or file the global lacks is not a path');
		assert.equal(specifierOf('utils/subjects') in listed, false, 'a contract path is answered by the contract');
		assert.equal(Object.keys(listed).length, legacy.length);
	});

	it('refuses a studioUI.ts it does not understand instead of leaving a module out', () => {
		assert.throws(
			() => legacyOf(studioUISource.replace('\tajax: ajaxUtil,', '\tajax: wrap(ajaxUtil),'), contract),
			/utils/
		);
		assert.throws(
			() => legacyOf(studioUISource.replace('export const services = {', 'const services = {'), contract),
			/services/
		);
		assert.throws(
			() =>
				legacyOf(
					studioUISource.replace('\taudit: auditService,', '\taudit: auditService,\n\taudit2: auditService,'),
					contract
				),
			/two keys/
		);
	});
});
