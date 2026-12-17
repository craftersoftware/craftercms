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

// Covers the build-time guards: the plugin runs before other resolvers (`enforce: 'pre'`), and the build fails when a
// library Studio provides would end up in the plugin anyway (marked external by the author, or bundled because
// another resolver ran first). Vite silently bundles React and MUI without these guards, hence the tests.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createProject, tools } from './helpers.mjs';

const project = createProject({
	'src/index.js': `
		import { useState } from 'react';
		import { Button } from '@mui/material';
		export default { id: 'test', ui: [useState, Button] };
	`,
	'src/nested.js': `
		import widget from 'widget';
		export default { id: 'test', ui: [widget] };
	`,
	// A dependency with its own React, as npm installs one when versions differ: the path has two node_modules.
	'node_modules/widget/package.json': { name: 'widget', main: 'index.js' },
	'node_modules/widget/index.js': `import { useState } from 'react'; export default useState;`,
	'node_modules/widget/node_modules/react/package.json': { name: 'react', main: 'index.js' },
	'node_modules/widget/node_modules/react/index.js': `export const useState = 'nested React';`
});
after(() => project.dispose());

it('runs before other plugins in Vite', () => {
	assert.equal(studioPlugin().enforce, 'pre');
});

for (const [name, build] of Object.entries(tools)) {
	describe(`guards on ${name}`, () => {
		it('fails when a shared import survives in the output', async () => {
			await assert.rejects(
				build(project.root, 'src/index.js', [studioPlugin()], { external: ['react'] }),
				/still imports "react"[\s\S]*Remove these libraries from "external"/
			);
		});

		it('fails when a shared library is bundled because another resolver ran first', async () => {
			const options = name === 'rollup' ? { resolveFirst: true } : {};
			// Vite orders plugins by `enforce`: dropping it is what a plugin listed without `enforce: 'pre'` looks like.
			const plugin = name === 'rollup' ? studioPlugin() : { ...studioPlugin(), enforce: undefined };
			await assert.rejects(
				build(project.root, 'src/index.js', [plugin], options),
				/must not end up in the plugin[\s\S]*node_modules[\\/]react[\s\S]*List the preset before the plugins that resolve bare imports/
			);
		});

		it('fails when the bundled copy is nested under another package', async () => {
			const options = name === 'rollup' ? { resolveFirst: true } : {};
			const plugin = name === 'rollup' ? studioPlugin() : { ...studioPlugin(), enforce: undefined };
			await assert.rejects(
				build(project.root, 'src/nested.js', [plugin], options),
				/must not end up in the plugin[\s\S]*widget[\\/]node_modules[\\/]react/
			);
		});
	});
}
