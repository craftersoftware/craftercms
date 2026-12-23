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

/**
 * Plugin Management finds a plugin's build manifest among the files the plugin installed, so it can show what the
 * plugin was built for without loading the plugin's code (craftersoftware/craftercms#9655): which manifest is used,
 * and which plugins are asked for one at all. For a plugin whose code is loaded, the build info is matched to the
 * installed plugin by the id in its stamp, since the descriptor id is the author's (D-55). While manifests are read,
 * the plugins still waiting are reported as pending, so their rows don't show Unknown before the read settles.
 */
// utils.ts reads Studio's default entry file name from utils/constants.ts, whose extensionless imports need the loader.
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { getPluginStampBuilder, loadedBuildOfInstall, loadManifestBuilds } = await import('./utils.ts');

const plugin = (...paths: string[]) => pluginWithId('org.example.apod', ...paths);
const pluginWithId = (id: string, ...paths: string[]) => ({
	id,
	version: { major: 1, minor: 0, patch: 0 },
	pluginUrl: '',
	installationDate: '',
	files: paths.map((path) => ({ path, sha512: '' }))
});

describe('getPluginStampBuilder', () => {
	it('derives the file builder from the installed path of the manifest', () => {
		const builder = getPluginStampBuilder(
			'editorial',
			plugin(
				'/config/studio/static-assets/plugins/org/example/apod/control/apod/index.js',
				'/config/studio/static-assets/plugins/org/example/apod/control/apod/index.js.stamp.json'
			)
		);
		assert.deepEqual(builder, {
			site: 'editorial',
			type: 'control',
			name: 'apod',
			file: 'index.js',
			id: 'org.example.apod'
		});
	});

	it('keeps folders inside the plugin as part of the file', () => {
		const builder = getPluginStampBuilder(
			'editorial',
			plugin('/x/org/example/apod/control/apod/dist/main.js.stamp.json')
		);
		assert.equal(builder?.file, 'dist/main.js');
	});

	it('is undefined for a plugin without a manifest', () => {
		assert.equal(getPluginStampBuilder('editorial', plugin('/x/org/example/apod/control/apod/index.js')), undefined);
	});

	it('prefers the manifest of the default entry file', () => {
		const builder = getPluginStampBuilder(
			'editorial',
			plugin(
				'/x/org/example/apod/control/apod/other.js.stamp.json',
				'/x/org/example/apod/control/apod/index.js.stamp.json'
			)
		);
		assert.equal(builder?.file, 'index.js');
	});

	it('reads a plugin id with regular expression characters literally', () => {
		const builder = getPluginStampBuilder(
			'editorial',
			pluginWithId('org.ex+ample', '/x/org/ex+ample/control/a/index.js.stamp.json')
		);
		assert.equal(builder?.name, 'a');
		assert.equal(
			getPluginStampBuilder('editorial', pluginWithId('org.ex+ample', '/x/org/exxample/control/a/index.js.stamp.json')),
			undefined
		);
	});
});

describe('loadedBuildOfInstall', () => {
	const stamp = (pluginId: string | null) => ({
		pluginId,
		pluginVersion: '1.0.0',
		crafterCmsVersions: [],
		studioUi: '6.0.0',
		productVersions: ['5.0']
	});

	// A bundle keeps its author's descriptor id (D-55), so the registry key says nothing about the install.
	it("finds a loaded file by the installed plugin's id in its stamp, whatever its descriptor id", () => {
		const build = stamp('org.example.apod');
		assert.equal(loadedBuildOfInstall([{ id: 'Apod widgets', build }], 'org.example.apod'), build);
	});

	it("ignores a descriptor that uses the install's id but was built for another package", () => {
		const loaded = [{ id: 'org.example.apod', build: stamp('org.other.plugin') }];
		assert.equal(loadedBuildOfInstall(loaded, 'org.example.apod'), undefined);
	});

	it('finds nothing for a plugin built without the preset', () => {
		assert.equal(loadedBuildOfInstall([{ id: 'org.example.apod' }], 'org.example.apod'), undefined);
	});
});

