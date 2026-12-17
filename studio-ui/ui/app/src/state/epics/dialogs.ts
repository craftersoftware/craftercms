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

import { ofType } from 'redux-observable';
import { filter, ignoreElements, map, switchMap, tap, withLatestFrom } from 'rxjs/operators';
import { EMPTY, of } from 'rxjs';
import { camelize, dasherize } from '../../utils/string';
import {
	closeCodeEditorDialog,
	newContentCreationComplete,
	popCodeEditorDialog,
	showCodeEditorDialog,
	showEditDialog,
	showPreviewDialog,
	updateCodeEditorDialog,
	updatePreviewDialog
} from '../actions/dialogs';
import { fetchContentXML } from '../../services/content';
import { batchActions } from '../actions/misc';
import { changeCurrentUrl, requestWorkflowCancellationDialogOnResult } from '../actions/preview';
import { CrafterCMSEpic } from '../store';
import { formEngineMessages } from '../../env/i18n-legacy';
import infoGraphic from '../../assets/information.svg';
import { nnou, nou } from '../../utils/object';
import { deprecated } from '../../utils/deprecated';
import { getHostToGuestBus } from '../../utils/subjects';
import { unlockItem } from '../actions/content';
import { generateDialogId } from '../../utils/dialogSessions';
import { selectLatestLegacyDialog } from '../../utils/dialogs';
import type { CodeEditorDialogProps, CodeEditorDialogStateProps } from '../../components/CodeEditorDialog';
import type { PreviewDialogProps, PreviewDialogStateProps } from '../../components/PreviewDialog';
import { popDialog, pushDialog, updateDialogState } from '../actions/dialogStack';
import { nanoid } from 'nanoid';
import { pushConfirmDialog, showContentForm } from '../../utils/system';
import { createCallback } from '../../components/GlobalDialogManager/createCallback';
import type StandardAction from '../../models/StandardAction';
import type { Dispatch } from 'redux';

function getDialogNameFromType(type: string): string {
	let name = getDialogActionNameFromType(type);
	return camelize(dasherize(name.toLowerCase()));
}

function getDialogActionNameFromType(type: string): string {
	return type.replace(/(CLOSE_)|(_DIALOG)/g, '');
}

/** A callback given either as a function or as a Redux action (4.x style), as a function. */
function toCallback<F extends (...args: never[]) => unknown>(
	callback: StandardAction | F | undefined,
	dispatch: Dispatch
): F | undefined {
	return typeof callback === 'function'
		? callback
		: ((createCallback(callback, dispatch) ?? undefined) as unknown as F);
}

