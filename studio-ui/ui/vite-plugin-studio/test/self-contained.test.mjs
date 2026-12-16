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

// Covers that every plugin entry file is self-contained (craftersoftware/craftercms#9655). Rollup writes code shared by
// several entries to a shared chunk, and a lazy import() to a chunk of its own, each imported by relative path, which
// needs the files served from the plugin's folder. The build fails, naming the entries and the files they import, and
// pointing at the one-build-per-entry pattern of the README. An entry that doesn't import anything of the build,
// `inlineDynamicImports` and an `index.html` app build are fine. Runs on Rollup 4, Vite 6, Vite 7 and Vite 8. Each entry is
// built alone: the chunks land at the build root, which Studio serves (#9656) only for a plugin with an id and the default
// plugin folder pattern, and the installer's copying of files outside the entry's folder is unverified.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import studioPlugin from '../index.mjs';
import { createProject, tools } from './helpers.mjs';

const yaml = `
plugin:
    id: org.example.plugin
    version: { major: 1, minor: 0, patch: 0 }
    crafterCmsVersions:
        - { major: 5, minor: 0, patch: 0 }
`;
const project = createProject({
	'craftercms-plugin.yaml': yaml,
	'src/a.js': `import { shared } from './shared.js'; export default { id: 'org.example.plugin', shared };`,
	'src/b.js': `import { shared } from './shared.js'; export default { id: 'org.example.plugin', shared };`,
	'src/shared.js': `import { useState } from 'react'; export const shared = useState;`,
	'src/lazy-entry.js': `export default { id: 'org.example.plugin', load: () => import('./lazy.js') };`,
	'src/lazy.js': `import { Button } from '@mui/material'; export const lazy = Button;`,
	'src/alone.js': `import { useState } from 'react'; export default { id: 'org.example.plugin', useState };`,
	'src/app.js': `import('./lazy.js').then((module) => console.log(module.lazy));`,
	'index.html': `<!doctype html><script type="module" src="/src/app.js"></script>`
});
after(() => project.dispose());

const build = (run, entry, extra) => run(project.root, entry, [studioPlugin({ root: project.root })], extra);
const message = (error) => String(error?.message ?? error);

for (const [name, run] of Object.entries(tools)) {
	describe(`self-contained entry files on ${name}`, () => {
		it('fails a build with several entries that share code, naming the entries and the files', async () => {
			await assert.rejects(build(run, { a: 'src/a.js', b: 'src/b.js' }), (error) => {
				const text = message(error);
				// Each line names a chunk file after "imports", whatever hash the tool puts in its name.
				assert.match(text, /^a\.js imports \S+\.m?js$/m);
				assert.match(text, /^b\.js imports \S+\.m?js$/m);
				assert.match(text, /#9656/);
				assert.match(text, /Build each entry separately/);
				assert.match(text, /One build per entry/);
				return true;
			});
		});

		it('fails a second entry name for the same file, which Rollup writes as a facade that imports the first', async () => {
			await assert.rejects(build(run, { a: 'src/alone.js', b: 'src/alone.js' }), (error) => {
				assert.match(message(error), /^b\.js imports \S+\.m?js$/m);
				return true;
			});
		});

		it('fails an entry that splits out an import(), and says how to keep it in the file', async () => {
			await assert.rejects(build(run, 'src/lazy-entry.js'), (error) => {
				const text = message(error);
				assert.match(text, / imports on demand \(import\(\)\) /);
				assert.match(text, /inlineDynamicImports/);
				return true;
			});
		});

		it('builds the same entry with its import() inlined, as one file', async () => {
			const output = await build(run, 'src/lazy-entry.js', { output: { inlineDynamicImports: true } });
			assert.equal(output.filter((item) => item.type === 'chunk').length, 1);
		});

		it('builds each entry on its own into one self-contained file', async () => {
			for (const entry of ['src/a.js', 'src/b.js', 'src/alone.js']) {
				const output = await build(run, entry);
				const chunks = output.filter((item) => item.type === 'chunk');
				assert.equal(chunks.length, 1, `${entry} is one file`);
				assert.deepEqual(chunks[0].imports, [], `${entry} imports no other file`);
			}
		});
	});
}

// The check is about plugin files; a Vite app build with an index.html has chunks and no plugin entry.
const require = createRequire(import.meta.url);
for (const name of ['vite6', 'vite7', 'vite8']) {
	describe(`an index.html app build with a split import() on ${name}`, () => {
		it('is not an error', async () => {
			const { build: viteBuild } = await import(pathToFileURL(require.resolve(name)).href);
			const result = await viteBuild({
				root: project.root,
				configFile: false,
				logLevel: 'silent',
				plugins: [studioPlugin({ root: project.root })],
				build: { write: false, minify: false }
			});
			const output = [result].flat().flatMap((item) => item.output);
			assert.ok(output.some((item) => item.fileName === 'index.html'));
			assert.ok(output.filter((item) => item.type === 'chunk').length > 1, 'the import() is its own chunk');
		});
	});
}
