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
 * How `registerPlugin` treats an id it has seen before (craftersoftware/craftercms#9655, decision D-24). The preset
 * stamps the plugin YAML's id on every entry (spec W15), so one plugin's files all carry the same id, and Studio loads
 * them from three places (Widget, the FE2 control loader, the FE2 data-source loader). Every repeat merges, as in 4.x
 * (#9655 leaves refusing repeated ids out of scope); what differs is what else happens:
 * - another file or entry of the same plugin install (same normalised `source.id`; site, type, name and file don't
 *   matter): contributions merge, the file's own stylesheets and scripts are added (resolved against its own folder,
 *   once per element they make: the same URL as a string or as an attributes object is one), the version check runs, and nothing is reported. This covers a multi-entry plugin such as
 *   craftercms/authoring-ui-plugin-examples#7 (widget library, form control and data source in three `{type}/{name}`
 *   folders) and the same plugin loaded again from another site after a site switch;
 * - two plugin installs that share a descriptor id: merged the same way, with one console warning per id naming both
 *   folders, also when a file without a plugin install registered the id first (the first install that names one is
 *   the one compared). `importPlugin` resolves, so the loaders carry on;
 * - no install identity (no source, or no plugin id in it): merges as in 4.x, silently.
 * - an asset whose request fails is dropped from the page's dedupe record, so a later registration asks for it again;
 *   an attributes object is read once, so the dedupe key and the element come from the same values.
 * It also covers how the loaders' ids compare: the ui.xml `id` and the form definition's `pluginId` name the same
 * install when they differ only in surrounding spaces or in `/` versus `.`. Expected asset URLs come from
 * `buildFileUrl`, so the tests don't depend on the plugin file URL form. An asset `buildFileUrl` refuses (a `.` or `..`
 * segment, craftersoftware/craftercms#9656 review L1) is logged and skipped, from a first registration or a repeat.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { ComponentType } from 'react';
import '../../test/registerTsLoader.mjs';
import type PluginDescriptor from '../models/PluginDescriptor';
import type PluginFileBuilder from '../models/PluginFileBuilder';
import type { ControlProps } from '../components/FormsEngine/types';

const { buildFileUrl, importPlugin, registerPlugin } = await import('./plugin.ts');
const { pluginLoaderEnv } = await import('./pluginLoaderEnv.ts');
const { components, plugins } = await import('../utils/constants.ts');
const { InvalidPluginFileError } = await import('../utils/pluginErrors.ts');
const { getRegisteredControlContribution } = await import('../components/FormsEngine/controls/registry.ts');
const { dataSourceModuleRegistry } = await import('../components/FormsEngine/dataSources/registry.ts');

// Studio's dev mode (which the test loader switches on) prefixes plugin URLs with the page's origin.
globalThis.origin = 'http://studio.test';

// Every test uses ids, folders and type keys of its own: the registries are process-wide.
let counter = 0;
const unique = (prefix: string) => `${prefix}-${counter++}`;

type Element = { tag: string; attributes: Record<string, string> };
let appended: Element[];
// The nodes `appendChild` received, so a test can settle their load (`onload`) or fail it (`onerror`).
let appendedNodes: { onload?: (event: unknown) => void; onerror?: (event: unknown) => void }[];
const globals = globalThis as { document?: unknown };

// A fake document that records what appendStylesheet/appendScript add to <head>.
beforeEach(() => {
	appended = [];
	appendedNodes = [];
	globals.document = {
		createElement: (tag: string) => {
			const element = { tag, attributes: {} as Record<string, string> };
			return { ...element, setAttribute: (name: string, value: string) => (element.attributes[name] = value), element };
		},
		head: {
			appendChild: (node: { element: Element }) => {
				appendedNodes.push(node);
				appended.push(node.element);
			}
		}
	};
});

afterEach(() => {
	mock.restoreAll();
	delete globals.document;
});

const hrefs = () => appended.map(({ attributes }) => attributes.href ?? attributes.src);

function folder(id: string, name = 'example', file = 'index.js', type = 'apps', site = 'editorial'): PluginFileBuilder {
	return { site, type, name, file, id };
}

function widget(): ComponentType {
	return function Widget() {
		return null;
	};
}

function control(): ComponentType<ControlProps> {
	return function Control() {
		return null;
	};
}

const dataSource = (type: string) => ({ type, interfaces: ['item' as const], capabilities: [], create: () => ({}) });

