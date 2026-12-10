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

import { nanoid } from 'nanoid';
import type { Dispatch } from 'redux';
import type GlobalState from '../models/GlobalState';
import type StandardAction from '../models/StandardAction';
import type { ApiResponse } from '../models/ApiResponse';
import type { ContentItem } from '../models/Item';
import type { WidgetDescriptor } from '../models';
import type { CrafterCMSStore } from '../state/store';
import type { ConfirmDialogBaseProps } from '../components/ConfirmDialog/utils';
import type { CodeEditorDialogBaseProps } from '../components/CodeEditorDialog/utils';
import type { PublishDialogBaseProps, PublishDialogProps } from '../components/PublishDialog/utils';
import type { DependenciesDialogBaseProps } from '../components/DependenciesDialog/utils';
import type { PreviewDialogBaseProps } from '../components/PreviewDialog/utils';
import type { PathSelectionDialogBaseProps } from '../components/PathSelectionDialog/PathSelectionDialog';
import { popDialog, pushDialog } from '../state/actions/dialogStack';
import { popCodeEditorDialog, showHistoryDialog } from '../state/actions/dialogs';
import { fetchItemVersions } from '../state/actions/versions';
import {
	createComponentId,
	pushConfirmDialog,
	pushErrorDialog,
	showContentForm,
	type ShowContentFormProps
} from './system';
import { getRootPath } from './path';

/**
 * The machinery behind the Promise-returning dialog helpers of `utils/dialogs` (#9655, spec W5; ledger L75, L84, L87,
 * L135, L136, L137). Not part of the plugin contract: plugins use `utils/dialogs`. Kept apart from it so it takes the
 * store as an argument, which lets tests run it on a store of their own, and so it doesn't import the store, which loads
 * the dialog epics that import `generateDialogId` from here.
 *
 * Each helper pushes one dialog on Studio's dialog stack under its own id (the stack, `GlobalDialogManager` and the
 * components are Studio's; `state/epics/mappedDialogs.ts` keeps serving the Redux `show*Dialog` actions). Rule for every
 * helper: the promise resolves exactly once, when the dialog leaves (closed by the user, by the dialog after its result,
 * or by anything else that removes it, such as a navigation that clears the stack), with the dialog's result, or with
 * its `dismissed` value (`undefined`, or `false` for a confirm) when there was none. It never rejects for a cancel.
 */

/**
 * The stack id of the dialog a legacy `SHOW_*`, `UPDATE_*` or `CLOSE_*` dialog action targets (`state/epics/mappedDialogs.ts`).
 * Part of the plugin contract through `utils/dialogs`.
 */
export function generateDialogId(dialogType: string) {
	return dialogType.replace(/SHOW_|CLOSE_|UPDATE_/g, '');
}

/** What a helper's `open` gets: the dialog's stack id and the means to record the result and to close the dialog. */
export interface DialogSession<Result> {
	id: string;
	dispatch: Dispatch;
	/** Records the result the promise resolves with when the dialog leaves. A later call replaces it. */
	setResult(result: Result): void;
	/** Removes the dialog from the stack, which resolves the promise. */
	close(): void;
}

/** One helper: the actions that open its dialog, and, when the dialog does not live on the stack, how to tell it's open. */
export interface DialogHelper<Options, Result> {
	open(options: Options, session: DialogSession<Result>, state: GlobalState): StandardAction | StandardAction[];
	/** Defaults to "the stack has the session's id". */
	isOpen?(state: GlobalState, id: string): boolean;
	/** The result when the dialog leaves without one. Defaults to `undefined`. */
	dismissed?: Result;
}

const isOnStack = (state: GlobalState, id: string) => Boolean(state.dialogStack.byId[id]);

/** Opens the helper's dialog on `store`; the promise follows the rule above. */
export function openDialog<Options, Result>(
	store: CrafterCMSStore | undefined,
	helper: DialogHelper<Options, Result>,
	options: Options
): Promise<Result | undefined> {
	return new Promise((resolve) => {
		let result: Result | undefined = helper.dismissed;
		// Without Studio's store (Studio has not started) there is no dialog to show; resolve as dismissed.
		if (!store) return resolve(result);
		const id = nanoid();
		const isOpen = helper.isOpen ?? isOnStack;
		let opened = false;
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			unsubscribe();
			resolve(result);
		};
		const session: DialogSession<Result> = {
			id,
			dispatch: store.dispatch,
			setResult: (value) => (result = value),
			close: () => store.dispatch(popDialog({ id }))
		};
		// Built before subscribing, so a helper that throws on bad options leaves no subscription behind.
		const actions = [helper.open(options, session, store.getState())].flat();
		// Resolves once the dialog, after having been open, is not anymore.
		const unsubscribe = store.subscribe(() => {
			if (isOpen(store.getState(), id)) opened = true;
			else if (opened) finish();
		});
		// When the dialog isn't open after the dispatch (the stack keeps one content form or code editor per path and
		// un-minimizes the open one instead), this call has no dialog of its own and resolves as dismissed.
		actions.forEach((action) => store.dispatch(action));
		if (!opened && !isOpen(store.getState(), id)) finish();
	});
}

