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
 * The public form-controller host exposes only `apiVersion` and does not expose loader/cache helpers.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';

const { formsEngineFormControllersHost } = await import('./host.ts');

describe('formsEngineFormControllersHost', () => {
	it('does not expose load, getCached, clearCache or __internal on the public host', () => {
		for (const key of ['load', 'getCached', 'clearCache', '__internal']) {
			assert.equal(key in formsEngineFormControllersHost, false, key);
		}
	});

	it('exposes only the contract integer on the public host', async () => {
		const { FORM_CONTROLLER_API_VERSION } = await import('./types.ts');
		assert.deepEqual(Object.keys(formsEngineFormControllersHost), ['apiVersion']);
		assert.equal(formsEngineFormControllersHost.apiVersion, FORM_CONTROLLER_API_VERSION);
	});
});
