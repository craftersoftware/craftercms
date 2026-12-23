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

import React, { MutableRefObject, PropsWithChildren, useEffect, useRef, useState } from 'react';
import {
	allowedContentTypesUpdate,
	changeCurrentUrl,
	clearSelectedZones,
	clearSelectForEdit,
	contentTypeDropTargetsResponse,
	contentTypesResponse,
	deleteItemOperation,
	deleteItemOperationComplete,
	deleteItemOperationFailed,
	duplicateItemOperation,
	duplicateItemOperationComplete,
	duplicateItemOperationFailed,
	errorPageCheckIn,
	fetchContentTypes,
	fetchGuestModel,
	fetchGuestModelComplete,
	fetchGuestModelsComplete,
	fetchPrimaryGuestModelComplete,
	guestCheckIn,
	guestCheckOut,
	guestModelUpdated,
	guestSiteLoad,
	hostCheckIn,
	hotKey,
	iceZoneSelected,
	initPreviewConfig,
	initRichTextEditorConfig,
	insertComponentOperation,
	InsertComponentOperationPayload,
	insertItemOperation,
	insertItemOperationComplete,
	insertItemOperationFailed,
	insertOperationComplete,
	insertOperationFailed,
	instanceDragBegun,
	instanceDragEnded,
	moveItemOperation,
	moveItemOperationComplete,
	moveItemOperationFailed,
	reloadRequest,
	cancelGuestUpload,
	guestUploadComplete,
	guestUploadFailed,
	guestUploadProgress,
	requestEdit,
	requestGuestUpload,
	requestWorkflowCancellationDialog,
	requestWorkflowCancellationDialogOnResult,
	selectForEdit,
	setContentTypeDropTargets,
	setItemBeingDragged,
	setPreviewEditMode,
	showEditDialog as showEditDialogAction,
	snackGuestMessage,
	sortItemOperation,
	sortItemOperationComplete,
	sortItemOperationFailed,
	toggleEditModePadding,
	trashed,
	updateFieldValueOperation,
	updateFieldValueOperationComplete,
	updateFieldValueOperationFailed,
	updateRteConfig
} from '../../state/actions/preview';
import {
	deleteItem,
	duplicateItem,
	fetchContentInstance,
	fetchContentInstanceDescriptor,
	fetchContentItem as fetchContentItemService,
	fetchContentItems,
	insertComponent,
	insertInstance,
	insertItem,
	moveItem,
	sortItem,
	updateField,
	writeInstance
} from '../../services/content';
import { uploadDataUrl } from '../../services/contentUpload';
import { catchError, filter, map, switchMap, take, takeUntil } from 'rxjs/operators';
import { BehaviorSubject, forkJoin, Observable, of, Subscription } from 'rxjs';
import { FormattedMessage, useIntl } from 'react-intl';
import { getGuestToHostBus, getHostToGuestBus, getHostToHostBus } from '../../utils/subjects';
import { useDispatch, useStore } from 'react-redux';
import { getPersonFullName, nnou } from '../../utils/object';
import { findParentModelId, getModelIdFromInheritedField, isEmbedded, isInheritedField } from '../../utils/model';
import RubbishBin from '../RubbishBin/RubbishBin';
import { useSnackbar } from 'notistack';
import {
	getStoredClipboard,
	getStoredEnabledKeyboardShortcutsState,
	getStoredEditModeChoice,
	getStoredEditModePadding,
	getStoredHighlightModeChoice,
	getStoredOutdatedXBValidationDate,
	removeStoredClipboard,
	setStoredOutdatedXBValidationDate
} from '../../utils/state';
import {
	fetchContentItem,
	reloadContentItem,
	restoreClipboard,
	unlockItem,
	updateItemsByPath
} from '../../state/actions/content';
import EditFormPanel from '../EditFormPanel/EditFormPanel';
import {
	createModelHierarchyDescriptorMap,
	getInheritanceParentIdsForField,
	getNumOfMenuOptionsForItem,
	isItemLockedForMe,
	normalizeModel,
	normalizeModelsLookup,
	parseContentXML
} from '../../utils/content';
import ContentInstance from '../../models/ContentInstance';
import IconButton from '@mui/material/IconButton';
import { useSelection } from '../../hooks/useSelection';
import { usePreviewState } from '../../hooks/usePreviewState';
import { useContentTypes } from '../../hooks/useContentTypes';
import { useActiveUser } from '../../hooks/useActiveUser';
import { usePreviewNavigation } from '../../hooks/usePreviewNavigation';
import { useActiveSite } from '../../hooks/useActiveSite';
import { getFileNameFromPath, getPathFromPreviewURL, processPathMacros, withIndex } from '../../utils/path';
import {
	cancelRteDataSourcePicker,
	closeItemMegaMenu,
	imageEditCancelled,
	imageEdited,
	itemMegaMenuClosed,
	rteDataSourcePickerResult,
	rtePickerActionResult,
	showImageEditorDialog,
	showItemMegaMenu,
	showRteDataSourcePicker,
	showRtePickerActions,
	type ShowRteDataSourcePickerPayload,
	type ShowRtePickerActionsPayload
} from '../../state/actions/dialogs';
import { UNDEFINED } from '../../utils/constants';
import { useCurrentPreviewItem } from '../../hooks/useCurrentPreviewItem';
import { useSiteUIConfig } from '../../hooks/useSiteUIConfig';
import { useRTEConfig } from '../../hooks/useRTEConfig';
import { guestMessages } from '../../assets/guestMessages';
import { GlobalState, HighlightMode } from '../../models/GlobalState';
import { useEnhancedDialogState } from '../../hooks/useEnhancedDialogState';
import KeyboardShortcutsDialog from '../KeyboardShortcutsDialog';
import { previewKeyboardShortcuts } from '../../assets/keyboardShortcuts';
import {
	contentEvent,
	contentTypeCreated,
	contentTypeDeleted,
	contentTypeUpdated,
	lockContentEvent,
	pluginInstalled,
	pluginUninstalled,
	showSystemNotification
} from '../../state/actions/system';
import useSpreadState from '../../hooks/useSpreadState';
import useUpdateRefs from '../../hooks/useUpdateRefs';
import { useHotkeys } from 'react-hotkeys-hook';
import { batchActions, dispatchDOMEvent, editContentTypeTemplate } from '../../state/actions/misc';
import SocketEventBase from '../../models/SocketEvent';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { useTheme } from '@mui/material/styles';
import { createCustomDocumentEventListener } from '../../utils/dom';
import BrowseFilesDialog from '../BrowseFilesDialog';
import { ContentItem, MediaItem } from '../../models';
import DataSourcesActionsList, { DataSourcesActionsListProps } from '../DataSourcesActionsList/DataSourcesActionsList';
import { editControllerActionCreator, itemActionDispatcher } from '../../utils/itemActions';
import useEnv from '../../hooks/useEnv';
import { getOffsetLeft, getOffsetTop } from '@mui/material/Popover';
import { isSameDay } from '../../utils/datetime';
import compatibilityList from './compatibilityList';
import ContentType from '../../models/ContentType';
import { Dispatch } from 'redux';
import { ActionCreatorWithOptionalPayload } from '@reduxjs/toolkit';
import { ItemMegaMenuStateProps } from '../ItemMegaMenu';
import StandardAction from '../../models/StandardAction';
import { createComponentId, showContentForm } from '../../utils/system';
import { editDialogRequestFromGuest } from '../../utils/contentFormLaunch';
import { popDialog, pushDialog } from '../../state/actions/dialogStack';
import { nanoid } from 'nanoid';
import { ImageRestrictionSubtitle } from '../FormsEngine/lib/mediaDialogs';
import { getCurrentLocale } from '../../utils/i18n';
import Dialog from '@mui/material/Dialog';
import MenuList from '@mui/material/MenuList';
import DialogHeader from '../DialogHeader';
import DialogBody from '../DialogBody';
import GroupedDataSourceActionMenuItems from '../FormsEngine/components/GroupedDataSourceActionMenuItems';
import { getRteDataSourcePropertyNames, rteSelectionToUrl } from '../FormsEngine/lib/rteUtils';
import { getControlDataSourceBindings } from '../FormsEngine/dataSources/bindings';
import { createDataSourceServices } from '../FormsEngine/dataSources/services';
import { resolveFieldDataSources } from '../FormsEngine/dataSources/useFieldDataSources';
import { buildActionGroups, invokeActionChoice } from '../FormsEngine/dataSources/actionAdapters';
import type {
	DataSourceFieldContext,
	DataSourceSelection,
	ResolvedDataSourceAction
} from '../FormsEngine/dataSources/types';
import { getField } from '../../utils/contentType';
import { canParseGuestContent } from '../../utils/additionalFields';

