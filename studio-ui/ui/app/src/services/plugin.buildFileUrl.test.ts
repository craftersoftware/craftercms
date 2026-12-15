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
 * Covers `buildFileUrl` (craftersoftware/craftercms#9656): plugin file URLs carry the file path in the URL path
 * (`/studio/1/plugin/{site}/file/{id|_}/{type}/{name}/{file path}`) so the relative references of a file (module
 * imports, CSS assets) resolve against the file's own folder. Checks the format for every overload, `_` for plugins
 * without an id, the default file, the encoding of each segment and that nothing is left in a query string.
 * Also checks that values the browser would resolve as path navigation (a bare `.` / `..`, or such a segment in the
 * file path) are refused with InvalidPluginFileError, and that importFile / importPlugin reject for them instead of
 * throwing (review finding L1 on #9672).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';

const { buildFileUrl, createFileBuilder, importFile, importPlugin } = await import('./plugin.ts');
const { InvalidPluginFileError } = await import('../utils/pluginErrors.ts');

describe('buildFileUrl', () => {
	it('builds the path form from a plugin id and a file', () => {
		assert.equal(
			buildFileUrl('editorial', 'control', 'my-control', 'index.js', 'org.acme.plugin'),
			'/studio/1/plugin/editorial/file/org.acme.plugin/control/my-control/index.js'
		);
	});

	// Plugins installed without an id can't leave the segment empty, the remaining segments would shift.
	it('uses _ when there is no plugin id', () => {
		assert.equal(
			buildFileUrl('editorial', 'control', 'my-control', 'index.js'),
			'/studio/1/plugin/editorial/file/_/control/my-control/index.js'
		);
		assert.equal(
			buildFileUrl('editorial', 'control', 'my-control', 'index.js', ''),
			'/studio/1/plugin/editorial/file/_/control/my-control/index.js'
		);
	});

	it('defaults the file to index.js', () => {
		assert.equal(
			buildFileUrl('editorial', 'control', 'my-control'),
			'/studio/1/plugin/editorial/file/_/control/my-control/index.js'
		);
		assert.equal(
			buildFileUrl({ site: 'editorial', type: 'control', name: 'my-control' } as never),
			'/studio/1/plugin/editorial/file/_/control/my-control/index.js'
		);
	});

	// The browser resolves `./chunk.mjs` against the folder of the URL, so the folders must stay as path segments.
	it('keeps the folders of the file as path segments', () => {
		const url = buildFileUrl('editorial', 'control', 'my-control', 'dist/assets/main.mjs', 'org.acme.plugin');
		assert.equal(url, '/studio/1/plugin/editorial/file/org.acme.plugin/control/my-control/dist/assets/main.mjs');
		assert.equal(new URL('./chunk.mjs', `http://localhost${url}`).pathname, url.replace('main.mjs', 'chunk.mjs'));
		assert.equal(new URL('../img/logo.svg', `http://localhost${url}`).pathname.endsWith('/dist/img/logo.svg'), true);
	});

	// Chunks shared by several entries live at the plugin root: from `control/x/index.mjs`, `../../shared.mjs` must land
	// on the file at the root of the plugin, which Studio serves from `.../file/{id}/shared.mjs`.
	it('resolves the relative imports of an entry to files at the plugin root', () => {
		const entry = buildFileUrl('editorial', 'control', 'my-control', 'index.mjs', 'org.acme.plugin');
		assert.equal(
			new URL('../../_studio-runtime-1a2b3c.mjs', `http://localhost${entry}`).pathname,
			'/studio/1/plugin/editorial/file/org.acme.plugin/_studio-runtime-1a2b3c.mjs'
		);
	});

	it('builds the same URL from a file builder', () => {
		const builder = createFileBuilder('editorial', 'data-source', 'my-source', 'src/index.js', 'org.acme.plugin');
		assert.equal(
			buildFileUrl(builder),
			buildFileUrl('editorial', 'data-source', 'my-source', 'src/index.js', 'org.acme.plugin')
		);
		assert.equal(
			buildFileUrl(builder),
			'/studio/1/plugin/editorial/file/org.acme.plugin/data-source/my-source/src/index.js'
		);
		assert.equal(
			buildFileUrl(createFileBuilder('editorial', 'control', 'my-control')),
			'/studio/1/plugin/editorial/file/_/control/my-control/index.js'
		);
	});

	it('encodes every segment', () => {
		assert.equal(
			buildFileUrl('my site', 'control', 'my control', 'a b/c#d/é?.js', 'org.acme/plugin'),
			'/studio/1/plugin/my%20site/file/org.acme%2Fplugin/control/my%20control/a%20b/c%23d/%C3%A9%3F.js'
		);
	});

	// Values with `/` or `?` stay in their own segment, they can't add segments or start a query string.
	it('does not let the values add path segments or a query string', () => {
		assert.equal(
			buildFileUrl('a/b', '../x', 'c?d', 'index.js', 'e/f'),
			'/studio/1/plugin/a%2Fb/file/e%2Ff/..%2Fx/c%3Fd/index.js'
		);
	});

	// `encodeURIComponent('..')` is `..`, and the browser resolves `.` / `..` segments (and their `%2e` forms) before
	// sending the request, so these would leave `/file/{id}/` without the server ever seeing it (#9672 review L1).
	it('refuses values and file segments that are . or ..', () => {
		const valid = ['editorial', 'control', 'my-control', 'index.js', 'org.acme.plugin'] as const;
		for (const position of [0, 1, 2, 4]) {
			for (const dots of ['.', '..']) {
				const args = [...valid] as [string, string, string, string, string];
				args[position] = dots;
				assert.throws(() => buildFileUrl(...args), InvalidPluginFileError, `position ${position} = "${dots}"`);
			}
		}
		for (const file of ['..', '.', '../index.js', '../../shared.mjs', 'dist/../index.js', './index.js', 'dist/.']) {
			assert.throws(() => buildFileUrl('editorial', 'control', 'my-control', file), InvalidPluginFileError, file);
		}
		// Only whole segments are dot-segments: dots inside a name are fine.
		assert.equal(
			buildFileUrl('editorial', 'control', 'my..control', '.well/...js', 'org.acme.plugin'),
			'/studio/1/plugin/editorial/file/org.acme.plugin/control/my..control/.well/...js'
		);
	});

	// Their callers handle a failed load as a rejection (dataSources/loader, controlPluginLoader, Widget, useImportFile).
	it('makes importFile and importPlugin reject, not throw, for a refused value', async () => {
		await assert.rejects(importFile('editorial', 'control', '..'), InvalidPluginFileError);
		await assert.rejects(
			importPlugin({ site: 'editorial', type: 'control', name: 'x', file: '../x.js' }),
			InvalidPluginFileError
		);
	});

	it('ignores empty segments of the file path', () => {
		assert.equal(
			buildFileUrl('editorial', 'control', 'my-control', '/dist//main.js', 'org.acme.plugin'),
			'/studio/1/plugin/editorial/file/org.acme.plugin/control/my-control/dist/main.js'
		);
	});

	it('does not use the query string form', () => {
		const url = buildFileUrl('editorial', 'control', 'my-control', 'index.js', 'org.acme.plugin');
		assert.equal(url.includes('?'), false);
		assert.equal(url.includes('filename='), false);
	});
});
