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

import { CrafterCMSEpic } from '../store';
import { ofType } from 'redux-observable';
import {
	closeBrokenReferencesDialog,
	closeBulkCancelPackageDialog,
	closeCancelPackageDialog,
	closeChangeContentTypeDialog,
	closeCodeEditorDialog,
	closeCompareVersionsDialog,
	closeConfirmDialog,
	closeViewVersionDialog,
	closeCreateFileDialog,
	closeCreateFolderDialog,
	closeDeleteDialog,
	closeDependenciesDialog,
	closeEditSiteDialog,
	closeErrorDialog,
	closeFolderMoveAlertDialog,
	closeHistoryDialog,
	closeItemMegaMenu,
	closeItemMenu,
	closeNewContentDialog,
	closePackageDetailsDialog,
	closePathSelectionDialog,
	closePreviewDialog,
	closePublishDialog,
	closePublishingPackageResubmitDialog,
	closePublishingPackageReviewDialog,
	closePublishingStatusDialog,
	closeRenameAssetDialog,
	closeSingleFileUploadDialog,
	closeUploadDialog,
	closeViewPackagesDialog,
	closeWidgetDialog,
	historyDialogUpdate,
	showBrokenReferencesDialog,
	showBulkCancelPackageDialog,
	showCancelPackageDialog,
	showChangeContentTypeDialog,
	showCodeEditorDialog,
	showCompareVersionsDialog,
	showConfirmDialog,
	showViewVersionDialog,
	showCreateFileDialog,
	showCreateFolderDialog,
	showDeleteDialog,
	showDependenciesDialog,
	showEditSiteDialog,
	showErrorDialog,
	showFolderMoveAlertDialog,
	showHistoryDialog,
	showItemMegaMenu,
	showItemMenu,
	showNewContentDialog,
	showPackageDetailsDialog,
	showPathSelectionDialog,
	showPreviewDialog,
	showPublishDialog,
	showPublishingPackageResubmitDialog,
	showPublishingPackageReviewDialog,
	showPublishingStatusDialog,
	showRenameAssetDialog,
	showSingleFileUploadDialog,
	showUploadDialog,
	showViewPackagesDialog,
	showWidgetDialog,
	updateBrokenReferencesDialog,
	updateBulkCancelPackageDialog,
	updateCancelPackageDialog,
	updateCodeEditorDialog,
	updateCreateFileDialog,
	updateCreateFolderDialog,
	updateDeleteDialog,
	updateEditSiteDialog,
	updatePreviewDialog,
	updatePublishDialog,
	updatePublishingPackageResubmitDialog,
	updatePublishingPackageReviewDialog,
	updateRenameAssetDialog,
	updateSingleFileUploadDialog,
	updateWidgetDialog
} from '../actions/dialogs';
import { map, withLatestFrom } from 'rxjs/operators';
import { popDialog, pushDialog, updateDialogState, closeDialog } from '../actions/dialogStack';
import { selectLatestLegacyDialog } from '../../utils/dialogs';
import { generateDialogId } from '../../utils/dialogSessions';
import { updatePublishingStatus } from '../actions/publishingStatus';
import { DialogStackItem, GlobalState, StandardAction } from '../../models';
import { createCallback } from '../../components/GlobalDialogManager/createCallback';
import type { EnhancedDialogProps } from '../../components/EnhancedDialog';
import { blockUI, unblockUI } from '../actions/system';
import { EMPTY } from 'rxjs';
import { nanoid } from 'nanoid';

