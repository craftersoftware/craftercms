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

// Covers the build warning for beta contract exports (craftersoftware/craftercms#9655; stability policy decided 15 Dec
// 2026, after Backstage's `@beta` release tag). Studio's `contract.json` lists, per module, the exports that may change
// within 5.x (`beta`, written from `beta` in ui/app/src/env/pluginContract.mjs). The preset:
// - warns, once per export per build, when a plugin imports a beta export, naming the export and its module;
// - stays quiet for a stable export of the same module (the beta list is per export, not per module);
// - never fails the build, and still reads the module from Studio like any contract module;
// - keeps working with a `contract.json` written before the field existed (no warning, no error).
// The contract is a fixture with its own beta list, so which names the owner marked beta is not tested here.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { codeOf, createProject, markers, tools } from './helpers.mjs';
import { studioUiPackageName } from '../../app/src/env/pluginContract.mjs';
import { contractJsonOf } from '../../app/scripts/packageExports.mjs';

const fixture = [
	{
		path: 'utils/dialogs',
		since: '6.0.0',
		exports: ['openContentForm', 'ContentFormError', 'openErrorDialog', 'openConfirmDialog'],
		beta: ['openContentForm', 'ContentFormError']
	}
];
const json = contractJsonOf({
	contract: fixture,
	unprovidedSubpaths: [],
	bundledSubpaths: [],
	packageName: studioUiPackageName,
	version: '6.0.0'
});
const withoutBeta = {
	...json,
	modules: Object.fromEntries(
		Object.entries(json.modules).map(([key, module]) => [key, { ...module, beta: undefined }])
	)
};
const installed = (contractJson, files) =>
	createProject({ 'node_modules/@craftercms/studio-ui/contract.json': JSON.stringify(contractJson), ...files });
const useBoth = `
	import { openContentForm, ContentFormError, openErrorDialog } from '@craftercms/studio-ui/utils/dialogs';
	export default { id: 'test', ui: [openContentForm, ContentFormError, openErrorDialog] };
`;
const projects = {
	beta: installed(json, {
		'src/index.js': useBoth,
		'src/second.js': `
			import { openContentForm } from '@craftercms/studio-ui/utils/dialogs';
			export const second = openContentForm;
		`,
		'src/two-importers.js': `
			import { second } from './second.js';
			import { openContentForm } from '@craftercms/studio-ui/utils/dialogs';
			export default { id: 'test', ui: [second, openContentForm] };
		`
	}),
	stable: installed(json, {
		'src/index.js': `
			import { openErrorDialog, openConfirmDialog } from '@craftercms/studio-ui/utils/dialogs';
			export default { id: 'test', ui: [openErrorDialog, openConfirmDialog] };
		`
	}),
	old: installed(withoutBeta, { 'src/index.js': useBoth })
};
after(() => Object.values(projects).forEach((project) => project.dispose()));

const run = async (build, project, entry) => {
	const warnings = [];
	const output = await build(project.root, entry, [studioPlugin({ root: project.root })], {
		onwarn: (message) => warnings.push(message)
	});
	return { code: codeOf(output), warnings: warnings.filter((message) => message.includes('is beta')) };
};

for (const [name, build] of Object.entries(tools)) {
	describe(`beta contract exports on ${name}`, () => {
		it('warns once per beta export imported, and not for a stable export of the same module', async () => {
			const { code, warnings } = await run(build, projects.beta, 'src/index.js');
			assert.equal(warnings.length, 2);
			for (const exportName of ['openContentForm', 'ContentFormError']) {
				const [message] = warnings.filter((warning) => warning.includes(`"${exportName}" from`));
				assert.ok(message, exportName);
				assert.match(message, /from "@craftercms\/studio-ui\/utils\/dialogs" is beta/);
				assert.match(message, /may change within CrafterCMS 5\.x/);
			}
			assert.ok(!warnings.some((warning) => warning.includes('openErrorDialog')));
			assert.ok(code.includes(`("${studioUiPackageName}/utils/dialogs")`), 'still read from Studio');
			assert.ok(!code.includes(markers.studioUi), 'not bundled');
		});

		it('warns once per export per build, however many modules import it', async () => {
			const { warnings } = await run(build, projects.beta, 'src/two-importers.js');
			assert.equal(warnings.filter((warning) => warning.includes('"openContentForm" from')).length, 1);
		});

		it('is quiet when only stable exports are imported', async () => {
			const { warnings } = await run(build, projects.stable, 'src/index.js');
			assert.deepEqual(warnings, []);
		});

		it('is quiet, and does not fail, with a contract.json that has no beta lists', async () => {
			const { warnings } = await run(build, projects.old, 'src/index.js');
			assert.deepEqual(warnings, []);
		});
	});
}
