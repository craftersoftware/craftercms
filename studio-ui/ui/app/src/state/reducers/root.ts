/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import auth from './auth';
import user from './user';
import sites from './sites';
import env from './env';
import preview from './preview';
import previewNavigation from './previewNavigation';
import contentTypes from './contentTypes';
import dialogs from './dialogs';
import versions from './versions';
import content from './content';
import pathNavigator from './pathNavigator';
import pathNavigatorTree from './pathNavigatorTree';
import uiConfig from './uiConfig';
import dashboard from './dashboard';
import globalNavigation from './globalNavigation';
import { AnyAction, combineReducers, Reducer } from 'redux';
import dialogStack from './dialogStack';
import publishing from './publishing';
import GlobalState from '../../models/GlobalState';
import { fetchContentTypesComplete } from '../actions/preview';
import { fetchSiteUiConfigComplete } from '../actions/configuration';
import { applyCompanionFields } from '../../utils/additionalFields';

const combined = combineReducers({
	auth,
	user,
	sites,
	env,
	preview,
	previewNavigation,
	contentTypes,
	dialogs,
	dialogStack,
	versions,
	content,
	pathNavigator,
	pathNavigatorTree,
	uiConfig,
	dashboard,
	globalNavigation,
	publishing
});

/** Companion ids are resolved once both slices are loaded, and again when either is replaced. */
const reducer: Reducer<GlobalState, AnyAction> = (state, action) => {
	const next = combined(state, action);
	if (action.type !== fetchContentTypesComplete.type && action.type !== fetchSiteUiConfigComplete.type) {
		return next;
	}
	const contentTypes = applyCompanionFields(next.contentTypes, next.uiConfig);
	if (contentTypes === next.contentTypes) return next;
	return { ...next, contentTypes };
};

export default reducer;
