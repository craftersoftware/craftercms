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
 * session or until Plugin Management forgets them after an install, skipped entirely once the legacy global is loaded,
 * any failure or a request that never answers means unknown; a failure that says nothing about the file (network error,
 * body that fails to arrive, timeout, 429/502/503/504) is not cached, so a later lookup asks again), and that `registerPlugin` takes the build info only from
 * the plugin's own descriptor: one console notice on a version mismatch, none when the plugin has no build info
 * (unknown), and the plugin is registered either way. `importPlugin` is covered end to end with its environment
 * (`pluginLoaderEnv`) and a fake `document`: while the legacy global isn't loaded the bundle is preloaded in parallel
 * with the manifest fetch and imported only after it, and the registration never waits for the running Studio's version
 * (craftersoftware/craftercms#9655). The manifest helpers live in services/pluginStamp.ts, out of services/plugin.ts,
 * whose every export plugins can reach as `craftercms.services.plugin` (#9661 review L3); a read that got no answer is
 * not kept, so the next one asks again (L2); and reading never throws, not even synchronously (N4).
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import '../../test/registerTsLoader.mjs';
import type PluginDescriptor from '../models/PluginDescriptor';

const pluginService = await import('./plugin.ts');
const { buildFileUrl, importPlugin, registerPlugin } = pluginService;
const { ensureLegacyGlobalFor, fetchPluginStamp, forgetPluginStamps } = await import('./pluginStamp.ts');
const { pluginLoaderEnv } = await import('./pluginLoaderEnv.ts');
const { InvalidPluginDescriptorError, InvalidPluginFileError } = await import('../utils/pluginErrors.ts');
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

// #9661 review L3: every export of services/plugin.ts reaches plugins as `craftercms.services.plugin`.
it('keeps the manifest helpers out of services/plugin, so plugins cannot reach them', () => {
	for (const name of ['fetchPluginStamp', 'forgetPluginStamps', 'ensureLegacyGlobalFor']) {
		assert.equal(name in pluginService, false, name);
	}
});

describe('fetchPluginStamp', () => {
	it('reads <file>.stamp.json beside the plugin file', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		const source = entry();
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		assert.equal(
			fetchMock.mock.calls[0].arguments[0],
			`http://studio.test${buildFileUrl({ ...source, file: 'index.js.stamp.json' })}`
		);
	});

	it('asks for the same stamp whatever spelling of the file path the builder has (#9680, review)', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		const source = { ...entry(), file: 'nested/index.js/' };
		await fetchPluginStamp(source);
		assert.equal(
			fetchMock.mock.calls[0].arguments[0],
			`http://studio.test${buildFileUrl({ ...source, file: 'nested/index.js' })}.stamp.json`
		);
	});

	it('uses the default file name when the builder has none', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		const source = { site: 'editorial', type: 'control', name: 'default-file' };
		await fetchPluginStamp(source);
		assert.equal(
			fetchMock.mock.calls[0].arguments[0],
			`http://studio.test${buildFileUrl({ ...source, file: 'index.js.stamp.json' })}`
		);
	});

	it('is unstamped when Studio answers 404', async () => {
		respondWith(() => new Response('{"message":"File not found"}', { status: 404 }));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('is unstamped when Studio never answers, so a plugin waiting on its manifest still loads', async () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		// A request that only ever ends by being aborted, as a stalled connection would.
		const fetchMock = mock.method(
			globalThis,
			'fetch',
			(_url: string, init: RequestInit) =>
				new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
		);
		try {
			const pending = fetchPluginStamp(entry());
			// Well past the timeout in services/pluginStamp.ts (PLUGIN_STAMP_TIMEOUT_MS, 10 s).
			mock.timers.tick(60_000);
			assert.equal(await pending, undefined);
			assert.equal(fetchMock.mock.callCount(), 1);
		} finally {
			// `mock.restoreAll` leaves fake timers on, and the tests after this one wait on real ones.
			mock.timers.reset();
		}
	});

	it('is unstamped when Studio answers 500', async () => {
		respondWith(() => new Response('{"message":"Invalid type"}', { status: 500 }));
		assert.equal(await fetchPluginStamp(entry()), undefined);
	});

	it('is unstamped when the manifest has the wrong shape, so Plugin Management shows Unknown', async () => {
		for (const body of [
			[],
			'stamp',
			{ crafterCmsVersions: [null] },
			{ crafterCmsVersions: [{ minor: 0 }] },
			{ crafterCmsVersions: '5.0.0' },
			{ pluginId: 5 },
			{ productVersions: [5] },
			{ externals: 'react' }
		]) {
			respondWith(() => Response.json(body));
			assert.equal(await fetchPluginStamp(entry()), undefined, JSON.stringify(body));
			mock.restoreAll();
		}
	});

	it('reads a partial manifest, filling what is missing with empty values', async () => {
		respondWith(() => Response.json({ studioUi: '6.0.0', externals: ['react'] }));
		assert.deepEqual(await fetchPluginStamp(entry()), {
			pluginId: null,
			pluginVersion: null,
			crafterCmsVersions: [],
			studioUi: '6.0.0',
			productVersions: [],
			externals: ['react']
		});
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

	// #9661 review L2: one dropped request must not leave the plugin Unknown in Plugin Management for the session.
	it('asks again after a request that failed, returning the manifest', async () => {
		let fail = true;
		const fetchMock = respondWith(() =>
			fail ? Promise.reject(new TypeError('Failed to fetch')) : Response.json(stamp)
		);
		const source = entry();
		assert.equal(await fetchPluginStamp(source), undefined);
		fail = false;
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		assert.equal(fetchMock.mock.callCount(), 2);
	});

	it('asks again after a request that timed out, returning the manifest', async () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		let stall = true;
		const fetchMock = mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) =>
			stall
				? new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
				: Promise.resolve(Response.json(stamp))
		);
		try {
			const source = entry();
			const pending = fetchPluginStamp(source);
			mock.timers.tick(60_000);
			assert.equal(await pending, undefined);
			stall = false;
			assert.deepEqual(await fetchPluginStamp(source), stamp);
			assert.equal(fetchMock.mock.callCount(), 2);
		} finally {
			mock.timers.reset();
		}
	});

	// #9661 review N4: callers handle no rejection (loadManifestBuilds) and no synchronous throw.
	it('never throws or rejects, also when building the URL fails unexpectedly', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		const source = {
			...entry(),
			get file(): string {
				throw new Error('unexpected');
			}
		};
		let pending: Promise<unknown> | undefined;
		assert.doesNotThrow(() => {
			pending = fetchPluginStamp(source);
		});
		assert.equal(await pending, undefined);
		assert.equal(fetchMock.mock.callCount(), 0);
	});

	// A locator with a . or .. segment is refused by buildFileUrl (craftersoftware/craftercms#9656 review L1). Plugin
	// Management handles no rejection from fetchPluginStamp, so it is unstamped, and nothing is requested.
	it('is unstamped, without a request, when buildFileUrl refuses the locator', async () => {
		const fetchMock = respondWith(() => Response.json(stamp));
		assert.equal(await fetchPluginStamp({ ...entry(), name: '..' }), undefined);
		assert.equal(fetchMock.mock.callCount(), 0);
	});

	it('asks once per entry file, also when the manifest is missing', async () => {
		const fetchMock = respondWith(() => new Response('', { status: 404 }));
		const source = entry();
		await fetchPluginStamp(source);
		await fetchPluginStamp({ ...source });
		assert.equal(fetchMock.mock.callCount(), 1);
	});

	// A failure that says nothing about the file must not leave the plugin unknown until the page reloads, while a
	// manifest that does not exist stays cached (Studio answers 404 or 500 for it). A network error and a timeout are
	// covered above (#9661 review L2).
	it('asks again after a failure that is not about the file: a body that fails to arrive, or a 429, 502, 503 or 504', async () => {
		for (const failure of [
			// The answer arrives and its body fails on the way (#9680 review): the body read rejects with a TypeError.
			() => new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError('terminated')) })),
			...[429, 502, 503, 504].map((status) => () => new Response('', { status }))
		]) {
			let answer: () => Response | Promise<Response> = failure;
			const fetchMock = respondWith(() => answer());
			const source = entry();
			assert.equal(await fetchPluginStamp(source), undefined);
			answer = () => Response.json(stamp);
			assert.deepEqual(await fetchPluginStamp(source), stamp);
			assert.equal(fetchMock.mock.callCount(), 2);
			mock.restoreAll();
		}
	});

	it('keeps a body that arrived but is not JSON cached: the file answered', async () => {
		const fetchMock = respondWith(() => new Response('<html>', { status: 200 }));
		const source = entry();
		assert.equal(await fetchPluginStamp(source), undefined);
		assert.equal(await fetchPluginStamp(source), undefined);
		assert.equal(fetchMock.mock.callCount(), 1);
	});

	it('keeps a manifest that is missing (404 or 500) cached, and shares one request between concurrent callers', async () => {
		for (const status of [404, 500]) {
			const fetchMock = respondWith(() => new Response('', { status }));
			const source = entry();
			await Promise.all([fetchPluginStamp(source), fetchPluginStamp(source)]);
			await fetchPluginStamp(source);
			assert.equal(fetchMock.mock.callCount(), 1, String(status));
			mock.restoreAll();
		}
	});

	it('does not let an older request that fails evict the lookup that replaced it', async () => {
		let failOld: () => void = () => {};
		let calls = 0;
		const fetchMock = mock.method(globalThis, 'fetch', async () => {
			if (calls++ > 0) return Response.json(stamp);
			return new Promise<Response>((_resolve, reject) => (failOld = () => reject(new TypeError('Failed to fetch'))));
		});
		const source = entry();
		const old = fetchPluginStamp(source);
		forgetPluginStamps();
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		failOld();
		assert.equal(await old, undefined);
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		assert.equal(fetchMock.mock.callCount(), 2, 'the newer answer is still cached');
	});

	// A reinstall serves a new build at the same entry path; Plugin Management forgets the manifests after it, so the
	// new build's version is shown instead of the previous installation's.
	it('asks again after forgetPluginStamps, returning the new manifest', async () => {
		let served: object = stamp;
		const fetchMock = respondWith(() => Response.json(served));
		const source = entry();
		assert.deepEqual(await fetchPluginStamp(source), stamp);
		served = { ...stamp, pluginVersion: '2.0.0' };
		forgetPluginStamps();
		assert.equal((await fetchPluginStamp(source))?.pluginVersion, '2.0.0');
		assert.equal(fetchMock.mock.callCount(), 2);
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

// With a plugin id, so registering a descriptor again is "another file of the same plugin", the case these tests mean,
// and not the id-less repeat that warns in development (see plugin.registration.test.ts).
const source = { ...entry(), id: 'org.example.notice' };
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

// A promise the test settles, to see what runs before and after it.
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((settle) => (resolve = settle));
	return { promise, resolve };
}

const flush = () => new Promise((settle) => setTimeout(settle, 0));

describe('importPlugin', () => {
	let events: string[];
	let links: Array<{ rel?: string; href?: string; removed?: boolean }>;
	const globals = globalThis as { document?: unknown };

	function setUp({ legacyGlobalLoaded, manifest, version = () => Promise.resolve(studioVersion), module }) {
		events = [];
		links = [];
		globals.document = {
			createElement: () => {
				const link = { remove: () => (link.removed = true) } as { removed?: boolean; remove(): void };
				return link;
			},
			head: {
				appendChild: (link) => {
					events.push('preload');
					links.push(link);
				}
			}
		};
		mock.method(pluginLoaderEnv, 'isLegacyGlobalLoaded', () => legacyGlobalLoaded);
		const loadLegacyGlobal = mock.method(pluginLoaderEnv, 'loadLegacyGlobal', async () => {
			events.push('legacy global');
		});
		mock.method(pluginLoaderEnv, 'getStudioVersion', version);
		const importModule = mock.method(pluginLoaderEnv, 'importModule', async () => {
			events.push('import');
			return module;
		});
		const fetchMock = mock.method(globalThis, 'fetch', () => {
			events.push('fetch');
			return manifest;
		});
		return { loadLegacyGlobal, importModule, fetchMock };
	}

	afterEach(() => delete globals.document);

	it('preloads the bundle while the manifest is fetched, and imports it only after', async () => {
		const manifest = deferred<Response>();
		const plugin = descriptor(build);
		const { importModule, loadLegacyGlobal } = setUp({
			legacyGlobalLoaded: false,
			manifest: manifest.promise,
			module: { default: plugin }
		});
		const loading = importPlugin(entry());
		await flush();
		assert.deepEqual(events, ['fetch', 'preload'], 'both start before the manifest arrives');
		assert.equal(importModule.mock.callCount(), 0, 'the import waits for the manifest');
		assert.equal(links[0].rel, 'modulepreload');
		manifest.resolve(Response.json(stamp));
		assert.equal(await loading, plugin);
		assert.equal(importModule.mock.calls[0].arguments[0], links[0].href, 'the preloaded URL is the imported one');
		assert.equal(loadLegacyGlobal.mock.callCount(), 0, 'a stamped plugin does not need the legacy global');
		assert.ok(plugins.has(plugin.id));
	});

	it('imports the file it preloaded when the caller changes the builder meanwhile (#9680, review)', async () => {
		const manifest = deferred<Response>();
		const plugin = descriptor(build);
		const { importModule } = setUp({
			legacyGlobalLoaded: false,
			manifest: manifest.promise,
			module: { default: plugin }
		});
		const source = entry();
		const loading = importPlugin(source);
		source.file = 'other.js';
		manifest.resolve(Response.json(stamp));
		await loading;
		assert.equal(importModule.mock.calls[0].arguments[0], links[0].href);
		assert.match(links[0].href as string, /index\.js$/);
	});

	describe('picks the descriptor Studio has always read: `plugin`, else the default export', () => {
		const load = async (module: Record<string, unknown>) => {
			setUp({ legacyGlobalLoaded: true, manifest: Promise.resolve(Response.json(stamp)), module });
			return importPlugin(entry());
		};

		it('registers a named-only plugin export', async () => {
			const plugin = descriptor(build);
			assert.equal(await load({ plugin }), plugin);
			assert.ok(plugins.has(plugin.id));
		});

		it('registers a default-only export', async () => {
			const plugin = descriptor(build);
			assert.equal(await load({ default: plugin }), plugin);
		});

		it('registers the object exported under both names, quietly', async () => {
			const warn = mock.method(console, 'warn', () => {});
			const plugin = descriptor(build);
			assert.equal(await load({ plugin, default: plugin }), plugin);
			assert.equal(warn.mock.callCount(), 0);
		});

		it('registers `plugin` when the two differ, and says so once per file', async () => {
			const warn = mock.method(console, 'warn', () => {});
			const plugin = descriptor(build);
			const ignored = descriptor(build);
			const source = entry();
			setUp({
				legacyGlobalLoaded: true,
				manifest: Promise.resolve(Response.json(stamp)),
				module: { plugin, default: ignored }
			});
			assert.equal(await importPlugin(source), plugin);
			await importPlugin(source);
			assert.ok(plugins.has(plugin.id));
			assert.ok(!plugins.has(ignored.id));
			const notices = warn.mock.calls.filter((call) => /different descriptors/.test(String(call.arguments[0])));
			assert.equal(notices.length, 1);
			const message = String(notices[0].arguments[0]);
			assert.ok(message.includes(`"${buildFileUrl(source)}"`), message);
			assert.match(message, /Studio loads `plugin`/);
		});
	});

	it('loads the legacy global once, before the import, when there is no manifest', async () => {
		const { loadLegacyGlobal } = setUp({
			legacyGlobalLoaded: false,
			manifest: Promise.resolve(new Response('', { status: 404 })),
			module: { default: descriptor() }
		});
		await importPlugin(entry());
		assert.equal(loadLegacyGlobal.mock.callCount(), 1);
		assert.deepEqual(events, ['fetch', 'preload', 'legacy global', 'import']);
	});

	it('neither preloads nor fetches the manifest once the legacy global is loaded', async () => {
		const { fetchMock } = setUp({
			legacyGlobalLoaded: true,
			manifest: Promise.resolve(Response.json(stamp)),
			module: { default: descriptor() }
		});
		await importPlugin(entry());
		assert.equal(fetchMock.mock.callCount(), 0);
		assert.equal(links.length, 0);
		assert.deepEqual(events, ['import']);
	});

	it('adds one preload link per bundle and removes it when the import fails', async () => {
		const source = entry();
		const { importModule } = setUp({
			legacyGlobalLoaded: false,
			manifest: Promise.resolve(Response.json(stamp)),
			module: undefined
		});
		importModule.mock.mockImplementation(async () => {
			throw new TypeError('Failed to fetch dynamically imported module');
		});
		await Promise.allSettled([importPlugin(source), importPlugin(source)]);
		assert.equal(links.length, 1);
		assert.equal(links[0].removed, true);
	});

	// #9656 (review L1): the bundle URL is built first, so a refused locator rejects with InvalidPluginFileError before
	// the manifest is requested or the bundle preloaded.
	it('rejects a refused locator before fetching the manifest or preloading', async () => {
		const { importModule } = setUp({
			legacyGlobalLoaded: false,
			manifest: Promise.resolve(Response.json(stamp)),
			module: undefined
		});
		await assert.rejects(importPlugin({ ...entry(), file: '../x.js' }), InvalidPluginFileError);
		assert.deepEqual(events, []);
		assert.equal(importModule.mock.callCount(), 0);
	});

	// The error class #9656 gives a file that loads but isn't a Studio plugin (the FE2 control loader tells it apart).
	it('rejects a file that exports no descriptor with a string id with InvalidPluginDescriptorError', async () => {
		setUp({ legacyGlobalLoaded: true, manifest: Promise.resolve(Response.json(stamp)), module: { default: {} } });
		await assert.rejects(importPlugin(entry()), InvalidPluginDescriptorError);
	});

	it('gives the mismatch notice once the version is known', async () => {
		const warn = mock.method(console, 'warn', () => {});
		const plugin = descriptor(other);
		setUp({ legacyGlobalLoaded: true, manifest: undefined, module: { default: plugin } });
		await importPlugin(entry());
		await flush();
		assert.equal(warn.mock.callCount(), 1);
	});

	it('registers at once when the version arrives late, and gives the notice when it does', async () => {
		const warn = mock.method(console, 'warn', () => {});
		const version = deferred<string | undefined>();
		const plugin = descriptor(other);
		setUp({
			legacyGlobalLoaded: true,
			manifest: undefined,
			version: () => version.promise,
			module: { default: plugin }
		});
		await importPlugin(entry());
		assert.ok(plugins.has(plugin.id));
		assert.equal(warn.mock.callCount(), 0);
		version.resolve(studioVersion);
		await flush();
		assert.equal(warn.mock.callCount(), 1);
	});

	it('registers, and says nothing, when the version request fails or never answers', async () => {
		for (const version of [() => Promise.reject(new Error('offline')), () => new Promise<undefined>(() => {})]) {
			const warn = mock.method(console, 'warn', () => {});
			const plugin = descriptor(other);
			setUp({ legacyGlobalLoaded: true, manifest: undefined, version, module: { default: plugin } });
			await importPlugin(entry());
			await flush();
			assert.ok(plugins.has(plugin.id));
			assert.equal(warn.mock.callCount(), 0);
			mock.restoreAll();
		}
	});
});
