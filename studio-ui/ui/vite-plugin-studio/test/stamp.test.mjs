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

// Covers the build stamp (D2): `craftercms-plugin.yaml` and the installed studio-ui are read, a mismatch or a
// missing file only warns, a `<file>.stamp.json` manifest with the shared imports is written beside each emitted
// file, and `definePlugin` receives the same info as a compile-time constant. Runs on Rollup 4, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { productVersionOf, supportsProductVersion } from '../src/build-info.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const entry = `
	import { useState } from 'react';
	import { definePlugin } from '@craftercms/studio-ui/utils/plugin';
	export default definePlugin({ id: 'org.example.plugin', ui: [useState] });
`;
const yaml = (versions) => `
descriptorVersion: 2
plugin:
    type: widget
    id: org.example.plugin
    version:
        major: 1
        minor: 2
        patch: 3
    crafterCmsVersions:
${versions.map((version) => `        - major: ${version.major}\n          minor: ${version.minor}\n          patch: 0`).join('\n')}
`;

const matching = createProject({ 'src/index.js': entry, 'craftercms-plugin.yaml': yaml([{ major: 5, minor: 0 }]) });
const mismatching = createProject({ 'src/index.js': entry, 'craftercms-plugin.yaml': yaml([{ major: 4, minor: 4 }]) });
const withoutYaml = createProject({ 'src/index.js': entry });
after(() => [matching, mismatching, withoutYaml].forEach((project) => project.dispose()));

const stampOf = (output) => {
	const chunk = output.find((item) => item.type === 'chunk' && item.isEntry);
	const manifest = output.find((item) => item.fileName === `${chunk.fileName}.stamp.json`);
	return manifest && JSON.parse(manifest.source);
};

describe('version mapping (D13)', () => {
	it('maps npm studio-ui versions to product versions', () => {
		assert.deepEqual(productVersionOf('5.0.3'), { major: 4, minor: 5 });
		assert.deepEqual(productVersionOf('6.0.0-alpha.0'), { major: 5, minor: 0 });
		assert.deepEqual(productVersionOf('6.1.2'), { major: 5, minor: 1 });
		assert.deepEqual(productVersionOf('4.1.1'), { major: 4, minor: 1 });
	});

	it('supports the same major from the declared minor on', () => {
		assert.ok(supportsProductVersion([{ major: 4 }], { major: 4, minor: 5 }));
		assert.ok(supportsProductVersion([{ major: 4, minor: 4 }], { major: 4, minor: 5 }));
		assert.ok(!supportsProductVersion([{ major: 4, minor: 6 }], { major: 4, minor: 5 }));
		assert.ok(!supportsProductVersion([{ major: 4, minor: 4 }], { major: 5, minor: 0 }));
	});
});

for (const [name, build] of Object.entries(tools)) {
	describe(`stamp on ${name}`, () => {
		it('writes the manifest with the build info and the shared imports', async () => {
			const warnings = [];
			const output = await build(matching.root, 'src/index.js', [studioPlugin({ root: matching.root })], {
				onwarn: (message) => warnings.push(message)
			});
			assert.deepEqual(stampOf(output), {
				pluginId: 'org.example.plugin',
				pluginVersion: '1.2.3',
				crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }],
				studioUi: '6.0.0',
				externals: ['@craftercms/studio-ui/utils/plugin', 'react']
			});
			assert.deepEqual(
				warnings.filter(
					(message) => /craftercms-plugin\.yaml|studio-ui/.test(message) && !/neither provided/.test(message)
				),
				[]
			);
		});

		it('hands the same build info to definePlugin', async () => {
			const output = await build(matching.root, 'src/index.js', [studioPlugin({ root: matching.root })]);
			const { externals, ...expected } = stampOf(output);
			const definePlugin = (descriptor, info) => ({ ...descriptor, build: info });
			const { default: descriptor } = await evaluate(matching, output, {
				react: { useState: () => {} },
				'@craftercms/studio-ui/utils/plugin': { definePlugin }
			});
			assert.deepEqual(descriptor.build, expected);
			assert.equal(descriptor.id, 'org.example.plugin');
		});

		it('warns, and still builds, when the YAML does not support the installed studio-ui', async () => {
			const warnings = [];
			const output = await build(mismatching.root, 'src/index.js', [studioPlugin({ root: mismatching.root })], {
				onwarn: (message) => warnings.push(message)
			});
			const reported = warnings.filter((message) => message.includes('is for CrafterCMS 5.0'));
			assert.equal(reported.length, 1);
			assert.match(reported[0], /lists CrafterCMS 4\.4\.0/);
			assert.ok(stampOf(output));
		});

		it('warns, and still builds, when craftercms-plugin.yaml is missing', async () => {
			const warnings = [];
			const output = await build(withoutYaml.root, 'src/index.js', [studioPlugin({ root: withoutYaml.root })], {
				onwarn: (message) => warnings.push(message)
			});
			assert.equal(warnings.filter((message) => message.includes('craftercms-plugin.yaml not found')).length, 1);
			assert.deepEqual(stampOf(output), {
				pluginId: null,
				pluginVersion: null,
				crafterCmsVersions: [],
				studioUi: '6.0.0',
				externals: ['@craftercms/studio-ui/utils/plugin', 'react']
			});
		});
	});
}
