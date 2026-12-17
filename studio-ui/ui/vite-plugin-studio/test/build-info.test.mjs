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

// Covers that reading the build info never fails a build (craftersoftware/craftercms#9655): an unreadable or
// malformed craftercms-plugin.yaml or @craftercms/studio-ui package.json is a warning, and the fields it would have
// filled stay empty. Also covers the two checks of the preset's inputs: a YAML that lists CrafterCMS releases before 5.0
// (the output needs Studio 5's craftercms.modules) is a warning, and `root` (where the YAML is searched from) never
// hides an installed studio-ui. A version component that isn't a whole number is rejected as Studio's manifest reader
// would (`minor` and `patch` may be omitted), a plugin id that isn't a string and a plugin version that isn't
// `{ major, minor, patch }` are reported and not stamped, a YAML with no `plugin:` section is reported with the shape
// the build expects, and the YAML is registered as a watch file so a change to it alone rebuilds the stamp.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rollup } from 'rollup';
import { createBuildInfo, findPluginYaml } from '../src/build-info.mjs';
import studioPlugin from '../index.mjs';
import { createProject } from './helpers.mjs';

const yaml = `
plugin:
    id: org.example.plugin
    version: { major: 1, minor: 0, patch: 0 }
    crafterCmsVersions:
        - { major: 5, minor: 0, patch: 0 }
`;
const projects = [];
after(() => projects.forEach((project) => project.dispose()));
const projectWith = (files) => {
	const project = createProject(files);
	projects.push(project);
	return project.root;
};
const read = (root) => {
	const warnings = [];
	const build = createBuildInfo(root, (message) => warnings.push(message));
	return { build, warnings };
};

describe('createBuildInfo', () => {
	it('reads the YAML and the installed studio-ui', () => {
		const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': yaml }));
		assert.equal(build.pluginId, 'org.example.plugin');
		assert.equal(build.studioUi, '6.0.0');
		assert.deepEqual(build.productVersions, ['5.0']);
		assert.deepEqual(warnings, []);
	});

	for (const [problem, content] of Object.entries({
		'is not JSON': '{ "name": "@craftercms/studio-ui", ',
		'has no version': { name: '@craftercms/studio-ui' },
		'has malformed release lines': {
			name: '@craftercms/studio-ui',
			version: '6.0.0',
			craftercms: { productVersions: '5.0' }
		}
	})) {
		it(`warns and leaves studioUi and productVersions empty when the studio-ui package.json ${problem}`, () => {
			const { build, warnings } = read(
				projectWith({ 'craftercms-plugin.yaml': yaml, 'node_modules/@craftercms/studio-ui/package.json': content })
			);
			assert.equal(build.studioUi, null);
			assert.deepEqual(build.productVersions, []);
			assert.equal(build.pluginId, 'org.example.plugin', 'the YAML is still read');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Could not read .*studio-ui[\\/]package\.json/);
		});
	}

	it('warns and stamps no plugin id when the YAML id is not a string, and still reads the rest', () => {
		const { build, warnings } = read(
			projectWith({ 'craftercms-plugin.yaml': yaml.replace('id: org.example.plugin', 'id: 1') })
		);
		assert.equal(build.pluginId, null);
		assert.deepEqual(build.crafterCmsVersions, [{ major: 5, minor: 0, patch: 0 }]);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /plugin\.id must be a string, not 1/);
	});

	// #9661 review N3: a quoted version was stamped as ".0.0" with no warning.
	for (const version of ['"1.0.0"', '1', '{ minor: 2 }', '{ major: "1" }']) {
		it(`warns and stamps no plugin version when plugin.version is ${version}, and still reads the rest`, () => {
			const { build, warnings } = read(
				projectWith({
					'craftercms-plugin.yaml': yaml.replace('version: { major: 1, minor: 0, patch: 0 }', `version: ${version}`)
				})
			);
			assert.equal(build.pluginVersion, null);
			assert.equal(build.pluginId, 'org.example.plugin');
			assert.deepEqual(build.crafterCmsVersions, [{ major: 5, minor: 0, patch: 0 }]);
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /plugin\.version must be \{ major, minor, patch \}/);
		});
	}

	it('stamps the plugin version from { major, minor, patch }', () => {
		assert.equal(read(projectWith({ 'craftercms-plugin.yaml': yaml })).build.pluginVersion, '1.0.0');
	});

	// #9661 review N3: these failed with "Cannot read properties of undefined (reading 'id')".
	for (const [problem, content] of Object.entries({
		'has no plugin: key': 'name: example\n',
		'has a plugin: key that is not a mapping': 'plugin: org.example.plugin\n'
	})) {
		it(`warns with the expected shape, and stamps nothing from it, when the YAML ${problem}`, () => {
			const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': content }));
			assert.equal(build.pluginId, null);
			assert.equal(build.pluginVersion, null);
			assert.deepEqual(build.crafterCmsVersions, []);
			assert.equal(build.studioUi, '6.0.0', 'studio-ui is still read');
			assert.equal(warnings.length, 1);
			assert.match(
				warnings[0],
				/it has no plugin: section; expected plugin: \{ id, version: \{ major, minor, patch \}/
			);
			assert.doesNotMatch(warnings[0], /Cannot read properties/);
		});
	}

	it('warns and leaves the versions empty when crafterCmsVersions is malformed', () => {
		const { build, warnings } = read(
			projectWith({ 'craftercms-plugin.yaml': 'plugin:\n    id: x\n    crafterCmsVersions: [5.0.0]\n' })
		);
		assert.deepEqual(build.crafterCmsVersions, []);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /crafterCmsVersions must be a list/);
	});
});

