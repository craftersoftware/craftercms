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
import type Person from '../models/Person';
import type { WidgetDescriptor } from '../models';
import type { CrafterCMSStore } from '../state/store';
import type { ConfirmDialogBaseProps } from '../components/ConfirmDialog/utils';
import type { CodeEditorDialogBaseProps } from '../components/CodeEditorDialog/utils';
import type { PublishDialogBaseProps, PublishDialogProps } from '../components/PublishDialog/utils';
import type { DependenciesDialogBaseProps } from '../components/DependenciesDialog/utils';
import type { PreviewDialogBaseProps } from '../components/PreviewDialog/utils';
import type { PathSelectionDialogBaseProps } from '../components/PathSelectionDialog/PathSelectionDialog';
import type { BrowseFilesDialogBaseProps } from '../components/BrowseFilesDialog/utils';
import type { MediaItem } from '../models/Search';
import { popDialog, pushDialog } from '../state/actions/dialogStack';
import { popCodeEditorDialog, showHistoryDialog } from '../state/actions/dialogs';
import { fetchItemVersions } from '../state/actions/versions';
import { createComponentId, pushConfirmDialog, pushErrorDialog, showContentForm } from './system';
import { getRootPath } from './path';
import { fetchContentItem } from '../services/content';
import { firstValueFrom } from 'rxjs';

/**
 * The machinery behind the Promise-returning dialog helpers of `utils/dialogs` (#9655, spec W5; ledger L75, L84, L87,
 * L135, L136, L137). Not part of the plugin contract: plugins use `utils/dialogs`. Kept apart from it so it takes the
 * store as an argument, which lets tests run it on a store of their own, and so it doesn't import the store, which loads
 * the dialog epics that import `generateDialogId` from here.
 *
 * Each helper pushes one dialog on Studio's dialog stack under its own id (the stack, `GlobalDialogManager` and the
 * components are Studio's; `state/epics/mappedDialogs.ts` keeps serving the Redux `show*Dialog` actions). Rule for every
 * helper: the promise settles exactly once. It resolves when the dialog leaves (closed by the user, by the dialog after
 * its result, or by anything else that removes it, such as a navigation that clears the stack), with the dialog's
 * result, or with its `dismissed` value (`undefined`, or `false` for a confirm) when there was none. It never rejects
 * for a cancel.
 *
 * Outcomes the user chooses resolve; real failures reject (decision D-61, the W8 contract pattern): a helper with a
 * `check` rejects, before anything is pushed, with a typed error when the dialog can't do its job (bad options, an item
 * that is missing, locked or not permitted, a failed request). `openContentForm` is the first helper with one, and the
 * reference example of the pattern; see {@link createContentFormHelper}.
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
export interface DialogHelper<Options, Result, Checked = void> {
	/**
	 * The actions that open the dialog. `checked` is what `check` resolved with. No actions means there is nothing to
	 * open after all, and the promise resolves as dismissed.
	 */
	open(
		options: Options,
		session: DialogSession<Result>,
		state: GlobalState,
		checked?: Checked
	): StandardAction | StandardAction[];
	/** Defaults to "the stack has the session's id". */
	isOpen?(state: GlobalState, id: string): boolean;
	/** The result when the dialog leaves without one. Defaults to `undefined`. */
	dismissed?: Result;
	/**
	 * Runs before the dialog opens and rejects, with a typed error, when it can't do its job, so the promise rejects
	 * instead of a dialog opening only to show an error (D-61). `state` is undefined when Studio has not started; a check
	 * still validates the options then. What it resolves with is handed to `open`, so the launch can tell whether what
	 * was checked still holds; a failure that only applies while it does can be handed over too, for `open` to throw
	 * (the promise rejects then, as when `check` throws).
	 */
	check?(options: Options, state: GlobalState | undefined): Promise<Checked>;
}

const isOnStack = (state: GlobalState, id: string) => Boolean(state.dialogStack.byId[id]);

