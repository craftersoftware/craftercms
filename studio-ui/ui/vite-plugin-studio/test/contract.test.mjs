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

// Covers the contract map (craftersoftware/craftercms#9655, spec W4; src/contract.mjs). Without one (a studio-ui that
// ships no `contract.json`) the preset is silent: every studio-ui import is read from Studio, and bundled third-party
// dependencies and `@mui/icons-material` are never reported. With a map, an import outside it stays bundled and is
// reported once, and the names the map lists are exported even when no importer mentions them. The map is read from
// the installed studio-ui's `contract.json`; the last block writes that file with Studio's own packaging code from
// Studio's contract file, so a change to the file's shape on either side fails here. Its `notProvided` list (D-56) makes
// an import of a shared-library subpath Studio does not serve a build error.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { codeOf, createProject, evaluate, markers, tools } from './helpers.mjs';
import { contract, studioUiPackageName, unprovidedSubpaths } from '../../app/src/env/pluginContract.mjs';
import { contractJsonOf } from '../../app/scripts/packageExports.mjs';

const project = createProject({
	'src/index.js': `
		import leftPad from 'left-pad';
		import Add from '@mui/icons-material/Add';
		import { fetchAll } from '@craftercms/studio-ui/services/content';
		import useActiveSiteId from '@craftercms/studio-ui/hooks/useActiveSiteId';
		export default { id: 'test', ui: [leftPad, Add, fetchAll, useActiveSiteId] };
	`,
	// The namespace is used as a value, so the importers give no names: only the contract map can.
	'src/namespace.js': `
		import * as content from '@craftercms/studio-ui/services/content';
		export default { names: Object.keys(content) };
	`
});
after(() => project.dispose());

const contractMap = {
	'@craftercms/studio-ui/services/content': ['fetchAll', 'other'],
	'@craftercms/studio-ui/hooks/useActiveSiteId': null
};
const contractExports = (specifier) => contractMap[specifier];
const warningsAbout = (warnings) => warnings.filter((message) => message.includes('not part of the contract'));

for (const [name, build] of Object.entries(tools)) {
	describe(`contract on ${name}`, () => {
		it('is silent without a contract map', async () => {
			const warnings = [];
			const output = await build(project.root, 'src/index.js', [studioPlugin({ root: project.root })], {
				onwarn: (message) => warnings.push(message)
			});
			assert.deepEqual(warningsAbout(warnings), []);
			assert.ok(!codeOf(output).includes(markers.studioUi), 'studio-ui is read from Studio');
		});

		it('bundles and reports a studio-ui import outside the contract, once', async () => {
			const warnings = [];
			const output = await build(
				project.root,
				'src/index.js',
				[studioPlugin({ root: project.root, contractExports })],
				{
					onwarn: (message) => warnings.push(message)
				}
			);
			const reported = warningsAbout(warnings);
			assert.equal(reported.length, 1);
			assert.match(reported[0], /@craftercms\/studio-ui\/hooks\/useActiveSiteId/);
			assert.ok(codeOf(output).includes(markers.studioUi), 'the import outside the contract is bundled');
			assert.ok(codeOf(output).includes('("@craftercms/studio-ui/services/content")'), 'the contract one is not');
		});

		it('declares the names the map lists even when no importer names them', async () => {
			const output = await build(project.root, 'src/namespace.js', [
				studioPlugin({ root: project.root, contractExports })
			]);
			const { default: descriptor } = await evaluate(project, output, {
				'@craftercms/studio-ui/services/content': { fetchAll: 'fetchAll', other: 'other' }
			});
			assert.ok(descriptor.names.includes('fetchAll'));
			assert.ok(descriptor.names.includes('other'));
		});

		it('exports the names the map lists', async () => {
			const output = await build(project.root, 'src/index.js', [studioPlugin({ root: project.root, contractExports })]);
			const { default: descriptor } = await evaluate(project, output, {
				'@craftercms/studio-ui/services/content': { fetchAll: 'fetchAll', other: 'other' }
			});
			assert.equal(descriptor.ui[2], 'fetchAll');
		});
	});
}

// What Studio's packaging writes (ui/app/scripts/package.js), from Studio's contract file.
const studioContractJson = contractJsonOf({
	contract,
	unprovidedSubpaths,
	packageName: studioUiPackageName,
	version: '6.0.0'
});
const installed = (contractJson) =>
	createProject({
		'node_modules/@craftercms/studio-ui/contract.json':
			typeof contractJson === 'string' ? contractJson : JSON.stringify(contractJson),
		'src/index.js': `
			import useActiveSiteId from '@craftercms/studio-ui/hooks/useActiveSiteId';
			import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
			import { fetchAll } from '@craftercms/studio-ui/services/content';
			export default definePlugin({ id: 'test', ui: [useActiveSiteId, fetchAll] });
		`
	});
const withMap = installed(studioContractJson);
const withUnprovidedImport = createProject({
	'node_modules/@craftercms/studio-ui/contract.json': JSON.stringify(studioContractJson),
	'src/index.js': `
		import { zhCN } from '@mui/material/locale';
		export default { id: 'test', ui: [zhCN] };
	`
});
const withBrokenMap = installed('{ "name": "@craftercms/studio-ui" }');
after(() => {
	withMap.dispose();
	withBrokenMap.dispose();
	withUnprovidedImport.dispose();
});

for (const [name, build] of Object.entries(tools)) {
	describe(`contract map from the installed studio-ui on ${name}`, () => {
		it('reads contract paths from Studio and bundles the rest, with one warning', async () => {
			const warnings = [];
			const output = await build(withMap.root, 'src/index.js', [studioPlugin({ root: withMap.root })], {
				onwarn: (message) => warnings.push(message)
			});
			const reported = warningsAbout(warnings);
			assert.equal(reported.length, 1);
			assert.match(reported[0], /@craftercms\/studio-ui\/services\/content/);
			const code = codeOf(output);
			assert.ok(
				code.includes('("@craftercms/studio-ui/hooks/useActiveSiteId")'),
				'a contract hook is read from Studio'
			);
			assert.ok(code.includes('("@craftercms/studio-ui/utils/definePlugin")'), 'definePlugin is read from Studio');
			assert.ok(!code.includes('("@craftercms/studio-ui/services/content")'), 'a path outside it is bundled');
			const { default: descriptor } = await evaluate(withMap, output, {
				'@craftercms/studio-ui/hooks/useActiveSiteId': { default: 'studio hook' },
				'@craftercms/studio-ui/utils/definePlugin': { definePlugin: (descriptor) => descriptor }
			});
			assert.deepEqual(descriptor.ui, ['studio hook', markers.studioUi]);
		});

		it('fails the build of a plugin importing a subpath Studio does not provide, naming it', async () => {
			await assert.rejects(
				build(withUnprovidedImport.root, 'src/index.js', [studioPlugin({ root: withUnprovidedImport.root })]),
				/Studio does not provide "@mui\/material\/locale"/
			);
		});

		it('warns about an unreadable contract.json and reads every studio-ui import from Studio', async () => {
			const warnings = [];
			const output = await build(withBrokenMap.root, 'src/index.js', [studioPlugin({ root: withBrokenMap.root })], {
				onwarn: (message) => warnings.push(message)
			});
			assert.equal(warnings.filter((message) => message.includes('contract.json')).length, 1);
			assert.deepEqual(warningsAbout(warnings), []);
			assert.ok(codeOf(output).includes('("@craftercms/studio-ui/services/content")'));
		});
	});
}