const issueDescriptorRequest = (props: {
	site: string;
	path: string;
	contentTypes: Record<string, ContentType>;
	requestedSourceMapPaths: MutableRefObject<Record<string, boolean>>;
	flatten?: boolean;
	dispatch: Dispatch;
	completeActionCreator: ActionCreatorWithOptionalPayload<any>;
	permissions: string[];
}) => {
	const {
		site,
		path,
		contentTypes,
		requestedSourceMapPaths,
		flatten = true,
		dispatch,
		completeActionCreator,
		permissions
	} = props;
	const hostToGuest$ = getHostToGuestBus();
	const guestToHost$ = getGuestToHostBus();

	fetchContentInstanceDescriptor(site, path, { flatten }, contentTypes)
		.pipe(
			// If another check in comes while loading, this request should be cancelled.
			// This may happen if navigating rapidly from one page to another (guest-side).
			takeUntil(guestToHost$.pipe(filter(({ type }) => [guestCheckIn.type, guestCheckOut.type].includes(type)))),
			switchMap((modelResponse) => {
				let requests: Array<Observable<ContentInstance>> = [];
				const contentItemPaths = []; // Used to collect the paths to fetch the sandbox items corresponding to the Content Instances.
				const contentItemPathLookup = {};
				Object.values(modelResponse.modelLookup).forEach((model) => {
					if (model.craftercms.path) {
						contentItemPaths.push(model.craftercms.path);
						contentItemPathLookup[model.craftercms.path] = true;
						Object.values(model.craftercms.sourceMap).forEach((path) => {
							if (!contentItemPathLookup[path]) {
								contentItemPathLookup[path] = true;
								contentItemPaths.push(path);
							}
							if (!requestedSourceMapPaths.current[path]) {
								requestedSourceMapPaths.current[path] = true;
								requests.push(fetchContentInstance(site, path, contentTypes));
							}
						});
					}
				});
				Object.keys(modelResponse.unflattenedPaths).forEach((path) => {
					contentItemPaths.push(path);
					requests.push(fetchContentInstance(site, path, contentTypes));
				});
				return forkJoin({
					contentItems: fetchContentItems(site, contentItemPaths),
					modelResponse: requests.length
						? forkJoin(requests).pipe(
								map((response) => {
									response.forEach((contentInstance) => {
										if (contentInstance.craftercms.path in modelResponse.unflattenedPaths) {
											// Complete the object reference with the freshly-fetched instance and add it to the modelLookup.
											// This relies on object references inside the lookup objects being referenced by the unflattenedPaths.
											// i.e. unflattenedPaths is a shortcut to the objects withing the guts of the models on the modelLookup.
											modelResponse.modelLookup[contentInstance.craftercms.id] = Object.assign(
												modelResponse.unflattenedPaths[contentInstance.craftercms.path],
												contentInstance
											);
										} else {
											modelResponse.modelLookup[contentInstance.craftercms.id] = contentInstance;
										}
									});
									return modelResponse;
								})
							)
						: of(modelResponse)
				});
			})
		)
		.subscribe(({ contentItems, modelResponse }) => {
			const { model, modelLookup } = modelResponse;
			const normalizedModels = normalizeModelsLookup(modelLookup);
			const hierarchyMap = createModelHierarchyDescriptorMap(normalizedModels, contentTypes);
			const normalizedModel = normalizedModels[model.craftercms.id];
			const modelIdByPath = {};
			Object.values(modelLookup).forEach((model) => {
				if (
					// Embedded components don't have a path.
					model.craftercms.path &&
					// Items that weren't flattened and their path doesn't contain their id, would come with a `null` id.
					model.craftercms.id &&
					// Not-flattened items whose file name is their id, would have id/path filled up but the rest of props null.
					// Technically, just this line might be sufficient. Could evaluate remove the id check.
					model.craftercms.contentTypeId
				) {
					modelIdByPath[model.craftercms.path] = model.craftercms.id;
				}
			});

			dispatch(
				batchActions([
					completeActionCreator({
						model: normalizedModel,
						modelLookup: normalizedModels,
						modelIdByPath: modelIdByPath,
						hierarchyMap
					}),
					updateItemsByPath({ items: contentItems })
				])
			);
			hostToGuest$.next(
				fetchGuestModelComplete({
					path,
					model: normalizedModel,
					modelLookup: normalizedModels,
					hierarchyMap,
					modelIdByPath: modelIdByPath,
					contentItems,
					permissions
				})
			);
		});
};

const dataSourceActionsListInitialState = {
	show: false,
	rect: null,
	items: []
};

