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

import { getStoreSync } from '../state/store';
import type { ApiResponse } from '../models/ApiResponse';
import type { MediaItem } from '../models/Search';
import { DialogStackItem } from '../models/GlobalState';
import {
	openContentFormHelper,
	openConfirmDialogHelper,
	openErrorDialogHelper,
	openCodeEditorHelper,
	openWidgetDialogHelper,
	openPublishDialogHelper,
	openHistoryDialogHelper,
	openDependenciesDialogHelper,
	openPreviewDialogHelper,
	openPathSelectorHelper,
	openBrowseFilesDialogHelper,
	openDialog,
	ContentFormError
} from './dialogSessions';
import type {
	OpenContentFormOptions,
	ContentFormErrorCode,
	OpenConfirmDialogOptions,
	OpenCodeEditorOptions,
	OpenWidgetDialogOptions,
	OpenPublishDialogOptions,
	PublishDialogResult,
	OpenHistoryDialogOptions,
	OpenDependenciesDialogOptions,
	OpenPreviewDialogOptions,
	OpenPathSelectorOptions,
	OpenBrowseFilesDialogOptions,
	BrowseFilesDialogResult
} from './dialogSessions';

/** @beta See {@link openContentForm}: the same stability policy applies. */
export { ContentFormError };
export type {
	OpenContentFormOptions,
	ContentFormErrorCode,
	OpenConfirmDialogOptions,
	OpenCodeEditorOptions,
	OpenWidgetDialogOptions,
	OpenPublishDialogOptions,
	PublishDialogResult,
	OpenHistoryDialogOptions,
	OpenDependenciesDialogOptions,
	OpenPreviewDialogOptions,
	OpenPathSelectorOptions,
	OpenBrowseFilesDialogOptions,
	BrowseFilesDialogResult
};

// `generateDialogId` lives in `utils/dialogSessions.ts`, which Studio's dialog epics import it from: this module reads the
// store, and the store loads those epics.
export { generateDialogId } from './dialogSessions';

// region Dialog helpers
// Promise-returning dialog helpers for plugins (#9655, spec W5; ledger L75, L84, L87, L135, L136, L137). A plugin opens
// Studio's dialogs with them without Redux: no `batchActions`, `dispatchDOMEvent`, DOM listener or action imports. Each
// promise settles exactly once: it resolves when the dialog leaves, with its result or `undefined` (`false` for a
// confirm), and never rejects for a cancel. Outcomes the user chooses resolve and real failures reject (D-61):
// `openContentForm` is the first helper that rejects, the reference example of the W8 contract pattern; the other W8
// helpers come in the first 5.x minor. How they work is in `utils/dialogSessions.ts`.

/**
 * Opens the content form for `path`; the reference example of the W8 contract pattern (D-61, see
 * `createContentFormHelper` in `utils/dialogSessions.ts`). Options are only `path`, `readonly` and `selectedFields`; the
 * form opens on the active site (the forms engine always loads that one, so there is no `site` option).
 *
 * Outcomes resolve: `{ saved: true, path }` when the form closes after it was saved at least once (`path` is the item's
 * path after the last save, which differs after a rename), `undefined` on cancel, close or navigation. Also `undefined`
 * at once when a form for the same path is already open; the stack brings that form up instead of opening a second one.
 * Also `undefined`, without opening the form, when the active site is not the one that was checked when the check started
 * (the user switched sites meanwhile), even if the check found a problem on the site that was left.
 *
 * Failures reject with a {@link ContentFormError}, before any form opens: `invalid-options` (including an option not
 * listed above), `not-found`, `no-permission` (can't read the item, or edit it without `readonly`), `locked` (another
 * user holds the lock; `readonly` takes no lock), `request-failed`.
 *
 * @beta May change within CrafterCMS 5.x (stability policy, decided 15 Dec 2026 (#9655), after Backstage's `@beta` release tag);
 * listed in the `beta` of this entry in env/pluginContract.mjs, which graduates it to stable by 6.0.
 */
export function openContentForm(options: OpenContentFormOptions): Promise<{ saved: true; path: string } | undefined> {
	return openDialog(getStoreSync(), openContentFormHelper, options) as Promise<
		{ saved: true; path: string } | undefined
	>;
}

/** Asks for confirmation. Resolves `true` on OK; `false` on cancel or any other close. */
export function openConfirmDialog(options: OpenConfirmDialogOptions): Promise<boolean> {
	return openDialog(getStoreSync(), openConfirmDialogHelper, options) as Promise<boolean>;
}

/** Shows an API error (the `response` of a failed Studio request). Resolves when the dialog closes. */
export function openErrorDialog(error: ApiResponse): Promise<void> {
	return openDialog(getStoreSync(), openErrorDialogHelper, error) as Promise<void>;
}

