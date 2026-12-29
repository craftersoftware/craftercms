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

// Covers the file names in the preset's build warnings when the project is reached through a symlink
// (craftersoftware/craftercms#9655): on macOS the temp directory and /tmp sit behind /var -> /private/var, and a
// workspace can sit behind a symlink anywhere. Rollup and the Vite builds resolve module ids to the real path, so a
// `root` given as the symlink path made `relative()` name the entry `../<dir>/src/...` instead of `src/...`.
// `projectRelative` in index.mjs compares the real paths of both. Runs on Rollup 4, Vite 6, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, unlinkSync } from 'node:fs';
import studioPlugin from '../index.mjs';
import { createProject, tools } from './helpers.mjs';

const project = createProject({
	'craftercms-plugin.yaml': `
plugin:
    id: org.example.plugin
    version: { major: 1, minor: 0, patch: 0 }
    crafterCmsVersions:
        - { major: 5, minor: 0, patch: 0 }
`,
	'src/both-different.js': `
		export const plugin = { id: 'x', widgets: { Named: 'named' } };
		export default { id: 'y', widgets: { 'org.example.plugin.Default': 'default' } };
	`
});
// A symlink beside the project, pointing at it; the build is given the symlink path as its root.
const link = `${project.root}-link`;
symlinkSync(project.root, link, 'dir');
after(() => {
	unlinkSync(link);
	project.dispose();
});

for (const [name, run] of Object.entries(tools)) {
	describe(`a warning of a project reached through a symlink on ${name}`, () => {
		it('names the file relative to the project, not through `..`', async () => {
			const warnings = [];
			await run(link, 'src/both-different.js', [studioPlugin({ root: link })], {
				onwarn: (message) => warnings.push(message)
			});
			const found = warnings.filter((message) => message.includes('exports different descriptors'));
			assert.equal(found.length, 1);
			assert.match(found[0], /\] src[\\/]both-different\.js exports different descriptors/);
			assert.doesNotMatch(found[0], /\.\.[\\/]/);
		});
	});
}
