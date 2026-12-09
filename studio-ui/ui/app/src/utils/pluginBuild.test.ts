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
 * A plugin's build info is compared with the running Studio's version: no build info (or no version to compare with)
 * is `unknown`, never `compatible`. `crafterCmsVersions` lists exact releases, as everywhere else in CrafterCMS.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
import type { PluginBuildInfo } from '../models/PluginDescriptor';

const { describePluginBuild, getPluginBuildStatus } = await import('./pluginBuild.ts');
const { definePlugin } = await import('./definePlugin.ts');

const build = (overrides: Partial<PluginBuildInfo> = {}): PluginBuildInfo => ({
	pluginId: 'org.example.plugin',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [
		{ major: 5, minor: 0, patch: 0 },
		{ major: 5, minor: 0, patch: 1 }
	],
	studioUi: '6.0.0',
	productVersions: ['5.0'],
	...overrides
});

describe('definePlugin', () => {
	it('returns the descriptor untouched', () => {
		const descriptor = { id: 'org.example.plugin' };
		assert.equal(definePlugin(descriptor), descriptor);
	});
});

describe('getPluginBuildStatus', () => {
	it('is compatible when the running release is listed and its line is the one studio-ui belongs to', () => {
		assert.equal(getPluginBuildStatus(build(), '5.0.1'), 'compatible');
		assert.equal(getPluginBuildStatus(build(), '5.0.1-SNAPSHOT'), 'compatible');
	});

	it('is a mismatch when the running release is not one of the listed ones', () => {
		assert.equal(getPluginBuildStatus(build(), '5.0.2'), 'mismatch');
		assert.equal(getPluginBuildStatus(build(), '5.1.0'), 'mismatch');
		assert.equal(getPluginBuildStatus(build(), '4.5.0'), 'mismatch');
	});

	it('counts a missing minor or patch as 0', () => {
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 5 }] }), '5.0.0'), 'compatible');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 5 }] }), '5.0.1'), 'mismatch');
	});

	it('is a mismatch when studio-ui belongs to another release line', () => {
		assert.equal(
			getPluginBuildStatus(build({ crafterCmsVersions: [], productVersions: ['4.5'] }), '5.0.0'),
			'mismatch'
		);
	});

	it('is unknown without build info, without a running version, or with nothing to compare', () => {
		assert.equal(getPluginBuildStatus(undefined, '5.0.0'), 'unknown');
		assert.equal(getPluginBuildStatus(build(), null), 'unknown');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [], productVersions: [] }), '5.0.0'), 'unknown');
	});
});

describe('describePluginBuild', () => {
	it('lists the declared versions and the studio-ui version', () => {
		assert.equal(describePluginBuild(build()), 'CrafterCMS 5.0.0, 5.0.1 / @craftercms/studio-ui 6.0.0');
		assert.equal(describePluginBuild(build({ crafterCmsVersions: [], studioUi: null })), '');
	});
});