describe('plugin.version', () => {
	const yamlWith = (version) => `plugin:\n    id: x\n    version: ${version}\n`;

	it('is stamped as major.minor.patch, with omitted components as 0', () => {
		for (const [version, stamped] of [
			['{ major: 1, minor: 2, patch: 3 }', '1.2.3'],
			['{ major: 2 }', '2.0.0'],
			['{ major: 2, minor: 1 }', '2.1.0']
		]) {
			const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': yamlWith(version) }));
			assert.equal(build.pluginVersion, stamped);
			assert.deepEqual(warnings, []);
		}
	});

	// A bad version used to be stamped as is. A missing major and a string are covered in createBuildInfo above
	// (#9661 review N3); these are the components that are not whole numbers.
	for (const version of ['{ major: 1, minor: nope }', '{ major: 1, patch: 1.5 }']) {
		it(`warns and stamps no version for ${version}, and still reads the rest`, () => {
			const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': yamlWith(version) }));
			assert.equal(build.pluginVersion, null);
			assert.equal(build.pluginId, 'x');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /plugin\.version must be \{ major, minor, patch \}/);
		});
	}

	it('stamps nothing, and says nothing, when the YAML has no version', () => {
		const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': 'plugin:\n    id: x\n' }));
		assert.equal(build.pluginVersion, null);
		assert.deepEqual(warnings, []);
	});
});

describe('the version components of crafterCmsVersions', () => {
	const yamlWith = (entry) => `plugin:\n    id: x\n    crafterCmsVersions:\n        - ${entry}\n`;

	for (const entry of ['{ major: 5, minor: nope }', '{ major: 5, minor: 0, patch: 1.5 }', '{ major: 5, minor: }']) {
		it(`rejects ${entry}, as Studio's manifest reader would`, () => {
			const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': yamlWith(entry) }));
			assert.deepEqual(build.crafterCmsVersions, []);
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /crafterCmsVersions must be a list/);
		});
	}

	it('accepts a version without minor or patch', () => {
		const { build, warnings } = read(projectWith({ 'craftercms-plugin.yaml': yamlWith('{ major: 5 }') }));
		assert.deepEqual(build.crafterCmsVersions, [{ major: 5 }]);
		assert.deepEqual(warnings, []);
	});
});

