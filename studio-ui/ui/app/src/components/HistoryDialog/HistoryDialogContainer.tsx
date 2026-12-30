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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useDispatch } from 'react-redux';
import { useActiveSiteId } from '../../hooks/useActiveSiteId';
import { useSpreadState } from '../../hooks/useSpreadState';
import { HistoryDialogContainerProps, Menu, menuInitialState, menuOptions } from './utils';
import { ItemHistoryEntry } from '../../models/Version';
import ContextMenu, { ContextMenuOption } from '../ContextMenu';
import { showErrorDialog } from '../../state/actions/dialogs';
import translations from './translations';
import { batchActions } from '../../state/actions/misc';
import { fetchContentTypes } from '../../state/actions/preview';
import {
	fetchContentByCommitId,
	fetchItemHistory as getContentHistory,
	revertTo as revertToService
} from '../../services/content';
import { fetchHistory as getConfigurationHistory } from '../../services/configuration';
import { getEditorMode, isImage, isPreviewable } from '../PathNavigator/utils';
import { revertContentComplete } from '../../state/actions/versions';
import { asDayMonthDateTime } from '../../utils/datetime';
import DialogBody from '../DialogBody/DialogBody';
import SingleItemSelector from '../SingleItemSelector';
import VersionList from '../VersionList';
import DialogFooter from '../DialogFooter/DialogFooter';
import { HistoryDialogPagination } from './HistoryDialogPagination';
import useSelection from '../../hooks/useSelection';
import useFetchContentItems from '../../hooks/useFetchContentItems';
import { ErrorBoundary } from '../ErrorBoundary';
import { LoadingState } from '../LoadingState';
import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import { contentEvent, itemReverted } from '../../state/actions/system';
import { getHostToHostBus } from '../../utils/subjects';
import { filter } from 'rxjs/operators';
import { isComparableAsset, isPdfDocument, isVideo } from '../../utils/content';
import { nanoid } from 'nanoid';
import { createComponentId, pushConfirmDialog } from '../../utils/system';
import { closeDialog, pushDialog } from '../../state/actions/dialogStack';
import { checkAndCancelAffectedPackages } from '../ViewPackagesDialog/utils';
import { useEnhancedDialogContext } from '../EnhancedDialog';
import { createLookupTable } from '../../utils/object';
import { ApiResponse, ContentItem } from '../../models';
import { Subscription } from 'rxjs';
import type { AjaxError } from 'rxjs/ajax';
import EmptyState from '../EmptyState';
import { extractErrorPayload } from '../../utils/ajax';

async function extractPreviewErrorPayload(error: AjaxError): Promise<ApiResponse> {
	const body = error?.response;
	const fallback = { code: error?.status, message: 'An unknown error has occurred.' };
	let text: string;
	try {
		if (Object.prototype.toString.call(body) === '[object Blob]') {
			text = await (body as Blob).text();
		} else if (body instanceof ArrayBuffer) {
			text = new TextDecoder().decode(body);
		} else {
			return extractErrorPayload(error);
		}
	} catch {
		return fallback;
	}
	if (!text.trim()) {
		return fallback;
	}
	try {
		const parsed = JSON.parse(text);
		const payload = parsed?.response ?? parsed;
		if (typeof payload === 'string' && payload.trim()) {
			return { code: error?.status, message: payload };
		}
		if (
			payload &&
			typeof payload === 'object' &&
			!Array.isArray(payload) &&
			typeof payload.message === 'string' &&
			payload.message.trim()
		) {
			return payload;
		}
		return fallback;
	} catch {
		return { code: error?.status, message: text };
	}
}

