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

// Covers a rebuild from Rollup's cache, as in watch mode, after the installed studio-ui's `contract.json` changed
// (#9680, review). Rollup keeps each module's resolved imports in its cache and does not resolve an unchanged importer
// again, so a path the contract stopped listing would keep its old virtual module id and the emitted code would still
// read it from Studio's registry. The preset watches the file and, only when its text changed, has Rollup transform and
// resolve the cached modules again (`shouldTransformCachedModule`). Rollup only: Vite builds are not incremental and
// Rolldown has no such cache.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import studioPlugin from '../index.mjs';
import { createProject, markers } from './helpers.mjs';
import { contract, studioUiPackageName } from '../../app/src/env/pluginContract.mjs';
import { contractJsonOf } from '../../app/scripts/packageExports.mjs';

const contractJson = (legacy) =>
	JSON.stringify(
		contractJsonOf({
			contract,
			legacy,
			unprovidedSubpaths: [],
			bundledSubpaths: [],
			packageName: studioUiPackageName,
			version: '6.0.0'
		})
	);
const contractFile = 'node_modules/@craftercms/studio-ui/contract.json';
const listed = [{ path: 'services/contentApi', kind: 'module' }];
const project = createProject({
	[contractFile]: contractJson(listed),
	'src/index.js': `
		import { fetchAll } from '@craftercms/studio-ui/services/contentApi';
		export default { id: 'test', ui: [fetchAll] };
	`
});
after(() => project.dispose());

// One plugin instance for all builds, as a watch session has: it remembers the contract of the last build.
const plugin = studioPlugin({ root: project.root });
const generate = async (cache) => {
	const bundle = await rollup({
		input: join(project.root, 'src/index.js'),
		plugins: [plugin, nodeResolve()],
		cache,
		onwarn() {}
	});
	try {
		const { output } = await bundle.generate({ format: 'es' });
		return { code: output[0].code, cache: bundle.cache };
	} finally {
		await bundle.close();
	}
};

describe('a rebuild from the Rollup cache after contract.json changed', () => {
	it('reads the path from Studio while it is listed, bundles it once it is not, and keeps the cache when unchanged', async () => {
		const first = await generate();
		assert.ok(first.code.includes(`("${studioUiPackageName}/services/contentApi")`), 'read from the registry');
		assert.ok(!first.code.includes(markers.studioUi));

		const unchanged = await generate(first.cache);
		assert.equal(unchanged.code, first.code);

		writeFileSync(join(project.root, contractFile), contractJson([]));
		const changed = await generate(unchanged.cache);
		assert.ok(changed.code.includes(markers.studioUi), 'bundled now');
		assert.ok(!changed.code.includes(`("${studioUiPackageName}/services/contentApi")`));
	});
});
