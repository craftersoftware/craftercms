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

// Covers the warning for bare imports that Studio neither provides nor puts in its contract: they stay bundled and
// the author is told once, by package. Shared libraries, relative imports and Node built-ins are not reported.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createProject, tools } from './helpers.mjs';

const project = createProject({
	'src/index.js': `
		import { useState } from 'react';
		import leftPad from 'left-pad';
		import { helper } from './helper.js';
		import { basename } from 'node:path';
		export default { id: 'test', ui: [useState, leftPad, helper, basename] };
	`,
	'src/helper.js': `export const helper = 1;`
});
after(() => project.dispose());

for (const [name, build] of Object.entries(tools)) {
	describe(`non-contract imports on ${name}`, () => {
		it('warns once about the package that is bundled', async () => {
			const warnings = [];
			await build(project.root, 'src/index.js', [studioPlugin()], {
				external: ['node:path'],
				onwarn: (message) => warnings.push(message)
			});
			const reported = warnings.filter((message) => message.includes('neither provided by Studio'));
			assert.equal(reported.length, 1);
			assert.match(reported[0], /left-pad/);
			assert.doesNotMatch(reported[0], /react|helper|node:path/);
		});
	});
}
