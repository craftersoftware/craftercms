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

// Regression test for the bug of the end-to-end proof run (craftersoftware/craftercms#9655, chatgpt-plugin with
// @mui/icons-material 5.18): a CommonJS dependency of the plugin calls `require('react/jsx-runtime')`, the importer's
// names can't be told, and the shared-module stub used to export only `default`. Rollup only warned at build time and
// Studio failed at runtime with "TypeError: (0 , _jsxRuntime.jsx) is not a function". The stub must now export every
// named export of the installed library, so the CommonJS code finds `jsx` on the registry's module.
// Only the Vite tools run it: plain Rollup has no CommonJS support (it needs @rollup/plugin-commonjs).
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const project = createProject({
	'node_modules/cjs-icon/package.json': { name: 'cjs-icon', main: 'index.js' },
	'node_modules/cjs-icon/index.js': `
		"use strict";
		var _jsxRuntime = require('react/jsx-runtime');
		module.exports = function Icon() { return (0, _jsxRuntime.jsx)('svg', {}); };
	`,
	'src/plugin.js': `
		import Icon from 'cjs-icon';
		export const rendered = Icon();
	`
});
after(() => project.dispose());

for (const name of ['vite6', 'vite7', 'vite8']) {
	describe(`CommonJS require of a shared module on ${name}`, () => {
		it("exports the shared library's named exports to the CommonJS importer", async () => {
			const output = await tools[name](project.root, 'src/plugin.js', [studioPlugin()]);
			const { rendered } = await evaluate(project, output, { 'react/jsx-runtime': { jsx: (type) => `jsx:${type}` } });
			assert.equal(rendered, 'jsx:svg');
		});
	});
}