describe('loadManifestBuilds', () => {
	const build = {
		pluginId: 'p',
		pluginVersion: '1.0.0',
		crafterCmsVersions: [],
		studioUi: '6.0.0',
		productVersions: []
	};
	const manifest = (id: string) => `/x/${id.replace(/\./g, '/')}/control/c/index.js.stamp.json`;
	const flush = () => new Promise((settle) => setTimeout(settle, 0));

	it('asks only for plugins whose code has no build info and that installed a manifest', async () => {
		const asked: string[] = [];
		const found: Record<string, unknown> = {};
		loadManifestBuilds(
			'editorial',
			[
				pluginWithId('loaded.with.build', manifest('loaded.with.build')),
				pluginWithId('loaded.without.build', manifest('loaded.without.build')),
				pluginWithId('not.loaded', manifest('not.loaded')),
				pluginWithId('no.manifest', '/x/no/manifest/control/c/index.js')
			],
			(id) => (id === 'loaded.with.build' ? build : undefined),
			async (builder) => {
				asked.push(builder.id);
				return build;
			},
			(builds) => Object.assign(found, builds)
		);
		await flush();
		assert.deepEqual(asked, ['loaded.without.build', 'not.loaded']);
		assert.deepEqual(Object.keys(found), ['loaded.without.build', 'not.loaded']);
	});

	it('reports nothing after it is cancelled', async () => {
		const found: string[][] = [];
		const cancel = loadManifestBuilds(
			'editorial',
			[pluginWithId('not.loaded', manifest('not.loaded'))],
			() => undefined,
			async () => build,
			(builds) => found.push(Object.keys(builds))
		);
		cancel();
		await flush();
		assert.deepEqual(found, [[]], 'only the initial empty table');
	});

	it('drops the builds of an earlier list, so a plugin reinstalled without a manifest is unknown again', async () => {
		let shown: Record<string, unknown> = {};
		const show = (builds: Record<string, unknown>) => (shown = builds);
		const cancel = loadManifestBuilds(
			'editorial',
			[pluginWithId('reinstalled', manifest('reinstalled'))],
			() => undefined,
			async () => build,
			show
		);
		await flush();
		assert.deepEqual(Object.keys(shown), ['reinstalled']);
		cancel();
		loadManifestBuilds(
			'editorial',
			[pluginWithId('reinstalled', '/x/reinstalled/control/c/index.js')],
			() => undefined,
			async () => build,
			show
		);
		await flush();
		assert.deepEqual(shown, {});
	});

	it('keeps a request of an earlier list out of a later one', async () => {
		let shown: Record<string, unknown> = {};
		let answer: (value: typeof build) => void = () => undefined;
		const cancel = loadManifestBuilds(
			'editorial',
			[pluginWithId('removed', manifest('removed'))],
			() => undefined,
			() => new Promise((resolve) => (answer = resolve)),
			(builds) => (shown = builds)
		);
		cancel();
		loadManifestBuilds(
			'editorial',
			[],
			() => undefined,
			async () => build,
			(builds) => (shown = builds)
		);
		answer(build);
		await flush();
		assert.deepEqual(shown, {});
	});

	it('reports no build for a plugin whose manifest is missing, and stops listing it as pending', async () => {
		const found: Array<[Record<string, unknown>, string[]]> = [];
		loadManifestBuilds(
			'editorial',
			[pluginWithId('not.loaded', manifest('not.loaded'))],
			() => undefined,
			async () => undefined,
			(builds, pending) => found.push([builds, pending])
		);
		await flush();
		assert.deepEqual(found, [
			[{}, ['not.loaded']],
			[{}, []]
		]);
	});

	it('lists the plugins whose manifest is still being read as pending until each read settles', async () => {
		const reports: string[][] = [];
		const answers: Record<string, (value: typeof build | undefined) => void> = {};
		loadManifestBuilds(
			'editorial',
			[
				pluginWithId('slow', manifest('slow')),
				pluginWithId('fast', manifest('fast')),
				pluginWithId('no.manifest', '/x/no/manifest/control/c/index.js')
			],
			() => undefined,
			(builder) => new Promise((resolve) => (answers[builder.id] = resolve)),
			(_builds, pending) => reports.push(pending)
		);
		assert.deepEqual(reports, [['slow', 'fast']], 'a plugin without a manifest is never pending');
		answers.fast(build);
		await flush();
		assert.deepEqual(reports.at(-1), ['slow']);
		answers.slow(undefined);
		await flush();
		assert.deepEqual(reports.at(-1), []);
	});
});
