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
 * How `registerPlugin` treats an id it has seen before (craftersoftware/craftercms#9655, repeated plugin ids). The
 * preset stamps the plugin YAML's id on every entry, so one plugin's files all carry the same id, and Studio loads them
 * from three places (Widget, the FE2 control loader, the FE2 data-source loader). The folder (site + plugin id + type +
 * name) decides what a repeat means:
 * - same folder: another file of the same plugin. Contributions merge, the file's own stylesheets and scripts are added
 *   (resolved against its own folder, once per URL), and the version check runs;
 * - different folder: two plugins share an id. The second is skipped with an error and nothing of it is registered;
 *   `importPlugin` rejects so the loader shows its error state;
 * - no folder to compare (no source, or no plugin id in it): merges as in 4.x and warns once per id in development.
 * It also covers how the loaders' ids compare: the ui.xml `id` and the form definition's `pluginId` name the same
 * folder when they differ only in surrounding spaces or in `/` versus `.`.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { ComponentType } from 'react';
import '../../test/registerTsLoader.mjs';
import type PluginDescriptor from '../models/PluginDescriptor';
import type PluginFileBuilder from '../models/PluginFileBuilder';
import type { ControlProps } from '../components/FormsEngine/types';

const { importPlugin, registerPlugin } = await import('./plugin.ts');
const { pluginLoaderEnv } = await import('./pluginLoaderEnv.ts');
const { components, plugins } = await import('../utils/constants.ts');
const { getRegisteredControlContribution } = await import('../components/FormsEngine/controls/registry.ts');
const { dataSourceModuleRegistry } = await import('../components/FormsEngine/dataSources/registry.ts');

// Studio's dev mode (which the test loader switches on) prefixes plugin URLs with the page's origin.
globalThis.origin = 'http://studio.test';

// Every test uses ids, folders and type keys of its own: the registries are process-wide.
let counter = 0;
const unique = (prefix: string) => `${prefix}-${counter++}`;

type Element = { tag: string; attributes: Record<string, string> };
let appended: Element[];
const globals = globalThis as { document?: unknown };

// A fake document that records what appendStylesheet/appendScript add to <head>.
beforeEach(() => {
	appended = [];
	globals.document = {
		createElement: (tag: string) => {
			const element = { tag, attributes: {} as Record<string, string> };
			return { ...element, setAttribute: (name: string, value: string) => (element.attributes[name] = value), element };
		},
		head: { appendChild: (node: { element: Element }) => appended.push(node.element) }
	};
});

afterEach(() => {
	mock.restoreAll();
	delete globals.document;
});

const hrefs = () => appended.map(({ attributes }) => attributes.href ?? attributes.src);

function folder(id: string, name = 'example', file = 'index.js'): PluginFileBuilder {
	return { site: 'editorial', type: 'apps', name, file, id };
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

describe('the same id from the same folder (another file of the same plugin)', () => {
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
		const path = `/studio/1/plugin/editorial/file?type=apps&name=example`;
		assert.deepEqual(hrefs(), [
			`${path}&filename=a.css&pluginId=${id}`,
			`${path}&filename=b.css&pluginId=${id}`,
			`${path}&filename=b.js&pluginId=${id}`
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

	it('treats the ui.xml id and the form definition pluginId as one folder when they differ in spaces or / versus .', () => {
		const error = mock.method(console, 'error', () => {});
		const id = unique('org.example.normalised');
		const [first, second] = [unique('org.example.WidgetA'), unique('org.example.WidgetB')];
		registerPlugin({ id, widgets: { [first]: widget() } } as PluginDescriptor, folder(id));
		registerPlugin({ id, widgets: { [second]: widget() } } as PluginDescriptor, {
			...folder(` ${id.replace(/\./g, '/')} `),
			site: 'editorial '
		});
		assert.equal(error.mock.callCount(), 0);
		assert.ok(components.has(second));
	});
});

describe('the same id from a different folder (two plugins share an id)', () => {
	it('logs an error naming the id and both folders, and registers nothing of the second plugin', () => {
		const error = mock.method(console, 'error', () => {});
		const id = unique('org.example.collision');
		const kept = unique('org.example.Kept');
		const skipped = unique('org.example.Skipped');
		const [controlType, dataSourceType] = [unique('org-example-control'), unique('org-example-ds')];
		const firstSource = folder(id, 'first');
		registerPlugin({ id, widgets: { [kept]: widget() }, stylesheets: ['a.css'] } as PluginDescriptor, firstSource);
		const record = plugins.get(id);
		appended = [];

		const result = registerPlugin(
			{
				id,
				widgets: { [skipped]: widget() },
				locales: { xx: { greeting: 'hi' } },
				stylesheets: ['b.css'],
				scripts: ['b.js'],
				controls: { [controlType]: { Component: control() } },
				dataSources: { [dataSourceType]: dataSource(dataSourceType) }
			} as unknown as PluginDescriptor,
			folder(id, 'second')
		);

		assert.equal(result, false);
		assert.equal(error.mock.callCount(), 1);
		const message = String(error.mock.calls[0].arguments[0]);
		const path = id.replace(/\./g, '/');
		assert.match(message, new RegExp(`"${id}"`));
		assert.ok(message.includes(`plugins/${path}/apps/first`), message);
		assert.ok(message.includes(`plugins/${path}/apps/second`), message);
		assert.match(message, /Give one of the two plugins its own id/);
		assert.equal(components.has(skipped), false);
		assert.equal(getRegisteredControlContribution(controlType), undefined);
		assert.equal(dataSourceModuleRegistry.get(dataSourceType), undefined);
		assert.equal(appended.length, 0);
		assert.equal(plugins.get(id), record, 'the first plugin’s record is untouched');
		assert.equal(plugins.get(id).locales, undefined);
	});

	it('skips before the FE preflight, so an invalid contribution of the second plugin does not throw', () => {
		mock.method(console, 'error', () => {});
		const id = unique('org.example.collision-invalid');
		registerPlugin({ id } as PluginDescriptor, folder(id, 'first'));
		assert.doesNotThrow(() =>
			registerPlugin(
				{
					id,
					controls: { [unique('org-example-bad')]: { Component: 'not a component' } }
				} as unknown as PluginDescriptor,
				folder(id, 'second')
			)
		);
	});

	it('makes importPlugin reject with the same message, so the loader shows its error state', async () => {
		mock.method(console, 'error', () => {});
		const id = unique('org.example.collision-import');
		registerPlugin({ id } as PluginDescriptor, folder(id, 'first'));
		const notice = mock.fn();
		mock.method(pluginLoaderEnv, 'isLegacyGlobalLoaded', () => true);
		mock.method(pluginLoaderEnv, 'getStudioVersion', () => Promise.resolve('5.0.0').then(notice));
		mock.method(pluginLoaderEnv, 'importModule', async () => ({ default: { id } }));
		await assert.rejects(importPlugin(folder(id, 'second')), /already used by the plugin in site "editorial"/);
		assert.equal(notice.mock.callCount(), 0, 'no version check for a skipped plugin');
	});
});

describe('no folder to compare (no source, or no plugin id in it)', () => {
	it('merges as before, adds no assets for the repeat, and warns once per id in development', () => {
		const warn = mock.method(console, 'warn', () => {});
		const id = unique('org.example.unidentified');
		const [first, second, third] = [1, 2, 3].map(() => unique('org.example.Widget'));
		const legacy = { site: 'editorial', type: 'apps', name: 'example', file: 'index.js' };
		registerPlugin({ id, widgets: { [first]: widget() } } as PluginDescriptor, legacy);
		registerPlugin({ id, widgets: { [second]: widget() }, stylesheets: ['b.css'] } as PluginDescriptor, legacy);
		registerPlugin({ id, widgets: { [third]: widget() } } as PluginDescriptor);
		assert.ok([first, second, third].every((widgetId) => components.has(widgetId)));
		assert.equal(appended.length, 0);
		assert.equal(warn.mock.callCount(), 1);
		assert.match(String(warn.mock.calls[0].arguments[0]), new RegExp(`"${id}" was registered again`));
	});

	it('does not compare a folder against a record without one', () => {
		const error = mock.method(console, 'error', () => {});
		mock.method(console, 'warn', () => {});
		const id = unique('org.example.mixed');
		const second = unique('org.example.Widget');
		registerPlugin({ id } as PluginDescriptor);
		registerPlugin({ id, widgets: { [second]: widget() } } as PluginDescriptor, folder(id, 'anywhere'));
		assert.equal(error.mock.callCount(), 0);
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
