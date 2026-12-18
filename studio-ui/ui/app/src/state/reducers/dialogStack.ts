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
import type { FormsEngineProps } from '../../components/FormsEngine/FormsEngine';

/**
 * What a Forms Engine dialog is open for: an edit is identified by its item's path, a creation by the folder it creates
 * in and the content type. Opening a form for the target of one that is already open brings that one up instead of
 * stacking a second. A creation has no `update`, so comparing `update?.path` alone read every creation as the same
 * target, and a creation request for another folder or content type (from `showContentForm` or `showEditDialog`, which
 * take `isNewContent`) was swallowed by the form already open.
 */
function formTargetOf(props: { formProps?: FormsEngineProps } | undefined): string | undefined {
	const formProps = props?.formProps;
	if (formProps && 'update' in formProps && formProps.update) return `update:${formProps.update.path}`;
	if (formProps && 'create' in formProps && formProps.create) {
		return `create:${formProps.create.path}:${formProps.create.contentTypeId}`;
	}
	return undefined;
}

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

			// A form pushed without singletonKey (showContentForm sets one only for an edit) still collapses onto the
			// form already open for the same edit path, or the same creation folder and content type.
			if (payload.component === 'craftercms.components.FormsEngineDialog') {
				const target = formTargetOf(payload.props as { formProps?: FormsEngineProps });
				const existing = target
					? Object.values(state.byId).find(
							(dialog) =>
								dialog.component === payload.component &&
								formTargetOf(dialog.props as { formProps?: FormsEngineProps }) === target
						)
					: undefined;
				if (existing) {
					state.byId[existing.id].props = {
						...(state.byId[existing.id].props as object),
						open: true,
						isMinimized: false
					};
					return;
				}
			}
			// A code editor pushed without singletonKey (the legacy showCodeEditorDialog shim) still collapses onto the
			// editor already open for the same path. A fading editor does not count, so reopening right after a close
			// pushes another instance.
			if (payload.component === 'craftercms.components.CodeEditorDialog') {
				const path = (payload.props as { path?: string } | undefined)?.path;
				const existing = path
					? Object.values(state.byId).find(
							(dialog) =>
								dialog.component === payload.component &&
								(dialog.props as { path?: string; open?: boolean }).path === path &&
								(dialog.props as { open?: boolean }).open !== false
						)
					: undefined;
				if (existing) {
					if (payload.legacyKey && !state.byId[existing.id].legacyKey) {
						state.byId[existing.id].legacyKey = payload.legacyKey;
					}
					state.byId[existing.id].props = {
						...(state.byId[existing.id].props as object),
						open: true,
						isMinimized: false
					};
					return;
				}
			}

			const id = payload.id ?? nanoid();
			// Unique ids for a second show* are chosen by the mapped dialogs epic. A direct push keeps the id it is given.
			if (state.byId[id]) {
				if (process.env.NODE_ENV === 'development') {
					console.warn(`[dialogStack] pushDialog called for an id that is already on the stack ("${id}").`);
				}
				return;
			}
			state.ids.push(id);
			state.byId[id] = {
				...payload,
				id,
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