/**
 * Opens a file in the code editor. Resolves when the editor closes. Resolves at once when an editor for the same path is
 * already open; the stack brings that one up instead.
 */
export function openCodeEditor(options: OpenCodeEditorOptions): Promise<void> {
	return openDialog(getStoreSync(), openCodeEditorHelper, options) as Promise<void>;
}

/** Shows a widget (a registered component id and its configuration) in a dialog. Resolves when the dialog closes. */
export function openWidgetDialog(options: OpenWidgetDialogOptions): Promise<void> {
	return openDialog(getStoreSync(), openWidgetDialogHelper, options) as Promise<void>;
}

/** Opens the publish (or request-publish) dialog for items. Resolves with the publish response, `undefined` on cancel. */
export function openPublishDialog(options: OpenPublishDialogOptions): Promise<PublishDialogResult | undefined> {
	return openDialog(getStoreSync(), openPublishDialogHelper, options) as Promise<PublishDialogResult | undefined>;
}

/**
 * Opens the version history of an item. Resolves when the dialog closes. Studio has one history dialog, kept in its own
 * state slice rather than on the stack, so this opens it as Studio's "History" item action does.
 */
export function openHistoryDialog(options: OpenHistoryDialogOptions): Promise<void> {
	return openDialog(getStoreSync(), openHistoryDialogHelper, options) as Promise<void>;
}

/** Opens the dependencies of an item. Resolves when the dialog closes. */
export function openDependenciesDialog(options: OpenDependenciesDialogOptions): Promise<void> {
	return openDialog(getStoreSync(), openDependenciesDialogHelper, options) as Promise<void>;
}

/** Previews a file (image, video, audio, PDF, page or source). Resolves when the dialog closes. */
export function openPreviewDialog(options: OpenPreviewDialogOptions): Promise<void> {
	return openDialog(getStoreSync(), openPreviewDialogHelper, options) as Promise<void>;
}

/**
 * Asks for a folder path. Resolves with the selected path, `undefined` on cancel. The path selection dialog is the only
 * picker among the mapped dialogs (`state/epics/mappedDialogs.ts`).
 */
export function openPathSelector(options: OpenPathSelectorOptions): Promise<string | undefined> {
	return openDialog(getStoreSync(), openPathSelectorHelper, options) as Promise<string | undefined>;
}

/**
 * Lets the user pick files under `path` in Studio's file browser (#9655, spec W5). Resolves with the picked item, or an
 * array of them with `multiSelect: true` (the dialog's own rule: `onSuccess` in BrowseFilesDialogContainer), and
 * `undefined` on cancel. The overloads give each case its type, so a plugin needs no cast. `contentTypes` and
 * `mimeTypes` limit what is listed; `preselectedPaths` start selected; `allowUpload` (default `false`) shows the
 * upload button. Use this rather than importing `BrowseFilesDialog`: a bundled copy of the dialog has no session with
 * Studio and its requests get 401.
 */
export function openBrowseFilesDialog(
	options: OpenBrowseFilesDialogOptions & { multiSelect: true }
): Promise<MediaItem[] | undefined>;
export function openBrowseFilesDialog(
	options: OpenBrowseFilesDialogOptions & { multiSelect?: false }
): Promise<MediaItem | undefined>;
export function openBrowseFilesDialog(
	options: OpenBrowseFilesDialogOptions
): Promise<BrowseFilesDialogResult | undefined>;
export function openBrowseFilesDialog(
	options: OpenBrowseFilesDialogOptions
): Promise<BrowseFilesDialogResult | undefined> {
	return openDialog(getStoreSync(), openBrowseFilesDialogHelper, options) as Promise<
		BrowseFilesDialogResult | undefined
	>;
}
// endregion

/** One code editor per path. An empty path is not a singleton. */
export function getCodeEditorSingletonKey(path?: string | null): string | undefined {
	return path ? `CodeEditorDialog:${path}` : undefined;
}

/** One form per path. An empty path is not a singleton. */
export function getFormsEngineSingletonKey(path?: string | null): string | undefined {
	return path ? `FormsEngineDialog:${path}` : undefined;
}

/**
 * The newest stack item opened by a shim id. An open instance wins over one that is only fading out.
 * `id === key` covers an item pushed before `legacyKey` was recorded.
 */
export function selectLatestLegacyDialog(
	state: { dialogStack: { ids: string[]; byId: Record<string, DialogStackItem | undefined> } },
	key: string
): DialogStackItem | undefined {
	let latest: DialogStackItem | undefined;
	let latestOpen: DialogStackItem | undefined;
	for (const id of state.dialogStack.ids) {
		const item = state.dialogStack.byId[id];
		if (!item || (item.legacyKey !== key && item.id !== key)) continue;
		latest = item;
		if ((item.props as { open?: boolean } | undefined)?.open !== false) latestOpen = item;
	}
	return latestOpen ?? latest;
}
