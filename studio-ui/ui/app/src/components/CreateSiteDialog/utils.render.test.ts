/*
 * Copyright (C) 2007-2023 Crafter Software Corporation. All Rights Reserved.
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
 * Closing the create project form asks for confirmation once the author changed something, including the staging switch.
 */

import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SiteState } from '../../models/Site';

const { isSiteFormInProgress } = await import('./utils.ts');

const initial = {
	siteId: '',
	description: '',
	repoUrl: '',
	repoAuthentication: 'none',
	repoRemoteBranch: '',
	sandboxBranch: '',
	repoRemoteName: '',
	repoPassword: '',
	repoUsername: '',
	repoToken: '',
	repoKey: '',
	enableStaging: false,
	blueprintFields: {}
} as unknown as SiteState;

describe('isSiteFormInProgress', () => {
	it('is false for an untouched form', () => {
		assert.equal(isSiteFormInProgress({ ...initial }, initial), false);
	});

	it('is true once staging is turned on, and false again when it is turned back off', () => {
		assert.equal(isSiteFormInProgress({ ...initial, enableStaging: true }, initial), true);
		assert.equal(isSiteFormInProgress({ ...initial, enableStaging: false }, initial), false);
	});

	it('is true when a tracked field or a blueprint field has a value', () => {
		assert.equal(isSiteFormInProgress({ ...initial, siteId: 'blog' }, initial), true);
		assert.equal(isSiteFormInProgress({ ...initial, blueprintFields: { title: 'x' } }, initial), true);
		assert.equal(isSiteFormInProgress({ ...initial, blueprintFields: { title: '' } }, initial), false);
	});
});