describe('the same id from the same plugin install (another file or entry of the plugin)', () => {
	it('merges contributions, adds the second file’s assets from its own source, and keeps the first source', () => {
		const id = unique('org.example.same');
		const [first, second] = [unique('org.example.WidgetA'), unique('org.example.WidgetB')];
		const firstSource = folder(id, 'example', 'index.js');
		const secondSource = folder(id, 'example', 'second.js');
		assert.equal(
			registerPlugin({ id, widgets: { [first]: widget() }, stylesheets: ['a.css'] } as PluginDescriptor, firstSource),
			true
		);
		assert.equal(
			registerPlugin(
				{ id, widgets: { [second]: widget() }, stylesheets: ['b.css'], scripts: ['b.js'] } as PluginDescriptor,
				secondSource
			),
			false
		);
		assert.ok(components.has(first) && components.has(second));
		assert.deepEqual(Object.keys(plugins.get(id).widgets), [first, second]);
		assert.deepEqual(hrefs(), [
			buildFileUrl({ ...firstSource, file: 'a.css' }),
			buildFileUrl({ ...secondSource, file: 'b.css' }),
			buildFileUrl({ ...secondSource, file: 'b.js' })
		]);
		assert.deepEqual(
			appended.map(({ tag }) => tag),
			['link', 'link', 'script']
		);
		assert.equal(plugins.get(id).source, firstSource, 'the record keeps the first file’s source');
	});

	it('runs the version check for the second file', () => {
		const warn = mock.method(console, 'warn', () => {});
		const id = unique('org.example.version');
		const other = {
			pluginId: id,
			pluginVersion: '1.0.0',
			crafterCmsVersions: [{ major: 4, minor: 4, patch: 0 }],
			studioUi: '4.4.0',
			productVersions: ['4.4']
		};
		registerPlugin({ id } as PluginDescriptor, folder(id, 'example', 'index.js'), '5.0.0');
		assert.equal(warn.mock.callCount(), 0);
		registerPlugin({ id, build: other } as PluginDescriptor, folder(id, 'example', 'second.js'), '5.0.0');
		assert.equal(warn.mock.callCount(), 1);
		assert.match(String(warn.mock.calls[0].arguments[0]), new RegExp(`"${id}" was built for CrafterCMS 4\\.4\\.0`));
	});

	it('adds each asset once when a file is registered again (widgets, then the forms engine)', () => {
		const id = unique('org.example.again');
		const plugin = { id, stylesheets: ['a.css'], scripts: ['https://cdn.example.com/x.js'] } as PluginDescriptor;
		registerPlugin(plugin, folder(id));
		registerPlugin(plugin, folder(id));
		assert.equal(appended.length, 2);
		assert.equal(hrefs()[1], 'https://cdn.example.com/x.js', 'absolute URLs are used as written');
	});

	// The plugin is registered by then, so one bad asset must not fail the registration (#9656 review L1).
	it('skips, with a console error, an asset buildFileUrl refuses, also from a repeat, and adds the others', () => {
		const id = unique('org.example.dot-asset');
		const error = mock.method(console, 'error', () => {});
		registerPlugin({ id, stylesheets: ['../a.css', 'a.css'] } as PluginDescriptor, folder(id));
		registerPlugin({ id, scripts: ['./b.js', 'b.js'] } as PluginDescriptor, folder(id, 'other'));
		assert.deepEqual(hrefs(), [
			buildFileUrl({ ...folder(id), file: 'a.css' }),
			buildFileUrl({ ...folder(id, 'other'), file: 'b.js' })
		]);
		assert.equal(error.mock.callCount(), 2);
		assert.ok(error.mock.calls.every((call) => call.arguments[0] instanceof InvalidPluginFileError));
	});

	it('folds only ASCII letters in attribute names, like setAttribute, so É and é stay two attributes (#9680, review)', () => {
		const id = unique('org.example.folding');
		const url = `https://cdn.example.com/${id}.css`;
		registerPlugin(
			{
				id,
				stylesheets: [
					{ href: url, 'data-É': '1' },
					{ href: url, 'data-é': '1' },
					{ href: url, 'DATA-x': '1' },
					{ href: url, 'data-x': '1' }
				]
			} as unknown as PluginDescriptor,
			folder(id)
		);
		assert.equal(appended.length, 3);
	});

	it('adds one element for declarations that produce the same element, and one for each that differs', () => {
		// The page keeps one asset per element it would make: a URL string and the same URL as an attributes object are one,
		// whatever the order or case of the attributes, while an attribute that differs (async) or a different kind of
		// element (a stylesheet is a link, a script is a script) is another asset.
		const [a, b] = [unique('org.example.sameA'), unique('org.example.sameB')];
		const url = `https://cdn.example.com/${a}`;
		registerPlugin(
			{ id: a, scripts: [url, { src: url }, { SRC: url }], stylesheets: [`${url}.css`] } as PluginDescriptor,
			folder(a)
		);
		registerPlugin(
			{
				id: b,
				scripts: [
					{ src: url, async: true },
					{ async: 'true', src: url },
					{ src: url, defer: true }
				],
				stylesheets: [
					{ href: `${url}.css` },
					{ rel: 'stylesheet', href: `${url}.css` },
					{ href: `${url}.css`, media: 'print' }
				]
			} as PluginDescriptor,
			folder(b)
		);
		// Stylesheets are appended before scripts within a descriptor. Values are the strings `setAttribute` stores.
		assert.deepEqual(
			appended.map(({ tag, attributes }) => [tag, attributes]),
			[
				['link', { rel: 'stylesheet', href: `${url}.css` }],
				['script', { src: url }],
				['link', { rel: 'stylesheet', href: `${url}.css`, media: 'print' }],
				['script', { src: url, async: 'true' }],
				['script', { src: url, defer: 'true' }]
			]
		);
	});

	it('keys and adds an asset from one read of its attributes', () => {
		// An attributes object with a getter that answers differently each time: the element is made from the same values
		// the key is, so a later declaration of the first answer is deduplicated against a file that was really added.
		const id = unique('org.example.getter');
		const [first, second] = [`https://cdn.example.com/${id}-a.js`, `https://cdn.example.com/${id}-b.js`];
		let reads = 0;
		registerPlugin(
			{
				id,
				scripts: [
					{
						get src() {
							return reads++ === 0 ? first : second;
						}
					}
				]
			} as PluginDescriptor,
			folder(id)
		);
		assert.equal(reads, 1);
		assert.deepEqual(hrefs(), [first]);
		const other = unique('org.example.getter-other');
		registerPlugin({ id: other, scripts: [first, second] } as PluginDescriptor, folder(other));
		assert.deepEqual(hrefs(), [first, second], 'the first is already on the page, the second never was');
	});

	it('tells apart declarations that differ only in an attribute named __proto__', () => {
		// JSON.parse makes `__proto__` an own key, as a descriptor built from data may have it. The asset key keeps it like
		// any other attribute, so the second element, which differs, is added too.
		const id = unique('org.example.proto');
		const url = `https://cdn.example.com/${id}.js`;
		const scripts = [`{"src":"${url}","__proto__":"x"}`, `{"src":"${url}","__proto__":"y"}`].map((json) =>
			JSON.parse(json)
		);
		registerPlugin({ id, scripts } as PluginDescriptor, folder(id));
		assert.equal(appended.length, 2);
	});

	it('adds an asset again after its first request failed, and keeps one that loaded deduplicated', async () => {
		const [failing, loading] = ['https://cdn.example.com/down.js', 'https://cdn.example.com/up.js'];
		const [a, b, c] = [unique('org.example.assetsA'), unique('org.example.assetsB'), unique('org.example.assetsC')];
		registerPlugin({ id: a, scripts: [failing, loading] } as PluginDescriptor, folder(a));
		appendedNodes[0].onerror?.(new Event('error'));
		appendedNodes[1].onload?.(new Event('load'));
		await Promise.resolve(); // the rejection handler that drops the failed key runs in a microtask
		registerPlugin({ id: b, scripts: [failing, loading] } as PluginDescriptor, folder(b));
		assert.deepEqual(hrefs(), [failing, loading, failing], 'only the failed one is requested again');
		registerPlugin({ id: c, scripts: [failing] } as PluginDescriptor, folder(c));
		assert.equal(appended.length, 3, 'a request still in flight is not repeated');
	});

	it('treats the ui.xml id and the form definition pluginId as one install when they differ in spaces or / versus .', () => {
		const warn = mock.method(console, 'warn', () => {});
		const id = unique('org.example.normalised');
		const [first, second] = [unique('org.example.WidgetA'), unique('org.example.WidgetB')];
		registerPlugin({ id, widgets: { [first]: widget() } } as PluginDescriptor, folder(id));
		registerPlugin({ id, widgets: { [second]: widget() } } as PluginDescriptor, {
			...folder(` ${id.replace(/\./g, '/')} `),
			site: 'editorial '
		});
		assert.equal(warn.mock.callCount(), 0);
		assert.ok(components.has(second));
	});
	it('merges the entries of a multi-entry plugin (examples#7: library, control/apod, datasource/apod-image)', async () => {
		const warn = mock.method(console, 'warn', () => {});
		const error = mock.method(console, 'error', () => {});
		const id = unique('org.example.entries');
		const widgetId = unique(`${id}.Panel`);
		const [controlType, dataSourceType] = [unique('org-example-apod'), unique('org-example-apod-image')];
		const entries = {
			library: { id, widgets: { [widgetId]: widget() }, stylesheets: ['library.css'] },
			control: { id, controls: { [controlType]: { Component: control() } }, stylesheets: ['control.css'] },
			datasource: { id, dataSources: { [dataSourceType]: dataSource(dataSourceType) } }
		};
		const sources = {
			library: folder(id, 'library', 'index.js', 'apps'),
			control: folder(id, 'apod', 'index.js', 'control'),
			datasource: folder(id, 'apod-image', 'index.js', 'datasource')
		};
		mock.method(pluginLoaderEnv, 'isLegacyGlobalLoaded', () => true);
		mock.method(pluginLoaderEnv, 'getStudioVersion', () => Promise.resolve(undefined));
		// Each entry file URL imports its own descriptor, as the three bundles of examples#7 do.
		const modules = new Map(
			Object.entries(sources).map(([entry, source]) => [buildFileUrl(source), entries[entry as keyof typeof entries]])
		);
		mock.method(pluginLoaderEnv, 'importModule', async (url: string) => ({
			default: [...modules].find(([path]) => url.endsWith(path))?.[1]
		}));
		for (const source of Object.values(sources)) await importPlugin(source);
		assert.ok(components.has(widgetId));
		assert.ok(getRegisteredControlContribution(controlType), 'the control entry is registered');
		assert.ok(dataSourceModuleRegistry.get(dataSourceType), 'the data source entry is registered');
		assert.deepEqual(hrefs(), [
			buildFileUrl({ ...sources.library, file: 'library.css' }),
			buildFileUrl({ ...sources.control, file: 'control.css' })
		]);
		assert.equal(warn.mock.callCount(), 0);
		assert.equal(error.mock.callCount(), 0);
	});

	it('merges the same plugin loaded again from another site after a site switch, without a notice', () => {
		const warn = mock.method(console, 'warn', () => {});
		const error = mock.method(console, 'error', () => {});
		const id = unique('org.example.sites');
		const siteB = folder(id, 'example', 'index.js', 'apps', 'siteB');
		assert.equal(registerPlugin({ id, stylesheets: ['a.css'] } as PluginDescriptor, folder(id)), true);
		assert.equal(registerPlugin({ id, stylesheets: ['a.css'] } as PluginDescriptor, siteB), false);
		assert.equal(hrefs()[1], buildFileUrl({ ...siteB, file: 'a.css' }), 'the second site’s own asset URL');
		assert.equal(warn.mock.callCount(), 0);
		assert.equal(error.mock.callCount(), 0);
	});
});

