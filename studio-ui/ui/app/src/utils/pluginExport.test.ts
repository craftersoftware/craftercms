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
 * Studio and `@craftercms/vite-plugin-studio` must pick the same export of a plugin entry as its descriptor, or the
 * build stamp would land on an export Studio doesn't load (craftersoftware/craftercms#9655). Both rules run on the same
 * cases here: Studio's `pluginExportOf` and the one the preset bundles into plugins (its src/runtime.mjs).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasConflictingPluginExports, pluginExportOf } from './pluginExport.ts';
// @ts-expect-error: plain JavaScript of the preset package, without types.
import { pluginExportOf as presetPluginExportOf } from '../../../vite-plugin-studio/src/runtime.mjs';

const named = { id: 'named' };
const fallback = { id: 'default' };
const cases: Array<[string, Record<string, unknown>, unknown]> = [
	['named only', { plugin: named }, named],
	['default only', { default: fallback }, fallback],
	['both, the same object', { plugin: named, default: named }, named],
	['both, different objects', { plugin: named, default: fallback }, named],
	['a named export without a value', { plugin: undefined, default: fallback }, fallback],
	['a null named export', { plugin: null, default: fallback }, fallback],
	['neither', { other: named }, undefined]
];

describe('pluginExportOf', () => {
	for (const [name, module, expected] of cases) {
		it(`picks the descriptor of a module with ${name}, as the preset does`, () => {
			assert.equal(pluginExportOf(module), expected);
			assert.equal(presetPluginExportOf(module), expected);
		});
	}
});

describe('hasConflictingPluginExports', () => {
	it('is true only for two different values', () => {
		assert.equal(hasConflictingPluginExports({ plugin: named, default: fallback }), true);
		assert.equal(hasConflictingPluginExports({ plugin: named, default: named }), false);
		assert.equal(hasConflictingPluginExports({ plugin: named }), false);
		assert.equal(hasConflictingPluginExports({ default: fallback }), false);
		assert.equal(hasConflictingPluginExports({ plugin: null, default: fallback }), false);
	});
});