describe('the YAML as a watch dependency', () => {
	it('is found above the build root, or is null', () => {
		const root = projectWith({ 'craftercms-plugin.yaml': yaml, 'src/index.js': 'export default {};' });
		assert.equal(findPluginYaml(join(root, 'src')), join(root, 'craftercms-plugin.yaml'));
		assert.equal(findPluginYaml(mkdtempSync(join(tmpdir(), 'vite-plugin-studio-none-'))), null);
	});

	it('is in the files Rollup watches, so editing only the YAML rebuilds', async () => {
		const root = projectWith({ 'craftercms-plugin.yaml': yaml, 'src/index.js': 'export default { id: "x" };' });
		const bundle = await rollup({ input: join(root, 'src/index.js'), plugins: [studioPlugin({ root })] });
		assert.ok(bundle.watchFiles.includes(join(root, 'craftercms-plugin.yaml')));
		await bundle.close();
	});
});

describe('crafterCmsVersions before 5.0', () => {
	const listing = (versions) => `
plugin:
    id: org.example.plugin
    crafterCmsVersions:
${versions.map(([major, minor, patch]) => `        - { major: ${major}, minor: ${minor}, patch: ${patch} }`).join('\n')}
`;

	it('warns once, naming the releases before 5.0 and only those', () => {
		const { build, warnings } = read(
			projectWith({
				'craftercms-plugin.yaml': listing([
					[4, 1, 2],
					[4, 5, 0],
					[5, 0, 0]
				])
			})
		);
		assert.equal(build.crafterCmsVersions.length, 3, 'the list is stamped as written');
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /lists CrafterCMS 4\.1\.2, 4\.5\.0, which come before 5\.0/);
		assert.match(warnings[0], /craftercms\.modules/);
		assert.doesNotMatch(warnings[0], /5\.0\.0/);
	});

	it('does not warn for 5.0 and later', () => {
		const { warnings } = read(
			projectWith({
				'craftercms-plugin.yaml': listing([
					[5, 0, 0],
					[5, 1, 2],
					[6, 0, 0]
				])
			})
		);
		assert.deepEqual(warnings, []);
	});
});

describe('root and the installed studio-ui', () => {
	const bare = [];
	after(() => bare.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
	const bareDirectory = (files = {}) => {
		const dir = mkdtempSync(join(tmpdir(), 'vite-plugin-studio-bare-'));
		bare.push(dir);
		for (const [name, content] of Object.entries(files)) {
			mkdirSync(join(dir, name, '..'), { recursive: true });
			writeFileSync(join(dir, name), content);
		}
		return dir;
	};

	it('finds the studio-ui of the build directory when root points where there is none', () => {
		const project = projectWith({ 'craftercms-plugin.yaml': yaml });
		const root = bareDirectory({ 'craftercms-plugin.yaml': yaml });
		const warnings = [];
		const build = createBuildInfo(root, (message) => warnings.push(message), project);
		assert.equal(build.pluginId, 'org.example.plugin', 'the YAML comes from root');
		assert.equal(build.studioUi, '6.0.0', 'the studio-ui comes from the build directory');
		assert.deepEqual(warnings, []);
	});

	it('still prefers the studio-ui found from root', () => {
		const project = projectWith({
			'craftercms-plugin.yaml': yaml,
			'node_modules/@craftercms/studio-ui/package.json': { name: '@craftercms/studio-ui', version: '6.1.0' }
		});
		const other = projectWith({ 'craftercms-plugin.yaml': yaml });
		assert.equal(createBuildInfo(project, () => {}, other).studioUi, '6.1.0');
	});

	it('warns that studio-ui is not installed only when neither place has it', () => {
		const root = bareDirectory({ 'craftercms-plugin.yaml': yaml });
		const warnings = [];
		createBuildInfo(root, (message) => warnings.push(message), bareDirectory());
		assert.equal(warnings.filter((message) => message.includes('studio-ui is not installed')).length, 1);
	});
});
