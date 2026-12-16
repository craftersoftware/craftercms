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
// generated module's own bindings (`readShared`, `__module`) or a reserved word must resolve too.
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

		it('warns when a namespace is used in a way that hides the names', async () => {
			const warnings = [];
			await build(project.root, 'src/dynamic.js', [studioPlugin()], { onwarn: (message) => warnings.push(message) });
			assert.equal(warnings.filter((message) => message.includes('Cannot tell which named exports')).length, 1);
		});
	});
}
