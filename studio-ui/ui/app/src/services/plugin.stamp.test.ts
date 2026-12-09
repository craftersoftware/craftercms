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
 * The stamp is read before a plugin file is imported and any failure means "unstamped", never a failed load.
 * `registerPlugin` gives one console notice for a plugin built for other versions, and still registers it.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';
import type PluginDescriptor from '../models/PluginDescriptor';

const { fetchPluginStamp, registerPlugin } = await import('./plugin.ts');
const { plugins } = await import('../utils/constants.ts');

// Studio's dev mode (which the test loader switches on) prefixes plugin URLs with the page's origin.
globalThis.origin = 'http://studio.test';

const source = { site: 'editorial', type: 'control', name: 'example', file: 'index.js' };
const build = {
	pluginId: 'org.example.stamped',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};
const stamp = { ...build, externals: ['react'] };

afterEach(() => mock.restoreAll());

function respondWith(response: () => Response | Promise<Response>) {
	return mock.method(globalThis, 'fetch', async () => response());
}

describe('fetchPluginStamp', () => {
	it('reads <file>.stamp.json beside the plugin file', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		assert.equal(
			fetchMock.mock.calls[0].arguments[0],
			'http://studio.test/studio/1/plugin/editorial/file?type=control&name=example&filename=index.js.stamp.json'
		);
	});

	it('uses the default file name when the builder has none', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		await fetchPluginStamp({ site: 'editorial', type: 'control', name: 'example' });
		assert.match(fetchMock.mock.calls[0].arguments[0] as string, /filename=index\.js\.stamp\.json$/);
	});

	it('is unstamped when Studio answers 404', async () => {
		respondWith(() => new Response('{"message":"File not found"}', { status: 404 }));
		assert.equal(await fetchPluginStamp(source), undefined);
	});

	it('is unstamped when Studio answers 500', async () => {
		respondWith(() => new Response('{"message":"Invalid type"}', { status: 500 }));
		assert.equal(await fetchPluginStamp(source), undefined);
	});

	it('is unstamped when the body is not JSON', async () => {
		respondWith(() => new Response('<html>', { status: 200 }));
		assert.equal(await fetchPluginStamp(source), undefined);
	});

	it('is unstamped when the body is not an object', async () => {
		respondWith(() => Response.json(null));
		assert.equal(await fetchPluginStamp(source), undefined);
	});

	it('is unstamped when the request fails', async () => {
		respondWith(() => Promise.reject(new TypeError('Failed to fetch')));
		assert.equal(await fetchPluginStamp(source), undefined);
	});
});

let counter = 0;
const descriptor = (build?: PluginDescriptor['build']): PluginDescriptor => ({
	id: `org.example.notice-${counter++}`,
	build
});

const studioVersion = '5.0.0';
const other = { ...build, crafterCmsVersions: [{ major: 4, minor: 4, patch: 0 }] };

describe('registerPlugin build notice', () => {
	it('gives one console notice for a mismatch and still registers the plugin', () => {
		const warn = mock.method(console, 'warn', () => {});
		const plugin = descriptor(other);
		assert.equal(registerPlugin(plugin, source, { studioVersion }), true);
		assert.equal(warn.mock.callCount(), 1);
		assert.match(warn.mock.calls[0].arguments[0], new RegExp(`"${plugin.id}" was built for CrafterCMS 4\\.4\\.0`));
		assert.ok(plugins.has(plugin.id));
	});

	it('does not repeat the notice when the plugin is registered again', () => {
		const warn = mock.method(console, 'warn', () => {});
		const plugin = descriptor(other);
		registerPlugin(plugin, source, { studioVersion });
		registerPlugin(plugin, source, { studioVersion });
		assert.equal(warn.mock.callCount(), 1);
	});

	it('is quiet for a compatible build, no build info, or no running version to compare with', () => {
		const warn = mock.method(console, 'warn', () => {});
		registerPlugin(descriptor(build), source, { studioVersion });
		registerPlugin(descriptor(), source, { studioVersion });
		registerPlugin(descriptor(other), source);
		assert.equal(warn.mock.callCount(), 0);
	});
});

describe('registerPlugin with the stamp file build info', () => {
	it('keeps it on the registered record and leaves the plugin object alone', () => {
		const plugin = descriptor();
		registerPlugin(plugin, source, { studioVersion, build: stamp });
		assert.deepEqual(plugins.get(plugin.id).build, stamp);
		assert.equal('build' in plugin && plugin.build !== undefined, false);
	});

	it('notices a mismatch found in the stamp file', () => {
		const warn = mock.method(console, 'warn', () => {});
		registerPlugin(descriptor(), source, { studioVersion, build: { ...stamp, ...other } });
		assert.equal(warn.mock.callCount(), 1);
	});

	it('prefers the build info the descriptor carries', () => {
		const plugin = descriptor(build);
		registerPlugin(plugin, source, { studioVersion, build: other });
		assert.deepEqual(plugins.get(plugin.id).build, build);
	});
});