/** Content form options: the item and how to open it (see `ShowContentFormProps`), without callbacks. */
export type OpenContentFormOptions = Omit<ShowContentFormProps, 'authoringBase' | 'onSaveSuccess' | 'onClosed'> & {
	/** Defaults to Studio's. */
	authoringBase?: string;
};

export const openContentFormHelper: DialogHelper<OpenContentFormOptions, { saved: true; path: string }> = {
	open: (props, session, state) =>
		pushDialog({
			...showContentForm({
				...props,
				authoringBase: props.authoringBase ?? state.env.authoringBase,
				site: props.site ?? state.sites.active,
				onSaveSuccess: (saved) => session.setResult({ saved: true, path: saved?.path ?? props.path })
			}).payload,
			id: session.id
		})
};

export type OpenConfirmDialogOptions = Pick<ConfirmDialogBaseProps, 'title' | 'body' | 'imageUrl' | 'maxWidth'> & {
	okButtonText?: string;
	cancelButtonText?: string;
};

export const openConfirmDialogHelper: DialogHelper<OpenConfirmDialogOptions, boolean> = {
	dismissed: false,
	open: (props, session) =>
		pushConfirmDialog({
			id: session.id,
			props: {
				...props,
				onOk() {
					session.setResult(true);
					session.close();
				},
				onCancel: session.close
			}
		})
};

export const openErrorDialogHelper: DialogHelper<ApiResponse, void> = {
	open: (error, session) => pushErrorDialog({ id: session.id, props: { error } })
};

export type OpenCodeEditorOptions = Pick<CodeEditorDialogBaseProps, 'path' | 'mode' | 'readonly' | 'contentType'>;

export const openCodeEditorHelper: DialogHelper<OpenCodeEditorOptions, void> = {
	open: (props, session) =>
		pushDialog({
			id: session.id,
			component: createComponentId('CodeEditorDialog'),
			allowMinimize: true,
			allowFullScreen: true,
			// popCodeEditorDialog releases the lock the editor took on the file, as Studio's own "Edit code" does.
			props: { ...props, onClose: () => session.dispatch(popCodeEditorDialog({ id: session.id })) }
		})
};

export interface OpenWidgetDialogOptions {
	title: string;
	widget: WidgetDescriptor;
	fullHeight?: boolean;
}

export const openWidgetDialogHelper: DialogHelper<OpenWidgetDialogOptions, void> = {
	open: (props, session) =>
		pushDialog({ id: session.id, component: createComponentId('WidgetDialog'), allowMinimize: true, props })
};

export type OpenPublishDialogOptions = PublishDialogBaseProps;
export type PublishDialogResult = Parameters<NonNullable<PublishDialogProps['onSuccess']>>[0];

export const openPublishDialogHelper: DialogHelper<OpenPublishDialogOptions, PublishDialogResult> = {
	open: (props, session) =>
		pushDialog({
			id: session.id,
			component: createComponentId('PublishDialog'),
			props: {
				...props,
				onSuccess(response: PublishDialogResult) {
					session.setResult(response);
					session.close();
				}
			}
		})
};

export interface OpenHistoryDialogOptions {
	item: Partial<ContentItem> & Pick<ContentItem, 'path'>;
}

export const openHistoryDialogHelper: DialogHelper<OpenHistoryDialogOptions, void> = {
	isOpen: (state) => Boolean(state.dialogs.history.open),
	open: ({ item }) => [fetchItemVersions({ item, rootPath: getRootPath(item.path) }), showHistoryDialog({})]
};

export type OpenDependenciesDialogOptions = Pick<DependenciesDialogBaseProps, 'dependenciesShown'> & {
	item: ContentItem;
};

export const openDependenciesDialogHelper: DialogHelper<OpenDependenciesDialogOptions, void> = {
	open: (props, session) =>
		pushDialog({
			id: session.id,
			component: createComponentId('DependenciesDialog'),
			props: { ...props, rootPath: getRootPath(props.item.path) }
		})
};

export type OpenPreviewDialogOptions = PreviewDialogBaseProps;

export const openPreviewDialogHelper: DialogHelper<OpenPreviewDialogOptions, void> = {
	open: (props, session) =>
		pushDialog({
			id: session.id,
			component: createComponentId('PreviewDialog'),
			allowMinimize: true,
			allowFullScreen: true,
			props
		})
};

export type OpenPathSelectorOptions = Omit<PathSelectionDialogBaseProps, 'open' | 'onTransitionExited'>;

export const openPathSelectorHelper: DialogHelper<OpenPathSelectorOptions, string> = {
	open: (props, session) =>
		pushDialog({
			id: session.id,
			component: createComponentId('PathSelectionDialog'),
			props: {
				...props,
				onOk({ path }: { path: string }) {
					session.setResult(path);
					session.close();
				}
			}
		})
};