const dialogEpics: CrafterCMSEpic[] = [
	// region showEditDialog
	// The single handler of `showEditDialog` (`SHOW_EDIT_DIALOG`), the 4.x way of opening the content form (#9655, spec
	// W13; ledger L57, L58, L62). It opens the FE2 form through `showContentForm` for the payload's path, with Studio's
	// authoring base and active site unless the payload names them. The FE1 dialog fields in the payload (`open`,
	// `isMinimized`, ...) are not read by `showContentForm`, so they are ignored. The stack reducer keeps one form per path.
	(action$, state$, { store }) =>
		action$.pipe(
			ofType(showEditDialog.type),
			// The one call site of `deprecated()` so far (decided 15 Dec 2026 (#9655)): `showEditDialog` is a plugin-facing
			// 4.x action scheduled for removal in 6.0 (see its @deprecated tag), and Studio's own code opens the form with
			// `showContentForm`, so only a plugin (dispatching it or posting it from a 4.x guest) gets here. Warns once.
			tap(() =>
				deprecated('showEditDialog (SHOW_EDIT_DIALOG)', {
					since: '5.0',
					removedIn: '6.0',
					alternative: '`openContentForm` from `@craftercms/studio-ui/utils/dialogs`',
					hint: '`openContentForm` is beta in CrafterCMS 5.x: it may change, with a note in the changelog.'
				})
			),
			withLatestFrom(state$),
			map(([{ payload }, state]) =>
				showContentForm({
					...payload,
					authoringBase: payload.authoringBase ?? state.env.authoringBase,
					site: payload.site ?? state.sites.active,
					onSaveSuccess: toCallback(payload.onSaveSuccess, store.dispatch),
					onClosed: toCallback(payload.onClose, store.dispatch)
				})
			)
		),
	// endregion
	// region newContentCreationComplete
	(action$) =>
		action$.pipe(
			ofType(newContentCreationComplete.type),
			filter(({ payload }) => payload.item?.systemType === 'page' && Boolean(payload.item.previewUrl)),
			map(({ payload }) => changeCurrentUrl(payload.redirectUrl))
		),
	// endregion
	// region showCodeEditorDialog
	(action$, state$, { getIntl, store }) =>
		action$.pipe(
			ofType(showCodeEditorDialog.type),
			withLatestFrom(state$),
			switchMap(([{ type, payload }, state]) => {
				// If state.path isn't null and the payload.path is different, it means another form is getting opened.
				// To avoid losing state of the form, we disallow this and show a dialog indicating to close the current
				// form before opening another.
				let showValidation = false;

				const fixedId = generateDialogId(type);
				const latestDialog = selectLatestLegacyDialog(state, fixedId);
				// An editor that is fading out is already closed. It must not block another editor.
				const dialogState =
					latestDialog && (latestDialog.props as CodeEditorDialogStateProps).open !== false ? latestDialog : undefined;
				const dialogId = dialogState?.id ?? fixedId;

				if (dialogState) {
					showValidation = payload.path !== (dialogState.props as CodeEditorDialogStateProps).path;
				}

				if (nou(payload.path) || !showValidation) {
					// If showCodeEditorDialog action is called while the dialog is already open & minimized, we maximize it.
					// Differences in the showCodeEditorDialog payload — to what's on the state — are ignored, except for the path,
					// which is used to check if it's the same form that's getting opened.

					if (dialogState) {
						const isMinimized = (dialogState.props as CodeEditorDialogStateProps).isMinimized;
						if (isMinimized === true) {
							return of(updateDialogState({ id: dialogId, props: { isMinimized: false } }));
						}
						return EMPTY;
					} else {
						return EMPTY;
					}
				} else {
					const dialogId = nanoid();
					return of(
						pushConfirmDialog({
							id: dialogId,
							props: {
								body: getIntl().formatMessage(formEngineMessages.inProgressConfirmation),
								imageUrl: infoGraphic,
								onOk: () => store.dispatch(popDialog({ id: dialogId }))
							}
						})
					);
				}
			})
		),
	// endregion
	// region showPreviewDialog
	(action$, state$) =>
		action$.pipe(
			ofType(showPreviewDialog.type),
			withLatestFrom(state$),
			filter(
				([{ payload }, state]) =>
					payload.type === 'editor' &&
					nnou(payload.url) &&
					nou(
						(selectLatestLegacyDialog(state, generateDialogId(showPreviewDialog.type))?.props as PreviewDialogProps)
							?.content
					)
			),
			switchMap(([{ payload }, state]) =>
				fetchContentXML(state.sites.active, payload.url).pipe(
					map((content) =>
						updateDialogState({
							id:
								selectLatestLegacyDialog(state, generateDialogId(showPreviewDialog.type))?.id ??
								generateDialogId(showPreviewDialog.type),
							props: { content }
						})
					)
				)
			)
		),
	// endregion
	// region requestWorkflowCancellationDialogOnResult
	(action$) =>
		action$.pipe(
			ofType(requestWorkflowCancellationDialogOnResult.type),
			tap((action) => {
				const hostToGuest$ = getHostToGuestBus();
				hostToGuest$.next(action);
			}),
			ignoreElements()
		),
	// endregion
	// region closeCodeEditorDialog
	// Moved unlock from dialog to epics since the container has no visibility of the backdrop click close and
	// was hence unable to unlock the item in all cases.
	(action$, state$) =>
		action$.pipe(
			ofType(closeCodeEditorDialog.type),
			withLatestFrom(state$),
			filter(([, state]) => {
				const username = state.user.username;
				const codeEditorState = selectLatestLegacyDialog(state, generateDialogId(closeCodeEditorDialog.type))
					?.props as CodeEditorDialogProps;
				const item = state.content.itemsByPath[codeEditorState?.path];
				return item?.stateMap.locked && item.lockOwner?.username === username;
			}),
			map(([, state]) =>
				unlockItem({
					path: (
						selectLatestLegacyDialog(state, generateDialogId(closeCodeEditorDialog.type))
							?.props as CodeEditorDialogProps
					).path
				})
			)
		),
	// endregion
	// region pushDialog
	(action$, state$) =>
		action$.pipe(
			ofType(pushDialog.type),
			withLatestFrom(state$),
			filter(([{ payload }, state]) => {
				return (
					payload.component === 'craftercms.components.PreviewDialog' &&
					payload.props.type === 'editor' &&
					nnou(payload.props.url) &&
					nou((state.dialogStack.byId[payload.id]?.props as PreviewDialogStateProps)?.content)
				);
			}),
			switchMap(([{ payload }, state]) =>
				fetchContentXML(state.sites.active, payload.props.url).pipe(
					map((content) => updateDialogState({ id: payload.id, props: { content } }))
				)
			)
		),
	// endregion
	// region popCodeEditorDialog
	(action$, state$) =>
		action$.pipe(
			ofType(popCodeEditorDialog.type),
			withLatestFrom(state$),
			map(([{ payload }, state]) => {
				const dialogId = payload.id;
				const path = (state.dialogStack.byId[dialogId]?.props as CodeEditorDialogStateProps)?.path;
				const item = path ? state.content.itemsByPath[path] : undefined;
				const username = state.user.username;
				const shouldUnlock = Boolean(item?.stateMap?.locked && item.lockOwner?.username === username);
				return batchActions([shouldUnlock && unlockItem({ path }), popDialog({ id: dialogId })].filter(Boolean));
			})
		)
	// endregion
] as CrafterCMSEpic[];

export default dialogEpics;
