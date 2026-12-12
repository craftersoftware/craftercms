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
 * - The registry (`craftercms.modules`, env/modules.ts) serves exactly the contract paths, and its table of module
 *   namespaces has no path the contract lacks.
 * - Each contract module exports exactly the names the contract lists (spec W4's export-name test for the contract;
 *   the legacy namespaces join it in W8). The preset declares these names on Studio's module, so a name missing from
 *   the list is missing in plugins built with Rolldown, and an extra one is a name plugins cannot get.
 * - Each path is a module of the package, under the package name the contract uses, and `contract.json` lists the
 *   same specifiers with the same names, the shared-library subpaths the registry does not serve (D-56) and the ones the
 *   preset bundles instead (D-58).
 * The `exports` map and its resolution by real tools are covered in env/packageExports.test.ts.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
// The registry reaches the Redux store through the hooks, which reads `window` when it loads.
import '../../test/stringListDomSetup.mjs';
import { bundledSubpaths, contract, studioUiPackageName, unprovidedSubpaths } from './pluginContract.mjs';
import { contractJsonOf } from '../../scripts/packageExports.mjs';

const { modules, contractModules } = await import('./modules.ts');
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

	it('has a module namespace for exactly the contract paths', () => {
		assert.deepEqual(Object.keys(contractModules).sort(), contract.map(({ path }) => path).sort());
	});

	it('serves modules that export exactly the names the contract lists', () => {
		for (const { path, exports } of contract) {
			assert.deepEqual(Object.keys(modules.get(specifierOf(path))).sort(), [...exports].sort(), path);
		}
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
			Object.fromEntries(contract.map(({ path, since, exports }) => [specifierOf(path), { since, exports }]))
		);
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
