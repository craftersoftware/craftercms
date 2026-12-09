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

// Covers what src/runtime.mjs does to the descriptor and the plugin and widget ids (craftersoftware/craftercms#9655,
// spec W15). A built plugin's descriptor id is the plugin id of craftercms-plugin.yaml. Widget ids are never renamed:
// the ones that don't start with `<pluginId>.` give one build warning listing them, or fail the build with
// `widgetIdPrefix: 'error'`. A descriptor the build can't read statically gives a "cannot check" warning instead.
// Studio-side notices about foreign or duplicated ids belong to #9656. Runs on Rollup 4, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { applyBuildInfo } from '../src/runtime.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const build = {
	pluginId: 'org.example.plugin',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};

describe('applyBuildInfo', () => {
	it('attaches the build info and sets the plugin id, and leaves the widgets as they are', () => {
		const widgets = { Panel: () => null };
		const result = applyBuildInfo({ id: 'something-else', locales: {}, widgets }, build);
		assert.deepEqual(result, { id: 'org.example.plugin', locales: {}, widgets, build });
		assert.equal(result.widgets, widgets);
	});

	it('stamps the object it is given, so its identity is kept', () => {
		const descriptor = { id: 'x' };
		assert.equal(applyBuildInfo(descriptor, build), descriptor);
		assert.equal(descriptor.build, build);
		const bare = Object.assign(Object.create(null), { id: 'x' });
		assert.equal(applyBuildInfo(bare, build), bare);
	});

	it('stamps a copy of an object that cannot take the properties, and leaves it alone', () => {
		for (const descriptor of [
			Object.freeze({ id: 'x' }),
			Object.seal({ id: 'x' }),
			Object.defineProperty({}, 'id', { value: 'x', enumerable: true })
		]) {
			const result = applyBuildInfo(descriptor, build);
			assert.notEqual(result, descriptor);
			assert.equal(result.build, build);
			assert.equal(result.id, 'org.example.plugin');
			assert.equal(descriptor.build, undefined);
		}
	});

	it('passes through what is not a plain object', () => {
		const plugin = () => {};
		assert.equal(applyBuildInfo(plugin, build), plugin);
		assert.equal(applyBuildInfo(undefined, build), undefined);
	});

	it('only attaches the build info when there is no plugin id', () => {
		const descriptor = { id: 'x' };
		const result = applyBuildInfo(descriptor, { ...build, pluginId: null });
		assert.equal(result.id, 'x');
		assert.equal(result.build.pluginId, null);
	});
});

describe('the widgetIdPrefix option', () => {
	it("only takes 'warn' or 'error'", () => {
		assert.throws(() => studioPlugin({ widgetIdPrefix: 'rename' }), /widgetIdPrefix must be 'warn' or 'error'/);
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
const project = createProject({
	'craftercms-plugin.yaml': yaml,
	'src/index.js': `
		import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
		export default definePlugin({ id: 'Yoast', widgets: { Panel: 'panel', 'org.example.plugin.Other': 'other', 'org.example.pluginX': 'x' } });
	`,
	'src/prefixed.js': `
		const widgets = { 'org.example.plugin.Panel': 'panel' };
		const descriptor = { id: 'org.example.plugin', widgets };
		export default descriptor;
	`,
	'src/imported.js': `
		import descriptor from './descriptor.js';
		export default descriptor;
	`,
	'src/descriptor.js': `export default { id: 'org.example.plugin', widgets: { Imported: 'imported' } };`,
	'src/computed.js': `
		const key = 'Panel';
		export default { id: 'org.example.plugin', widgets: { [key]: 'panel' } };
	`
});
after(() => project.dispose());

const registry = { '@craftercms/studio-ui/utils/definePlugin': { definePlugin: (descriptor) => descriptor } };
const widgetWarnings = (warnings) => warnings.filter((message) => /widget ids/i.test(message));

for (const [name, run] of Object.entries(tools)) {
	const build = async (entry, options = {}) => {
		const warnings = [];
		const output = await run(project.root, entry, [studioPlugin({ root: project.root, ...options })], {
			onwarn: (message) => warnings.push(message)
		});
		return { output, warnings: widgetWarnings(warnings) };
	};

	describe(`ids in a built plugin on ${name}`, () => {
		it('gives the descriptor the YAML id and leaves the widget ids as written', async () => {
			const { output } = await build('src/index.js');
			const { default: descriptor } = await evaluate(project, output, registry);
			assert.equal(descriptor.id, 'org.example.plugin');
			assert.deepEqual(Object.keys(descriptor.widgets), ['Panel', 'org.example.plugin.Other', 'org.example.pluginX']);
			assert.equal(descriptor.build.pluginId, 'org.example.plugin');
		});

		it('lists the widget ids that do not start with the plugin id in one warning', async () => {
			const { warnings } = await build('src/index.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]index\.js: Panel, org\.example\.pluginX\n/);
			assert.doesNotMatch(warnings[0], /org\.example\.plugin\.Other/);
		});

		it("fails the build with the same list with widgetIdPrefix: 'error'", async () => {
			await assert.rejects(
				build('src/index.js', { widgetIdPrefix: 'error' }),
				/src[\\/]index\.js: Panel, org\.example\.pluginX/
			);
		});

		it('says nothing when every widget id starts with the plugin id', async () => {
			const { warnings } = await build('src/prefixed.js', { widgetIdPrefix: 'error' });
			assert.deepEqual(warnings, []);
		});

		it('follows a descriptor imported from another module', async () => {
			const { warnings } = await build('src/imported.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]imported\.js: Imported\n/);
		});

		it('says when it cannot read the widget ids, and does not fail the build for it', async () => {
			const { warnings } = await build('src/computed.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]computed\.js/);
		});
	});
}
