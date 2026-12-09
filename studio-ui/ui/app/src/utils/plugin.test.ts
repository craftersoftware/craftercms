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
 * `definePlugin` attaches build info only when the build preset passes it, and a plugin's build info is compared
 * with the running Studio's version: no build info (or no version to compare with) is `unknown`, never `compatible`.
 * Version mapping follows D13: npm studio-ui 5.0.x is product 4.5.x, npm 6 is product 5.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
import type { PluginBuildInfo } from '../models/PluginDescriptor';

const { definePlugin, describePluginBuild, getPluginBuildStatus, getProductVersionOfStudioUi } =
	await import('./plugin.ts');

const build = (overrides: Partial<PluginBuildInfo> = {}): PluginBuildInfo => ({
	pluginId: 'org.example.plugin',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }],
	studioUi: '6.0.0',
	...overrides
});

describe('definePlugin', () => {
	it('returns the descriptor untouched when there is no build info', () => {
		const descriptor = { id: 'org.example.plugin' };
		assert.equal(definePlugin(descriptor), descriptor);
		assert.equal('build' in definePlugin(descriptor), false);
	});

	it('attaches the build info the preset passes', () => {
		const descriptor = definePlugin({ id: 'org.example.plugin' }, build());
		assert.deepEqual(descriptor.build, build());
	});
});

describe('getProductVersionOfStudioUi', () => {
	it('follows D13', () => {
		assert.deepEqual(getProductVersionOfStudioUi('5.0.3'), { major: 4, minor: 5 });
		assert.deepEqual(getProductVersionOfStudioUi('6.0.0-alpha.0'), { major: 5, minor: 0 });
		assert.deepEqual(getProductVersionOfStudioUi('6.2.1'), { major: 5, minor: 2 });
		assert.deepEqual(getProductVersionOfStudioUi('4.1.1'), { major: 4, minor: 1 });
	});
});

describe('getPluginBuildStatus', () => {
	it('is compatible when the declared versions and the studio-ui version fit the running Studio', () => {
		assert.equal(getPluginBuildStatus(build(), '5.0.0'), 'compatible');
		assert.equal(getPluginBuildStatus(build(), '5.1.3'), 'compatible');
	});

	it('is a mismatch when the CrafterCMS versions the plugin declares do not include the running one', () => {
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 4, minor: 5 }] }), '5.0.0'), 'mismatch');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 5, minor: 2 }] }), '5.1.0'), 'mismatch');
	});

	it('is a mismatch when it was built against another studio-ui major', () => {
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [], studioUi: '5.0.2' }), '5.0.0'), 'mismatch');
	});

	it('is unknown without build info, without a running version, or with nothing to compare', () => {
		assert.equal(getPluginBuildStatus(undefined, '5.0.0'), 'unknown');
		assert.equal(getPluginBuildStatus(build(), null), 'unknown');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [], studioUi: null }), '5.0.0'), 'unknown');
	});
});

describe('describePluginBuild', () => {
	it('lists the declared versions and the studio-ui version', () => {
		assert.equal(describePluginBuild(build()), 'CrafterCMS 5.0.0 / @craftercms/studio-ui 6.0.0');
		assert.equal(describePluginBuild(build({ crafterCmsVersions: [], studioUi: null })), '');
	});
});
