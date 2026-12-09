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

// Covers W15 on the preset side: a built plugin's descriptor id is the plugin id of craftercms-plugin.yaml and its
// widget ids start with it. Ids that already do are kept, and without a plugin id (no YAML) nothing is renamed.
// Studio-side notices about foreign or duplicated ids are not part of this.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { applyBuildInfo } from '../src/descriptor.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const build = {
	pluginId: 'org.example.plugin',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};

describe('applyBuildInfo', () => {
	it('attaches the build info and sets the plugin id', () => {
		const result = applyBuildInfo({ id: 'something-else', locales: {} }, build);
		assert.deepEqual(result, { id: 'org.example.plugin', locales: {}, build });
	});

	it('prefixes the widget ids that do not start with the plugin id', () => {
		const Widget = () => null;
		const result = applyBuildInfo(
			{ id: 'x', widgets: { 'org.example.plugin.A': Widget, B: Widget, 'org.example.plugin': Widget } },
			build
		);
		assert.deepEqual(Object.keys(result.widgets), [
			'org.example.plugin.A',
			'org.example.plugin.B',
			'org.example.plugin'
		]);
		assert.equal(result.widgets['org.example.plugin.B'], Widget);
	});

	it('passes through what is not a plain object', () => {
		const plugin = () => {};
		assert.equal(applyBuildInfo(plugin, build), plugin);
		assert.equal(applyBuildInfo(undefined, build), undefined);
	});

	it('only attaches the build info when there is no plugin id', () => {
		const descriptor = { id: 'x', widgets: { B: () => null } };
		const result = applyBuildInfo(descriptor, { ...build, pluginId: null });
		assert.equal(result.id, 'x');
		assert.deepEqual(Object.keys(result.widgets), ['B']);
		assert.equal(result.build.pluginId, null);
	});
});

const yaml = `
descriptorVersion: 2
plugin:
    id: org.example.plugin
    version:
        major: 1
        minor: 0
        patch: 0
    crafterCmsVersions:
        - major: 5
          minor: 0
          patch: 0
`;
const entry = `
	import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
	export default definePlugin({ id: 'Yoast', widgets: { Panel: 'panel', 'org.example.plugin.Other': 'other' } });
`;
const project = createProject({ 'src/index.js': entry, 'craftercms-plugin.yaml': yaml });
after(() => project.dispose());

for (const [name, run] of Object.entries(tools)) {
	describe(`ids in a built plugin on ${name}`, () => {
		it('gives the descriptor the YAML id and widget ids that start with it', async () => {
			const output = await run(project.root, 'src/index.js', [studioPlugin({ root: project.root })]);
			const { default: descriptor } = await evaluate(project, output, {
				'@craftercms/studio-ui/utils/definePlugin': { definePlugin: (descriptor) => descriptor }
			});
			assert.equal(descriptor.id, 'org.example.plugin');
			assert.deepEqual(Object.keys(descriptor.widgets), ['org.example.plugin.Panel', 'org.example.plugin.Other']);
			assert.equal(descriptor.build.pluginId, 'org.example.plugin');
		});
	});
}
