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
 * The build manifest (`<file>.stamp.json`) has one runtime purpose: before a plugin is imported, telling whether it is
 * an old plugin that needs the legacy `craftercms.libs` global. This covers how it is fetched (once per entry file per
 * session, skipped entirely once the legacy global is loaded, any failure means unknown), and that `registerPlugin`
 * takes the build info only from the plugin's own descriptor: one console notice on a version mismatch, none when the
 * plugin has no build info (unknown), and the plugin is registered either way.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';
import type PluginDescriptor from '../models/PluginDescriptor';

const { ensureLegacyGlobalFor, fetchPluginStamp, registerPlugin } = await import('./plugin.ts');
const { plugins } = await import('../utils/constants.ts');

// Studio's dev mode (which the test loader switches on) prefixes plugin URLs with the page's origin.
globalThis.origin = 'http://studio.test';

// Manifests are cached per entry file for the session, so every test uses a plugin of its own.
let entries = 0;
const entry = () => ({ site: 'editorial', type: 'control', name: `example-${entries++}`, file: 'index.js' });

const build = {
	pluginId: 'org.example.stamped',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};
const stamp = { ...build, externals: ['react'] };

const craftercms = globalThis as { craftercms?: unknown };
afterEach(() => {
	mock.restoreAll();
	delete craftercms.craftercms;
});

function respondWith(response: () => Response | Promise<Response>) {
	return mock.method(globalThis, 'fetch', async () => response());
}

describe('fetchPluginStamp', () => {
	it('reads <file>.stamp.json beside the plugin file', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		const source = entry();
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		assert.equal(
			fetchMock.mock.calls[0].arguments[0],
			`http://studio.test/studio/1/plugin/editorial/file?type=control&name=${source.name}&filename=index.js.stamp.json`
		);
	});

	it('uses the default file name when the builder has none', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		await fetchPluginStamp({ site: 'editorial', type: 'control', name: 'default-file' });
		assert.match(fetchMock.mock.calls[0].arguments[0] as string, /filename=index\.js\.stamp\.json$/);
	});

	it('is unstamped when Studio answers 404', async () => {
		respondWith(() => new Response('{"message":"File not found"}', { status: 404 }));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('is unstamped when Studio answers 500', async () => {
		respondWith(() => new Response('{"message":"Invalid type"}', { status: 500 }));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('is unstamped when the body is not JSON', async () => {
		respondWith(() => new Response('<html>', { status: 200 }));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('is unstamped when the body is not an object', async () => {
		respondWith(() => Response.json(null));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('is unstamped when the request fails', async () => {
		respondWith(() => Promise.reject(new TypeError('Failed to fetch')));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('asks once per entry file, also when the manifest is missing', async () => {
		const fetchMock = respondWith(() => new Response('', { status: 404 }));
		const source = entry();
		await fetchPluginStamp(source);
		await fetchPluginStamp({ ...source });
		assert.equal(fetchMock.mock.callCount(), 1);
	});
});

describe('ensureLegacyGlobalFor', () => {
	it('does not fetch the manifest once the legacy global is loaded', async () => {
		craftercms.craftercms = { libs: {} };
		const fetchMock = respondWith(() => Response.json(stamp));
		await ensureLegacyGlobalFor(entry());
		assert.equal(fetchMock.mock.callCount(), 0);
	});

	it('fetches the manifest while the legacy global is not loaded, once per entry file', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		const source = entry();
		await ensureLegacyGlobalFor(source);
		await ensureLegacyGlobalFor(source);
		assert.equal(fetchMock.mock.callCount(), 1);
	});

	it('carries on when there is no manifest', async () => {
		respondWith(() => new Response('', { status: 500 }));
		await assert.doesNotReject(ensureLegacyGlobalFor(entry()));
	});
});

const source = entry();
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
		assert.equal(registerPlugin(plugin, source, studioVersion), true);
		assert.equal(warn.mock.callCount(), 1);
		assert.match(warn.mock.calls[0].arguments[0], new RegExp(`"${plugin.id}" was built for CrafterCMS 4\\.4\\.0`));
		assert.ok(plugins.has(plugin.id));
	});

	it('does not repeat the notice when the plugin is registered again', () => {
		const warn = mock.method(console, 'warn', () => {});
		const plugin = descriptor(other);
		registerPlugin(plugin, source, studioVersion);
		registerPlugin(plugin, source, studioVersion);
		assert.equal(warn.mock.callCount(), 1);
	});

	it('is quiet for a compatible build, no build info, or no running version to compare with', () => {
		const warn = mock.method(console, 'warn', () => {});
		registerPlugin(descriptor(build), source, studioVersion);
		registerPlugin(descriptor(), source, studioVersion);
		registerPlugin(descriptor(other), source);
		assert.equal(warn.mock.callCount(), 0);
	});

	it('keeps the build info of the descriptor on the registry record', () => {
		const plugin = descriptor(build);
		registerPlugin(plugin, source, studioVersion);
		assert.deepEqual(plugins.get(plugin.id).build, build);
	});
});
