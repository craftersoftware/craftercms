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
 * plugin was built for without loading the plugin's code.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPluginStampBuilder } from './utils.ts';

const plugin = (...paths: string[]) => ({
	id: 'org.example.apod',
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
});
