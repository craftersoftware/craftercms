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

// Covers how the build info reaches the plugin (D2): the preset attaches it to the default export of the entry file
// at build time, so it works with `definePlugin` (a plain typing helper), without it, and for a library entry that
// has no descriptor. Nothing outside the plugin's own descriptor is mutated: the object the author wrote is left as
// it is and the default export is a copy. A default export that is not a plain object is passed through.
// Runs on Rollup 4, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const yaml = `
descriptorVersion: 2
plugin:
    id: org.example.plugin
    version:
        major: 1
        minor: 2
        patch: 3
    crafterCmsVersions:
        - major: 5
          minor: 0
          patch: 0
`;
const project = createProject({
	'craftercms-plugin.yaml': yaml,
	'src/with-define.js': `
		import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
		export default definePlugin({ id: 'org.example.plugin', note: 'with' });
	`,
	'src/without-define.js': `
		export const raw = { id: 'org.example.plugin', note: 'without' };
		export const other = 42;
		export default raw;
	`,
	'src/function-default.js': `export default function plugin() {}`,
	'src/library.js': `export const helper = 1;`
});
after(() => project.dispose());

const registry = { '@craftercms/studio-ui/utils/definePlugin': { definePlugin: (descriptor) => descriptor } };
const expectedBuild = {
	pluginId: 'org.example.plugin',
	pluginVersion: '1.2.3',
	crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};

for (const [name, run] of Object.entries(tools)) {
	const build = (entry) => run(project.root, entry, [studioPlugin({ root: project.root })]);
	describe(`build info on the default export on ${name}`, () => {
		it('is attached when the author calls definePlugin', async () => {
			const { default: descriptor } = await evaluate(project, await build('src/with-define.js'), registry);
			assert.deepEqual(descriptor.build, expectedBuild);
			assert.equal(descriptor.note, 'with');
		});

		it('is attached when the author does not, and the author object is not mutated', async () => {
			const entry = await evaluate(project, await build('src/without-define.js'), registry);
			assert.deepEqual(entry.default.build, expectedBuild);
			assert.equal(entry.default.note, 'without');
			assert.equal(entry.raw.build, undefined);
			assert.notEqual(entry.default, entry.raw);
			assert.equal(entry.other, 42, 'the other exports of the entry are kept');
		});

		it('is not attached to a default export that is not a plain object', async () => {
			const { default: plugin } = await evaluate(project, await build('src/function-default.js'), registry);
			assert.equal(typeof plugin, 'function');
			assert.equal(plugin.build, undefined);
		});

		it('leaves an entry without a default export alone', async () => {
			const entry = await evaluate(project, await build('src/library.js'), registry);
			assert.deepEqual(Object.keys(entry), ['helper']);
		});
	});
}