export function HistoryDialogContainer(props: HistoryDialogContainerProps) {
	const {
		item: initialItem,
		rootPath: initialRootPath = '/site/website',
		isConfig = false,
		environment,
		module,
		error: propError
	} = props;
	const { updateSubmittingOrHasPendingChanges } = useEnhancedDialogContext();
	const [selectedItem, setSelectedItem] = useState<ContentItem>(initialItem);
	const targetPath = selectedItem?.path ?? '';
	useFetchContentItems(targetPath ? [targetPath] : []);
	const liveItem = useSelection((state) => (targetPath ? state.content.itemsByPath[targetPath] : null));
	const item = liveItem ?? selectedItem;
	const path = item?.path ?? '';
	const [openSelector, setOpenSelector] = useState(false);
	const { formatMessage } = useIntl();
	const dispatch = useDispatch();
	const site = useActiveSiteId();
	const timeoutRef = useRef<ReturnType<typeof setTimeout>>(null);
	const fetchSubscriptionRef = useRef<Subscription>(null);
	const revertSubscriptionRef = useRef<Subscription>(null);
	const previewSubscriptionRef = useRef<Subscription>(null);

	const [allVersions, setAllVersions] = useState<ItemHistoryEntry[]>(null);
	const [isFetching, setIsFetching] = useState<boolean>(Boolean(initialItem?.path));
	const [fetchError, setFetchError] = useState<ApiResponse>(null);
	const [page, setPage] = useState<number>(0);
	const [limit, setLimit] = useState<number>(10);

	const byId = useMemo(() => (allVersions ? createLookupTable(allVersions, 'versionNumber') : null), [allVersions]);
	const count = allVersions?.length ?? 0;
	const current = allVersions?.length ? allVersions[0].versionNumber : null;
	const versions = useMemo(
		() => (allVersions ? allVersions.slice(page * limit, (page + 1) * limit) : null),
		[allVersions, page, limit]
	);

	const error = propError ?? fetchError;
	const isItemPreviewable = isPreviewable(item);
	// Item may be null for config items in config management.
	const isDiffSupported = ['page', 'component', 'taxonomy'].includes(item?.systemType) || isComparableAsset(item);
	const [compareMode, setCompareMode] = useState<boolean>(false);
	const [selectedCompareVersions, setSelectedCompareVersions] = useState<string[]>([]);
	// UPDATE_HISTORY_DIALOG replaces `item` on the same instance. Follow a new path here so the
	// previous item's versions, page, and compare selection are not shown under the new props.
	const [trackedItemPath, setTrackedItemPath] = useState(initialItem?.path);
	if (initialItem?.path !== trackedItemPath) {
		setTrackedItemPath(initialItem?.path);
		// If the selector already shows this path nothing refetches, so keep its versions.
		if (initialItem?.path !== selectedItem?.path) {
			setSelectedItem(initialItem);
			setAllVersions(null);
			setPage(0);
			setSelectedCompareVersions([]);
			setCompareMode(false);
			setIsFetching(Boolean(initialItem?.path));
			setFetchError(null);
		}
	}
	const [menu, setMenu] = useSpreadState<Menu>(menuInitialState);

	const loadVersions = useCallback(() => {
		// The mount effect calls this, so it must not set state synchronously. Callers that start a
		// new load set isFetching and clear the previous error; mount is covered by the initial state.
		if (!targetPath || !site) return;
		fetchSubscriptionRef.current?.unsubscribe();
		const service$ = isConfig
			? getConfigurationHistory(site, targetPath, environment, module)
			: getContentHistory(site, targetPath);
		fetchSubscriptionRef.current = service$.subscribe({
			next: (items) => {
				setAllVersions(items);
				setIsFetching(false);
				setFetchError(null);
			},
			error: (error) => {
				setFetchError(extractErrorPayload(error));
				setIsFetching(false);
			}
		});
	}, [site, targetPath, isConfig, environment, module]);

	useEffect(() => {
		loadVersions();
		return () => {
			fetchSubscriptionRef.current?.unsubscribe();
		};
	}, [loadVersions]);

	useEffect(() => {
		return () => {
			clearTimeout(timeoutRef.current);
			previewSubscriptionRef.current?.unsubscribe();
		};
	}, []);

	useEffect(() => {
		return () => {
			previewSubscriptionRef.current?.unsubscribe();
		};
	}, [site, targetPath, path]);

	const handleOpenMenu = useCallback(
		(anchorEl, version, isCurrent = false, initialCommit) => {
			const hasOptions = ['page', 'component', 'taxonomy', 'asset'].includes(item.systemType);
			const contextMenuOptions: { [prop in keyof typeof menuOptions]: ContextMenuOption } = {};
			Object.entries(menuOptions).forEach(([key, value]) => {
				contextMenuOptions[key] = {
					id: value.id,
					label: formatMessage(value.label, value.values),
					icon: value.id === 'compareToPrevious' ? { id: '@mui/icons-material/ArrowDownwardRounded' } : null
				};
			});
			const sections: ContextMenuOption[][] = [];
			if (isItemPreviewable) {
				sections.push([contextMenuOptions.view]);
			}
			if (count > 1) {
				if (hasOptions) {
					if (initialCommit) {
						sections.push([contextMenuOptions.compareTo, contextMenuOptions.compareToCurrent]);
					} else if (isCurrent) {
						sections.push([contextMenuOptions.compareTo, contextMenuOptions.compareToPrevious]);
					} else {
						sections.push([
							contextMenuOptions.compareTo,
							contextMenuOptions.compareToCurrent,
							contextMenuOptions.compareToPrevious
						]);
					}
				}
				if (!item.stateMap.locked && (item.availableActionsMap.revert || isConfig) && version.revertible) {
					sections.push([isCurrent ? contextMenuOptions.revertToPrevious : contextMenuOptions.revertToThisVersion]);
				}
			}
			setMenu({
				sections,
				anchorEl,
				activeItem: version
			});
		},
		[
			item?.systemType,
			item?.availableActionsMap.revert,
			count,
			setMenu,
			formatMessage,
			isConfig,
			item?.stateMap.locked,
			isItemPreviewable
		]
	);
	const hasMenuOptions = isItemPreviewable || count > 1;

	useEffect(() => {
		if (error) {
			dispatch(showErrorDialog({ error }));
		}
	}, [error, dispatch]);

	const openCompareVersionsDialog = (versionsToCompare: [ItemHistoryEntry, ItemHistoryEntry]) => {
		setCompareMode(false);
		setSelectedCompareVersions([]);
		dispatch(
			batchActions([
				fetchContentTypes(),
				pushDialog({
					component: createComponentId('CompareVersionsDialog'),
					props: {
						item,
						versions: versionsToCompare,
						disableItemSwitching: true
					}
				})
			])
		);
	};
	const handleViewItem = (version: ItemHistoryEntry) => {
		const versionPath = Boolean(version.path) && path !== version.path ? version.path : path;

		// If diff is supported, but the item is an asset, we don't show the ViewVersionDialog, instead we show the Preview dialog.
		if (isDiffSupported && item?.systemType !== 'asset') {
			dispatch(
				batchActions([
					fetchContentTypes(),
					pushDialog({
						component: createComponentId('ViewVersionDialog'),
						props: {
							version: { ...version, path: versionPath }
						}
					})
				])
			);
		} else if (isItemPreviewable) {
			if (!previewSubscriptionRef.current || previewSubscriptionRef.current.closed) {
				previewSubscriptionRef.current = new Subscription();
			}
			const previewSubscriptions = previewSubscriptionRef.current;
			const subscription = fetchContentByCommitId(site, versionPath, version.versionNumber).subscribe({
				next: (content) => {
					const image = isImage(item);
					const video = isVideo(item);
					const pdf = isPdfDocument(item.mimeType);
					const isBinary = image || video || pdf;
					dispatch(
						pushDialog({
							component: createComponentId('PreviewDialog'),
							allowMinimize: true,
							allowFullScreen: true,
							props: {
								type: image ? 'image' : video ? 'video' : pdf ? 'pdf' : 'editor',
								title: item.label,
								...(isBinary ? { url: content } : { content, mode: getEditorMode(item) }),
								path: item.path,
								showEdit: current === version.versionNumber,
								subtitle: `v.${version.versionNumber}`,
								...(video ? { mimeType: item.mimeType } : {})
							}
						})
					);
				},
				error: async (e) => {
					const previewError = await extractPreviewErrorPayload(e);
					if (!previewSubscriptions.closed) {
						dispatch(showErrorDialog({ error: previewError }));
					}
				}
			});
			previewSubscriptions.add(subscription);
		}
	};

	const compareBoth = (selected: string[]) => {
		const versionA = byId[selected[0]];
		const versionB = byId[selected[1]];
		const selectedADate = new Date(versionA.modifiedDate);
		const selectedBDate = new Date(versionB.modifiedDate);
		// When comparing versions, we want to show what the new version did to the old. For that, we check for the most
		// recent version and add it first in the list of versions to compare.
		openCompareVersionsDialog(selectedADate > selectedBDate ? [versionA, versionB] : [versionB, versionA]);
	};

	const compareToPrevious = (versionNumber: string) => {
		const versionA = byId[versionNumber];
		const versionB = getPreviousBranch(versionA);
		if (!versionA || !versionB) return;
		openCompareVersionsDialog([versionA, versionB]);
	};

	const executeRevert = (versionNumber: string) => {
		setIsFetching(true);
		setFetchError(null);
		revertSubscriptionRef.current?.unsubscribe();
		revertSubscriptionRef.current = revertToService(site, path, versionNumber).subscribe({
			next: () => {
				dispatch(revertContentComplete({ path }));
			},
			error: (error) => {
				setFetchError(extractErrorPayload(error));
				setIsFetching(false);
			}
		});
	};

	const confirmAndRevert = (versionTitle: string, onRevert: () => void) => {
		const dialogId = nanoid();
		dispatch(
			pushConfirmDialog({
				id: dialogId,
				props: {
					title: formatMessage(translations.confirmRevertTitle),
					body: formatMessage(translations.confirmRevertBody, { versionTitle }),
					onCancel: () => dispatch(closeDialog({ id: dialogId })),
					onOk: () => {
						dispatch(closeDialog({ id: dialogId }));
						if (!item) {
							onRevert();
							return;
						}
						checkAndCancelAffectedPackages({
							siteId: site,
							item,
							dispatch,
							formatMessage,
							cancelPackagesComment: formatMessage(
								{ defaultMessage: 'Cancel packages to revert "{path}"' },
								{ path: item.path }
							),
							subtitle: (
								<FormattedMessage defaultMessage="The item is part of one or more publishing packages. Reverting it will cancel the packages." />
							),
							onContinue: onRevert
						});
					}
				}
			})
		);
	};

	const getPreviousBranch = (currentBranch: ItemHistoryEntry) => {
		if (!allVersions) return null;
		const currentIndex = allVersions.findIndex((branch) => branch.versionNumber === currentBranch.versionNumber);
		return allVersions[currentIndex + 1] ?? null;
	};

	const revertToPrevious = (activeItem: ItemHistoryEntry) => {
		const previousBranch = getPreviousBranch(activeItem);
		if (!previousBranch) return;
		confirmAndRevert(asDayMonthDateTime(previousBranch.modifiedDate), () =>
			executeRevert(previousBranch.versionNumber)
		);
	};

	const revertTo = (activeItem: ItemHistoryEntry) => {
		confirmAndRevert(asDayMonthDateTime(activeItem.modifiedDate), () => executeRevert(activeItem.versionNumber));
	};

	const handleContextMenuClose = () => {
		setMenu({
			anchorEl: null,
			activeItem: null
		});
	};

	const handleContextMenuItemClicked = (option: string) => {
		const activeItem = menu.activeItem;
		setMenu(menuInitialState);
		switch (option) {
			case 'view': {
				handleViewItem(activeItem);
				break;
			}
			case 'compareTo': {
				setCompareMode(true);
				onVersionSelected(activeItem);
				break;
			}
			case 'compareToCurrent': {
				compareBoth([current, activeItem.versionNumber]);
				break;
			}
			case 'compareToPrevious': {
				compareToPrevious(activeItem.versionNumber);
				break;
			}
			case 'revertToPrevious': {
				revertToPrevious(activeItem);
				break;
			}
			case 'revertToThisVersion': {
				revertTo(activeItem);
				break;
			}
			default:
				break;
		}
	};

	// A user clicking too eagerly to jump to a much later page may end up clicking
	// the backdrop by mistake when the number of versions goes from pushing the height
	// of the dialog away from its minimum and then on the next page back to the minimum.
	// The timeout gives the user a chance to catch up with the change in the position of
	// the pagination button and/or realise he's reached the last page without closing the
	// dialog unintentionally.
	const temporaryBackdropClickDisable = () => {
		clearTimeout(timeoutRef.current);
		updateSubmittingOrHasPendingChanges({ isSubmitting: true });
		timeoutRef.current = setTimeout(() => updateSubmittingOrHasPendingChanges({ isSubmitting: false }), 700);
	};

	const onPageChanged = (nextPage: number) => {
		temporaryBackdropClickDisable();
		setPage(nextPage);
	};

	const onRowsPerPageChange = (nextLimit: number) => {
		temporaryBackdropClickDisable();
		setLimit(nextLimit);
		setPage(0);
	};

	const onVersionSelected = (version: ItemHistoryEntry) => {
		const newSelectedVersions = selectedCompareVersions.includes(version.versionNumber)
			? selectedCompareVersions.filter((v) => v !== version.versionNumber)
			: [...selectedCompareVersions, version.versionNumber];

		if (newSelectedVersions.length === 2) {
			compareBoth(newSelectedVersions);
		} else {
			setSelectedCompareVersions(newSelectedVersions);
		}
	};

	// region Item Updates Propagation
	useEffect(() => {
		if (!path) return;
		const hostToHost$ = getHostToHostBus();
		const subscription = hostToHost$
			.pipe(
				filter(
					(e) =>
						(e.type === contentEvent.type && e.payload.targetPath === path) ||
						(e.type === itemReverted.type && e.payload.target === path)
				)
			)
			.subscribe(() => {
				setIsFetching(true);
				setFetchError(null);
				loadVersions();
			});
		return () => {
			subscription.unsubscribe();
		};
	}, [loadVersions, path]);
	// endregion

	return (
		<>
			<DialogBody sx={{ overflow: 'auto', minHeight: '50vh' }} minHeight>
				<Box sx={{ mb: 2, display: 'flex', alignItems: 'center' }}>
					<SingleItemSelector
						label={<FormattedMessage id="words.item" defaultMessage="Item" />}
						open={openSelector}
						disabled={isConfig}
						onClose={() => setOpenSelector(false)}
						onDropdownClick={() => setOpenSelector(!openSelector)}
						rootPath={initialRootPath}
						selectedItem={item}
						onItemClicked={(nextItem) => {
							setOpenSelector(false);
							// If the selected item has changed, we need to reset the versions list.
							if (nextItem?.path !== selectedItem?.path) {
								setAllVersions(null);
								setIsFetching(Boolean(nextItem?.path));
								setFetchError(null);
							}
							setSelectedItem(nextItem);
							setPage(0);
							setSelectedCompareVersions([]);
							setCompareMode(false);
						}}
					/>
					{isDiffSupported && count > 1 && (
						<FormControlLabel
							control={<Switch color="primary" checked={compareMode} />}
							label={<FormattedMessage defaultMessage="Compare" />}
							labelPlacement="start"
							disabled={versions?.length <= 1}
							onChange={(e) => {
								setCompareMode((e.currentTarget as HTMLInputElement).checked);
							}}
						/>
					)}
				</Box>
				<ErrorBoundary>
					{isFetching ? (
						<LoadingState />
					) : !targetPath ? (
						<EmptyState title={<FormattedMessage defaultMessage="Select an item to view its history." />} />
					) : (
						versions && (
							<VersionList
								versions={versions}
								onOpenMenu={hasMenuOptions && !compareMode ? handleOpenMenu : null}
								onItemClick={compareMode ? (version) => onVersionSelected(version) : handleViewItem}
								selected={selectedCompareVersions}
								current={current}
								isSelectMode={compareMode}
							/>
						)
					)}
				</ErrorBoundary>
			</DialogBody>
			<DialogFooter sx={{ p: 0 }}>
				{count > 0 && (
					<HistoryDialogPagination
						count={count}
						page={page}
						rowsPerPage={limit}
						onPageChanged={onPageChanged}
						onRowsPerPageChange={onRowsPerPageChange}
					/>
				)}
			</DialogFooter>
			{Boolean(menu.anchorEl) && (
				<ContextMenu
					open
					anchorEl={menu.anchorEl}
					onClose={handleContextMenuClose}
					options={menu.sections}
					onMenuItemClicked={handleContextMenuItemClicked}
				/>
			)}
		</>
	);
}