describe('the same id from two plugin installs (two plugins share a descriptor id)', () => {
	it('merges both, adds the second plugin’s assets, and warns once per id naming both folders', () => {
		const warn = mock.method(console, 'warn', () => {});
		const error = mock.method(console, 'error', () => {});
		const id = unique('org.example.shared');
		const [firstInstall, secondInstall] = [unique('org.example.first'), unique('org.example.second')];
		const [kept, added] = [unique('org.example.Kept'), unique('org.example.Added')];
		const controlType = unique('org-example-control');
		const firstSource = folder(firstInstall, 'one');
		const secondSource = folder(secondInstall, 'apod', 'index.js', 'control');
		registerPlugin({ id, widgets: { [kept]: widget() } } as PluginDescriptor, firstSource);

		const result = registerPlugin(
			{
				id,
				widgets: { [added]: widget() },
				stylesheets: ['b.css'],
				controls: { [controlType]: { Component: control() } }
			} as unknown as PluginDescriptor,
			secondSource
		);
		registerPlugin({ id } as PluginDescriptor, secondSource);

		assert.equal(result, false);
		assert.equal(error.mock.callCount(), 0);
		assert.equal(warn.mock.callCount(), 1);
		const message = String(warn.mock.calls[0].arguments[0]);
		assert.match(message, new RegExp(`"${id}"`));
		assert.ok(message.includes(`plugins/${firstInstall.replace(/\./g, '/')}/apps/one`), message);
		assert.ok(message.includes(`plugins/${secondInstall.replace(/\./g, '/')}/control/apod`), message);
		assert.match(message, /Give each plugin its own id/);
		assert.ok(components.has(kept) && components.has(added));
		assert.ok(getRegisteredControlContribution(controlType));
		assert.deepEqual(hrefs(), [buildFileUrl({ ...secondSource, file: 'b.css' })]);
		assert.equal(plugins.get(id).source, firstSource, 'the record keeps the first source');
	});

	it('warns when a file without a plugin install registered first and two installs follow', () => {
		// The record keeps the legacy source of the first registration; the two installs that come after it are compared
		// with each other, so the clash is not hidden by the file that had no install to compare.
		const warn = mock.method(console, 'warn', () => {});
		const id = unique('org.example.legacy-first');
		const [firstInstall, secondInstall] = [unique('org.example.first'), unique('org.example.second')];
		const legacy = { site: 'editorial', type: 'apps', name: 'legacy', file: 'index.js' };
		registerPlugin({ id } as PluginDescriptor, legacy);
		registerPlugin({ id } as PluginDescriptor, folder(firstInstall, 'one'));
		assert.equal(warn.mock.callCount(), 0, 'one install is no clash');
		registerPlugin({ id } as PluginDescriptor, folder(secondInstall, 'two'));
		registerPlugin({ id } as PluginDescriptor, folder(secondInstall, 'two'));
		assert.equal(warn.mock.callCount(), 1);
		const message = String(warn.mock.calls[0].arguments[0]);
		assert.ok(message.includes(`plugins/${firstInstall.replace(/\./g, '/')}/apps/one`), message);
		assert.ok(message.includes(`plugins/${secondInstall.replace(/\./g, '/')}/apps/two`), message);
		assert.equal(plugins.get(id).source, legacy, 'the record keeps the first source');
	});

	it('lets importPlugin resolve, so the loader that asked carries on', async () => {
		mock.method(console, 'warn', () => {});
		const id = unique('org.example.shared-import');
		registerPlugin({ id } as PluginDescriptor, folder(unique('org.example.first')));
		const notice = mock.fn();
		mock.method(pluginLoaderEnv, 'isLegacyGlobalLoaded', () => true);
		mock.method(pluginLoaderEnv, 'getStudioVersion', () => Promise.resolve('5.0.0').then(notice));
		mock.method(pluginLoaderEnv, 'importModule', async () => ({ default: { id } }));
		const plugin = await importPlugin(folder(unique('org.example.second')));
		assert.equal(plugin.id, id);
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(notice.mock.callCount(), 1, 'the version check runs as for any registration');
	});
});

