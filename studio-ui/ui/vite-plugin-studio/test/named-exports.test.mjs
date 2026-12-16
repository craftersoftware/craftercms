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

// Covers named exports of `@craftercms/studio-ui/...` in a plugin library entry. Rolldown (Vite 8) has no
// `syntheticNamedExports` and studio-ui cannot be introspected in Node, so the preset declares the names the
// importing modules use. The generated entry is evaluated against a fake `craftercms.modules` registry to prove the
// names resolve to the registry's values, on Rollup 4, Vite 6, Vite 7 and Vite 8 alike. A name that is also one of the
// generated module's own bindings (`readShared`, `__module`) or a reserved word must resolve too. When the importers
// hide the names (a namespace used as a value), a library's names are read from its installed copy and one that isn't
// installed fails the build, while a studio-ui path (never loaded in Node) keeps a warning and its default export, so a
// default-only use such as `React.lazy(() => import(...))` still builds.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const project = createProject({
	'src/library.ts': `
		import { fetchAll, other as renamed } from '@craftercms/studio-ui/services/content';
		import * as content from '@craftercms/studio-ui/services/content';
		import useActiveSiteId from '@craftercms/studio-ui/hooks/useActiveSiteId';
		export { Button } from '@mui/material';
		export const library: { values: unknown[] } = {
			values: [fetchAll, renamed, content.third, content['fourth'], useActiveSiteId]
		};
	`,
	'src/shadowed.js': `
		import * as content from '@craftercms/studio-ui/services/content';
		export function remove(content) {
			return content.delete();
		}
		export const fetch = content.fetchAll;
	`,
	'src/clashing.js': `
		import { readShared, __module, delete as remove } from '@craftercms/studio-ui/services/content';
		export const values = [readShared, __module, remove];
	`,
	// Names that are legal ES string export names but not identifiers, with the characters the shared module's id once
	// used as separators (#9680, review).
	'src/string-names.js': `
		import { "format-label" as formatLabel, "a,b" as comma, "c#d" as hash } from '@craftercms/studio-ui/services/content';
		export const values = [formatLabel, comma, hash];
	`,
	'src/unreadable.js': `
		import * as system from '@mui/system';
		export default Object.keys(system);
	`,
	'src/hidden-library.js': `
		import * as material from '@mui/material';
		export default Object.keys(material);
	`,
	'src/dynamic.js': `
		import * as content from '@craftercms/studio-ui/services/content';
		export default Object.keys(content);
	`
});
after(() => project.dispose());

const registry = {
	'@craftercms/studio-ui/services/content': {
		fetchAll: 'fetchAll',
		other: 'other',
		third: 'third',
		fourth: 'fourth',
		readShared: 'readShared',
		__module: '__module',
		delete: 'delete',
		'format-label': 'format-label',
		'a,b': 'a,b',
		'c#d': 'c#d'
	},
	'@craftercms/studio-ui/hooks/useActiveSiteId': { default: 'useActiveSiteId' },
	'@mui/material': { Button: 'Button' }
};

for (const [name, build] of Object.entries(tools)) {
	describe(`named exports on ${name}`, () => {
		it('resolves the names the importing modules use, whatever the import style', async () => {
			const output = await build(project.root, 'src/library.ts', [studioPlugin()]);
			const { library, Button } = await evaluate(project, output, registry);
			assert.deepEqual(library.values, ['fetchAll', 'other', 'third', 'fourth', 'useActiveSiteId']);
			assert.equal(Button, 'Button');
		});

		it("resolves names that are the generated module's own bindings or reserved words", async () => {
			const output = await build(project.root, 'src/clashing.js', [studioPlugin()]);
			const { values } = await evaluate(project, output, registry);
			assert.deepEqual(values, ['readShared', '__module', 'delete']);
		});

		it('resolves names that are not identifiers, whatever characters they have', async () => {
			const output = await build(project.root, 'src/string-names.js', [studioPlugin()]);
			const { values } = await evaluate(project, output, registry);
			assert.deepEqual(values, ['format-label', 'a,b', 'c#d']);
		});

		it('does not read the members of a local binding that shadows a namespace', async () => {
			const warnings = [];
			const output = await build(project.root, 'src/shadowed.js', [studioPlugin()], {
				onwarn: (message) => warnings.push(message)
			});
			const { remove, fetch } = await evaluate(project, output, registry);
			assert.equal(fetch, 'fetchAll');
			assert.equal(remove({ delete: () => 'deleted' }), 'deleted');
			assert.deepEqual(
				warnings.filter((message) => message.includes('Cannot tell which named exports')),
				[]
			);
		});

		it('fails the build when the names are hidden and the library is not installed', async () => {
			// A bundle without the names would only break at runtime, so the build names the module and the importer.
			await assert.rejects(
				build(project.root, 'src/unreadable.js', [studioPlugin({ root: project.root })]),
				(error) => error.message.includes('"@mui/system"') && error.message.includes('unreadable.js')
			);
		});

		it('exports every name of the installed library when the importers hide them', async () => {
			const output = await build(project.root, 'src/hidden-library.js', [studioPlugin({ root: project.root })]);
			const { default: names } = await evaluate(project, output, registry);
			assert.deepEqual(names.sort(), ['Button', 'default']);
		});

		it('warns and keeps the default export when a studio-ui path hides the names', async () => {
			// studio-ui is never loaded in Node (the fake one installed here could be), so the names stay unknown: the build
			// goes on with the default export, as before the installed-copy fallback.
			const warnings = [];
			const output = await build(project.root, 'src/dynamic.js', [studioPlugin({ root: project.root })], {
				onwarn: (message) => warnings.push(message)
			});
			assert.equal(warnings.filter((message) => message.includes('Cannot tell which named exports')).length, 1);
			const { default: names } = await evaluate(project, output, registry);
			assert.deepEqual(names, ['default']);
		});
	});
}
