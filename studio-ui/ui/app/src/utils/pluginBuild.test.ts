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
 * A plugin's build info is compared with the running Studio's version by release line (`major.minor`), patch
 * releases never mismatch, and only `crafterCmsVersions` counts (craftersoftware/craftercms#9655). No build info, no
 * declared versions or no version to compare with is `unknown`, never `compatible`.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
import type { PluginBuildInfo } from '../models/PluginDescriptor';

const { describePluginBuild, getPluginBuildStatus, releaseLineOf } = await import('./pluginBuild.ts');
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

describe('describePluginBuild with a list that is not one', () => {
	it('leaves the CrafterCMS part out instead of throwing', () => {
		for (const crafterCmsVersions of ['5.0.0', { major: 5 }, 5, null]) {
			assert.equal(
				describePluginBuild({ crafterCmsVersions, studioUi: '6.0.0' } as never),
				'@craftercms/studio-ui 6.0.0'
			);
		}
	});
});

describe('getPluginBuildStatus', () => {
	it('is compatible on any patch release of a listed line', () => {
		assert.equal(getPluginBuildStatus(build(), '5.0.0'), 'compatible');
		assert.equal(getPluginBuildStatus(build(), '5.0.2'), 'compatible');
		assert.equal(getPluginBuildStatus(build(), '5.0.1-SNAPSHOT'), 'compatible');
		assert.equal(
			getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }] }), '5.0.7'),
			'compatible'
		);
	});

	it('is a mismatch on a line none of the listed versions is on', () => {
		assert.equal(getPluginBuildStatus(build(), '5.1.0'), 'mismatch');
		assert.equal(getPluginBuildStatus(build(), '4.5.0'), 'mismatch');
		assert.equal(getPluginBuildStatus(build(), '6.0.0'), 'mismatch');
	});

	it('is compatible on any listed line', () => {
		const versions = build({
			crafterCmsVersions: [
				{ major: 4, minor: 4, patch: 0 },
				{ major: 5, minor: 1, patch: 2 }
			]
		});
		assert.equal(getPluginBuildStatus(versions, '4.4.9'), 'compatible');
		assert.equal(getPluginBuildStatus(versions, '5.1.0'), 'compatible');
		assert.equal(getPluginBuildStatus(versions, '5.0.0'), 'mismatch');
	});

	it('is unknown when the declared versions are not a list (a hand-edited stamp), instead of throwing', () => {
		for (const crafterCmsVersions of ['5.0.0', { major: 5 }, 5, null]) {
			const stamped = build({ crafterCmsVersions } as never);
			assert.equal(getPluginBuildStatus(stamped, '5.0.0'), 'unknown');
		}
	});

	it('counts a missing minor as 0', () => {
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 5 }] }), '5.0.3'), 'compatible');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [{ major: 5 }] }), '5.1.0'), 'mismatch');
	});

	it('does not compare the release lines of the studio-ui the plugin was built with', () => {
		assert.equal(getPluginBuildStatus(build({ productVersions: ['4.5'] }), '5.0.0'), 'compatible');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [], productVersions: ['4.5'] }), '5.0.0'), 'unknown');
	});

	it('is unknown without build info, without a running version, or with nothing to compare', () => {
		assert.equal(getPluginBuildStatus(undefined, '5.0.0'), 'unknown');
		assert.equal(getPluginBuildStatus(build(), null), 'unknown');
		assert.equal(getPluginBuildStatus(build({ crafterCmsVersions: [] }), '5.0.0'), 'unknown');
	});
});

describe('releaseLineOf', () => {
	it('is major.minor, with a missing minor as 0', () => {
		assert.equal(releaseLineOf({ major: 5, minor: 0, patch: 3 }), '5.0');
		assert.equal(releaseLineOf({ major: 5 }), '5.0');
	});
});

describe('describePluginBuild', () => {
	it('lists the declared versions and the studio-ui version', () => {
		assert.equal(describePluginBuild(build()), 'CrafterCMS 5.0.0, 5.0.1 / @craftercms/studio-ui 6.0.0');
		assert.equal(describePluginBuild(build({ crafterCmsVersions: [], studioUi: null })), '');
	});
});