describe('no install identity (no source, or no plugin id in it)', () => {
	it('merges as before, silently, adding a repeat’s assets against its own legacy folder', () => {
		const warn = mock.method(console, 'warn', () => {});
		const id = unique('org.example.unidentified');
		const [first, second, third] = [1, 2, 3].map(() => unique('org.example.Widget'));
		const legacy = { site: 'editorial', type: 'apps', name: 'example', file: 'index.js' };
		registerPlugin({ id, widgets: { [first]: widget() } } as PluginDescriptor, legacy);
		registerPlugin({ id, widgets: { [second]: widget() }, stylesheets: ['b.css'] } as PluginDescriptor, legacy);
		registerPlugin({ id, widgets: { [third]: widget() } } as PluginDescriptor);
		assert.ok([first, second, third].every((widgetId) => components.has(widgetId)));
		assert.deepEqual(hrefs(), [buildFileUrl({ ...legacy, file: 'b.css' })]);
		assert.equal(warn.mock.callCount(), 0);
	});

	it('does not compare an install against a record without one', () => {
		const warn = mock.method(console, 'warn', () => {});
		const id = unique('org.example.mixed');
		const second = unique('org.example.Widget');
		registerPlugin({ id } as PluginDescriptor);
		registerPlugin({ id, widgets: { [second]: widget() } } as PluginDescriptor, folder(id, 'anywhere'));
		assert.equal(warn.mock.callCount(), 0);
		assert.ok(components.has(second));
	});
	it('refuses the assets of a descriptor without a source, and says nothing when it has none', () => {
		const error = mock.method(console, 'error', () => {});
		registerPlugin({ id: unique('org.example.umd-plain') } as PluginDescriptor);
		assert.equal(error.mock.callCount(), 0);
		registerPlugin({ id: unique('org.example.umd-assets'), stylesheets: ['a.css'] } as PluginDescriptor);
		assert.equal(error.mock.callCount(), 1);
		assert.match(String(error.mock.calls[0].arguments[0]), /not allowed for UMD bundles/);
		assert.equal(appended.length, 0);
	});
});