const dialogsMap = {
	[showConfirmDialog.type]: 'craftercms.components.ConfirmDialog',
	[showPublishDialog.type]: 'craftercms.components.PublishDialog',
	[showNewContentDialog.type]: 'craftercms.components.NewContentDialog',
	[showChangeContentTypeDialog.type]: 'craftercms.components.ChangeContentTypeDialog',
	[showDependenciesDialog.type]: 'craftercms.components.DependenciesDialog',
	[showCreateFolderDialog.type]: 'craftercms.components.CreateFolderDialog',
	[showCreateFileDialog.type]: 'craftercms.components.CreateFileDialog',
	[showUploadDialog.type]: 'craftercms.components.UploadDialog',
	[showSingleFileUploadDialog.type]: 'craftercms.components.SingleFileUploadDialog',
	[showPreviewDialog.type]: 'craftercms.components.PreviewDialog',
	[showWidgetDialog.type]: 'craftercms.components.WidgetDialog',
	[showHistoryDialog.type]: 'craftercms.components.HistoryDialog',
	[showPublishingStatusDialog.type]: 'craftercms.components.PublishingStatusDialog',
	[showCompareVersionsDialog.type]: 'craftercms.components.CompareVersionsDialog',
	[showViewVersionDialog.type]: 'craftercms.components.ViewVersionDialog',
	[showPathSelectionDialog.type]: 'craftercms.components.PathSelectionDialog',
	[showCodeEditorDialog.type]: 'craftercms.components.CodeEditorDialog',
	[showPublishingPackageReviewDialog.type]: 'craftercms.components.PublishPackageReviewDialog',
	[showPublishingPackageResubmitDialog.type]: 'craftercms.components.PublishingPackageResubmitDialog',
	[showEditSiteDialog.type]: 'craftercms.components.EditSiteDialog',
	[showCancelPackageDialog.type]: 'craftercms.components.CancelPackageDialog',
	[showBulkCancelPackageDialog.type]: 'craftercms.components.BulkCancelPackageDialog',
	[showPackageDetailsDialog.type]: 'craftercms.components.PackageDetailsDialog',
	[showViewPackagesDialog.type]: 'craftercms.components.ViewPackagesDialog',
	[showErrorDialog.type]: 'craftercms.components.ErrorDialog',
	[showBrokenReferencesDialog.type]: 'craftercms.components.BrokenReferencesDialog',
	[showRenameAssetDialog.type]: 'craftercms.components.RenameAssetDialog',
	[showDeleteDialog.type]: 'craftercms.components.DeleteDialog',
	[showFolderMoveAlertDialog.type]: 'craftercms.components.FolderMoveAlertDialog'
};

const allowMinimizeDialogs = [showPreviewDialog.type, showCodeEditorDialog.type, showWidgetDialog.type];
const allowFullScreenDialogs = [showPreviewDialog.type, showCodeEditorDialog.type];

/** UPDATE_PUBLISHING_STATUS and HIDE_PUBLISHING_STATUS_DIALOG keep their names and target the show dialog. */
function legacyDialogKey(type: string): string {
	if (type === updatePublishingStatus.type || type === closePublishingStatusDialog.type) {
		return generateDialogId(showPublishingStatusDialog.type);
	}
	return generateDialogId(type);
}

/** A minimized dialog has no exit transition, so it is removed immediately. Otherwise the exit transition pops it. */
function closeMappedDialog(state: GlobalState, id: string) {
	const isMinimized = Boolean(
		(state.dialogStack.byId[id]?.props as { isMinimized?: boolean } | undefined)?.isMinimized
	);
	return isMinimized ? popDialog({ id }) : closeDialog({ id });
}

