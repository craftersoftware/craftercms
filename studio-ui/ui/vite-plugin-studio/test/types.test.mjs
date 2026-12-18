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
// `plugins` option of Rollup 4, Vite 6, Vite 7 and Vite 8 with `skipLibCheck: false`. Runs the TypeScript compiler of the
// studio-ui workspace on throwaway files inside this package, one program per build tool, so the package and each
// build tool resolve as they do for a consumer.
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

	// One compiler run per build tool, as in a real project, which installs one of them. In one program Vite 6's and
	// Vite 7's declarations both augment `rollup`'s `PluginContextExtension` and conflict with each other (TS2320),
	// an error no consumer can get.
	const configs = {
		rollup: [`import type { RollupOptions as Config } from 'rollup';`, `studioPlugin()`],
		vite6: [`import type { UserConfig as Config } from 'vite6';`, `studioPlugin()`],
		vite7: [`import type { UserConfig as Config } from 'vite7';`, `studioPlugin({ widgetIdPrefix: 'error' })`],
		vite8: [`import type { UserConfig as Config } from 'vite8';`, `studioPlugin({ root: '.' })`]
	};
	for (const [tool, [importConfig, call]] of Object.entries(configs)) {
		it(`is accepted by the plugins option of ${tool}`, async () => {
			const file = `check-${tool}.ts`;
			writeFileSync(
				join(fixture, file),
				[
					`import studioPlugin from '@craftercms/vite-plugin-studio';`,
					importConfig,
					`export const config: Config = { plugins: [${call}] };`
				].join('\n')
			);
			const project = join(fixture, `tsconfig-${tool}.json`);
			writeFileSync(
				project,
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
					files: [file]
				})
			);
			// Any failure rejects, a killed compiler (`code: null`, a `signal`) included; the compiler's output is kept in the
			// message so a type error shows what tsc said.
			await promisify(execFile)(process.execPath, [tsc, '-p', project]).catch((error) => {
				error.message += `\n${error.stdout ?? ''}${error.stderr ?? ''}`;
				throw error;
			});
		});
	}
});
