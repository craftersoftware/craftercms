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
 * Control plugin entries without a `pluginId` (#9656, W10) and the reason a control fails to load:
 * - preload discovers them and maps their failures back to the field, keyed on the plugin file URL (`_` form);
 * - an import that rejects, or a module with no PluginDescriptor export, resolves to the load-error placeholder with
 *   the "migrate" reason and a console line that names the URL, while a fetch failure stays a generic load failure;
 * - a locator buildFileUrl refuses (a `..` value, review finding L1 on #9672) doesn't throw out of collect, preload or
 *   render: it is a preload failure and resolves to the placeholder with the generic load reason.
 * Plugin modules are virtual modules that module hooks serve for the plugin file URLs, so the real `importPlugin`
 * and `loadControlPluginModule` run.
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
registerHooks({
	resolve(specifier, context, nextResolve) {
		const key = [...moduleSources.keys()].find((candidate) => specifier.endsWith(candidate));
		return key ? { url: `${virtualScheme}${key}`, shortCircuit: true } : nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		return url.startsWith(virtualScheme)
			? { format: 'module', source: moduleSources.get(url.slice(virtualScheme.length)), shortCircuit: true }
			: nextLoad(url, context);
	}
});

const {
	classifyControlPluginImportFailure,
	buildControlPluginUrl,
	collectAffectedPluginControlFields,
	collectControlPluginLocators,
	loadControlPluginModule,
	preloadControlPluginsForFields
} = await import('./controlPluginLoader.ts');
const { importPlugin } = await import('../../../services/plugin.ts');
const { InvalidPluginDescriptorError, InvalidPluginFileError } = await import('../../../utils/pluginErrors.ts');

const site = 'editorial';
const noId: FormDefinitionPlugin = { type: 'control', name: 'legacy', filename: 'index.js' };
const withId: FormDefinitionPlugin = { ...noId, pluginId: 'org.example.legacy' };
// Node caches the outcome of an import by URL, so each load test gets a file of its own.
const noIdAs = (filename: string): FormDefinitionPlugin => ({ ...noId, filename });

function field(id: string, plugin?: FormDefinitionPlugin): ContentTypeField {
	return { id, name: id, type: `${id}-type`, validations: {}, properties: plugin ? { plugin } : {} } as never;
}

/** The placeholder element the host renders for the loaded control, to read the reason it was given. */
function errorKindOf(loaded: { Component: ComponentType<never> }) {
	return (loaded.Component as unknown as (props: object) => { props: { errorKind: string } })({}).props.errorKind;
}

const ErrorPlaceholder = (() => null) as ComponentType<never>;

describe('control plugin entries without pluginId', () => {
	it('are collected for preload, apart from the same file with an id', () => {
		const fields = [
			field('a_s', noId),
			field('b_s', withId),
			field('c_s', noId),
			field('d_s', { type: 'control', name: 'x' } as never)
		];
		assert.deepEqual(collectControlPluginLocators(site, fields), [noId, withId]);
	});

	it('use the `_` path form of the plugin file URL', () => {
		assert.equal(buildControlPluginUrl(site, noId), '/studio/1/plugin/editorial/file/_/control/legacy/index.js');
		assert.equal(
			buildControlPluginUrl(site, withId),
			'/studio/1/plugin/editorial/file/org.example.legacy/control/legacy/index.js'
		);
	});

	it('map a preload failure to the fields that reference the same file only', () => {
		const fields = [field('a_s', noId), field('b_s', withId), field('c_s')];
		const failures = [{ plugin: noId, url: buildControlPluginUrl(site, noId), reason: new Error('x') }];
		assert.deepEqual(collectAffectedPluginControlFields(site, fields, failures), [
			{ fieldId: 'a_s', fieldName: 'a_s' }
		]);
	});
});

describe('control plugin load failures', () => {
	const errors = mock.method(console, 'error', () => undefined);
	afterEach(() => {
		errors.mock.resetCalls();
		moduleSources.clear();
	});

	it('resolve a rejected import to the placeholder with the migration reason and log the URL', async () => {
		const plugin = noIdAs('reject.js');
		const url = buildControlPluginUrl(site, plugin);
		moduleSources.set(url, 'throw new ReferenceError("CStudioForms is not defined");');
		const loaded = await loadControlPluginModule(site, plugin, 'legacy-reject', ErrorPlaceholder as never);
		assert.equal(loaded.url, url);
		assert.equal(loaded.fieldChrome, false);
		assert.equal(errorKindOf(loaded), 'migration');
		assert.equal(errors.mock.callCount(), 1);
		const [line] = errors.mock.calls[0].arguments as [string];
		assert.match(line, /previous forms engine/);
		assert.ok(line.includes(url) && line.includes('"legacy"'));
	});

	it('keeps a fetch failure as a generic load failure', async () => {
		const plugin = noIdAs('fetch.js');
		moduleSources.set(
			buildControlPluginUrl(site, plugin),
			'throw new TypeError("Failed to fetch dynamically imported module");'
		);
		const loaded = await loadControlPluginModule(site, plugin, 'legacy-fetch', ErrorPlaceholder as never);
		assert.equal(errorKindOf(loaded), 'load');
		assert.doesNotMatch((errors.mock.calls[0].arguments as [string])[0], /previous forms engine/);
	});

	it('names the plugin id in the console line when there is one', async () => {
		const url = buildControlPluginUrl(site, withId);
		moduleSources.set(url, 'throw new Error("boom");');
		await loadControlPluginModule(site, withId, 'legacy-with-id', ErrorPlaceholder as never);
		const [line] = errors.mock.calls[0].arguments as [string];
		assert.ok(line.includes('org.example.legacy') && line.includes(url));
	});

	it('rejects importPlugin for a module without a PluginDescriptor export, as a migration case', async () => {
		const plugin = noIdAs('nodescriptor.js');
		moduleSources.set(buildControlPluginUrl(site, plugin), 'export const something = 1;');
		await assert.rejects(
			importPlugin({ site, type: plugin.type, name: plugin.name, file: plugin.filename }),
			InvalidPluginDescriptorError
		);
	});

	it('importPlugin takes the positional arguments as well as a builder, with and without an id', async () => {
		// The overloads share one rest-parameter implementation (services/plugin.ts toFileBuilder). Both fixtures lack a
		// descriptor, so the URL in the error is what tells which file each call imported: a five-argument call that
		// dropped the id would import the no-id file again (#9672 review N1 / CodeRabbit nitpick).
		const plugin = noIdAs('positional.js');
		const noIdUrl = buildControlPluginUrl(site, plugin);
		const withIdUrl = buildControlPluginUrl(site, { ...plugin, pluginId: 'org.example.positional' });
		moduleSources.set(noIdUrl, 'export const something = 1;');
		moduleSources.set(withIdUrl, 'export const something = 1;');
		const importedFrom = (url: string) => (error: unknown) =>
			error instanceof InvalidPluginDescriptorError && error.message.includes(`"${url}"`);
		await assert.rejects(importPlugin(site, plugin.type, plugin.name, plugin.filename), importedFrom(noIdUrl));
		await assert.rejects(
			importPlugin(site, plugin.type, plugin.name, plugin.filename, 'org.example.positional'),
			importedFrom(withIdUrl)
		);
	});

	// buildFileUrl refuses the locator, and collect, preload and render key on it synchronously (#9672 review L1).
	it('turns a locator with a .. value into a preload failure and the generic load error, without throwing', async () => {
		const plugin = { ...noId, name: '..' };
		const fields = [field('a_s', plugin)];
		assert.deepEqual(collectControlPluginLocators(site, fields), [plugin]);
		const failures = await preloadControlPluginsForFields(site, fields);
		assert.equal(failures.length, 1);
		assert.ok(failures[0].reason instanceof InvalidPluginFileError);
		assert.deepEqual(collectAffectedPluginControlFields(site, fields, failures), [
			{ fieldId: 'a_s', fieldName: 'a_s' }
		]);
		const loaded = await loadControlPluginModule(site, plugin, 'dots', ErrorPlaceholder as never);
		assert.equal(errorKindOf(loaded), 'load');
		assert.equal(loaded.url, failures[0].url);
	});

	it('classifies a fetch failure as a generic load failure and the rest as migration', () => {
		for (const message of [
			'Failed to fetch dynamically imported module: /x.js',
			'error loading dynamically imported module',
			'Importing a module script failed.'
		]) {
			assert.equal(classifyControlPluginImportFailure(new TypeError(message)), 'load');
		}
		assert.equal(classifyControlPluginImportFailure(new TypeError('x is not a function')), 'migration');
		assert.equal(classifyControlPluginImportFailure(new SyntaxError('Unexpected token')), 'migration');
		assert.equal(classifyControlPluginImportFailure(new InvalidPluginDescriptorError('/x.js')), 'migration');
		assert.equal(classifyControlPluginImportFailure(new InvalidPluginFileError('name', '..')), 'load');
	});
});