const showDialogsEpics: CrafterCMSEpic[] = [
	// region showDialogs
	(action$, state$, { store }) =>
		action$.pipe(
			ofType(
				showConfirmDialog.type,
				showPublishDialog.type,
				showNewContentDialog.type,
				showChangeContentTypeDialog.type,
				showDependenciesDialog.type,
				showCreateFolderDialog.type,
				showCreateFileDialog.type,
				showUploadDialog.type,
				showSingleFileUploadDialog.type,
				showPreviewDialog.type,
				showHistoryDialog.type,
				showCompareVersionsDialog.type,
				showViewVersionDialog.type,
				showWidgetDialog.type,
				showPublishingStatusDialog.type,
				showPathSelectionDialog.type,
				showCodeEditorDialog.type,
				showPublishingPackageReviewDialog.type,
				showPublishingPackageResubmitDialog.type,
				showEditSiteDialog.type,
				showCancelPackageDialog.type,
				showBulkCancelPackageDialog.type,
				showPackageDetailsDialog.type,
				showViewPackagesDialog.type,
				showErrorDialog.type,
				showBrokenReferencesDialog.type,
				showRenameAssetDialog.type,
				showDeleteDialog.type,
				showFolderMoveAlertDialog.type
			),
			withLatestFrom(state$),
			map(([{ payload, type }, state]) => {
				const fixedId = generateDialogId(type);
				// Code editor stays one instance. An editor that is fading out doesn't count, so reopening right after a close works.
				const openEditor = type === showCodeEditorDialog.type ? selectLatestLegacyDialog(state, fixedId) : undefined;
				if (openEditor && (openEditor.props as EnhancedDialogProps).open !== false) return EMPTY;
				const dialogId = state.dialogStack.byId[fixedId] ? `${fixedId}:${nanoid()}` : fixedId;
				const dialogProps: DialogStackItem<EnhancedDialogProps>['props'] = { ...payload };
				Object.entries((payload as EnhancedDialogProps) ?? {}).forEach(([key, value]) => {
					if (value?.type) {
						dialogProps[key] = createCallback(value as StandardAction, store.dispatch);
					}
				});
				// SHOW_COMPARE_VERSIONS_DIALOG and SHOW_VIEW_VERSION_DIALOG pass a serialized onClick inside leftActions and rightActions. The walk above only converts top-level props.
				const headerProps = dialogProps as unknown as Record<string, Array<{ onClick?: StandardAction }> | undefined>;
				(['leftActions', 'rightActions'] as const).forEach((key) => {
					const actions = headerProps[key];
					if (!Array.isArray(actions)) return;
					headerProps[key] = actions.map((action) =>
						action?.onClick?.type ? { ...action, onClick: createCallback(action.onClick, store.dispatch) } : action
					) as typeof actions;
				});

				return pushDialog({
					id: dialogId,
					legacyKey: fixedId,
					component: dialogsMap[type],
					allowMinimize: allowMinimizeDialogs.includes(type),
					allowFullScreen: allowFullScreenDialogs.includes(type),
					props: {
						onClose: () => store.dispatch(closeMappedDialog(store.getState(), dialogId)),
						...dialogProps
					}
				});
			})
		),
	// endregion

	// region updateDialogs
	(action$, state$) =>
		action$.pipe(
			ofType(
				updatePublishDialog.type,
				updateCreateFolderDialog.type,
				updateCreateFileDialog.type,
				updateSingleFileUploadDialog.type,
				updatePreviewDialog.type,
				updateWidgetDialog.type,
				historyDialogUpdate.type,
				updatePublishingStatus.type,
				updateCodeEditorDialog.type,
				updatePublishingPackageReviewDialog.type,
				updatePublishingPackageResubmitDialog.type,
				updateEditSiteDialog.type,
				updateCancelPackageDialog.type,
				updateBulkCancelPackageDialog.type,
				updateBrokenReferencesDialog.type,
				updateRenameAssetDialog.type,
				updateDeleteDialog.type
			),
			withLatestFrom(state$),
			map(([{ payload, type }, state]) => {
				const key = legacyDialogKey(type);
				const id = selectLatestLegacyDialog(state, key)?.id ?? key;
				return updateDialogState({
					id,
					props: {
						...payload
					}
				});
			})
		),
	// endregion

	// region closeDialogs
	(action$, state$) =>
		action$.pipe(
			ofType(
				closeConfirmDialog.type,
				closePublishDialog.type,
				closeNewContentDialog.type,
				closeChangeContentTypeDialog.type,
				closeDependenciesDialog.type,
				closeCreateFolderDialog.type,
				closeCreateFileDialog.type,
				closeUploadDialog.type,
				closeSingleFileUploadDialog.type,
				closePreviewDialog.type,
				closeWidgetDialog.type,
				closeHistoryDialog.type,
				closePublishingStatusDialog.type,
				closeCompareVersionsDialog.type,
				closeViewVersionDialog.type,
				closePathSelectionDialog.type,
				closeCodeEditorDialog.type,
				closePublishingPackageReviewDialog.type,
				closePublishingPackageResubmitDialog.type,
				closeEditSiteDialog.type,
				closeCancelPackageDialog.type,
				closeBulkCancelPackageDialog.type,
				closePackageDetailsDialog.type,
				closeViewPackagesDialog.type,
				closeErrorDialog.type,
				closeBrokenReferencesDialog.type,
				closeRenameAssetDialog.type,
				closeDeleteDialog.type,
				closeFolderMoveAlertDialog.type
			),
			withLatestFrom(state$),
			map(([{ type }, state]) => {
				const key = legacyDialogKey(type);
				return closeMappedDialog(state, selectLatestLegacyDialog(state, key)?.id ?? key);
			})
		),
	// endregion

	// SHOW_ITEM_MENU and CLOSE_ITEM_MENU are the legacy names of the mega menu actions.
	// https://github.com/craftersoftware/craftercms/issues/9586
	(action$) =>
		action$.pipe(
			ofType(showItemMenu.type, closeItemMenu.type),
			map(({ type, payload }) => (type === closeItemMenu.type ? closeItemMegaMenu() : showItemMegaMenu(payload)))
		)
] as CrafterCMSEpic[];

export default showDialogsEpics;
