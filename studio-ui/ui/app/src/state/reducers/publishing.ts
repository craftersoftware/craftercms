/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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

import { createReducer } from '@reduxjs/toolkit';
import {
	fetchPublishingStatus,
	fetchPublishingStatusComplete,
	fetchPublishingStatusFailed
} from '../actions/publishingStatus';
import { changeSiteComplete } from '../actions/sites';
import type { GlobalState } from '../../models';

const initialState: GlobalState['publishing'] = {
	isFetching: false,
	failed: false,
	enabled: null,
	published: null,
	currentTask: null
};

const publishing = createReducer<GlobalState['publishing']>(initialState, (builder) => {
	builder
		.addCase(fetchPublishingStatus, (state) => ({ ...state, isFetching: true, failed: false }))
		.addCase(fetchPublishingStatusComplete, (state, { payload }) => ({
			...state,
			...(payload as Partial<GlobalState['publishing']>),
			isFetching: false,
			failed: false
		}))
		.addCase(fetchPublishingStatusFailed, (state) => ({ ...state, isFetching: false, failed: true }))
		// The fetch epic cancels an in-flight request and starts one for the new project. Drop the previous
		// project's status so the placeholder shows until that fetch returns, and a failed fetch ends on
		// "did not load" instead.
		.addCase(changeSiteComplete, () => ({ ...initialState, isFetching: true }));
});

export default publishing;