/**
 * Opens the helper's dialog on `store`; the promise follows the rules above. A helper without a `check` pushes its
 * dialog synchronously, as before checks existed, so callers that read the stack right after opening still see it.
 */
export function openDialog<Options, Result, Checked>(
	store: CrafterCMSStore | undefined,
	helper: DialogHelper<Options, Result, Checked>,
	options: Options
): Promise<Result | undefined> {
	if (!helper.check) return openOnStack(store, helper, options);
	return helper.check(options, store?.getState()).then((checked) => openOnStack(store, helper, options, checked));
}

function openOnStack<Options, Result, Checked>(
	store: CrafterCMSStore | undefined,
	helper: DialogHelper<Options, Result, Checked>,
	options: Options,
	checked?: Checked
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
		const actions = [helper.open(options, session, store.getState(), checked)].flat();
		// Resolves once the dialog, after having been open, is not anymore.
		const unsubscribe = store.subscribe(() => {
			if (isOpen(store.getState(), id)) opened = true;
			else if (opened) finish();
		});
		// When the dialog isn't open after the dispatch (the stack keeps one content form or code editor per path and
		// un-minimizes the open one instead, or the helper had nothing to open), this call has no dialog of its own and
		// resolves as dismissed.
		actions.forEach((action) => store.dispatch(action));
		if (!opened && !isOpen(store.getState(), id)) finish();
	});
}

// region openContentForm: the W8 reference example (D-61)
/*
 * `openContentForm` is the first helper written to the W8 contract pattern, and the one to copy (D-61). The pattern:
 * - **Narrow options.** Only what a plugin needs to open the form: `path`, `readonly`, `selectedFields`. The
 *   launch details Studio's own callers use (`isNewContent`, `modelId`, `index`, `changeTemplate`...) stay internal
 *   (`showContentForm`), so they can change without breaking plugins. An unknown option is rejected rather than ignored,
 *   so a plugin that relies on one finds out at once.
 * - **Outcomes resolve, failures reject.** What the user chose is an outcome: saved (`{ saved: true, path }`), or closed
 *   or navigated away without saving (`undefined`), the same shape as the other helpers. What stops the form from
 *   doing its job is a failure, and rejects with a {@link ContentFormError} whose `code` says which: a plugin can't tell
 *   "the user cancelled" from "the item doesn't exist" when both resolve `undefined`, and a form that opens only to show
 *   an error leaves the plugin waiting on a dialog that could never save. Not "never reject": that hid failures.
 * The other W8 helpers (command helpers, getters, `useOpenContentForm`, frozen stable actions) are deferred to the first
 * 5.x minor, since they are additive; this one changed shape, so it had to be settled before GA.
 */

/**
 * Content form options (D-61): the item, read-only, and the fields to show. There is no `site`: the forms engine always
 * loads the active site (`useActiveSiteId` in `components/FormsEngine/FormsEngine.tsx`), so a `site` option would check
 * one site and edit another. It can come back, additively, once the form honours a given site.
 */
export interface OpenContentFormOptions {
	path: string;
	readonly?: boolean;
	selectedFields?: string[];
}

/** Why `openContentForm` rejected (D-61). */
export type ContentFormErrorCode = 'invalid-options' | 'not-found' | 'locked' | 'no-permission' | 'request-failed';

/**
 * The error `openContentForm` rejects with when the form can't open (D-61). `cause` holds the failed request's error for
 * `not-found`, `no-permission` (when the server refused) and `request-failed`; `lockOwner` is set for `locked`.
 *
 * @beta May change within CrafterCMS 5.x (stability policy, decided 15 Dec 2026 (#9655), after Backstage's `@beta` release tag);
 * listed in the `beta` of the `utils/dialogs` entry of env/pluginContract.mjs, which graduates it to stable by 6.0.
 */
export class ContentFormError extends Error {
	readonly code: ContentFormErrorCode;
	readonly path: string | undefined;
	readonly lockOwner: Person | undefined;
	constructor(
		code: ContentFormErrorCode,
		message: string,
		details: { path?: string; lockOwner?: Person; cause?: unknown } = {}
	) {
		super(message, { cause: details.cause });
		this.name = 'ContentFormError';
		this.code = code;
		this.path = details.path;
		this.lockOwner = details.lockOwner;
	}
}

