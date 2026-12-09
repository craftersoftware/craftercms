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

// Covers: shared imports (React, MUI, emotion, studio-ui) are rewritten to Studio's runtime copy through
// `craftercms.modules`, nothing of them is bundled, and `@mui/icons-material` stays bundled. Runs the same plugin on
// Rollup 4, Vite 7 and Vite 8 because the preset must behave identically on all three.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { specifierOfInstalledModule } from '../src/shared.mjs';
import { codeOf, createProject, markers, tools } from './helpers.mjs';

const project = createProject({
	'src/index.js': `
		import { useState } from 'react';
		import { jsx } from 'react/jsx-runtime';
		import { Button } from '@mui/material';
		import Box from '@mui/material/Box';
		import Add from '@mui/icons-material/Add';
		export default { id: 'test', ui: [useState, jsx, Button, Box, Add] };
	`
});
after(() => project.dispose());

describe('specifierOfInstalledModule', () => {
	it('reads the package after the last node_modules of the path', () => {
		for (const [id, specifier] of [
			['/p/node_modules/react/index.js', 'react/index.js'],
			['/p/node_modules/widget/node_modules/react/index.js', 'react/index.js'],
			['/p/node_modules/.pnpm/react@19.0.0/node_modules/react/index.js', 'react/index.js'],
			[
				'/p/node_modules/.pnpm/@mui+material@9.5.0/node_modules/@mui/material/Box/index.js',
				'@mui/material/Box/index.js'
			],
			['C:\\p\\node_modules\\widget\\node_modules\\@mui\\material\\index.js', '@mui/material/index.js'],
			['/p/node_modules/react', 'react'],
			['/p/src/index.js', null]
		]) {
			assert.equal(specifierOfInstalledModule(id), specifier, id);
		}
	});
});

for (const [name, build] of Object.entries(tools)) {
	describe(`shared imports on ${name}`, () => {
		it('reads shared libraries from craftercms.modules and bundles none of their code', async () => {
			const code = codeOf(await build(project.root, 'src/index.js', [studioPlugin()]));
			assert.match(code, /globalThis\.craftercms/);
			for (const specifier of ['react', 'react/jsx-runtime', '@mui/material', '@mui/material/Box']) {
				assert.ok(code.includes(`.get("${specifier}")`), `${specifier} is read from the registry`);
			}
			assert.ok(!code.includes(markers.react), 'no React code');
			assert.ok(!code.includes(markers.mui), 'no MUI code');
			assert.doesNotMatch(code, /^\s*import .* from ['"](react|@mui\/material)/m, 'no bare shared import survives');
		});

		it('keeps @mui/icons-material bundled', async () => {
			const code = codeOf(await build(project.root, 'src/index.js', [studioPlugin()]));
			assert.ok(code.includes(markers.icons));
		});
	});
}
