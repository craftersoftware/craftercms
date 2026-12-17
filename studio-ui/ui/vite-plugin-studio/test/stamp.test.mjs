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

// Covers the build stamp (craftersoftware/craftercms#9655, spec W2): `craftercms-plugin.yaml` and the installed
// studio-ui are read, a mismatch or a missing file only warns, one `<entry>.stamp.json` manifest is written beside
// each entry file with the shared imports of the entry, and the
// default export carries the same info (test/entry.test.mjs covers how). Runs on Rollup 4, Vite 6, Vite 7 and Vite 8.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { createBuildInfo } from '../src/build-info.mjs';
import { createProject, evaluate, tools } from './helpers.mjs';

const entry = `
	import { useState } from 'react';
	import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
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
${versions.map((version) => `        - major: ${version.major}\n          minor: ${version.minor}\n          patch: ${version.patch ?? 0}`).join('\n')}
`;

const matching = createProject({ 'src/index.js': entry, 'craftercms-plugin.yaml': yaml([{ major: 5, minor: 0 }]) });
const mismatching = createProject({ 'src/index.js': entry, 'craftercms-plugin.yaml': yaml([{ major: 4, minor: 4 }]) });
const patched = createProject({
	'src/index.js': entry,
	'craftercms-plugin.yaml': yaml([{ major: 5, minor: 0, patch: 3 }])
});
const withoutYaml = createProject({ 'src/index.js': entry });
after(() => [matching, mismatching, patched, withoutYaml].forEach((project) => project.dispose()));

const stampOf = (output) => {
	const chunk = output.find((item) => item.type === 'chunk' && item.isEntry);
	const manifest = output.find((item) => item.fileName === `${chunk.fileName}.stamp.json`);
	return manifest && JSON.parse(manifest.source);
};

const studioUiPackage = (version, extra = {}) => ({
	'node_modules/@craftercms/studio-ui/package.json': { name: '@craftercms/studio-ui', version, ...extra }
});

describe('release lines of the installed studio-ui', () => {
	const linesOf = (files) => {
		const project = createProject({ 'craftercms-plugin.yaml': yaml([{ major: 5, minor: 0 }]), ...files });
		try {
			return createBuildInfo(project.root, () => {}).productVersions;
		} finally {
			project.dispose();
		}
	};

	it('reads the ones the package declares', () => {
		assert.deepEqual(linesOf(studioUiPackage('6.0.0', { craftercms: { productVersions: ['5.0', '5.1'] } })), [
			'5.0',
			'5.1'
		]);
	});

	it('maps the npm version of a package that declares none', () => {
		assert.deepEqual(linesOf(studioUiPackage('5.0.3')), ['4.5']);
		assert.deepEqual(linesOf(studioUiPackage('6.1.2')), ['5.1']);
		assert.deepEqual(linesOf(studioUiPackage('4.1.1')), ['4.1']);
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
				productVersions: ['5.0'],
				externals: ['@craftercms/studio-ui/utils/definePlugin', 'react']
			});
			assert.deepEqual(
				warnings.filter(
					(message) => /craftercms-plugin\.yaml|studio-ui/.test(message) && !/neither provided/.test(message)
				),
				[]
			);
		});

		it('carries the same build info on the default export', async () => {
			const output = await build(matching.root, 'src/index.js', [studioPlugin({ root: matching.root })]);
			// The descriptor carries the stamp without `externals`, which only the manifest needs.
			const expected = stampOf(output);
			delete expected.externals;
			const { default: descriptor } = await evaluate(matching, output, {
				react: { useState: () => {} },
				'@craftercms/studio-ui/utils/definePlugin': { definePlugin: (descriptor) => descriptor }
			});
			assert.deepEqual(descriptor.build, expected);
			assert.equal(descriptor.id, 'org.example.plugin');
		});

		it('does not warn when a listed release is on a line the installed studio-ui is for', async () => {
			const warnings = [];
			await build(patched.root, 'src/index.js', [studioPlugin({ root: patched.root })], {
				onwarn: (message) => warnings.push(message)
			});
			assert.deepEqual(
				warnings.filter((message) => message.includes('is for CrafterCMS')),
				[]
			);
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
				productVersions: ['5.0'],
				externals: ['@craftercms/studio-ui/utils/definePlugin', 'react']
			});
		});
	});
}