export function PreviewConcierge(props: PropsWithChildren<{}>) {
	const dispatch = useDispatch();
	const store = useStore<GlobalState>();
	const { id: siteId, uuid } = useActiveSite() ?? {};
	const user = useActiveUser();
	const username = user?.username;
	const { guest, editMode, highlightMode, editModePadding, icePanelWidth, toolsPanelWidth, hostSize, showToolsPanel } =
		usePreviewState();
	const item = useCurrentPreviewItem();
	const { currentUrlPath } = usePreviewNavigation();
	const contentTypes = useContentTypes();
	const guestParseReady$Ref = useRef<BehaviorSubject<boolean>>(undefined);
	const { authoringBase, guestBase, xsrfArgument } = useSelection((state) => state.env);
	const priorState = useRef({ site: siteId });
	const { enqueueSnackbar } = useSnackbar();
	const { formatMessage } = useIntl();
	const dialogs = useSelection((state) => state.dialogs);
	const stack = useSelection((state) => state.dialogStack);
	const keyboardShortcutsEnabled = useSelection((state) => state.preview.keyboardShortcutsEnabled);
	const models = guest?.models;
	const modelIdByPath = guest?.modelIdByPath;
	const hierarchyMap = guest?.hierarchyMap;
	const requestedSourceMapPaths = useRef({});
	// In-flight guest→host Uppy uploads keyed by request id; unsubscribed on cancel/checkout.
	const guestUploadSubscriptionsRef = useRef(new Map<string, Subscription>());
	const currentItemPath = guest?.path;
	const uiConfig = useSiteUIConfig();
	const { cdataEscapedFieldPatterns } = uiConfig;
	const rteConfig = useRTEConfig();
	const keyboardShortcutsDialogState = useEnhancedDialogState();
	const theme = useTheme();
	const browseFilesDialogState = useEnhancedDialogState();
	const [browseFilesDialogPath, setBrowseFilesDialogPath] = useState('/');
	const [browseFilesDialogMimeTypes, setBrowseFilesDialogMimeTypes] = useState([]);
	const [dataSourceActionsListState, setDataSourceActionsListState] = useSpreadState<DataSourcesActionsListProps>(
		dataSourceActionsListInitialState
	);
	const [rteDataSourcePicker, setRteDataSourcePicker] = useState<{
		requestId: string;
		actions: ResolvedDataSourceAction[];
		context: DataSourceFieldContext;
	}>(null);
	// Tracks the in-flight/open picker so overlapping requests can cancel the prior guest requestId
	// and ignore stale resolveFieldDataSources / invokeActionChoice completions.
	const rteDataSourcePickerRef = useRef(rteDataSourcePicker);
	const rtePickerActiveRequestIdRef = useRef<string | null>(null);
	const rtePickerGenerationRef = useRef(0);
	rteDataSourcePickerRef.current = rteDataSourcePicker;
	const toggleEditMode = (nextHighlightMode?: HighlightMode) => {
		dispatch(
			setPreviewEditMode({
				// If switching from highlight modes (all vs move), we just want to switch modes without turning off edit mode.
				editMode: nextHighlightMode !== highlightMode ? true : !editMode,
				highlightMode: nextHighlightMode
			})
		);
	};
	if (!guestParseReady$Ref.current) {
		guestParseReady$Ref.current = new BehaviorSubject(canParseGuestContent(contentTypes, uiConfig));
	}
	const env = useEnv();
	const upToDateRefs = useUpdateRefs({
		store,
		item,
		theme,
		guest,
		models,
		user,
		siteId,
		dispatch,
		guestBase,
		rteConfig,
		contentTypes,
		xsrfArgument,
		hierarchyMap,
		highlightMode,
		modelIdByPath,
		formatMessage,
		authoringBase,
		currentUrlPath,
		enqueueSnackbar,
		editModePadding,
		cdataEscapedFieldPatterns,
		toggleEditMode,
		keyboardShortcutsDialogState,
		setDataSourceActionsListState,
		showToolsPanel,
		toolsPanelWidth,
		browseFilesDialogState,
		openRteDataSourcePicker,
		cancelActiveRteDataSourcePicker,
		dialogs,
		stack,
		keyboardShortcutsEnabled,
		onShortCutKeypress(event: KeyboardEvent) {
			const openDialogs: boolean =
				Object.values(upToDateRefs.current.dialogs).some((dialog) => dialog.open) ||
				Boolean(upToDateRefs.current.stack.ids?.length);
			if (openDialogs || !upToDateRefs.current.keyboardShortcutsEnabled) return;

			const key = event.key;
			switch (key) {
				case 'e':
					upToDateRefs.current.toggleEditMode('all');
					break;
				case 'm':
					upToDateRefs.current.toggleEditMode('move');
					break;
				case 'p':
					upToDateRefs.current.dispatch(toggleEditModePadding());
					break;
				case '?':
					upToDateRefs.current.keyboardShortcutsDialogState.onOpen();
					break;
				case 'r':
					getHostToGuestBus().next(reloadRequest());
					getHostToHostBus().next(reloadRequest());
					break;
				case 'E':
					upToDateRefs.current.item &&
						dispatch(
							showContentForm({
								site: upToDateRefs.current.siteId,
								path: upToDateRefs.current.guest.path,
								readonly:
									!upToDateRefs.current.item.availableActionsMap.edit ||
									isItemLockedForMe(upToDateRefs.current.item, upToDateRefs.current.user.username),
								authoringBase: upToDateRefs.current.authoringBase
							})
						);
					break;
				case 'a':
					{
						if (store.getState().dialogs.itemMegaMenu.open) {
							dispatch(closeItemMegaMenu());
						} else if (upToDateRefs.current.item) {
							let top, left;
							let menuButton = document.querySelector('#previewAddressBarActionsMenuButton');
							if (menuButton) {
								let anchorRect = menuButton.getBoundingClientRect();
								top = anchorRect.top + getOffsetTop(anchorRect, 'top');
								left = anchorRect.left + getOffsetLeft(anchorRect, 'left');
							} else {
								top = 80;
								left = (upToDateRefs.current.showToolsPanel ? upToDateRefs.current.toolsPanelWidth : 0) + 20;
							}
							let path = upToDateRefs.current.item.path;
							if (path === '/site/website') {
								path = withIndex(path);
							}
							dispatch(
								showItemMegaMenu({
									path: path,
									anchorReference: 'anchorPosition',
									anchorPosition: { top, left },
									loaderItems: getNumOfMenuOptionsForItem(item)
								})
							);
						}
					}
					break;
			}
		},
		env,
		xbCompatConsoleWarningPrinted: false,
		guestParseReady$: guestParseReady$Ref.current!
	});

	const onRtePickerResult = (payload?: { path: string; name: string }) => {
		const hostToGuest$ = getHostToGuestBus();
		hostToGuest$.next({
			type: rtePickerActionResult.type,
			payload
		});
	};

	// region XB rich text editor data source picker
	// The in-context editor lives in the preview iframe, where data sources can't be resolved: their
	// actions carry React nodes and closures over Studio dialogs that only exist here. The guest asks
	// (showRteDataSourcePicker), the host resolves & presents, and replies with the selected url.

	// The guest holds the editor in "picking" state until it hears back, so every exit path must reply.
	function respondToRteDataSourcePicker(
		requestId: string,
		selection: DataSourceSelection | DataSourceSelection[] | null
	) {
		const url = rteSelectionToUrl(selection);
		getHostToGuestBus().next(
			rteDataSourcePickerResult(url ? { id: requestId, url, name: getFileNameFromPath(url) } : { id: requestId })
		);
	}

	function clearRteDataSourcePickerState() {
		rteDataSourcePickerRef.current = null;
		setRteDataSourcePicker(null);
	}

	/**
	 * Cancels the active/in-flight picker so the guest leaves "picking" state; bumps generation to drop stale work.
	 * When `requestId` is supplied, only that request is cancelled: a late cancellation for a request the host has
	 * already replaced must not take down its successor.
	 */
	function cancelActiveRteDataSourcePicker(requestId?: string) {
		const activeRequestId = rtePickerActiveRequestIdRef.current;
		if (requestId != null && requestId !== activeRequestId) {
			return;
		}
		rtePickerGenerationRef.current += 1;
		rtePickerActiveRequestIdRef.current = null;
		if (activeRequestId) {
			respondToRteDataSourcePicker(activeRequestId, null);
		}
		if (rteDataSourcePickerRef.current) {
			clearRteDataSourcePickerState();
		}
	}

	function closeRteDataSourcePicker() {
		cancelActiveRteDataSourcePicker();
	}

	async function openRteDataSourcePicker(request: ShowRteDataSourcePickerPayload) {
		// Overlapping open: cancel the prior request so the guest cannot remain stuck in picking.
		if (rtePickerActiveRequestIdRef.current != null) {
			cancelActiveRteDataSourcePicker();
		}
		const generation = ++rtePickerGenerationRef.current;
		rtePickerActiveRequestIdRef.current = request.id;

		const { siteId, contentTypes, dispatch, formatMessage } = upToDateRefs.current;
		const isStale = () => generation !== rtePickerGenerationRef.current;
		const dismiss = (error: unknown) => {
			if (isStale()) return;
			console.error('Unable to present the rich text editor data sources.', error);
			dispatch(showSystemNotification({ message: formatMessage(guestMessages.noDataSourcesSet) }));
			rtePickerActiveRequestIdRef.current = null;
			respondToRteDataSourcePicker(request.id, null);
		};
		try {
			const contentType = contentTypes?.[request.contentTypeId];
			const field = contentType ? getField(contentType, request.fieldId, contentTypes) : null;
			if (!field) {
				return dismiss(`Field "${request.fieldId}" was not found on "${request.contentTypeId}".`);
			}
			const { context, actions } = await resolveFieldDataSources({
				siteId,
				contentType,
				field,
				bindings: getControlDataSourceBindings(field.type),
				value: null,
				readonly: false,
				services: createDataSourceServices({
					dispatch,
					siteId,
					formsApi: {
						pushForm: (formProps) => {
							dispatch(
								pushDialog({
									component: createComponentId('FormsEngineDialog'),
									allowFullScreen: true,
									allowMinimize: true,
									props: {
										formProps,
										onClosed: formProps.onClose
									}
								})
							);
						}
					}
				}),
				expandPath: (path) =>
					processPathMacros({ path, objectId: request.objectId ?? '', fullParentPath: request.path }),
				contentTypes
			});
			if (isStale()) return;
			const propertyNames = getRteDataSourcePropertyNames(request.filetype);
			const candidates = actions.filter((action) => propertyNames.includes(action.binding.propertyName));
			if (!candidates.length) {
				return dismiss(`No data sources are configured for "${request.fieldId}" (${request.filetype}).`);
			}
			const grouped = buildActionGroups(candidates);
			// A single option needs no menu; go straight to the data source's own dialog.
			if (grouped.customActions.length === 0 && grouped.groups.length === 1 && grouped.groups[0].choices.length === 1) {
				invokeActionChoice(grouped.groups[0].choices[0], context).then(
					(selection) => {
						if (isStale()) return;
						rtePickerActiveRequestIdRef.current = null;
						respondToRteDataSourcePicker(request.id, selection);
					},
					(error) => dismiss(error)
				);
			} else {
				const picker = { requestId: request.id, actions: candidates, context };
				rteDataSourcePickerRef.current = picker;
				setRteDataSourcePicker(picker);
			}
		} catch (error) {
			dismiss(error);
		}
	}
	// endregion

	useEffect(() => {
		if (nnou(uiConfig.xml)) {
			const storedEditMode = getStoredEditModeChoice(username, uuid);
			const storedHighlightMode = getStoredHighlightModeChoice(username, uuid);
			const storedPaddingMode = getStoredEditModePadding(username);
			const storedEnabledKeyboardShortcuts = getStoredEnabledKeyboardShortcutsState(username);
			dispatch(
				initPreviewConfig({
					configXml: uiConfig.xml,
					storedEditMode,
					storedHighlightMode,
					storedPaddingMode,
					storedEnabledKeyboardShortcuts
				})
			);
		}
	}, [uiConfig.xml, username, uuid, dispatch]);

	// Legacy Guest pencil repaint - When the guest screen size changes, pencils need to be repainted.
	useEffect(() => {
		if (editMode) {
			let timeout = setTimeout(() => {
				getHostToGuestBus().next({ type: 'REPAINT_PENCILS' });
			}, 500);
			return () => {
				clearTimeout(timeout);
			};
		}
	}, [icePanelWidth, toolsPanelWidth, hostSize, editMode, showToolsPanel]);

	// Send editMode changes to guest
	useEffect(() => {
		// FYI. Path navigator refresh triggers this effect too due to item changing.
		if (item) {
			getHostToGuestBus().next(setPreviewEditMode({ editMode }));
		}
	}, [item, editMode]);

	// Fetch active item
	useEffect(() => {
		if (currentItemPath && siteId) {
			dispatch(fetchContentItem({ path: currentItemPath }));
		}
	}, [dispatch, currentItemPath, siteId]);

	// Update rte config
	useEffect(() => {
		if (rteConfig) {
			// @ts-ignore - TODO: type action accordingly
			getHostToGuestBus().next(updateRteConfig({ rteConfig }));
		}
	}, [rteConfig]);

	// Retrieve stored site clipboard, retrieve stored tools panel page.
	useEffect(() => {
		const localClipboard = getStoredClipboard(uuid, username);
		if (localClipboard) {
			const hours = (Date.now() - new Date(localClipboard.timestamp).getTime()) / 3.6e6;
			if (hours >= 24) {
				removeStoredClipboard(uuid, username);
			} else {
				dispatch(
					restoreClipboard({
						type: localClipboard.type,
						includeChildren: localClipboard.includeChildren,
						sourcePath: localClipboard.sourcePath
					})
				);
			}
		}
	}, [dispatch, uuid, username]);

	// Post content types
	useEffect(() => {
		contentTypes && getHostToGuestBus().next(contentTypesResponse({ contentTypes: Object.values(contentTypes) }));
	}, [contentTypes]);

	// Descriptor parsing waits until uiConfig has settled, then uses the content types projected from it.
	useEffect(() => {
		guestParseReady$Ref.current!.next(canParseGuestContent(contentTypes, uiConfig));
	}, [contentTypes, uiConfig]);

	// region guestToHost$ subscription
	useEffect(() => {
		const hostToGuest$ = getHostToGuestBus();
		const guestToHost$ = getGuestToHostBus();
		const hostToHost$ = getHostToHostBus();
		const updatedModifiedItem = (path: string) => {
			upToDateRefs.current.dispatch(
				reloadContentItem({
					path
				})
			);
		};
		const guestToHostSubscription = guestToHost$.subscribe((action) => {
			// region const { ... } = upToDateRefs.current
			const {
				siteId,
				models,
				dispatch,
				guestBase,
				contentTypes,
				hierarchyMap,
				authoringBase,
				formatMessage,
				modelIdByPath,
				enqueueSnackbar,
				user,
				env
			} = upToDateRefs.current;
			// endregion
			const { type, payload } = action;
			const permissions = user?.permissionsBySite[siteId];
			// Do not parse the guest until content types and uiConfig are both in. Replays the latest value,
			// so a check-in that arrived early parses once uiConfig (and the projected content types) land.
			const whenGuestParseReady = (run: (contentTypes: Record<string, ContentType>) => void) => {
				upToDateRefs.current.guestParseReady$.pipe(filter(Boolean), take(1)).subscribe(() => {
					run(upToDateRefs.current.contentTypes);
				});
			};
			switch (type) {
				case guestSiteLoad.type:
				case guestCheckIn.type:
					if (type === guestCheckIn.type) {
						const guestVersionStr = payload.version?.slice(0, 5);
						if (guestVersionStr && env?.version) {
							const stdVersionStr = env.version.slice(0, 5);
							if (
								// Only show once per tab session (full reload)
								!upToDateRefs.current.xbCompatConsoleWarningPrinted &&
								parseInt(stdVersionStr.replaceAll('.', '')) > parseInt(guestVersionStr.replaceAll('.', ''))
							) {
								upToDateRefs.current.xbCompatConsoleWarningPrinted = true;
								console.log(
									`%c(i) Please update your @craftercms/experience-builder package to \`${stdVersionStr}\`.\n` +
										`  - yarn add @craftercms/experience-builder@${stdVersionStr}\n` +
										`  - npm i @craftercms/experience-builder@${stdVersionStr}`,
									'color: #00f'
								);
							}
						}
						if (!compatibilityList.includes(guestVersionStr)) {
							const xbOutdatedValidationDate = getStoredOutdatedXBValidationDate(siteId, user.username);
							// If message has not been shown today or not shown at all
							if (!xbOutdatedValidationDate || !isSameDay(xbOutdatedValidationDate, new Date())) {
								enqueueSnackbar(formatMessage(guestMessages.outdatedExpBuilderVersion), { variant: 'warning' });
								setStoredOutdatedXBValidationDate(siteId, user.username, new Date());
							}
						}
					}
					break;
			}
			switch (type) {
				// region Legacy preview sites messages
				case guestSiteLoad.type: {
					const { url, location } = payload;
					const path = getPathFromPreviewURL(url);
					dispatch(guestCheckIn({ location, site: siteId, path }));
					whenGuestParseReady((contentTypes) => {
						issueDescriptorRequest({
							site: siteId,
							path,
							contentTypes,
							requestedSourceMapPaths,
							dispatch,
							completeActionCreator: fetchPrimaryGuestModelComplete,
							permissions
						});
					});
					break;
				}
				case 'ICE_ZONE_ON': {
					dispatch(
						showContentForm({
							path: payload.itemId,
							authoringBase,
							site: siteId,
							modelId: payload.embeddedItemId || UNDEFINED,
							isEmbedded: Boolean(payload.embeddedItemId)
						})
					);
					break;
				}
				case 'IS_REVIEWER': {
					getHostToGuestBus().next({ type: 'REPAINT_PENCILS' });
					break;
				}
				case 'CHECK_OUT_GUEST': {
					const path = getPathFromPreviewURL(payload.url);
					upToDateRefs.current.cancelActiveRteDataSourcePicker();
					dispatch(guestCheckOut({ path }));
					break;
				}
				// endregion
				case guestCheckIn.type: {
					// A fresh check-in means the guest reloaded (possibly without checking out, e.g. when the
					// iFrame url changes abruptly), so any picker request from the previous page is orphaned.
					upToDateRefs.current.cancelActiveRteDataSourcePicker();
					guestUploadSubscriptionsRef.current.forEach((subscription) => subscription.unsubscribe());
					guestUploadSubscriptionsRef.current.clear();
					getHostToGuestBus().next(
						hostCheckIn({
							editMode: false,
							username: upToDateRefs.current.user.username,
							highlightMode: upToDateRefs.current.highlightMode,
							authoringBase: upToDateRefs.current.authoringBase,
							site: upToDateRefs.current.siteId,
							editModePadding: upToDateRefs.current.editModePadding,
							rteConfig: upToDateRefs.current.rteConfig ?? {},
							locale: getCurrentLocale(upToDateRefs.current.user.username)
						})
					);
					dispatch(guestCheckIn(payload));

					if (payload.__CRAFTERCMS_GUEST_LANDING__) {
						nnou(siteId) && dispatch(changeCurrentUrl('/'));
					} else {
						const path = payload.path;

						whenGuestParseReady((contentTypes) => {
							hostToGuest$.next(contentTypesResponse({ contentTypes: Object.values(contentTypes) }));
							issueDescriptorRequest({
								site: siteId,
								path,
								contentTypes,
								requestedSourceMapPaths,
								dispatch,
								completeActionCreator: fetchPrimaryGuestModelComplete,
								permissions
							});
						});
					}
					break;
				}
				case fetchGuestModel.type: {
					if (payload.path?.startsWith('/')) {
						whenGuestParseReady((contentTypes) => {
							issueDescriptorRequest({
								site: siteId,
								path: payload.path,
								contentTypes,
								requestedSourceMapPaths,
								dispatch,
								completeActionCreator: fetchGuestModelsComplete,
								permissions
							});
						});
					} else {
						return console.warn(`Ignoring FETCH_GUEST_MODEL request since "${payload.path}" is not a valid path.`);
					}
					break;
				}
				case guestCheckOut.type: {
					requestedSourceMapPaths.current = {};
					// The editor that requested the picker is gone with the page; nobody is left to reply to.
					upToDateRefs.current.cancelActiveRteDataSourcePicker();
					guestUploadSubscriptionsRef.current.forEach((subscription) => subscription.unsubscribe());
					guestUploadSubscriptionsRef.current.clear();
					dispatch(action);
					break;
				}
				case sortItemOperation.type: {
					const { fieldId, currentIndex, targetIndex } = payload;
					let { modelId, parentModelId } = payload;
					const path = models[modelId ?? parentModelId].craftercms.path;
					if (isInheritedField(models[modelId], fieldId)) {
						modelId = getModelIdFromInheritedField(models[modelId], fieldId, upToDateRefs.current.modelIdByPath);
						parentModelId = findParentModelId(modelId, upToDateRefs.current.hierarchyMap, models);
					}

					sortItem(
						siteId,
						modelId,
						fieldId,
						currentIndex,
						targetIndex,
						models[parentModelId ? parentModelId : modelId].craftercms.path
					).subscribe({
						next({ updatedDocument }) {
							const updatedModels = {};
							parseContentXML(
								updatedDocument,
								parentModelId ? models[parentModelId].craftercms.path : models[modelId].craftercms.path,
								contentTypes,
								updatedModels
							);
							dispatch(guestModelUpdated({ model: normalizeModel(updatedModels[modelId]) }));

							issueDescriptorRequest({
								site: siteId,
								path: path ?? models[parentModelId].craftercms.path,
								contentTypes,
								requestedSourceMapPaths,
								dispatch,
								completeActionCreator: fetchGuestModelsComplete,
								permissions
							});
							hostToHost$.next(sortItemOperationComplete(payload));
							updatedModifiedItem(path);
							enqueueSnackbar(formatMessage(guestMessages.sortOperationComplete));
						},
						error(error) {
							console.error(`${type} failed`, error);
							hostToHost$.next(sortItemOperationFailed());
							// If write operation fails the items remains locked, so we need to dispatch unlockItem
							dispatch(unlockItem({ path }));
							enqueueSnackbar(formatMessage(guestMessages.sortOperationFailed), { variant: 'error' });
						}
					});
					break;
				}
				case insertComponentOperation.type: {
					const {
						fieldId,
						targetIndex,
						instance,
						shared = false,
						create = false
					} = payload as InsertComponentOperationPayload;
					let { modelId, parentModelId } = payload;
					const model = models[parentModelId ?? modelId];
					const path = models[modelId ?? parentModelId].craftercms.path;
					const instanceContentType = contentTypes[instance.craftercms.contentTypeId];
					const parentContentType = contentTypes[model.craftercms.contentTypeId];

					if (isInheritedField(models[modelId], fieldId)) {
						modelId = getModelIdFromInheritedField(models[modelId], fieldId, modelIdByPath);
						parentModelId = findParentModelId(modelId, hierarchyMap, models);
					}

					const shouldSerializeFn = (instanceFieldId) =>
						upToDateRefs.current.cdataEscapedFieldPatterns.some((pattern) => Boolean(instanceFieldId.match(pattern)));

					// Cases:
					// - Shared new - shared: true, create: true -> insertComponent
					// - Shared existing - shared: true, create: false -> insertInstance
					// - Embedded new - shared: false, create: true -> insertComponent
					// * Embedded existing - shared: false, create: false -> insertInstance <- This case doesn't go through here, it goes by the move/sort operation.
					let serviceObservable = create
						? // region insertComponent
							insertComponent(
								siteId,
								models[parentModelId ? parentModelId : modelId].craftercms.path,
								modelId,
								fieldId,
								targetIndex,
								parentContentType,
								instance,
								instanceContentType,
								shared,
								shouldSerializeFn
							)
						: // endregion
							// region insertInstance
							insertInstance(
								siteId,
								models[parentModelId ? parentModelId : modelId].craftercms.path,
								modelId,
								fieldId,
								targetIndex,
								parentContentType,
								instance
							);
					// endregion

					// Writing the xml document for the component being inserted only applies to new & shared.
					if (shared && create) {
						let postWriteObs = serviceObservable;
						serviceObservable = writeInstance(siteId, instance, instanceContentType, shouldSerializeFn).pipe(
							switchMap(() => postWriteObs)
						);
					}

					serviceObservable.subscribe({
						next() {
							issueDescriptorRequest({
								site: siteId,
								path: path ?? models[parentModelId].craftercms.path,
								contentTypes,
								requestedSourceMapPaths,
								dispatch,
								completeActionCreator: fetchGuestModelsComplete,
								permissions
							});
							hostToGuest$.next(
								insertOperationComplete({
									...payload,
									currentFullUrl: `${guestBase}${upToDateRefs.current.currentUrlPath}`
								})
							);
							updatedModifiedItem(path);
							enqueueSnackbar(formatMessage(guestMessages.insertOperationComplete));
						},
						error(error) {
							console.error(`${type} failed`, error);
							hostToGuest$.next(insertOperationFailed());
							// If write operation fails the items remains locked, so we need to dispatch unlockItem
							dispatch(unlockItem({ path }));
							enqueueSnackbar(formatMessage(guestMessages.insertOperationFailed), { variant: 'error' });
						}
					});
					break;
				}
				case insertItemOperation.type: {
					const { modelId, parentModelId, fieldId, index, instance } = payload;
					const path = models[parentModelId ?? modelId].craftercms.path;
					insertItem(siteId, modelId, fieldId, index, instance, path, (instanceFieldId) =>
						upToDateRefs.current.cdataEscapedFieldPatterns.some((pattern) => Boolean(instanceFieldId.match(pattern)))
					).subscribe({
						next() {
							hostToGuest$.next(insertItemOperationComplete());
							enqueueSnackbar(formatMessage(guestMessages.insertItemOperationComplete));
						},
						error(error) {
							console.error(`${type} failed`, error);
							hostToGuest$.next(insertItemOperationFailed());
							// If write operation fails the items remains locked, so we need to dispatch unlockItem
							dispatch(unlockItem({ path }));
							enqueueSnackbar(formatMessage(guestMessages.insertItemOperationFailed), { variant: 'error' });
						}
					});
					break;
				}
				case duplicateItemOperation.type: {
					const { modelId, parentModelId, fieldId, index } = payload;
					const path = models[parentModelId ?? modelId].craftercms.path;
					duplicateItem(siteId, modelId, fieldId, index, path).subscribe({
						next({ newItem }) {
							issueDescriptorRequest({
								site: siteId,
								path: newItem.path,
								contentTypes,
								requestedSourceMapPaths,
								dispatch,
								completeActionCreator: fetchGuestModelsComplete,
								permissions
							});
							hostToGuest$.next(duplicateItemOperationComplete());
							enqueueSnackbar(formatMessage(guestMessages.duplicateItemOperationComplete));
						},
						error(error) {
							console.error(`${type} failed`, error);
							hostToGuest$.next(duplicateItemOperationFailed());
							// If write operation fails the items remains locked, so we need to dispatch unlockItem
							dispatch(unlockItem({ path }));
							enqueueSnackbar(formatMessage(guestMessages.duplicateItemOperationFailed), { variant: 'error' });
						}
					});
					break;
				}
				case moveItemOperation.type: {
					const { originalFieldId, originalIndex, targetFieldId, targetIndex } = payload;
					let { originalModelId, originalParentModelId, targetModelId, targetParentModelId } = payload;
					const originPath = models[originalParentModelId ? originalParentModelId : originalModelId].craftercms.path;
					const targetPath = models[targetParentModelId ? targetParentModelId : targetModelId].craftercms.path;

					if (isInheritedField(models[originalModelId], originalFieldId)) {
						originalModelId = getModelIdFromInheritedField(models[originalModelId], originalFieldId, modelIdByPath);
						originalParentModelId = findParentModelId(originalModelId, hierarchyMap, models);
					}

					if (isInheritedField(models[targetModelId], targetFieldId)) {
						targetModelId = getModelIdFromInheritedField(models[targetModelId], targetFieldId, modelIdByPath);
						targetParentModelId = findParentModelId(targetModelId, hierarchyMap, models);
					}

					moveItem(
						siteId,
						originalModelId,
						originalFieldId,
						originalIndex,
						targetModelId,
						targetFieldId,
						targetIndex,
						originPath,
						targetPath
					).subscribe({
						next() {
							hostToGuest$.next(moveItemOperationComplete());
							dispatch(
								batchActions([
									reloadContentItem({
										path: originPath
									}),
									reloadContentItem({
										path: targetPath
									})
								])
							);
							enqueueSnackbar(formatMessage(guestMessages.moveOperationComplete));
						},
						error(error) {
							console.error(`${type} failed`, error);
							hostToGuest$.next(moveItemOperationFailed());
							// If write operation fails the items remains locked, so we need to dispatch unlockItem
							dispatch(batchActions([unlockItem({ path: originPath }), unlockItem({ path: targetPath })]));
							enqueueSnackbar(formatMessage(guestMessages.moveOperationFailed), { variant: 'error' });
						}
					});
					break;
				}
				case deleteItemOperation.type: {
					const { fieldId, index } = payload;
					let { modelId, parentModelId } = payload;
					const path = models[modelId ?? parentModelId].craftercms.path;

					({ modelId, parentModelId } = getInheritanceParentIdsForField(
						fieldId,
						models,
						modelId,
						parentModelId,
						modelIdByPath,
						hierarchyMap
					));

					deleteItem(
						siteId,
						modelId,
						fieldId,
						index,
						models[parentModelId ? parentModelId : modelId].craftercms.path
					).subscribe({
						next: () => {
							issueDescriptorRequest({
								site: siteId,
								path: path ?? models[parentModelId].craftercms.path,
								contentTypes,
								requestedSourceMapPaths,
								dispatch,
								completeActionCreator: fetchGuestModelsComplete,
								permissions
							});

							hostToHost$.next(deleteItemOperationComplete(payload));
							updatedModifiedItem(path);
							enqueueSnackbar(formatMessage(guestMessages.deleteOperationComplete));
						},
						error: (error) => {
							console.error(`${type} failed`, error);
							hostToHost$.next(deleteItemOperationFailed());
							// If write operation fails the items remains locked, so we need to dispatch unlockItem
							dispatch(unlockItem({ path }));
							enqueueSnackbar(formatMessage(guestMessages.deleteOperationFailed), { variant: 'error' });
						}
					});
					break;
				}
				case updateFieldValueOperation.type: {
					const { fieldId, index, value } = payload;
					let { modelId, parentModelId } = payload;
					let path = models[parentModelId ? parentModelId : modelId].craftercms.path;

					if (isInheritedField(models[modelId], fieldId)) {
						modelId = getModelIdFromInheritedField(models[modelId], fieldId, modelIdByPath);
						path = models[modelId].craftercms.path;
					}

					updateField(
						siteId,
						modelId,
						fieldId,
						index,
						path,
						value,
						upToDateRefs.current.cdataEscapedFieldPatterns.some((pattern) => Boolean(fieldId.match(pattern)))
					)
						.pipe(switchMap(() => fetchContentItemService(siteId, path)))
						.subscribe({
							next(item) {
								hostToGuest$.next(updateFieldValueOperationComplete({ item }));
								updatedModifiedItem(path);
								enqueueSnackbar(formatMessage(guestMessages.updateOperationComplete));
							},
							error(error) {
								console.error(`${type} failed`, error);
								dispatch(unlockItem({ path }));
								hostToGuest$.next(updateFieldValueOperationFailed());
								enqueueSnackbar(formatMessage(guestMessages.updateOperationFailed), { variant: 'error' });
							}
						});
					break;
				}
				case iceZoneSelected.type: {
					dispatch(selectForEdit(payload));
					break;
				}
				case clearSelectedZones.type: {
					dispatch(clearSelectForEdit());
					break;
				}
				case instanceDragBegun.type:
				case instanceDragEnded.type: {
					dispatch(setItemBeingDragged(type === instanceDragBegun.type ? payload : null));
					break;
				}
				case contentTypeDropTargetsResponse.type: {
					dispatch(setContentTypeDropTargets(payload));
					break;
				}
				case snackGuestMessage.type: {
					enqueueSnackbar(
						payload.id in guestMessages
							? formatMessage(guestMessages[payload.id], payload.values ?? {})
							: (payload.message ?? payload.id),
						{
							variant: payload.level
								? payload.level === 'required'
									? 'error'
									: payload.level === 'suggestion'
										? 'warning'
										: 'info'
								: null
						}
					);
					break;
				}
				case hotKey.type: {
					upToDateRefs.current.onShortCutKeypress(payload);
					break;
				}
				case showEditDialogAction.type: {
					// The dialogs epic opens the form (utils/contentFormLaunch.ts editDialogRequestFromGuest; spec W13).
					dispatch(showEditDialogAction(editDialogRequestFromGuest(payload, upToDateRefs.current.guest.path)));
					break;
				}
				case updateRteConfig.type: {
					// @ts-ignore - TODO: type action accordingly
					getHostToGuestBus().next(updateRteConfig({ rteConfig: upToDateRefs.current.rteConfig ?? {} }));
					break;
				}
				case requestEdit.type: {
					let { store } = upToDateRefs.current;
					const { modelId, parentModelId, fields, typeOfEdit: type, index } = payload;
					const model = models[modelId] as ContentInstance;
					const embedded = isEmbedded(model);
					const resolvedParentModelId =
						parentModelId ??
						(embedded ? findParentModelId(modelId, upToDateRefs.current.guest.hierarchyMap, models) : null);
					const path = models[resolvedParentModelId ?? modelId].craftercms.path;
					let item = store.getState().content.itemsByPath[path];
					const contentType = contentTypes[model.craftercms.contentTypeId];
					if (type === 'content') {
						// Not quite sure if it ever happens that the item isn't already loaded.
						(item ? (of(item) as Observable<ContentItem>) : fetchContentItemService(siteId, path)).subscribe((item) => {
							itemActionDispatcher({
								item,
								site: siteId,
								option: 'edit',
								dispatch,
								authoringBase,
								formatMessage,
								extraPayload: {
									modelId: embedded ? modelId : undefined,
									selectedFields: fields,
									index,
									isEmbedded: embedded
								}
							});
						});
					} else if (type === 'template') {
						dispatch(editContentTypeTemplate({ contentTypeId: contentType.id }));
					} else {
						dispatch(editControllerActionCreator(contentType.type, contentType.id));
					}
					break;
				}
				case requestWorkflowCancellationDialog.type: {
					dispatch(
						pushDialog({
							component: createComponentId('ViewPackagesDialog'),
							props: {
								item: payload.item,
								onClosed: () => dispatch(requestWorkflowCancellationDialogOnResult({ type: 'close' })),
								onContinue: (cancelPackagesComment) =>
									dispatch(requestWorkflowCancellationDialogOnResult({ type: 'continue', cancelPackagesComment }))
							}
						})
					);
					break;
				}
				case requestGuestUpload.type: {
					const { id, site, file, path, xsrfArgumentName } = payload;
					if (site !== siteId) {
						hostToGuest$.next(
							guestUploadFailed({
								id,
								error: {
									message: formatMessage({ defaultMessage: 'Upload site does not match the active preview site' })
								}
							})
						);
						break;
					}
					try {
						const subscription = uploadDataUrl(siteId, file, path, xsrfArgumentName).subscribe({
							next: (uploadAction) => {
								if (uploadAction.type === 'progress') {
									hostToGuest$.next(
										guestUploadProgress({
											id,
											progress: uploadAction.payload.progress
										})
									);
								} else {
									guestUploadSubscriptionsRef.current.delete(id);
									hostToGuest$.next(guestUploadComplete({ id, response: uploadAction.payload }));
								}
							},
							error: (error) => {
								guestUploadSubscriptionsRef.current.delete(id);
								hostToGuest$.next(guestUploadFailed({ id, error }));
							}
						});
						guestUploadSubscriptionsRef.current.set(id, subscription);
					} catch (error) {
						hostToGuest$.next(guestUploadFailed({ id, error }));
					}
					break;
				}
				case cancelGuestUpload.type: {
					const { id } = payload;
					const subscription = guestUploadSubscriptionsRef.current.get(id);
					if (subscription) {
						subscription.unsubscribe();
						guestUploadSubscriptionsRef.current.delete(id);
					}
					break;
				}
				case showItemMegaMenu.type: {
					const extendedAction = action as StandardAction<Partial<ItemMegaMenuStateProps>>;
					const iframe: HTMLIFrameElement = document.querySelector('#crafterCMSPreviewIframe');
					const iframeRect = iframe.getBoundingClientRect();
					const id = 'xbItemMegaMenuClosed';
					extendedAction.payload.anchorPosition.top += iframeRect.top;
					extendedAction.payload.anchorPosition.left += iframeRect.left;
					extendedAction.payload.onClosed = batchActions([itemMegaMenuClosed(), dispatchDOMEvent({ id })]);
					createCustomDocumentEventListener(id, () => iframe.contentWindow.focus());
					dispatch(action);
					break;
				}
				case showImageEditorDialog.type: {
					const id = nanoid();
					const { path, restrictions, writeContent, fileName, recordId, uploadPath } = action.payload;
					dispatch(
						pushDialog({
							id,
							component: createComponentId('ImageEditorDialog'),
							props: {
								path,
								subtitle: restrictions ? <ImageRestrictionSubtitle restrictions={restrictions} /> : undefined,
								restrictions,
								writeContent,
								onCrop: (blob: Blob, newPath: string) => {
									dispatch(popDialog({ id }));
									hostToGuest$.next({
										type: imageEdited.type,
										payload: { blob, newPath, fileName, recordId, uploadPath }
									});
								},
								onClose: () => {
									dispatch(popDialog({ id }));
									hostToGuest$.next({
										type: imageEditCancelled.type,
										payload: { fileName, recordId, uploadPath }
									});
								}
							}
						})
					);
					break;
				}
				// region actions whitelisted
				case unlockItem.type:
				case errorPageCheckIn.type:
				case allowedContentTypesUpdate.type: {
					dispatch(action);
					break;
				}
				// endregion
				case showRteDataSourcePicker.type: {
					upToDateRefs.current.openRteDataSourcePicker(payload as ShowRteDataSourcePickerPayload);
					break;
				}
				case cancelRteDataSourcePicker.type: {
					upToDateRefs.current.cancelActiveRteDataSourcePicker(payload?.id);
					break;
				}
				case showRtePickerActions.type: {
					const typedPayload: ShowRtePickerActionsPayload = payload;
					const { setDataSourceActionsListState, showToolsPanel, toolsPanelWidth, browseFilesDialogState } =
						upToDateRefs.current;
					const onShowSingleFileUploadDialog = (path: string, type: 'image' | 'audio' | 'video') => {
						setDataSourceActionsListState(dataSourceActionsListInitialState);

						if (path) {
							const dialogId = nanoid();
							dispatch(
								pushDialog({
									id: dialogId,
									component: createComponentId('SingleFileUploadDialog'),
									props: {
										site: siteId,
										path,
										fileTypes: type === 'image' ? ['image/*'] : type === 'video' ? ['video/*'] : ['audio/*'],
										onClose: () => {
											onRtePickerResult();
											dispatch(popDialog({ id: dialogId }));
										},
										onUploadComplete: ({ successful: response }) => {
											const file = response[0];
											const filePath = `${file.meta.path}${file.meta.path.endsWith('/') ? '' : '/'}${file.meta.name}`;
											onRtePickerResult({ path: filePath, name: file.meta.name });
											dispatch(popDialog({ id: dialogId }));
										}
									}
								})
							);
						} else {
							dispatch(
								showSystemNotification({
									message: formatMessage(guestMessages.noPathSetInDataSource)
								})
							);
						}
					};

					const onShowBrowseFilesDialog = (path: string, type: 'image' | 'audio' | 'video' | 'file') => {
						const mimeTypes =
							type === 'image'
								? ['image/png', 'image/jpeg', 'image/gif', 'image/jpg']
								: type === 'video'
									? ['video/mp4']
									: type === 'audio'
										? ['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav']
										: null;
						setDataSourceActionsListState(dataSourceActionsListInitialState);

						if (path) {
							setBrowseFilesDialogPath(path);
							setBrowseFilesDialogMimeTypes(mimeTypes);
							browseFilesDialogState.onOpen();
						} else {
							dispatch(
								showSystemNotification({
									message: formatMessage(guestMessages.noPathSetInDataSource)
								})
							);
						}
					};

					const dataSourcesByType = {
						image: ['allowImageUpload', 'allowImagesFromRepo'],
						media: ['allowVideoUpload', 'allowVideosFromRepo', 'allowAudioUpload', 'allowAudioFromRepo'],
						file: ['allowFilesFromRepo']
					};

					// Tinymce handles both audio and video as 'media' types. This lookup is used to determine which type of media to handle.
					const mediaTypes = {
						allowAudioUpload: 'audio',
						allowAudioFromRepo: 'audio',
						allowVideoUpload: 'video',
						allowVideosFromRepo: 'video',
						allowFilesFromRepo: 'file'
					};

					// filter data sources to only the ones that match the type
					const dataSourcesKeys = Object.keys(typedPayload.datasources).filter((datasourceId) =>
						dataSourcesByType[typedPayload.type]?.includes(datasourceId)
					);

					// directly open corresponding dialog
					if (dataSourcesKeys.length === 1) {
						// determine if upload or browse
						const key = dataSourcesKeys[0];
						const processedPath = processPathMacros({
							path: typedPayload.datasources[key].value,
							objectId: typedPayload.model.craftercms.id,
							objectGroupId: typedPayload.model.objectGroupId
						});
						if (key === 'allowImageUpload' || key === 'allowVideoUpload' || key === 'allowAudioUpload') {
							onShowSingleFileUploadDialog(processedPath, mediaTypes[key] ?? typedPayload.type);
						} else {
							onShowBrowseFilesDialog(processedPath, mediaTypes[key] ?? typedPayload.type);
						}
					} else if (dataSourcesKeys.length > 1) {
						// create items for DataSourcesActionsList
						const dataSourcesItems = [];
						dataSourcesKeys.forEach((dataSourceKey) => {
							dataSourcesItems.push({
								label: formatMessage(guestMessages[dataSourceKey]),
								path: processPathMacros({
									path: typedPayload.datasources[dataSourceKey].value,
									objectId: typedPayload.model.objectId,
									objectGroupId: typedPayload.model.objectGroupId
								}),
								action:
									dataSourceKey === 'allowImageUpload' ||
									dataSourceKey === 'allowVideoUpload' ||
									dataSourceKey === 'allowAudioUpload'
										? onShowSingleFileUploadDialog
										: onShowBrowseFilesDialog,
								type: mediaTypes[dataSourceKey] ?? typedPayload.type
							});
						});

						const { left, top, height } = typedPayload.rect;
						setDataSourceActionsListState({
							show: true,
							items: dataSourcesItems,
							rect: {
								...typedPayload.rect,
								left: left + (showToolsPanel ? toolsPanelWidth : 0),
								top: top + height * 3 // To position correctly under the button
							}
						});
					} else if (dataSourcesKeys.length === 0) {
						dispatch(
							showSystemNotification({
								message: formatMessage(guestMessages.noDataSourcesSet)
							})
						);
					}
				}
			}
		});
		return () => {
			guestToHostSubscription.unsubscribe();
			guestUploadSubscriptionsRef.current.forEach((subscription) => subscription.unsubscribe());
			guestUploadSubscriptionsRef.current.clear();
		};
	}, [upToDateRefs]);

	// hostToHost$ subscription
	useEffect(() => {
		const hostToHost$ = getHostToHostBus();
		const hostToGuest$ = getHostToGuestBus();
		const hostToHostSubscription = hostToHost$.subscribe(({ type, payload }) => {
			const { guest, user, enqueueSnackbar, formatMessage } = upToDateRefs.current;
			switch (type) {
				case pluginUninstalled.type:
				case contentTypeCreated.type:
				case contentTypeUpdated.type:
				case contentTypeDeleted.type:
				case pluginInstalled.type: {
					dispatch(fetchContentTypes());
					break;
				}
				case contentEvent.type: {
					const { user: person, targetPath } = payload as SocketEventBase;
					const { theme, store, contentTypes } = upToDateRefs.current;
					// Notify for the active page itself, or any item it loaded as a model (shared components, level descriptors, pages it renders, e.g. in navigation).
					if (
						person.username !== user.username &&
						guest &&
						(guest.path === targetPath || guest.modelIdByPath[targetPath])
					) {
						const notify = (message: string) =>
							enqueueSnackbar(message, {
								action: (
									<IconButton
										size="small"
										onClick={() => hostToGuest$.next(reloadRequest())}
										aria-label={formatMessage({ id: 'shortcuts.reloadPreview', defaultMessage: 'Reload preview' })}
										sx={{ color: `common.${theme.palette.mode === 'light' ? 'white' : 'black'}` }}
									>
										<RefreshRounded />
									</IconButton>
								),
								autoHideDuration: 10000
							});
						if (guest.path === targetPath) {
							notify(
								formatMessage(guestMessages.currentContentChangedByAnotherUser, { name: getPersonFullName(person) })
							);
						} else {
							const { siteId } = upToDateRefs.current;
							const cachedItem = store.getState().content.itemsByPath[targetPath];
							const item$ = cachedItem?.label
								? of(cachedItem)
								: fetchContentItemService(siteId, targetPath).pipe(catchError(() => of(null)));
							hostToHostSubscription.add(
								item$.pipe(take(1)).subscribe((item) => {
									// The user may have switched site or navigated to another page while the item was loading.
									if (upToDateRefs.current.siteId !== siteId || upToDateRefs.current.guest?.path !== guest.path) return;
									notify(
										item?.label
											? formatMessage(guestMessages.contentWasChangedByAnotherUser, {
													name: getPersonFullName(person),
													label: item.label,
													contentType: contentTypes[item.contentTypeId]?.name ?? item.contentTypeId
												})
											: formatMessage(guestMessages.contentPathWasChangedByAnotherUser, {
													name: getPersonFullName(person)
												})
									);
								})
							);
						}
					}
					break;
				}
				case lockContentEvent.type: {
					const { user: person, targetPath, locked } = payload as SocketEventBase & { locked: boolean };
					if (locked && guest?.path === targetPath && person.username !== user.username) {
						enqueueSnackbar(
							formatMessage(guestMessages.contentWasLockedByAnotherUser, {
								name: getPersonFullName(person)
							})
						);
					}
					break;
				}
			}
		});
		return () => {
			hostToHostSubscription.unsubscribe();
		};
	}, [dispatch, upToDateRefs]);

	// Guest detection
	useEffect(() => {
		if (priorState.current.site !== siteId) {
			priorState.current.site = siteId;
			if (guest) {
				// Changing the site will force-reload the iFrame and the 'pagehide'
				// event won't trigger within; guest won't be submitting its own checkout
				// in such cases. Clear uploads here since guestCheckOut is dispatched to
				// Redux directly (not via the guest bus), so the bus handler won't run.
				upToDateRefs.current.cancelActiveRteDataSourcePicker();
				guestUploadSubscriptionsRef.current.forEach((subscription) => subscription.unsubscribe());
				guestUploadSubscriptionsRef.current.clear();
				dispatch(guestCheckOut({ path: guest.path }));
			}
		}
	}, [siteId, guest, dispatch, upToDateRefs]);

	// Initialize RTE config
	useEffect(() => {
		if (nnou(uiConfig.xml) && !rteConfig) {
			dispatch(initRichTextEditorConfig({ configXml: uiConfig.xml, siteId }));
		}
	}, [uiConfig.xml, siteId, rteConfig, dispatch]);

	// Host hotkeys
	useHotkeys(
		'a,r,e,m,p,shift+slash,shift+e',
		(e) => {
			upToDateRefs.current.onShortCutKeypress(e);
		},
		{ keyup: true, keydown: false }
	);

	// Guest hotkeys
	useHotkeys(
		'z',
		(e) => {
			getHostToGuestBus().next(
				hotKey({ key: e.key, type: e.type as 'keyup', shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey })
			);
		},
		{ keyup: true, keydown: true }
	);

	return (
		<>
			{props.children}
			<RubbishBin
				open={nnou(guest?.itemBeingDragged)}
				onTrash={() => getHostToGuestBus().next({ type: trashed.type, payload: guest.itemBeingDragged })}
			/>
			<EditFormPanel
				open={nnou(guest?.selected)}
				onDismiss={() => {
					dispatch(clearSelectForEdit());
					getHostToGuestBus().next(clearSelectedZones());
				}}
			/>
			<KeyboardShortcutsDialog
				open={keyboardShortcutsDialogState.open}
				onClose={keyboardShortcutsDialogState.onClose}
				isMinimized={keyboardShortcutsDialogState.isMinimized}
				hasPendingChanges={keyboardShortcutsDialogState.hasPendingChanges}
				shortcuts={previewKeyboardShortcuts}
				isSubmitting={keyboardShortcutsDialogState.isSubmitting}
			/>
			<BrowseFilesDialog
				open={browseFilesDialogState.open}
				path={browseFilesDialogPath}
				mimeTypes={browseFilesDialogMimeTypes}
				onSuccess={(response: MediaItem) => {
					browseFilesDialogState.onClose();
					onRtePickerResult({ path: response.path, name: response.name });
				}}
				onClose={() => {
					browseFilesDialogState.onClose();
					onRtePickerResult();
				}}
				hasPendingChanges={browseFilesDialogState.hasPendingChanges}
				isMinimized={browseFilesDialogState.isMinimized}
				isSubmitting={browseFilesDialogState.isSubmitting}
			/>
			<DataSourcesActionsList
				{...dataSourceActionsListState}
				onClose={() => setDataSourceActionsListState({ show: false })}
			/>
			<Dialog open={Boolean(rteDataSourcePicker)} onClose={closeRteDataSourcePicker} fullWidth maxWidth="xs">
				<DialogHeader
					title={<FormattedMessage defaultMessage="Choose how to add media" />}
					onCloseButtonClick={closeRteDataSourcePicker}
				/>
				<DialogBody>
					{rteDataSourcePicker && (
						<MenuList>
							<GroupedDataSourceActionMenuItems
								actions={rteDataSourcePicker.actions}
								context={rteDataSourcePicker.context}
								onResult={(selection) => {
									const requestId = rteDataSourcePicker.requestId;
									rtePickerGenerationRef.current += 1;
									rtePickerActiveRequestIdRef.current = null;
									clearRteDataSourcePickerState();
									respondToRteDataSourcePicker(requestId, selection);
								}}
								onError={(error) => {
									console.error('Unable to select rich-text media.', error);
									const requestId = rteDataSourcePicker.requestId;
									rtePickerGenerationRef.current += 1;
									rtePickerActiveRequestIdRef.current = null;
									clearRteDataSourcePickerState();
									respondToRteDataSourcePicker(requestId, null);
								}}
							/>
						</MenuList>
					)}
				</DialogBody>
			</Dialog>
		</>
	);
}

export default PreviewConcierge;
