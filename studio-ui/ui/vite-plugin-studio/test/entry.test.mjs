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

// Covers how the build info reaches the plugin (craftersoftware/craftercms#9655, spec W2): the preset attaches it to
// the default export of the entry file, so it works with `definePlugin` (a plain typing helper) and without it. The
// author's own object is stamped in place, so its identity, getters and later changes stay what Studio sees; an object
// that can't take new properties (frozen) is copied instead and left alone. A default export that isn't a plain
// object is passed through, and an entry without one (a library) is untouched. Also covers which entries are wrapped
// (scripts only, so a Vite app build with an index.html still works) and that the stamping code in the bundle is
// self-contained. Runs on Rollup 4, Vite 6, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import studioPlugin from '../index.mjs';
import { codeOf, createProject, evaluate, tools } from './helpers.mjs';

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
	'src/late.js': `
		const descriptor = { id: 'org.example.plugin' };
		export const addLater = () => { descriptor.later = true; };
		export default descriptor;
	`,
	'src/getter.js': `
		let reads = 0;
		export default { id: 'org.example.plugin', get reads() { return ++reads; } };
	`,
	'src/frozen.js': `
		export const original = Object.freeze({ id: 'org.example.plugin', note: 'frozen' });
		export default original;
	`,
	'src/function-default.js': `export default function plugin() {}`,
	'src/library.js': `export const helper = 1;`,
	'index.html': `<!doctype html><script type="module" src="/src/without-define.js"></script>`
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

		it('is attached to the author object itself when the author does not', async () => {
			const entry = await evaluate(project, await build('src/without-define.js'), registry);
			assert.deepEqual(entry.default.build, expectedBuild);
			assert.equal(entry.default, entry.raw, 'the default export is the object the author wrote');
			assert.equal(entry.other, 42, 'the other exports of the entry are kept');
		});

		it('keeps later changes to the author object visible', async () => {
			const entry = await evaluate(project, await build('src/late.js'), registry);
			entry.addLater();
			assert.equal(entry.default.later, true);
		});

		it('keeps a getter a getter', async () => {
			const { default: descriptor } = await evaluate(project, await build('src/getter.js'), registry);
			assert.equal(typeof Object.getOwnPropertyDescriptor(descriptor, 'reads').get, 'function');
			assert.notEqual(descriptor.reads, descriptor.reads);
		});

		it('stamps a copy of a frozen object and leaves the original alone', async () => {
			const entry = await evaluate(project, await build('src/frozen.js'), registry);
			assert.deepEqual(entry.default.build, expectedBuild);
			assert.equal(entry.default.note, 'frozen');
			assert.notEqual(entry.default, entry.original);
			assert.equal(entry.original.build, undefined);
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

		it('puts self-contained stamping code in the bundle', async () => {
			const code = codeOf(await build('src/without-define.js'));
			assert.match(code, /function applyBuildInfo\(/);
			assert.doesNotMatch(
				code,
				/from\s*["'][^"']*(studio-runtime|runtime\.mjs)/,
				'the runtime is bundled, not imported'
			);
			assert.doesNotMatch(code, /\bnode:|require\(/);
			assert.doesNotMatch(code, /Copyright|Pending decision/, 'the comments of src/runtime.mjs stay out of the bundle');
		});
	});
}

// Vite's HTML plugin finds the chunk of an HTML entry by the HTML file's id, so a wrapped HTML entry breaks the build.
const require = createRequire(import.meta.url);
for (const name of ['vite6', 'vite7', 'vite8']) {
	describe(`an index.html entry on ${name}`, () => {
		it('is not wrapped, and the app build still works', async () => {
			const { build } = await import(pathToFileURL(require.resolve(name)).href);
			const result = await build({
				root: project.root,
				configFile: false,
				logLevel: 'silent',
				plugins: [studioPlugin({ root: project.root })],
				build: { write: false, minify: false }
			});
			const output = [result].flat().flatMap((item) => item.output);
			assert.ok(output.some((item) => item.fileName === 'index.html'));
		});
	});
}
