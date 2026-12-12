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

// Covers the code a built plugin runs to read the libraries Studio provides (src/registry.mjs, craftersoftware/craftercms#9655):
// the registry check and its error text exist once per plugin file however many shared imports it has (a plugin with
// 11 shared specifiers had 27 copies of the check and its message), each specifier is looked up once per file, and a
// Studio without `craftercms.modules`, or without one specifier, fails with a message that says so. Runs on Rollup 4,
// Vite 6, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { codeOf, createProject, evaluate, tools } from './helpers.mjs';

const project = createProject({
	'src/a.js': `import { useState } from 'react'; export const a = useState;`,
	'src/b.js': `import React, { useEffect } from 'react'; export const b = [React, useEffect];`,
	'src/c.js': `import * as react from 'react'; export const c = Object.keys(react).length;`,
	'src/index.js': `
		import { a } from './a.js';
		import { b } from './b.js';
		import { Button } from '@mui/material';
		import Box from '@mui/material/Box';
		export default { id: 'test', ui: [a, b, Button, Box] };
	`
});
after(() => project.dispose());

const countingRegistry = (modules) => {
	const calls = [];
	const registry = {
		calls,
		get(specifier) {
			calls.push(specifier);
			return modules[specifier];
		}
	};
	return registry;
};
const modules = {
	react: { default: { name: 'React' }, useState: () => 'state', useEffect: () => 'effect' },
	'@mui/material': { Button: 'Button' },
	'@mui/material/Box': { default: 'Box' }
};

for (const [name, build] of Object.entries(tools)) {
	describe(`reading shared libraries on ${name}`, () => {
		it('has the registry check and its message once per file, however many shared imports there are', async () => {
			const code = codeOf(await build(project.root, 'src/index.js', [studioPlugin()]));
			assert.equal(code.match(/needs a Studio that provides craftercms\.modules/g).length, 1);
			assert.equal(code.match(/globalThis\.craftercms &&/g).length, 1);
		});

		it('looks each specifier up once per file, and still gives every importer its names', async () => {
			const output = await build(project.root, 'src/index.js', [studioPlugin()]);
			const registry = countingRegistry(modules);
			const { default: descriptor } = await evaluate(project, output, registry);
			assert.deepEqual([...registry.calls].sort(), ['@mui/material', '@mui/material/Box', 'react']);
			assert.equal(descriptor.ui[0](), 'state');
			assert.deepEqual(descriptor.ui[1][0], { name: 'React' });
			assert.equal(descriptor.ui[2], 'Button');
			assert.equal(descriptor.ui[3], 'Box');
		});

		it('says what is missing when Studio has no craftercms.modules', async () => {
			const output = await build(project.root, 'src/index.js', [studioPlugin()]);
			await assert.rejects(
				evaluate(project, output, null),
				/needs a Studio that provides craftercms\.modules \(CrafterCMS 5\+\)/
			);
		});

		it('says which library is missing when Studio does not provide one', async () => {
			const output = await build(project.root, 'src/index.js', [studioPlugin()]);
			const withoutReact = Object.fromEntries(Object.entries(modules).filter(([specifier]) => specifier !== 'react'));
			await assert.rejects(evaluate(project, output, withoutReact), /does not provide "react" to plugins/);
		});
	});
}