const CONTENT_FORM_OPTIONS = ['path', 'readonly', 'selectedFields'];

// The problem with the options, or null. A plain JS plugin gets no type check, so the shape is checked at run time.
function contentFormOptionsProblem(options: unknown): string | null {
	if (options === null || typeof options !== 'object') return 'options must be an object';
	const { path, readonly, selectedFields } = options as Record<string, unknown>;
	const unknownKeys = Object.keys(options).filter((key) => !CONTENT_FORM_OPTIONS.includes(key));
	if (unknownKeys.length)
		return `unknown option(s) ${unknownKeys.join(', ')}; allowed: ${CONTENT_FORM_OPTIONS.join(', ')}`;
	if (typeof path !== 'string' || !path.startsWith('/')) return '`path` must be a path starting with "/"';
	if (readonly !== undefined && typeof readonly !== 'boolean') return '`readonly` must be a boolean';
	const fieldList = Array.isArray(selectedFields) && selectedFields.every((field) => typeof field === 'string');
	if (selectedFields !== undefined && !fieldList) return '`selectedFields` must be an array of field ids';
	return null;
}

/** Fetches the item the form is for; a test passes its own. */
export type ContentFormItemFetcher = (site: string, path: string) => Promise<ContentItem>;

const fetchItem: ContentFormItemFetcher = (site, path) => firstValueFrom(fetchContentItem(site, path));

/**
 * What the content form's check hands to `open`: the site and the options it checked (a copy, so the caller can't change
 * what the form opens once the check is done), and why the form can't open there, if so.
 */
interface ContentFormCheck {
	site: string;
	options: OpenContentFormOptions;
	failure?: ContentFormError;
}

/**
 * Why the form can't open for `path` on `site`, or undefined when it can: an item that doesn't exist, one the user can't
 * read (or edit, unless `readonly`), one another user holds the lock of (unless `readonly`, which takes no lock), or a
 * request that failed. Returned rather than thrown, so the helper decides whether it still applies (see `check` below).
 */
async function contentFormFailure(
	fetch: ContentFormItemFetcher,
	site: string,
	{ path, readonly }: OpenContentFormOptions,
	username: string | undefined
): Promise<ContentFormError | undefined> {
	let item: ContentItem;
	try {
		item = await fetch(site, path);
	} catch (cause) {
		const status = (cause as { status?: number })?.status;
		if (status === 404) return new ContentFormError('not-found', `No item at ${path}`, { path, cause });
		if (status === 401 || status === 403) {
			return new ContentFormError('no-permission', `Not allowed to open ${path}`, { path, cause });
		}
		return new ContentFormError('request-failed', `Could not load ${path}`, { path, cause });
	}
	const actions = item.availableActionsMap;
	if (!actions?.view || (!readonly && !actions.edit)) {
		const verb = actions?.view ? 'edit' : 'read';
		return new ContentFormError('no-permission', `Not allowed to ${verb} ${path}`, { path });
	}
	const lockOwner = item.lockOwner;
	if (!readonly && lockOwner?.username && lockOwner.username !== username) {
		return new ContentFormError('locked', `${path} is locked by ${lockOwner.username}`, { path, lockOwner });
	}
}

/**
 * The content form helper, with the item fetch it checks against (Studio's by default; tests pass a stub). Its check
 * fetches the item first and rejects for what the form would otherwise open on only to show (see `contentFormFailure`).
 *
 * The check runs on the active site as it is when the check starts, because the forms engine always loads the active
 * site. The user may switch sites while the fetch is in flight, so what the check found, a failure included, only
 * applies if that site is still the active one when `open` runs. Otherwise the user navigated away, which is an outcome,
 * not a failure (D-61): the call resolves `undefined` without opening the form, whether the check found a problem or
 * not. Only the options are rejected before the fetch, since no site is involved.
 */
