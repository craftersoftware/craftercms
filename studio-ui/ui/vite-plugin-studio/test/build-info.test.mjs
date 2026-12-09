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

// Covers that reading the build info never fails a build (craftersoftware/craftercms#9655): an unreadable or
// malformed craftercms-plugin.yaml or @craftercms/studio-ui package.json is a warning, and the fields it would have
// filled stay empty.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBuildInfo } from '../src/build-info.mjs';
import { createProject } from './helpers.mjs';

const yaml = `
plugin:
    id: org.example.plugin
    version: { major: 1, minor: 0, patch: 0 }
    crafterCmsVersions:
        - { major: 5, minor: 0, patch: 0 }
`;
const projects = [];
after(() => projects.forEach((project) => project.dispose()));
const projectWith = (files) => {
	const project = createProject(files);
	projects.push(project);
	return project.root;
};
const read = (root) => {
	const warnings = [];
	const build = createBuildInfo(root, (message) => warnings.push(message));
	return { build, warnings };
};

describe('createBuildInfo', () => {
	it('reads the YAML and the installed studio-ui', () => {
		const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': yaml }));
		assert.equal(build.pluginId, 'org.example.plugin');
		assert.equal(build.studioUi, '6.0.0');
		assert.deepEqual(build.productVersions, ['5.0']);
		assert.deepEqual(warnings, []);
	});

	for (const [problem, content] of Object.entries({
		'is not JSON': '{ "name": "@craftercms/studio-ui", ',
		'has no version': { name: '@craftercms/studio-ui' },
		'has malformed release lines': {
			name: '@craftercms/studio-ui',
			version: '6.0.0',
			craftercms: { productVersions: '5.0' }
		}
	})) {
		it(`warns and leaves studioUi and productVersions empty when the studio-ui package.json ${problem}`, () => {
			const { build, warnings } = read(
				projectWith({ 'craftercms-plugin.yaml': yaml, 'node_modules/@craftercms/studio-ui/package.json': content })
			);
			assert.equal(build.studioUi, null);
			assert.deepEqual(build.productVersions, []);
			assert.equal(build.pluginId, 'org.example.plugin', 'the YAML is still read');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Could not read .*studio-ui[\\/]package\.json/);
		});
	}

	it('warns and leaves the versions empty when crafterCmsVersions is malformed', () => {
		const { build, warnings } = read(
			projectWith({ 'craftercms-plugin.yaml': 'plugin:\n    id: x\n    crafterCmsVersions: [5.0.0]\n' })
		);
		assert.deepEqual(build.crafterCmsVersions, []);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /crafterCmsVersions must be a list/);
	});
});
