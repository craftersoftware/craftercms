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

// Covers which export of the entry file the build stamp lands on (craftersoftware/craftercms#9655): the one Studio
// loads, a named `plugin` export when there is one, else the default (`pluginExportOf` in src/runtime.mjs, the same
// rule as Studio's utils/pluginExport.ts). Both forms are supported; `export default` is the one the examples use. An
// entry whose two exports are different descriptors gets a build warning, since Studio ignores its default export.
// Runs on Rollup 4, Vite 6, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const project = createProject({
	'craftercms-plugin.yaml': `
plugin:
    id: org.example.plugin
    version: { major: 1, minor: 0, patch: 0 }
    crafterCmsVersions:
        - { major: 5, minor: 0, patch: 0 }
`,
	'src/named.js': `export const plugin = { id: 'x', widgets: { 'org.example.plugin.Panel': 'panel' } };`,
	'src/default.js': `export default { id: 'x', widgets: { 'org.example.plugin.Panel': 'panel' } };`,
	'src/both-same.js': `
		export const plugin = { id: 'x', widgets: { 'org.example.plugin.Panel': 'panel' } };
		export default plugin;
	`,
	'src/both-same-frozen.js': `
		const descriptor = { id: 'x', widgets: { 'org.example.plugin.Panel': 'panel' } };
		export const plugin = Object.freeze(descriptor);
		export default plugin;
	`,
	'src/both-different.js': `
		export const plugin = { id: 'x', widgets: { Named: 'named' } };
		export default { id: 'y', widgets: { 'org.example.plugin.Default': 'default' } };
	`
});
after(() => project.dispose());

// What Studio does with the module (services/plugin.ts, importPlugin).
const loaded = (module) => module.plugin ?? module.default;
const exportWarnings = (warnings) => warnings.filter((message) => message.includes('exports different descriptors'));
const widgetWarnings = (warnings) => warnings.filter((message) => message.includes('Widget ids should start'));

for (const [name, run] of Object.entries(tools)) {
	const build = async (entry) => {
		const warnings = [];
		const output = await run(project.root, entry, [studioPlugin({ root: project.root })], {
			onwarn: (message) => warnings.push(message)
		});
		return { module: await evaluate(project, output, {}), warnings };
	};

	describe(`the plugin export on ${name}`, () => {
		it('stamps a named-only `plugin` export', async () => {
			const { module, warnings } = await build('src/named.js');
			assert.equal(module.default, undefined, 'no default export is added');
			assert.equal(module.plugin.build.pluginId, 'org.example.plugin');
			assert.equal(module.plugin.id, 'x', "the author's id is kept (D-55)");
			assert.deepEqual(exportWarnings(warnings), []);
		});

		it('stamps a default-only export', async () => {
			const { module } = await build('src/default.js');
			assert.equal(module.plugin, undefined, 'no named export is added');
			assert.equal(loaded(module).build.pluginId, 'org.example.plugin');
		});

		it('keeps one object under both names, stamped, without a warning', async () => {
			for (const entry of ['src/both-same.js', 'src/both-same-frozen.js']) {
				const { module, warnings } = await build(entry);
				assert.equal(module.plugin, module.default, entry);
				assert.equal(module.plugin.build.pluginId, 'org.example.plugin', entry);
				assert.deepEqual(exportWarnings(warnings), [], entry);
			}
		});

		it('stamps `plugin` when the two differ, and warns that Studio ignores the default export', async () => {
			const { module, warnings } = await build('src/both-different.js');
			assert.equal(loaded(module), module.plugin);
			assert.equal(module.plugin.build.pluginId, 'org.example.plugin');
			assert.equal(module.default.build, undefined, 'the ignored export is left as written');
			assert.equal(module.default.id, 'y');
			const [warning, ...rest] = exportWarnings(warnings);
			assert.deepEqual(rest, []);
			assert.match(warning, /src[\\/]both-different\.js exports different descriptors as `plugin` and as default/);
			// The widget ids checked are those of the descriptor Studio loads.
			assert.match(widgetWarnings(warnings)[0], /both-different\.js: Named\n/);
		});
	});
}