export function createContentFormHelper(
	fetch: ContentFormItemFetcher = fetchItem
): DialogHelper<OpenContentFormOptions, { saved: true; path: string }, ContentFormCheck | undefined> {
	return {
		async check(options, state) {
			const problem = contentFormOptionsProblem(options);
			if (problem)
				throw new ContentFormError('invalid-options', `openContentForm: ${problem}`, { path: options?.path });
			// Without Studio there is no form to open; `openDialog` resolves as dismissed, like every helper.
			if (!state) return undefined;
			const site = state.sites.active;
			// The plugin's options object is its own and may change while the item is fetched; the form must open the item
			// that was checked, with the `readonly` the edit and lock rules were applied for.
			const checkedOptions: OpenContentFormOptions = {
				path: options.path,
				readonly: options.readonly,
				selectedFields: options.selectedFields?.slice()
			};
			// Known gap, left as is at code freeze (no behaviour change): nothing is shown while this check runs, unlike
			// Studio's own `showContentForm`, which opens the dialog in its loading state, and a request that stalls never
			// settles, so the plugin's promise stays pending. The preset README (`openContentForm`) tells plugin authors to
			// show their own progress meanwhile.
			return {
				site,
				options: checkedOptions,
				failure: await contentFormFailure(fetch, site, checkedOptions, state.user?.username)
			};
		},
		// Throwing here rejects the promise (`openDialog` builds the actions inside the promise's executor).
		open: (props, session, state, checked) => {
			if (checked && checked.site !== state.sites.active) return [];
			if (checked?.failure) throw checked.failure;
			const form = checked?.options ?? props;
			return pushDialog({
				...showContentForm({
					path: form.path,
					readonly: form.readonly,
					selectedFields: form.selectedFields,
					authoringBase: state.env.authoringBase,
					site: state.sites.active,
					onSaveSuccess: (saved) => session.setResult({ saved: true, path: saved?.path ?? form.path })
				}).payload,
				id: session.id
			});
		}
	};
}

export const openContentFormHelper = createContentFormHelper();
// endregion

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

/**
 * File picker options (#9655, spec W5): the folder to browse and what may be picked. A subset of the dialog's props, so
 * the internal knobs (`numOfLoaderItems`, the search engine's `initialParameters`, `disableChangePreselected`) stay free
 * to change.
 */
export type OpenBrowseFilesDialogOptions = Pick<
	BrowseFilesDialogBaseProps,
	'path' | 'multiSelect' | 'contentTypes' | 'mimeTypes' | 'preselectedPaths' | 'allowUpload'
>;

/**
 * What the file picker resolves with: what `BrowseFilesDialog` hands its `onSuccess`, one item, or an array with
 * `multiSelect`.
 */
export type BrowseFilesDialogResult = MediaItem | MediaItem[];

/**
 * Opens Studio's own `BrowseFilesDialog` on the stack, as the forms engine's media controls do (`showBrowseFilesDialog`
 * in components/FormsEngine/lib/mediaDialogs.tsx). A plugin has to go through Studio's instance: a copy of the dialog
 * bundled into the plugin runs a second copy of `utils/ajax` that never got Studio's token or anti-forgery header
 * (`setJwt`, `setRequestForgeryToken`, set on Studio's copy at boot), so its searches fail with 401 (#9655).
 * `allowUpload` defaults to `false`, as with every Studio caller of this dialog (the dialog's own default is `true`).
 * Closing goes through the stack's own close (`DialogStackItemContainer`), as for the path selector.
 */
export const openBrowseFilesDialogHelper: DialogHelper<OpenBrowseFilesDialogOptions, BrowseFilesDialogResult> = {
	open: ({ allowUpload = false, ...props }, session) =>
		pushDialog({
			id: session.id,
			component: createComponentId('BrowseFilesDialog'),
			props: {
				...props,
				allowUpload,
				onSuccess(items: BrowseFilesDialogResult) {
					session.setResult(items);
					session.close();
				}
			}
		})
};
