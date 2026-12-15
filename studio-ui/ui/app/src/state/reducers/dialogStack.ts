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

import { GlobalState } from '../../models/GlobalState';
import { createReducer } from '@reduxjs/toolkit';
import { nanoid } from 'nanoid';
import { WidgetDialogProps } from '../../components/WidgetDialog/utils';
import { popDialog, pushDialog, pushNonDialog, updateDialogState, updateNonDialogState } from '../actions/dialogStack';

const reducer = createReducer<GlobalState['dialogStack']>(
	{
		ids: [],
		byId: {}
	},
	(builder) => {
		builder.addCase(pushDialog, (state, { payload }) => {
			if (payload.singletonKey) {
				const existing = Object.values(state.byId).find((dialog) => dialog.singletonKey === payload.singletonKey);
				if (existing) {
					state.byId[existing.id].props = {
						...(state.byId[existing.id].props as object),
						open: true,
						isMinimized: false
					};
					return;
				}
			}

			const id = payload.id ?? nanoid();
			// If the requested id is taken, append a random suffix to make it unique.
			const idTaken = Boolean(state.byId[id]);
			const instanceId = idTaken ? `${id}:${nanoid()}` : id;
			// The requested id is the shim key. A second push keeps that key and gets its own id.
			const legacyKey = payload.legacyKey ?? (payload.id ? id : undefined);
			if (!state.ids.includes(instanceId)) {
				state.ids.push(instanceId);
			}
			state.byId[instanceId] = {
				...payload,
				id: instanceId,
				...(legacyKey ? { legacyKey } : {}),
				props: {
					open: true,
					isMinimized: false,
					isFullScreen: false,
					hasPendingChanges: false,
					isSubmitting: false,
					...(payload.props as object)
				}
			};
		});
		builder.addCase(popDialog, (state, { payload }) => {
			state.ids = state.ids.filter((id) => payload.id !== id);
			delete state.byId[payload.id];
		});
		builder.addCase(updateDialogState, (state, { payload }) => {
			if (!state.byId[payload.id]) {
				if (process.env.NODE_ENV === 'development') {
					console.warn(`[dialogStack] updateDialogState called for unknown dialog id "${payload.id}".`);
				}
				return;
			}
			state.byId[payload.id].props = {
				// @ts-expect-error TS2698: TypeScript doesn't think the WritableDraft can be spread.
				...state.byId[payload.id].props,
				// @ts-expect-error TS2698: Don't know how to type this all around. Type is too dynamic.
				...payload.props
			};
		});
		builder.addCase(pushNonDialog, (state, { payload }) => {
			const id = payload.id ?? nanoid();
			if (!state.ids.includes(id)) {
				state.ids.push(id);
			}
			state.byId[id] = {
				id,
				component: 'craftercms.components.WidgetDialog',
				props: {
					open: true,
					isMinimized: false,
					isFullScreen: false,
					hasPendingChanges: false,
					isSubmitting: false,
					...(payload.dialogProps as object),
					widget: {
						id: payload.component,
						configuration: payload.props
					}
				} as WidgetDialogProps
			};
		});
		builder.addCase(updateNonDialogState, (state, { payload }) => {
			if (!state.byId[payload.id]) {
				if (process.env.NODE_ENV === 'development') {
					console.warn(`[dialogStack] updateNonDialogState called for unknown dialog id "${payload.id}".`);
				}
				return;
			}
			const target = (state.byId[payload.id].props as WidgetDialogProps).widget;
			target.configuration = {
				...target.configuration,
				// @ts-expect-error: Don't know how to type this all around. Type is too dynamic.
				...payload.props
			};
		});
	}
);

export default reducer;
