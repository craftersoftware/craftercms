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

// Covers the hand-written declarations (index.d.ts): they import no other package, so a project type-checks them
// with only what it installed (a Vite 8 project has no `rollup`), and the plugin they declare is accepted by the
// `plugins` option of Rollup 4, Vite 7 and Vite 8 with `skipLibCheck: false`. Runs the TypeScript compiler of the
// studio-ui workspace on a throwaway file inside this package, so the package and the three build tools resolve as
// they do for a consumer.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
// `typescript/bin/tsc` isn't in the package's exports map; its package.json is, and the script sits beside it.
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc');
const fixture = mkdtempSync(join(packageDir, 'test', '.types-'));
after(() => rmSync(fixture, { recursive: true, force: true }));

describe('index.d.ts', () => {
	it('imports no other package', () => {
		const declarations = readFileSync(join(packageDir, 'index.d.ts'), 'utf8');
		assert.doesNotMatch(declarations, /\bfrom\s+['"]|\bimport\s*\(/);
	});

	it('is accepted by the plugins option of Rollup 4, Vite 7 and Vite 8', async () => {
		writeFileSync(
			join(fixture, 'check.ts'),
			[
				`import studioPlugin from '@craftercms/vite-plugin-studio';`,
				`import type { RollupOptions } from 'rollup';`,
				`import type { UserConfig as Vite7Config } from 'vite7';`,
				`import type { UserConfig as Vite8Config } from 'vite8';`,
				`export const rollup: RollupOptions = { plugins: [studioPlugin()] };`,
				`export const vite7: Vite7Config = { plugins: [studioPlugin({ widgetIdPrefix: 'error' })] };`,
				`export const vite8: Vite8Config = { plugins: [studioPlugin({ root: '.' })] };`
			].join('\n')
		);
		writeFileSync(
			join(fixture, 'tsconfig.json'),
			JSON.stringify({
				compilerOptions: {
					strict: true,
					skipLibCheck: false,
					noEmit: true,
					module: 'nodenext',
					moduleResolution: 'nodenext',
					target: 'es2022',
					types: ['node']
				},
				files: ['check.ts']
			})
		);
		const result = await promisify(execFile)(process.execPath, [tsc, '-p', join(fixture, 'tsconfig.json')]).catch(
			(error) => error
		);
		assert.equal(result.code ?? 0, 0, `${result.stdout}${result.stderr}`);
	});
});
