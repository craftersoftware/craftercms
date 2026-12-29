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
 * How a control plugin that fails to load is cached (craftersoftware/craftercms#9672, #9680, spec W8).
 * `loadControlPluginModule` is read through React's `use()`, which needs the same promise on every render. It used to
 * evict a failed load as soon as the import failed, so each render started a new import; with the plugin manifest request
 * in front of every import (`importPlugin`, once the legacy global is lazy) and a transient manifest failure not cached
 * (`fetchPluginStamp`), each attempt went to the network and React suspended forever. This covers that:
 * - a failed load settles once, with one manifest request and one import, however often the control renders again;
 * - the next form load (`preloadControlPluginsForFields`) gives the plugin another chance, and only that plugin.
 * Plugin modules are virtual modules served by module hooks, so the real `importPlugin` and loader run.
 */

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, it, mock } from 'node:test';
import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import type { ComponentType } from 'react';
import type { ContentTypeField, FormDefinitionPlugin } from '../../../models/ContentType';

// importFile prefixes the origin to the URL in dev builds, and Node has no `origin` global.
(globalThis as { origin?: string }).origin ??= 'http://localhost';

const moduleSources = new Map<string, string>();
// The test loader stubs every `data:` URL, so the modules get a scheme of their own.
const virtualScheme = 'plugin-test:';
const evaluated: string[] = [];
registerHooks({
	resolve(specifier, context, nextResolve) {
		const key = [...moduleSources.keys()].find((candidate) => specifier.endsWith(candidate));
		return key ? { url: `${virtualScheme}${key}`, shortCircuit: true } : nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (!url.startsWith(virtualScheme)) return nextLoad(url, context);
		evaluated.push(url);
		return { format: 'module', source: moduleSources.get(url.slice(virtualScheme.length)), shortCircuit: true };
	}
});

const { buildControlPluginUrl, loadControlPluginModule, preloadControlPluginsForFields } =
	await import('./controlPluginLoader.ts');
const { pluginLoaderEnv } = await import('../../../services/pluginLoaderEnv.ts');

const site = 'editorial';
const ErrorPlaceholder = (() => null) as ComponentType<never>;
const plugin = (filename: string): FormDefinitionPlugin => ({ type: 'control', name: 'flaky', filename });
const field = (id: string, locator: FormDefinitionPlugin): ContentTypeField =>
	({ id, name: id, type: `${id}-type`, validations: {}, properties: { plugin: locator } }) as never;

describe('a control plugin that fails to load', () => {
	mock.method(console, 'error', () => undefined);
	// The manifest request answers 503, a failure that fetchPluginStamp doesn't cache, so every import attempt asks again.
	const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
	mock.method(pluginLoaderEnv, 'isLegacyGlobalLoaded', () => false);
	afterEach(() => {
		fetchMock.mock.resetCalls();
		evaluated.length = 0;
		moduleSources.clear();
	});

	it('settles once, with one manifest request, however often the control renders', async () => {
		const locator = plugin('settles.js');
		moduleSources.set(buildControlPluginUrl(site, locator), 'throw new ReferenceError("CStudioForms is not defined");');
		const first = loadControlPluginModule(site, locator, 'flaky-a', ErrorPlaceholder as never);
		const loaded = await first;
		// What `use()` does on each re-render: ask again for the same control, before and after the failure settled.
		assert.equal(loadControlPluginModule(site, locator, 'flaky-a', ErrorPlaceholder as never), first);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.equal(await loadControlPluginModule(site, locator, 'flaky-a', ErrorPlaceholder as never), loaded);
		assert.equal(fetchMock.mock.callCount(), 1);
		assert.equal(evaluated.length, 1);
	});

	it('is tried again when a form loads, and only for the plugins that form uses', async () => {
		const failing = plugin('retried.js');
		const other = plugin('untouched.js');
		for (const locator of [failing, other]) {
			moduleSources.set(
				buildControlPluginUrl(site, locator),
				'throw new ReferenceError("CStudioForms is not defined");'
			);
		}
		const failedBefore = await loadControlPluginModule(site, failing, 'flaky-b', ErrorPlaceholder as never);
		const otherBefore = await loadControlPluginModule(site, other, 'flaky-c', ErrorPlaceholder as never);
		fetchMock.mock.resetCalls();

		await preloadControlPluginsForFields(site, [field('b_s', failing)]);
		const failedAfter = await loadControlPluginModule(site, failing, 'flaky-b', ErrorPlaceholder as never);

		assert.notEqual(failedAfter, failedBefore, 'a new load for the plugin the form uses');
		assert.equal(await loadControlPluginModule(site, other, 'flaky-c', ErrorPlaceholder as never), otherBefore);
		// The form load asked for the manifest, and so did the control's own load that followed it, which found the
		// failed import already dropped (controlPluginCache) and the result evicted.
		assert.ok(fetchMock.mock.callCount() >= 1);
		const settled = fetchMock.mock.callCount();
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.equal(fetchMock.mock.callCount(), settled, 'and it settles again, without further requests');
	});
});
