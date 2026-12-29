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

// Covers the `config` hook that defines `process.env.NODE_ENV` (craftersoftware/craftercms#9655). Why it exists: Vite's
// library mode leaves `process.env.NODE_ENV` in bundled dependencies (immer, through @reduxjs/toolkit, is the one a
// real plugin hit), and Studio loads the plugin in a browser where `process` is not defined, so the plugin failed at
// load with "ReferenceError: process is not defined".
// - The hook itself is checked directly (value per command and environment; nothing returned when the author defined
//   `process.env.NODE_ENV` or `process.env`, because Vite merges the returned config over the author's).
// - The built output is checked on Vite 6, 7 and 8: the dependency's check is replaced, and the author's own `define`
//   wins. Plain Rollup has no `config` hook, so it is not part of this matrix (the README says what to do there).
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { codeOf, createProject, evaluate, tools } from './helpers.mjs';

const project = createProject({
	'src/index.js': `
		import { mode, isDevelopment } from 'guarded';
		export default { id: 'test', mode, isDevelopment };
	`,
	// A dependency written like immer's entry: it reads process.env.NODE_ENV at module level.
	'node_modules/guarded/package.json': { name: 'guarded', main: 'index.js' },
	'node_modules/guarded/index.js': `
		export const mode = process.env.NODE_ENV;
		export const isDevelopment = process.env.NODE_ENV !== 'production';
	`
});
after(() => project.dispose());

// The hook reads the environment's NODE_ENV like Vite does; tests set it explicitly and restore it.
let savedNodeEnv;
beforeEach(() => {
	savedNodeEnv = process.env.NODE_ENV;
	delete process.env.NODE_ENV;
});
afterEach(() => {
	if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
	else process.env.NODE_ENV = savedNodeEnv;
});

describe('config hook', () => {
	const hook = (userConfig, env) => studioPlugin().config(userConfig, env);

	it('defines "production" for a build', () => {
		assert.deepEqual(hook({}, { command: 'build', mode: 'production' }), {
			define: { 'process.env.NODE_ENV': '"production"' }
		});
	});

	it('defines "production" for a build in any mode, as Vite does for an app build', () => {
		assert.deepEqual(hook({}, { command: 'build', mode: 'staging' }), {
			define: { 'process.env.NODE_ENV': '"production"' }
		});
	});

	it('defines "development" when it is not a build', () => {
		assert.deepEqual(hook({}, { command: 'serve', mode: 'development' }), {
			define: { 'process.env.NODE_ENV': '"development"' }
		});
	});

	it("uses the NODE_ENV of the build's environment when set", () => {
		process.env.NODE_ENV = 'test';
		assert.deepEqual(hook({}, { command: 'build', mode: 'production' }), {
			define: { 'process.env.NODE_ENV': '"test"' }
		});
	});

	it('returns nothing when the author defined process.env.NODE_ENV, whatever the value', () => {
		assert.equal(
			hook({ define: { 'process.env.NODE_ENV': '"staging"' } }, { command: 'build', mode: 'production' }),
			undefined
		);
		assert.equal(
			hook({ define: { 'process.env.NODE_ENV': 'undefined' } }, { command: 'build', mode: 'production' }),
			undefined
		);
	});

	it('returns nothing when the author defined all of process.env', () => {
		assert.equal(hook({ define: { 'process.env': '{}' } }, { command: 'build', mode: 'production' }), undefined);
	});

	it('keeps other defines of the author out of its way', () => {
		const result = hook({ define: { __APP__: '"x"' } }, { command: 'build', mode: 'production' });
		assert.deepEqual(result, { define: { 'process.env.NODE_ENV': '"production"' } });
	});
});

for (const name of ['vite6', 'vite7', 'vite8']) {
	describe(`process.env.NODE_ENV on ${name}`, () => {
		it('is replaced in bundled dependencies, so the plugin loads where there is no process', async () => {
			const output = await tools[name](project.root, 'src/index.js', [studioPlugin()]);
			assert.doesNotMatch(codeOf(output), /process\.env/);
			const { default: descriptor } = await evaluate(project, output, {});
			assert.equal(descriptor.mode, 'production');
			assert.equal(descriptor.isDevelopment, false);
		});

		it("keeps the author's own define", async () => {
			const output = await tools[name](project.root, 'src/index.js', [studioPlugin()], {
				define: { 'process.env.NODE_ENV': '"staging"' }
			});
			assert.doesNotMatch(codeOf(output), /process\.env/);
			const { default: descriptor } = await evaluate(project, output, {});
			assert.equal(descriptor.mode, 'staging');
		});
	});
}
