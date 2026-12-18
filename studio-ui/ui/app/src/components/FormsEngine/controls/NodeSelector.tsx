/*
 * Copyright (C) 2007-2024 Crafter Software Corporation. All Rights Reserved.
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

import {
	type StableFormContextProps,
	useItemMetaContext,
	useStableFormContext,
	useStableGlobalApiContext,
	useStableGlobalContext
} from '../lib/formsEngineContext';
import { useStore as useJotaiStore } from 'jotai';
import { useFormItem } from '../lib/formItem';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import AddRounded from '@mui/icons-material/AddRounded';
import HelpOutline from '@mui/icons-material/HelpOutlined';
import SearchRounded from '@mui/icons-material/SearchRounded';
import MoreVertRounded from '@mui/icons-material/MoreVertRounded';
import { FormsEngineField } from '../components/FormsEngineField';
import { ControlProps, type JotaiStore } from '../types';
import type { ContentItem, MediaItem, Primitive } from '../../../models';
import List from '@mui/material/List';
import ListItemText from '@mui/material/ListItemText';
import { FormattedMessage, useIntl } from 'react-intl';
import Tooltip from '@mui/material/Tooltip';
import Divider from '@mui/material/Divider';
import useContentTypes from '../../../hooks/useContentTypes';
import React, {
	lazy,
	MouseEvent as ReactMouseEvent,
	ReactNode,
	RefObject,
	Suspense,
	SyntheticEvent,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState
} from 'react';
import Menu from '@mui/material/Menu';
import MenuItem, { menuItemClasses } from '@mui/material/MenuItem';
import LookupTable from '../../../models/LookupTable';
import AllowedContentTypesData from '../../../models/AllowedContentTypesData';
import { asArray } from '../../../utils/array';
import ListItemIcon, { listItemIconClasses } from '@mui/material/ListItemIcon';
import TravelExploreOutlined from '@mui/icons-material/TravelExploreOutlined';
import { svgIconClasses } from '@mui/material/SvgIcon';
import FormControl from '@mui/material/FormControl';
import FormLabel from '@mui/material/FormLabel';
import RadioGroup from '@mui/material/RadioGroup';
import FormControlLabel from '@mui/material/FormControlLabel';
import Radio from '@mui/material/Radio';
import Grid from '@mui/material/Grid';
import ContentType from '../../../models/ContentType';
import { fetchAllowedTypes } from '../../../services/contentTypes';
import useActiveSiteId from '../../../hooks/useActiveSiteId';
import { forkJoin, type Subscription } from 'rxjs';
import Dialog from '@mui/material/Dialog';
import { DialogHeader } from '../../DialogHeader';
import { DialogFooter } from '../../DialogFooter';
import PrimaryButton from '../../PrimaryButton';
import SecondaryButton from '../../SecondaryButton';
import { DialogBody } from '../../DialogBody';
import Typography from '@mui/material/Typography';
import { useDispatch } from 'react-redux';
import { nanoid } from 'nanoid';
import useUpdateRefs from '../../../hooks/useUpdateRefs';
import useFetchContentItems from '../../../hooks/useFetchContentItems';
import useItemsByPaths from '../../../hooks/useItemsByPaths';
import ItemDisplay from '../../ItemDisplay';
import useActiveUser from '../../../hooks/useActiveUser';
import { getFileExtension, processPathMacros } from '../../../utils/path';
import { ensureSingleSlash, isEmpty } from '../../../utils/string';
import { popDialog, pushDialog } from '../../../state/actions/dialogStack';
import FieldBox from '../components/FieldBox';
import {
	destinationIndex,
	isTouchDevice,
	KeyDownEvent,
	sortableListActionProcessor,
	sortableListKeyDownHandler,
	useOccurrenceKeys,
	useReorderFocus,
	useRestoreFocusWhenEmpty
} from '../lib/sortableListUtil';
import ArrowUpwardRounded from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRounded from '@mui/icons-material/ArrowDownwardRounded';
import { ReorderMoveButton } from '../components/ReorderMoveButton';
import { ReorderAnnouncement } from '../components/ReorderAnnouncement';
import type { TItem } from '../components/SortableList';
import SortableListSkeleton from '../components/SortableListSkeleton';
import { EmptyState } from '../../EmptyState';
import { xmlDataSourceAttribute, XmlKeys } from '../lib/formConsts';
import { withDataSourceId } from '../lib/withDataSourceId';
import { showBrowseFilesDialog, showSearchDialog } from '../lib/mediaDialogs';
import { Dispatch as ReduxDispatch } from 'redux';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import type { FileUploadResult } from '../../SingleFileUpload';
import type { SingleFileUploadDialogProps } from '../../SingleFileUploadDialog';
import { showCodeEditorDialog } from '../../../state/actions/dialogs';
import { getEditorMode, isAudio, isEditableAsset, isPdfDocument, isVideo } from '../../../utils/content';
import { createComponentId, showContentForm } from '../../../utils/system';
import {
	getEditorMode as getItemEditorMode,
	isEditableViaFormEditor,
	isImage,
	isMediaContent
} from '../../PathNavigator/utils';
import useSelection from '../../../hooks/useSelection';
import { getFormContextPath, getValidationValue, isFieldReadOnly, showAlert } from '../lib/formUtils';
import {
	documentFormStack,
	embeddedItemContentTypeId,
	enumerateNodeSelectorMoveTargets,
	repeatFormBlocksMove,
	type NodeSelectorMoveTarget
} from '../lib/nodeSelectorMoveTargets';
import { applyNodeSelectorMove, readValuesWithOpenForms, undoNodeSelectorMove } from '../lib/applyNodeSelectorMove';
import { clearFieldUndo, duringRollback, registerMoveUndo } from '../lib/fieldUndo';
import {
	isNodeSelectorMounted,
	nodeSelectorFocusRequestAtom,
	useNodeSelectorFocusRequest
} from '../lib/nodeSelectorFocusRequest';
import MoveToFieldDialog from '../components/MoveToFieldDialog';
import TypeList from '../../ContentTypeManagement/components/TypeList';
import { SearchBar } from '../../SearchBar';
import useDebouncedInput from '../../../hooks/useDebouncedInput';
import { filterTypesByKeywordsAndObjectType } from '../../../utils/contentType';
import { countLimitValue } from '../../../utils/countLimits';
import {
	buildActionGroups,
	consolidateItemActions,
	invokeActionChoice,
	invokeResolvedAction,
	type ConsolidatedItemPickerData
} from '../dataSources/actionAdapters';
import type { DataSourceActionChoice, DataSourceSelection, ResolvedDataSourceAction } from '../dataSources/types';
import Alert from '@mui/material/Alert';
import GroupedDataSourceActionMenuItems from '../components/GroupedDataSourceActionMenuItems';
import { MenuList } from '@mui/material';
import { useSnackbar } from 'notistack';
import { showSystemNotification } from '../../../state/actions/system';
import { fetchContentItemsComplete } from '../../../state/actions/content';
import { fetchContentItems } from '../../../services/content';
import useUnmount from '../../../hooks/useUnmount';
import ListItemValidity from '../components/ListItemValidity';
import { getCurrentIntl } from '../../../utils/i18n';

const SortableList = lazy(() => import('../components/SortableList'));
const TouchSortableList = lazy(() => import('../components/TouchSortableList'));

/** Shared so any NodeSelector can dismiss the Move snackbar (item often lands in another field). */
const MOVE_TO_FIELD_SNACKBAR_KEY = 'formsEngine.moveToField';
const moveSnackbarOwner: { current: object | null } = { current: null };

/**
 * A collapsed section keeps its fields mounted (the accordion only hides them), so a row there cannot take focus.
 * No section, or no expanded-state atom, counts as on screen.
 */
function isDestinationSectionCollapsed(
	store: JotaiStore,
	form: StableFormContextProps | undefined,
	fieldId: string
): boolean {
	const section = form?.itemMeta?.contentType?.sections?.find((entry) => entry.fields.includes(fieldId));
	const expanded = section ? form?.atoms?.expandedStateBySectionId?.[section.id] : undefined;
	return expanded != null && store.get(expanded) === false;
}

/**
 * Asks the destination row to take focus after a move. Only a selector mounted on the top form can take it: the forms
 * below it are covered, an embedded item's fields show only in that item's form, a field left off this form is not
 * mounted, and a field in a collapsed section is hidden. Returns whether it asked, so the caller can keep focus in
 * the source field when it did not.
 */
function requestMovedRowFocus(
	store: JotaiStore,
	formsStackData: StableFormContextProps[],
	destination: { modelId: string; fieldId: string; index: number },
	key: string
): boolean {
	const top = formsStackData[formsStackData.length - 1];
	const topModelId = top?.itemMeta?.id ?? top?.props?.update?.modelId;
	if (
		topModelId == null ||
		String(topModelId) !== destination.modelId ||
		!isNodeSelectorMounted(destination.modelId, destination.fieldId) ||
		isDestinationSectionCollapsed(store, top, destination.fieldId)
	) {
		return false;
	}
	store.set(nodeSelectorFocusRequestAtom, { ...destination, key, at: Date.now() });
	return true;
}

export type NodeSelectorProps = ControlProps<NodeSelectorItem[]>;

export interface NodeSelectorItem {
	key: string;
	value: string;
	/** The `datasource` attribute: the id of the data source the item was added with. */
	[xmlDataSourceAttribute]?: string;
	include?: string;
	disableFlattening?: boolean;
	component?: Record<string, Primitive>;
	// @see https://craftercms.com/docs/current/by-role/developer/common/content-modeling/content-modeling.html#form-control-variable-names
	// _smv: When using single multi-value mode (neither useSingleValueFilename nor useMVS is true).
	fileSize_smv?: number;
	fileType_smv?: string;
	// _mvs: when using multi-value support mode (useMVS is true).
	fileType_mvs?: string;
	// _s When using single value filename mode (useSingleValueFilename is true).
	fileType_s?: string;
	// _s when using single value filename mode or multi-value support mode (useMVS is true).
	fileSize_s?: number;
}

export type DataSourcePickerType = 'search' | 'browse' | 'create' | 'upload';

export type AllowedContentTypesDataWithDestinations = AllowedContentTypesData & { createPaths?: string[] };

export interface AllowedPathsData {
	path: string;
	title: string;
	actionChoice?: DataSourceActionChoice;
	allowedContentTypes?: string[];
	options?: {
		sortBy?: string;
		sortOrder?: 'asc' | 'desc';
	};
}

type ContentCreationStrategy = 'embedded' | 'shared';

interface CreateDataSourcePickerData {
	path: string;
	strategy: ContentCreationStrategy;
	contentTypeId: string;
	actionKey?: string;
}

const oppositeStrategy: Record<ContentCreationStrategy, ContentCreationStrategy> = {
	embedded: 'shared',
	shared: 'embedded'
};

function getInitialCreatePickerValue(
	types: string[],
	lookup: LookupTable<AllowedContentTypesDataWithDestinations>
): CreateDataSourcePickerData {
	return types.length
		? {
				path: lookup[types[0]].createPaths?.[0] ?? '',
				strategy: lookup[types[0]].embedded ? 'embedded' : 'shared',
				contentTypeId: types[0]
			}
		: null;
}

function NodeSelector(props: NodeSelectorProps) {
	const { field, value, setValue, readonly: formReadonly, autoFocus, dataSources, labelId } = props;
	const { formatMessage } = useIntl();

	// region field properties/validations
	const readonly: boolean = isFieldReadOnly(field, formReadonly);
	const disableFlattening: boolean = getValidationValue(field.validations, 'disableFlattening', false);
	const useSingleValueFilename: boolean = getValidationValue(field.validations, 'useSingleValueFilename', false);
	const useMVS: boolean = getValidationValue(field.validations, 'useMVS', false);
	const allowDuplicates: boolean = getValidationValue(field.validations, 'allowDuplicates', false);
	// endregion

	useFetchContentItems(value.flatMap((item) => item.include ?? []));
	const [sortMode, setSortMode] = useState(false);
	const useTouchSorting = useMemo(() => isTouchDevice(), []);
	const { rootRef, remember, announcement, announce } = useReorderFocus(value);
	// Held until the Move dialog finishes closing. That dialog keeps aria-hidden on the editor until its exit
	// transition reports done, and it drops the hide before React paints this update, so the sentence is spoken.
	const pendingMoveAnnouncementRef = useRef<string | null>(null);
	const handleMoveDialogExited = () => {
		const message = pendingMoveAnnouncementRef.current;
		pendingMoveAnnouncementRef.current = null;
		if (message) announce(message);
	};
	const clearMoveAnnouncement = () => {
		pendingMoveAnnouncementRef.current = null;
		// The confirmation is no longer true. Focus returns to the restored row, which is what gets read.
		announce('');
	};
	const { addButtonRef, fallbackRef, rememberEmpty, focusEmptyField } = useRestoreFocusWhenEmpty(value);
	const rowKeys = useOccurrenceKeys(value);
	const { closeSnackbar, enqueueSnackbar } = useSnackbar();
	const dismissMoveSnackbar = () => closeSnackbar(MOVE_TO_FIELD_SNACKBAR_KEY);
	// Add, remove, reorder, and edit replace the move on every field it was registered on.
	const endMoveUndo = () => {
		dismissMoveSnackbar();
		clearFieldUndo(stableForm, field.id);
	};
	const onSortChange = (next: TItem<NodeSelectorItem>[]) => {
		endMoveUndo();
		setValue(next.map((item) => item.data));
	};
	const handleCancelReorder = () => setSortMode(false);
	const onReorder = () => setSortMode(true);
	// Only the items this field shows. `value[].key` is looked up on view, and `include` drives the row state and display.
	const itemsByPath = useItemsByPaths(value.flatMap((item) => [item.key, item.include].filter(Boolean) as string[]));
	const getItemLabel = (item: NodeSelectorItem) =>
		(item.component ? item.value : itemsByPath[item.include]?.label || item.value) || item.include || String(item.key);
	const sortItems = useMemo(
		() => value.map((item, index) => ({ key: rowKeys[index], value: getItemLabel(item), data: item })),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- getItemLabel only reads itemsByPath.
		[value, rowKeys, itemsByPath]
	);
	const user = useActiveUser();
	const canEditItem = (item: NodeSelectorItem) => {
		const isEmbedded = Boolean(item.component);
		const isComponent = isItemComponent(item);
		const stored = itemsByPath[item.include];
		const userCanEditStored =
			stored?.availableActionsMap.edit && (stored.lockOwner == null || user.username === stored.lockOwner?.username);
		return (
			(isComponent && (isEmbedded || userCanEditStored)) ||
			(!isComponent && isEditableAsset(item.key) && userCanEditStored)
		);
	};
	const stableForm = useStableFormContext();
	const { formsStackData } = useStableGlobalContext();
	const store = useJotaiStore();
	const { id, pathInSite } = useItemMetaContext();
	useNodeSelectorFocusRequest({ modelId: id, fieldId: field.id, list: value, rootRef });
	// Create forms have no store item (`getItem()` is null). See getFormContextPath.
	const getContextItemPath = () =>
		getFormContextPath({
			item: stableForm.getItem(),
			updatePath: stableForm.props?.update?.path,
			pathInSite
		});
	const api = useStableGlobalApiContext();
	const hasContent = Boolean(value.length);
	const [addMenuOpen, setAddMenuOpen] = useState(false);
	const [pickerType, setPickerType] = useState<DataSourcePickerType>(null);
	const [pickerDialogOpen, setPickerDialogOpen] = useState(false);
	const [createPickerChoice, setCreatePickerChoice] = useState<CreateDataSourcePickerData>(null);
	const dispatch = useDispatch();
	const [addMenuAnchor, setAddMenuAnchor] = useState<HTMLButtonElement | null>(null);
	const [itemMenu, setItemMenu] = useState<{ anchor: HTMLElement; index: number } | null>(null);
	const itemMenuId = useId();
	const [moveDialogIndex, setMoveDialogIndex] = useState<number | null>(null);
	const [moveDialogTargets, setMoveDialogTargets] = useState<NodeSelectorMoveTarget[]>([]);
	const contentTypes = useContentTypes();
	const siteId = useActiveSiteId();
	const authoringBase = useSelection((state) => state.env.authoringBase);
	const dataSourceSummary = useMemo(() => consolidateItemActions(dataSources?.actions ?? []), [dataSources?.actions]);
	const viewItemSubscriptionRef = useRef<Subscription | null>(null);
	const customActions = useMemo(
		() => buildActionGroups(dataSources?.actions ?? []).customActions,
		[dataSources?.actions]
	);
	const createActions = useMemo(
		() =>
			(dataSources?.actions ?? []).filter((action) => action.kind === 'create' && !action.MenuItem && !action.Dialog),
		[dataSources?.actions]
	);
	const closeItemMenu = () => setItemMenu(null);
	const handleRemoveItem = (index: number) => {
		// A pending view lookup for the removed row must not open it afterwards.
		viewItemSubscriptionRef.current?.unsubscribe();
		const nextValue = value.concat();
		nextValue.splice(index, 1);
		if (nextValue.length > 0) {
			// The following row slides into this index, unless the removed row was last.
			remember(Math.min(index, value.length - 2), 'row');
		} else {
			rememberEmpty();
		}
		endMoveUndo();
		setValue(nextValue);
	};

	useUnmount(() => viewItemSubscriptionRef.current?.unsubscribe());

	const handleViewItem = (event: { stopPropagation(): void }, index: number) => {
		event.stopPropagation();
		// One lookup at a time: a second click while the first is pending must not open the item twice.
		viewItemSubscriptionRef.current?.unsubscribe();
		const itemKey = value[index].key as string;
		const item: ContentItem = itemsByPath[itemKey];

		if (item) {
			openItem(item);
			return;
		}

		const notifyUnableToLoad = () =>
			dispatch(
				showSystemNotification({
					message: formatMessage({ defaultMessage: 'Unable to load item: {itemKey}' }, { itemKey }),
					options: { variant: 'error' }
				})
			);

		viewItemSubscriptionRef.current = fetchContentItems(siteId, [itemKey]).subscribe({
			next(items) {
				const fetched = items.find((fetchedItem) => fetchedItem.path === itemKey);
				if (fetched) {
					dispatch(fetchContentItemsComplete({ items: [fetched] }));
					openItem(fetched);
				} else if (items.missingItems?.includes(itemKey)) {
					dispatch(
						showSystemNotification({
							message: formatMessage({ defaultMessage: 'Item not found: {itemKey}' }, { itemKey }),
							options: { variant: 'error' }
						})
					);
					console.error('Item not found:', itemKey);
				} else {
					notifyUnableToLoad();
					console.error('Item could not be resolved:', itemKey);
				}
			},
			error(error) {
				notifyUnableToLoad();
				console.error('Unable to load item:', itemKey, error);
			}
		});
	};
	const openItem = (item: ContentItem) => {
		if (isEditableViaFormEditor(item)) {
			// If the item is editable via form editor (page, component or taxonomy), open the form editor in read-only mode
			dispatch(showContentForm({ path: item.path, authoringBase, site: siteId, readonly: true }));
		} else {
			// Otherwise, open the preview dialog, it may be a preview of media (image, video, audio) or document (pdf) or code editor for other text-based files
			const dialogProps =
				isMediaContent(item.mimeType) || isPdfDocument(item.mimeType)
					? {
							type: isImage(item) ? 'image' : isVideo(item) ? 'video' : isAudio(item) ? 'audio' : 'pdf',
							title: item.label,
							url: item.path
						}
					: {
							type: 'editor',
							title: item.label,
							url: item.path,
							path: item.path,
							mode: getItemEditorMode(item)
						};

			dispatch(
				pushDialog({
					component: createComponentId('PreviewDialog'),
					allowMinimize: true,
					allowFullScreen: true,
					props: dialogProps
				})
			);
		}
	};
	const handleEditItem = (event: { stopPropagation(): void }, index: number, edit: boolean = false) => {
		event.stopPropagation();
		// Opening another item cancels a pending view lookup, so the earlier item can't open late on top.
		viewItemSubscriptionRef.current?.unsubscribe();
		const item: NodeSelectorItem = value[index];
		if (isItemComponent(item)) {
			const isEmbedded = Boolean(item.component);
			api.pushForm({
				readonly: !edit,
				update: {
					path: item.include ?? getContextItemPath(),
					// In the case of shared, item.component === undefined.
					// The form interprets as a shared when modelId and values are not supplied and fetches.
					modelId: isEmbedded ? (item.key as string | undefined) : undefined,
					values: item.component
				},
				onSave({ values, path }) {
					let key = isEmbedded
						? ((values[XmlKeys.fileName] || values.objectId) as string).replace(/\.xml$/, '')
						: item.include;

					if (!isEmbedded) {
						// Check if the path has changed (moved/renamed) and update key accordingly.
						const currentPath = item.key;
						if (path && currentPath !== path) {
							key = path;
						}
					}

					// Read the live field array: a move inside the open form can update this field and shift indices.
					const fieldAtom = stableForm.atoms?.valueByFieldId?.[field.id];
					const storedValue = fieldAtom ? store.get(fieldAtom) : null;
					const currentValue = Array.isArray(storedValue) ? (storedValue as NodeSelectorItem[]) : value;
					const currentIndex =
						currentValue[index]?.key === item.key ? index : currentValue.findIndex((entry) => entry.key === item.key);
					if (currentIndex === -1) return Promise.resolve({ close: true });

					const newItem: NodeSelectorItem = {
						// Keeps the item's other properties (e.g. `datasource`) from the live item.
						...currentValue[currentIndex],
						key,
						value: (values[XmlKeys.internalName] as string | undefined) ?? '',
						[isEmbedded ? 'component' : 'include']: isEmbedded ? (values as LookupTable<Primitive>) : key,
						disableFlattening
					};
					const nextValue = currentValue.concat();
					nextValue.splice(currentIndex, 1, newItem);
					endMoveUndo();
					setValue(nextValue);
					return Promise.resolve({ close: true });
				}
			});
		} else {
			dispatch(
				showCodeEditorDialog({
					path: item.include,
					mode: getEditorMode(itemsByPath[item.include]?.mimeType ?? 'text/plain'),
					readonly: !edit
				})
			);
		}
	};
	const handleItemKeyDown = (e: KeyDownEvent, index: number, itemLabel: string, canBeEdited: boolean) => {
		if (readonly && ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].includes(e.key)) {
			return;
		}
		sortableListKeyDownHandler(
			e,
			value,
			index,
			(newList) => {
				if (!readonly) {
					endMoveUndo();
					setValue(newList);
				}
			},
			(itemIndex, edit) =>
				// Row click, E, and the More menu Edit item all open writable when the item and field allow it.
				// V always opens read-only. An item that can't be edited opens read-only for every path.
				canBeEdited ? handleEditItem(e, itemIndex, edit && !readonly) : handleViewItem(e, itemIndex),
			(nextIndex) => remember(nextIndex, 'row', itemLabel)
		);
	};
	const applyDataSourceSelection = (
		selection: DataSourceSelection | DataSourceSelection[] | null,
		dataSourceId: string,
		createChoice?: CreateDataSourcePickerData
	) => {
		const selections = Array.isArray(selection) ? selection : selection ? [selection] : [];
		const newItems = selections.flatMap<NodeSelectorItem>((selected) => {
			if (selected.kind !== 'item' && selected.kind !== 'asset') return [];
			const path =
				selected.kind === 'asset' && typeof selected.relativeUrl === 'string'
					? selected.relativeUrl
					: selected.kind === 'item' && typeof selected.path === 'string'
						? selected.path
						: undefined;
			const createdValues =
				selected.kind === 'item' && selected.value && typeof selected.value === 'object'
					? (selected.value as LookupTable<Primitive>)
					: null;
			const embedded = createChoice?.strategy === 'embedded';
			const key = embedded ? (createdValues?.objectId as string) : path;
			if (!key) return [];
			const fallbackName = key.split('/').filter(Boolean).pop() ?? key;
			const label =
				(createdValues?.[XmlKeys.internalName] as string) ||
				(selected.kind === 'item' && typeof selected.value === 'string' ? selected.value : fallbackName);
			const fileType = getFileExtension(key);
			return [
				{
					key,
					value: label,
					...(embedded
						? { component: createdValues }
						: {
								include: key,
								...(fileType ? getFileMetaData({ fileType, useSingleValueFilename, useMVS }) : {})
							}),
					disableFlattening
				}
			];
		});
		const { validItems, duplicateItems } = validateNewItems(
			withDataSourceId(newItems, dataSourceId),
			value,
			allowDuplicates
		);
		if (newItems.length) {
			endMoveUndo();
			setValue(validItems);
		}
		if (!allowDuplicates && duplicateItems.length) showDuplicatesWarning(dispatch, duplicateItems);
	};
	const executeDataSourceOption = (
		optionType: DataSourcePickerType,
		choice: AllowedPathsData | CreateDataSourcePickerData
	) => {
		const processPath = (path: string) =>
			processPathMacros({ path, objectId: id, fullParentPath: getContextItemPath() });
		switch (optionType) {
			case 'browse': {
				const pickerChoice = choice as AllowedPathsData;
				if (pickerChoice.actionChoice && dataSources?.context) {
					invokeActionChoice(pickerChoice.actionChoice, dataSources.context)
						.then((selection) => applyDataSourceSelection(selection, pickerChoice.actionChoice.action.dataSourceId))
						.catch(console.error);
					break;
				}
				// Compatibility fallback for legacy callers that don't provide owner-bound actions.
				showBrowseFilesDialog({
					dispatch,
					path: processPath(pickerChoice.path),
					contentTypes: pickerChoice.allowedContentTypes,
					preselectedPaths: allowDuplicates ? [] : value.map((item) => item.key).filter(Boolean),
					initialParameters: {
						sortBy: pickerChoice.options?.sortBy,
						sortOrder: pickerChoice.options?.sortOrder
					},
					onSuccess(items: MediaItem | MediaItem[]) {
						const newNodeSelectorItems = [];
						asArray(items).forEach((item) => {
							const fileType = getFileExtension(item.name);
							newNodeSelectorItems.push({
								key: item.path,
								value: item.name,
								include: item.path,
								disableFlattening,
								...(fileType ? getFileMetaData({ fileType, useSingleValueFilename, useMVS }) : {})
							});
						});
						const { validItems, duplicateItems } = validateNewItems(
							withDataSourceId(newNodeSelectorItems, pickerChoice.actionChoice?.action.dataSourceId),
							value,
							allowDuplicates
						);
						endMoveUndo();
						setValue(validItems);
						if (!allowDuplicates && duplicateItems.length) showDuplicatesWarning(dispatch, duplicateItems);
					}
				});
				break;
			}
			case 'search': {
				const pickerChoice = choice as AllowedPathsData;
				if (pickerChoice.actionChoice && dataSources?.context) {
					invokeActionChoice(pickerChoice.actionChoice, dataSources.context)
						.then((selection) => applyDataSourceSelection(selection, pickerChoice.actionChoice.action.dataSourceId))
						.catch(console.error);
					break;
				}
				// Compatibility fallback for legacy callers that don't provide owner-bound actions.
				showSearchDialog({
					dispatch,
					path: ensureSingleSlash(`${processPath(pickerChoice.path)}/.+`),
					contentTypes: pickerChoice.allowedContentTypes,
					preselectedPaths: value.map((item) => item.key).filter(Boolean),
					initialParameters: {
						sortBy: pickerChoice.options?.sortBy,
						sortOrder: pickerChoice.options?.sortOrder
					},
					onAcceptSelection(paths, items) {
						const newNodeSelectorItems = [];
						items?.forEach((item) => {
							newNodeSelectorItems.push({
								key: item.path,
								value: item.name,
								include: item.path,
								disableFlattening
							});
						});
						const { validItems, duplicateItems } = validateNewItems(
							withDataSourceId(newNodeSelectorItems, pickerChoice.actionChoice?.action.dataSourceId),
							value,
							allowDuplicates
						);
						endMoveUndo();
						setValue(validItems);
						if (!allowDuplicates && duplicateItems.length) showDuplicatesWarning(dispatch, duplicateItems);
					}
				});
				break;
			}
			case 'create': {
				const pickerChoice = choice as CreateDataSourcePickerData;
				const isEmbedded = pickerChoice.strategy === 'embedded';
				const owner = findCreateAction(dataSources?.actions ?? [], pickerChoice);
				if (owner && dataSources?.context) {
					invokeResolvedAction(owner, dataSources.context, {
						type: 'create',
						contentTypeId: pickerChoice.contentTypeId,
						path: pickerChoice.strategy === 'embedded' ? getContextItemPath() : pickerChoice.path,
						strategy: pickerChoice.strategy
					})
						.then((selection) => applyDataSourceSelection(selection, owner.dataSourceId, pickerChoice))
						.catch(console.error);
					break;
				}
				// Compatibility fallback for legacy callers that don't provide owner-bound actions.
				// Push to form stack a new form in create mode with the selected content type
				api.pushForm({
					create: {
						contentTypeId: pickerChoice.contentTypeId,
						path: pickerChoice.strategy === 'embedded' ? getContextItemPath() : processPath(pickerChoice.path),
						embedded: isEmbedded
					},
					onSave(result) {
						const key = isEmbedded ? (result.values.objectId as string) : result.path;
						const newItem: NodeSelectorItem = {
							key,
							value: (result.values[XmlKeys.internalName] as string | undefined) ?? '',
							[isEmbedded ? 'component' : 'include']: isEmbedded ? (result.values as LookupTable<Primitive>) : key,
							disableFlattening
						};
						const { validItems, duplicateItems } = validateNewItems(
							withDataSourceId([newItem], owner?.dataSourceId),
							value,
							allowDuplicates
						);
						endMoveUndo();
						setValue(validItems);
						if (!allowDuplicates && duplicateItems.length) showDuplicatesWarning(dispatch, duplicateItems);
						return Promise.resolve({ close: true });
					}
				});
				break;
			}
			case 'upload': {
				const pickerChoice = choice as AllowedPathsData;
				if (pickerChoice.actionChoice && dataSources?.context) {
					invokeActionChoice(pickerChoice.actionChoice, dataSources.context)
						.then((selection) => applyDataSourceSelection(selection, pickerChoice.actionChoice.action.dataSourceId))
						.catch(console.error);
					break;
				}
				// Compatibility fallback for legacy callers that don't provide owner-bound actions.
				showUploadDialog({
					dispatch,
					path: processPath(choice.path),
					siteId,
					onUploadComplete: (result: FileUploadResult) => {
						if (result.successful.length) {
							const newNodeSelectorItems = [];
							asArray(result.successful).forEach((item) => {
								const fileType = item.extension;
								const fileSize = item.size;
								const value = ensureSingleSlash(`${item.meta.path}/${item.meta.name}`);
								newNodeSelectorItems.push({
									key: value,
									value: item.meta.name,
									include: value,
									disableFlattening,
									...(fileType ? getFileMetaData({ fileType, fileSize, useSingleValueFilename, useMVS }) : {})
								});
							});
							const { validItems, duplicateItems } = validateNewItems(
								withDataSourceId(newNodeSelectorItems, pickerChoice.actionChoice?.action.dataSourceId),
								value,
								allowDuplicates
							);
							endMoveUndo();
							setValue(validItems);
							if (!allowDuplicates && duplicateItems.length) showDuplicatesWarning(dispatch, duplicateItems);
						}
					}
				});
				break;
			}
		}
	};
	const handleCloseDataSourcePickerDialog = () => setPickerDialogOpen(false);
	const handleDataSourceOptionClick = (
		event: ReactMouseEvent<HTMLLIElement, MouseEvent>,
		option: DataSourcePickerType
	) => {
		setAddMenuOpen(false);
		switch (option) {
			case 'browse': {
				if (allowedBrowsePaths.length === 1) {
					executeDataSourceOption('browse', allowedBrowsePaths[0]);
				} else {
					// Open browse picker
					setPickerType('browse');
					setPickerDialogOpen(true);
				}
				break;
			}
			case 'search': {
				if (allowedSearchPaths.length === 1) {
					executeDataSourceOption('search', allowedSearchPaths[0]);
				} else {
					// Open search picker
					setPickerType('search');
					setPickerDialogOpen(true);
				}
				break;
			}
			case 'create': {
				const allowedCreateTypesIds = Object.keys(allowedCreateTypes);
				const contentTypeId = allowedCreateTypesIds[0];
				// If there's only one option, use that option, otherwise, will show the picker.
				if (
					// Only one content type is allowed
					allowedCreateTypesIds.length === 1 &&
					// Only one strategy is allowed
					[
						allowedCreateTypes[contentTypeId].shared,
						allowedCreateTypes[contentTypeId].embedded,
						allowedCreateTypes[contentTypeId].sharedExisting
					].filter(Boolean).length === 1 &&
					// When strategy is shared, only one destination path is allowed
					(!allowedCreateTypes[contentTypeId].shared || allowedCreateTypes[contentTypeId].createPaths?.length === 1)
				) {
					const strategy = allowedCreateTypes[contentTypeId].embedded ? 'embedded' : 'shared';
					// Open create dialog
					executeDataSourceOption('create', {
						path: strategy === 'embedded' ? '' : allowedCreateTypes[contentTypeId].createPaths?.[0],
						strategy: strategy,
						contentTypeId
					});
				} else {
					// Open create picker
					setPickerType('create');
					setPickerDialogOpen(true);
				}
				break;
			}
			case 'upload': {
				if (allowedUploadPaths.length === 1) {
					executeDataSourceOption('upload', allowedUploadPaths[0]);
				} else {
					setPickerType('upload');
					setPickerDialogOpen(true);
				}
				break;
			}
		}
	};
	const handleDataSourcePickerDialogChange = (event, choice: AllowedPathsData | CreateDataSourcePickerData) => {
		switch (pickerType) {
			case 'search':
			case 'browse':
			case 'upload':
				executeDataSourceOption(pickerType, choice);
				setPickerDialogOpen(false);
				break;
			case 'create':
				setCreatePickerChoice(choice as CreateDataSourcePickerData);
				break;
		}
	};
	const handleDataSourcePickerDialogAccept = () => {
		setPickerDialogOpen(false);
		executeDataSourceOption('create', createPickerChoice);
	};
	const memoRefs = useUpdateRefs({ handleDataSourceOptionClick });
	const { menuOptions, availableOptions } = useMemo(
		() => createAddMenuOptions({ refs: memoRefs, itemPickerDataSourceData: dataSourceSummary, readonly }),
		[memoRefs, readonly, dataSourceSummary]
	);
	const { allowedCreateTypes, allowedCreatePaths, allowedBrowsePaths, allowedSearchPaths, allowedUploadPaths } =
		dataSourceSummary;
	const customActionItems =
		dataSources?.context && customActions.length ? (
			<GroupedDataSourceActionMenuItems
				actions={customActions}
				context={dataSources.context}
				disabled={readonly}
				onResult={(selection, action) => applyDataSourceSelection(selection, action.dataSourceId)}
				onError={console.error}
				onMenuClose={() => setAddMenuOpen(false)}
			/>
		) : null;
	// minCount/maxCount are the mapped limits. 0 is unlimited. See utils/countLimits.ts.
	const maxCount = countLimitValue(field.validations?.maxCount?.value);
	const maxLimitReached = maxCount != null && value.length >= maxCount;
	const isAddDisabled = readonly || maxLimitReached || (!menuOptions.length && !customActions.length);
	const addItemsLabel =
		isAddDisabled && maxLimitReached
			? formatMessage({ defaultMessage: 'Maximum amount of items reached for {fieldName}' }, { fieldName: field.name })
			: formatMessage({ defaultMessage: 'Add items to {fieldName}' }, { fieldName: field.name });
	const itemMenuEntry = itemMenu != null ? value[itemMenu.index] : null;
	const itemMenuCanEdit = itemMenuEntry ? canEditItem(itemMenuEntry) : false;
	const itemMenuOpensForEdit = itemMenuCanEdit && !readonly;
	const itemMenuLabel = itemMenuEntry ? getItemLabel(itemMenuEntry) : '';
	const moveDialogItem = moveDialogIndex != null ? value[moveDialogIndex] : null;
	/** Destinations for moving the item at `index`. Only called when the move dialog opens, so it never runs during render. */
	const buildMoveDialogTargets = (index: number): NodeSelectorMoveTarget[] => {
		const item = value[index];
		if (item == null) return [];
		const documentStack = documentFormStack(formsStackData, stableForm);
		const rootForm = documentStack[0];
		const rootAtoms = rootForm?.atoms?.valueByFieldId;
		const rootContentType = rootForm?.itemMeta?.contentType;
		const rootModelId = rootForm?.itemMeta?.id;
		if (!rootAtoms || !rootContentType || !rootModelId || !contentTypes) return [];
		const itemContentTypeId = embeddedItemContentTypeId(item) ?? itemsByPath[item.include]?.contentTypeId;
		if (!itemContentTypeId) return [];
		return enumerateNodeSelectorMoveTargets({
			item,
			itemContentTypeId,
			source: { modelId: id, fieldId: field.id, index },
			rootModelId,
			rootValues: readValuesWithOpenForms(store, documentStack, rootContentType, contentTypes),
			rootContentType,
			contentTypesById: contentTypes,
			formReadonly: readonly
		});
	};
	const closeMoveDialog = () => setMoveDialogIndex(null);
	const moveUndoRefs = useUpdateRefs({ formsStackData, contentTypes, store, closeSnackbar });
	// Drop the moved message only when the field that showed it unmounts.
	const [moveSnackbarOwnerToken] = useState(() => ({}));
	useEffect(
		() => () => {
			if (moveSnackbarOwner.current !== moveSnackbarOwnerToken) return;
			moveSnackbarOwner.current = null;
			moveUndoRefs.current.closeSnackbar(MOVE_TO_FIELD_SNACKBAR_KEY);
		},
		[moveUndoRefs, moveSnackbarOwnerToken]
	);
	// Hidden on a repeat-item form and on a form opened from one. A node selector inside the repeat is not a destination.
	const moveToFieldBlocked = repeatFormBlocksMove(formsStackData, stableForm);
	const handleMoveToField = (target: NodeSelectorMoveTarget, targetIndex: number) => {
		if (moveDialogIndex == null || !moveDialogItem || !contentTypes) return false;
		const documentStack = documentFormStack(formsStackData, stableForm);
		const rootForm = documentStack[0];
		const rootModelId = rootForm?.itemMeta?.id;
		const rootContentType = rootForm?.itemMeta?.contentType;
		if (!rootForm || !rootModelId || !rootContentType) return false;
		const source = { modelId: id, fieldId: field.id, index: moveDialogIndex };
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moveDialogItem,
			formsStackData: documentStack,
			rootModelId,
			rootContentType,
			contentTypesById: contentTypes,
			source,
			target: { modelId: target.modelId, fieldId: target.fieldId },
			targetIndex
		});
		// A move that does not apply leaves the dialog open. Closing it drops focus and reports nothing.
		if (!applied) return false;
		const focusRequested = requestMovedRowFocus(
			store,
			formsStackData,
			{ modelId: target.modelId, fieldId: target.fieldId, index: applied.insertedIndex },
			applied.item.key
		);
		if (!focusRequested) {
			// The destination is not on screen, and the row that opened this dialog is gone. Keep focus in this field: on
			// the item that holds the destination, else on the row that took the moved item's place.
			const remaining = applied.sourceItems;
			if (remaining.length) {
				const holderIndex = remaining.findIndex((item) => item.key === target.modelId);
				const index = holderIndex !== -1 ? holderIndex : Math.min(source.index, remaining.length - 1);
				store.set(nodeSelectorFocusRequestAtom, {
					modelId: id,
					fieldId: field.id,
					index,
					key: remaining[index].key,
					at: Date.now()
				});
			} else {
				// Nothing is left to focus here. Wait for the dialog's focus trap to go, as the request does.
				setTimeout(focusEmptyField, 0);
			}
		}
		const undoSource = {
			modelId: target.modelId,
			fieldId: target.fieldId,
			index: applied.insertedIndex
		};
		const undoTarget = { modelId: source.modelId, fieldId: source.fieldId };
		const undoTargetIndex = source.index;
		const undoFields: Array<{ form: (typeof documentStack)[number]; fieldId: string }> = [];
		const addUndoField = (form: (typeof documentStack)[number] | undefined, fieldId: string) => {
			if (!form || undoFields.some((entry) => entry.form === form && entry.fieldId === fieldId)) return;
			undoFields.push({ form, fieldId });
		};
		const formForModel = (modelId: string) =>
			documentStack.find((entry) => String(entry.itemMeta?.id ?? entry.props?.update?.modelId) === modelId);
		for (const fieldId of applied.changedRootFieldIds) addUndoField(rootForm, fieldId);
		addUndoField(formForModel(source.modelId), source.fieldId);
		addUndoField(formForModel(target.modelId), target.fieldId);
		// Each changed field's Options menu runs this, and the moved message is closed with it.
		const undoThisMove = () => {
			for (const field of undoFields) clearFieldUndo(field.form, field.fieldId);
			const {
				formsStackData: latestStack,
				contentTypes: latestContentTypes,
				store: latestStore,
				closeSnackbar: close
			} = moveUndoRefs.current;
			if (latestContentTypes) {
				const latestDocument = documentFormStack(latestStack, stableForm);
				duringRollback(latestDocument, () => {
					const undone = undoNodeSelectorMove({
						store: latestStore,
						documentStack: latestDocument,
						contentTypesById: latestContentTypes,
						applied: { ...undoSource, item: applied.item },
						source: { ...undoTarget, index: undoTargetIndex }
					});
					// The item is back in its original field. Focus its row there and clear the move
					// confirmation, which names the field the item just left. The restored row is what gets read.
					if (undone) {
						requestMovedRowFocus(
							latestStore,
							latestStack,
							{ ...undoTarget, index: undone.insertedIndex },
							undone.item.key
						);
						clearMoveAnnouncement();
					}
				});
			}
			close(MOVE_TO_FIELD_SNACKBAR_KEY);
		};
		registerMoveUndo(undoFields, undoThisMove);
		moveSnackbarOwner.current = moveSnackbarOwnerToken;
		// Only the latest move is reported: drop the previous message before showing a new one.
		dismissMoveSnackbar();
		// The snackbar renders under `#root[aria-hidden]` while the editor dialog is open, so a screen reader
		// never hears it. The same sentence is spoken from this field's status region once the Move dialog
		// has released the editor. This field stays mounted: only the item leaves.
		const confirmation = formatMessage(
			{ defaultMessage: 'Moved {item} to {target}' },
			{ item: getItemLabel(moveDialogItem), target: target.labelPath }
		);
		pendingMoveAnnouncementRef.current = confirmation;
		enqueueSnackbar(confirmation, {
			key: MOVE_TO_FIELD_SNACKBAR_KEY
		});
	};
	return (
		<>
			<Menu
				anchorEl={addMenuAnchor}
				open={addMenuOpen}
				onClose={() => {
					setAddMenuOpen(false);
					setAddMenuAnchor(null);
				}}
			>
				{menuOptions}
				{customActionItems}
			</Menu>
			<Menu
				anchorEl={itemMenu?.anchor}
				open={Boolean(itemMenuEntry)}
				onClose={closeItemMenu}
				slotProps={{
					list: {
						id: itemMenuId,
						'aria-label': formatMessage({ defaultMessage: 'Options for {item}' }, { item: itemMenuLabel })
					}
				}}
			>
				{itemMenuOpensForEdit ? (
					<MenuItem
						onClick={(e) => {
							const index = itemMenu!.index;
							closeItemMenu();
							handleEditItem(e, index, true);
						}}
					>
						<ListItemText>
							<FormattedMessage defaultMessage="Edit" />
						</ListItemText>
					</MenuItem>
				) : (
					<MenuItem
						onClick={(e) => {
							const index = itemMenu!.index;
							closeItemMenu();
							if (itemMenuCanEdit) {
								handleEditItem(e, index, false);
							} else {
								handleViewItem(e, index);
							}
						}}
					>
						<ListItemText>
							<FormattedMessage defaultMessage="View" />
						</ListItemText>
					</MenuItem>
				)}
				{!readonly && !moveToFieldBlocked && (
					<MenuItem
						onClick={() => {
							const index = itemMenu!.index;
							closeItemMenu();
							setMoveDialogTargets(buildMoveDialogTargets(index));
							setMoveDialogIndex(index);
						}}
					>
						<ListItemText>
							<FormattedMessage defaultMessage="Move to field…" />
						</ListItemText>
					</MenuItem>
				)}
				{!readonly && [
					<Divider key="remove-divider" />,
					<MenuItem
						key="remove-action"
						onClick={() => {
							const index = itemMenu!.index;
							closeItemMenu();
							handleRemoveItem(index);
						}}
						sx={{ color: 'error.main' }}
					>
						<ListItemText>
							{itemMenuEntry?.component ? (
								<FormattedMessage defaultMessage="Delete" />
							) : (
								<FormattedMessage defaultMessage="Unlink" />
							)}
						</ListItemText>
					</MenuItem>
				]}
			</Menu>
			<MoveToFieldDialog
				open={moveDialogItem != null}
				itemLabel={moveDialogItem ? getItemLabel(moveDialogItem) : ''}
				targets={moveDialogTargets}
				onClose={closeMoveDialog}
				onExited={handleMoveDialogExited}
				onAccept={handleMoveToField}
			/>
			<Dialog
				open={pickerDialogOpen}
				onClose={handleCloseDataSourcePickerDialog}
				fullWidth
				maxWidth={pickerType !== 'create' ? 'sm' : 'md'}
				slotProps={{
					paper: {
						sx: [pickerType === 'create' && { minHeight: '60vh' }]
					}
				}}
			>
				<DialogHeader
					title={<FormattedMessage defaultMessage="Choose how to proceed" />}
					onCloseButtonClick={handleCloseDataSourcePickerDialog}
				/>
				<DialogBody>
					{
						{
							browse: (
								<DataSourcePicker allowedPaths={allowedBrowsePaths} onChange={handleDataSourcePickerDialogChange} />
							),
							search: (
								<DataSourcePicker allowedPaths={allowedSearchPaths} onChange={handleDataSourcePickerDialogChange} />
							),
							upload: (
								<DataSourcePicker allowedPaths={allowedUploadPaths} onChange={handleDataSourcePickerDialogChange} />
							),
							create: (
								<CreateDataSourcePicker
									key={`${createActions.map((action) => action.actionKey).join(',')}::${allowedCreatePaths.join(',')}::${Object.keys(allowedCreateTypes).join(',')}`}
									siteId={siteId}
									allowedCreateTypes={allowedCreateTypes}
									allowedCreatePaths={allowedCreatePaths}
									createActions={createActions}
									contentTypesLookup={contentTypes}
									onChange={handleDataSourcePickerDialogChange}
								/>
							)
						}[pickerType]
					}
				</DialogBody>
				{pickerType === 'create' && (
					<DialogFooter>
						<SecondaryButton onClick={handleCloseDataSourcePickerDialog}>
							<FormattedMessage defaultMessage="Cancel" />
						</SecondaryButton>
						<PrimaryButton onClick={handleDataSourcePickerDialogAccept} disabled={!createPickerChoice?.contentTypeId}>
							<FormattedMessage defaultMessage="Accept" />
						</PrimaryButton>
					</DialogFooter>
				)}
			</Dialog>
			<Dialog open={sortMode} onClose={handleCancelReorder} maxWidth="xs" fullWidth>
				<DialogHeader
					title={field.name}
					rightActions={[{ text: <FormattedMessage defaultMessage="Done" />, onClick: handleCancelReorder }]}
				/>
				{useTouchSorting ? (
					<TouchSortableList items={sortItems} onChange={onSortChange} />
				) : (
					<Suspense
						fallback={<SortableListSkeleton items={sortItems} />}
						children={<SortableList items={sortItems} onChange={onSortChange} />}
					/>
				)}
			</Dialog>
			<FormsEngineField
				field={field}
				labelId={labelId}
				min={countLimitValue(field.validations?.minCount?.value)}
				max={maxCount}
				length={value.length}
				action={
					<Tooltip
						describeChild
						title={
							isAddDisabled ? (
								maxLimitReached ? (
									<FormattedMessage defaultMessage="Maximum amount of items reached" />
								) : (
									''
								)
							) : (
								<FormattedMessage defaultMessage="Add items" />
							)
						}
					>
						<span>
							<IconButton
								ref={addButtonRef}
								autoFocus={autoFocus}
								disabled={isAddDisabled}
								size="small"
								color="primary"
								aria-label={addItemsLabel}
								onClick={(event) => {
									// Adding an item cancels a pending view lookup, so the earlier item can't open on top of the Add menu,
									// a picker, a plugin action's dialog or the new item's form.
									viewItemSubscriptionRef.current?.unsubscribe();
									setAddMenuAnchor(event.currentTarget);
									if (availableOptions.length === 1 && customActions.length === 0) {
										handleDataSourceOptionClick(null, availableOptions[0]);
									} else {
										setAddMenuOpen(true);
									}
								}}
							>
								<AddRounded fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
				}
				menuOptions={
					readonly ? undefined : [{ id: 'reorder', text: <FormattedMessage defaultMessage="Reorder Items" /> }]
				}
				onMenuOptionClick={(_, __, closeMenu) => {
					onReorder();
					closeMenu();
				}}
			>
				{dataSources?.errors.map((error) => (
					<Alert key={`${error.code}-${error.dataSourceId}`} severity="error" sx={{ mb: 1 }}>
						{error.message}
					</Alert>
				))}
				<FieldBox ref={fallbackRef} tabIndex={-1} dashed={!hasContent}>
					{hasContent ? (
						<List dense ref={rootRef}>
							{value.map((item, index) => {
								const isEmbedded = Boolean(item.component);
								const canBeEdited = canEditItem(item);
								const itemLabel = getItemLabel(item);
								const optionsLabel = formatMessage({ defaultMessage: 'Options for {item}' }, { item: itemLabel });
								const validityKey = isEmbedded
									? (item.component?.[XmlKeys.modelId] as string)
									: (item.key ?? String(index));
								return (
									<Box
										component="li"
										key={rowKeys[index]}
										sx={{
											display: 'flex',
											alignItems: 'center',
											borderBottom: index !== value.length - 1 ? 1 : 0,
											borderColor: 'divider'
										}}
									>
										<ListItemValidity
											fieldId={field.id}
											itemKey={validityKey}
											buttonProps={{
												'data-reorder-index': index,
												'data-reorder-control': 'row',
												sx: { flex: 1, minWidth: 0 },
												onClick: (e) =>
													// Row opens for edit when the item is editable and the field is not read-only;
													// otherwise it opens read-only (View). Matches Repeat.
													canBeEdited ? handleEditItem(e, index, !readonly) : handleViewItem(e, index),
												onKeyDown: (e) => handleItemKeyDown(e, index, itemLabel, canBeEdited)
											}}
											primary={
												isEmbedded ? (
													<EmbeddedItemDisplay label={item.value} showWorkflowState={!isEmbedded} />
												) : itemsByPath[item.include] ? (
													<ItemDisplay item={itemsByPath[item.include]} showNavigableAsLinks={false} />
												) : (
													item.value
												)
											}
											secondary={
												isEmbedded ? (
													<em>
														<FormattedMessage defaultMessage="Embedded" />
													</em>
												) : (
													(item.include ?? item.key)
												)
											}
										/>
										<Box sx={{ display: 'flex', flexShrink: 0 }}>
											{!readonly && value.length > 1 && (
												<>
													<ReorderMoveButton
														name={itemLabel}
														control="up"
														index={index}
														disabled={index === 0}
														onClick={() => {
															const next = destinationIndex('up', false, index, value.length);
															if (next == null) {
																return;
															}
															endMoveUndo();
															remember(next, 'up', itemLabel);
															sortableListActionProcessor('up', false, value, index, setValue);
														}}
													>
														<ArrowUpwardRounded fontSize="small" />
													</ReorderMoveButton>
													<ReorderMoveButton
														name={itemLabel}
														control="down"
														index={index}
														disabled={index === value.length - 1}
														onClick={() => {
															const next = destinationIndex('down', false, index, value.length);
															if (next == null) {
																return;
															}
															endMoveUndo();
															remember(next, 'down', itemLabel);
															sortableListActionProcessor('down', false, value, index, setValue);
														}}
													>
														<ArrowDownwardRounded fontSize="small" />
													</ReorderMoveButton>
												</>
											)}
											<Tooltip describeChild title={<FormattedMessage defaultMessage="Options" />}>
												<IconButton
													size="small"
													aria-label={optionsLabel}
													aria-haspopup="menu"
													aria-expanded={itemMenu?.index === index}
													aria-controls={itemMenu?.index === index ? itemMenuId : undefined}
													onClick={(e) => {
														e.stopPropagation();
														setItemMenu({ anchor: e.currentTarget, index });
													}}
												>
													<MoreVertRounded fontSize="small" />
												</IconButton>
											</Tooltip>
										</Box>
									</Box>
								);
							})}
						</List>
					) : (
						<Box
							children={
								menuOptions.length || customActionItems ? (
									<MenuList sx={{ display: 'flex', flexDirection: 'row' }}>
										{menuOptions}
										{customActionItems}
									</MenuList>
								) : (
									<EmptyState
										key="emptyState"
										title={<FormattedMessage defaultMessage="No options are available for this control" />}
										subtitle={
											<FormattedMessage defaultMessage="Update the content type definition to add options to this control" />
										}
									/>
								)
							}
							sx={{
								p: 1,
								gap: 1,
								py: 0.5,
								display: 'flex',
								flexDirection: 'row',
								flexWrap: 'wrap',
								color: 'primary.main',
								justifyContent: 'center',
								[`.${svgIconClasses.root}`]: {
									color: 'primary.main'
								},
								[`.${menuItemClasses.root}`]: {
									flexDirection: 'column',
									justifyContent: 'center',
									borderRadius: 1
								},
								[`.${listItemIconClasses.root}`]: {
									justifyContent: 'center'
								}
							}}
						/>
					)}
					<ReorderAnnouncement message={announcement} />
				</FieldBox>
			</FormsEngineField>
		</>
	);
}

// Internal/private component
function CreateDataSourcePicker(props: {
	siteId: string;
	contentTypesLookup: LookupTable<ContentType>;
	allowedCreateTypes: LookupTable<AllowedContentTypesDataWithDestinations>;
	allowedCreatePaths: string[];
	createActions: readonly ResolvedDataSourceAction[];
	onChange(e, choice: CreateDataSourcePickerData): void;
}) {
	const { siteId, allowedCreatePaths, contentTypesLookup, createActions, onChange } = props;
	const { formatMessage } = useIntl();
	const [allowedTypes, setAllowedTypes] = useState<string[] | undefined>(() =>
		allowedCreatePaths.length ? undefined : Object.keys(props.allowedCreateTypes)
	);
	const [allowedCreateTypes, setAllowedCreateTypes] = useState<LookupTable<AllowedContentTypesDataWithDestinations>>(
		props.allowedCreateTypes
	);
	const [value, setValue] = useState<CreateDataSourcePickerData>(() =>
		getInitialCreatePickerValue(Object.keys(props.allowedCreateTypes), props.allowedCreateTypes)
	);
	const refs = useUpdateRefs({ value, onChange });
	const allowedStrategies = {
		embedded: Boolean(value && allowedCreateTypes[value.contentTypeId]?.embedded),
		shared: Boolean(value && allowedCreateTypes[value.contentTypeId]?.shared)
	};
	const handleTypeChange = (event: SyntheticEvent, contentType: ContentType) => {
		const rules = allowedCreateTypes[contentType.id] ?? {};
		const currentStrategy = value?.strategy ?? (rules.embedded ? 'embedded' : 'shared');
		const strategy = rules[currentStrategy] ? currentStrategy : oppositeStrategy[currentStrategy];
		const newValue = {
			...value,
			contentTypeId: contentType.id,
			strategy,
			path: rules.createPaths?.[0] ?? ''
		};
		setValue(newValue);
		onChange?.(event, newValue);
	};
	const handleStrategyChange = (event: SyntheticEvent) => {
		const strategy = (event.target as HTMLInputElement).value as ContentCreationStrategy;
		const newValue = {
			...value,
			strategy,
			path: strategy === 'shared' ? (allowedCreateTypes[value.contentTypeId].createPaths?.[0] ?? '') : ''
		};
		setValue(newValue);
		onChange?.(event, newValue);
	};
	const handlePathChange = (event: SyntheticEvent) => {
		const newValue = { ...value, path: (event.target as HTMLInputElement).value };
		setValue(newValue);
		onChange?.(event, newValue);
	};
	const handleActionChange = (event: SyntheticEvent) => {
		const newValue = { ...value, actionKey: (event.target as HTMLInputElement).value };
		setValue(newValue);
		onChange?.(event, newValue);
	};
	useEffect(() => {
		const allowedCreateTypes = props.allowedCreateTypes;
		if (allowedCreatePaths.length) {
			// Find out all the types that can be created on the allowed creation paths (coming from shared-content DS).
			const sub = forkJoin(allowedCreatePaths.map((path) => fetchAllowedTypes(siteId, path))).subscribe((responses) => {
				const allowedLookup: LookupTable<AllowedContentTypesDataWithDestinations> = { ...allowedCreateTypes };
				responses.forEach((types, index) => {
					// The path the types were fetched from is their creation destination.
					const path = allowedCreatePaths[index];
					types.forEach((contentTypeId) => {
						const entry = { ...allowedLookup[contentTypeId] };
						const createPaths = entry.createPaths ?? [];
						entry.shared = true;
						entry.createPaths = createPaths.includes(path) ? createPaths : createPaths.concat(path);
						allowedLookup[contentTypeId] = entry;
					});
				});
				const result = Object.keys(allowedLookup);
				setAllowedTypes(result);
				setAllowedCreateTypes(allowedLookup);
				setValue(getInitialCreatePickerValue(result, allowedLookup));
			});
			return () => sub.unsubscribe();
		}
	}, [allowedCreatePaths, props.allowedCreateTypes, refs, siteId]);
	const matchingCreateActions = useMemo(
		() => (value ? findCreateActions(createActions, value) : []),
		[createActions, value]
	);
	useEffect(() => {
		refs.current.onChange?.(null, value);
	}, [refs, value]);

	const [filteredTypes, setFilteredTypes] = useState<ContentType[] | undefined>(undefined);
	const [keywords, setKeywords] = useState<string>('');
	const onKeyword$ = useDebouncedInput((keywords) => {
		if (!allowedTypes) return;
		const types = filterTypesByKeywordsAndObjectType(
			allowedTypes.map((typeId) => contentTypesLookup[typeId]).filter(Boolean),
			keywords,
			'all'
		);
		setFilteredTypes(types);
	});

	const visibleTypes = filteredTypes ?? allowedTypes?.map((typeId) => contentTypesLookup[typeId]).filter(Boolean);

	const handleKeywordsChange = (value: string) => {
		setKeywords(value);
		onKeyword$.next(value);
	};

	if (!value) {
		// Types coming from creation paths are fetched, so there's nothing to pick until they arrive.
		return allowedTypes === undefined ? (
			<TypeList contentTypes={[]} compact skeleton />
		) : (
			<EmptyState title={<FormattedMessage defaultMessage="There are no content types available for creation." />} />
		);
	}

	return (
		<Grid
			container
			spacing={2}
			sx={{
				display: 'flex',
				flexDirection: 'column'
			}}
		>
			<Grid>
				<FormControl sx={{ mb: 1, flexShrink: 0 }} fullWidth>
					<Box
						sx={{
							alignItems: 'center',
							display: 'flex'
						}}
					>
						<FormLabel id="creationStrategyLabel">
							<FormattedMessage defaultMessage="Creation Strategy" />
						</FormLabel>
						<Tooltip
							title={formatMessage({
								defaultMessage: 'Learn more about shared vs embedded components'
							})}
						>
							<IconButton
								size="small"
								sx={{ ml: 1 }}
								color="primary"
								component="a"
								href="https://craftercms.com/docs/current/by-role/developer/common/content-modeling/content-modeling.html#shared-components-vs-embedded-components"
								target="_blank"
								aria-label={formatMessage({
									defaultMessage: 'Learn more about shared vs embedded components'
								})}
							>
								<HelpOutline fontSize="inherit" />
							</IconButton>
						</Tooltip>
					</Box>
					<RadioGroup aria-labelledby="creationStrategyLabel" name="creationStrategy" value={value.strategy} row>
						<FormControlLabel
							value="embedded"
							disabled={!allowedStrategies.embedded}
							control={<Radio onChange={handleStrategyChange} />}
							label={<FormattedMessage defaultMessage="Embedded" />}
						/>
						<FormControlLabel
							disabled={!allowedStrategies.shared}
							value="shared"
							control={<Radio onChange={handleStrategyChange} />}
							label={<FormattedMessage defaultMessage="Shared" />}
						/>
					</RadioGroup>
				</FormControl>
			</Grid>
			{value.strategy === 'shared' && allowedCreateTypes[value.contentTypeId]?.createPaths?.length > 1 && (
				<Grid sx={{ display: 'flex', flexDirection: 'column' }}>
					<FormControl sx={{ mt: 1 }} fullWidth>
						<FormLabel id="creationPathLabel">
							<FormattedMessage defaultMessage="Creation Path" />
						</FormLabel>
						<RadioGroup aria-labelledby="creationPathLabel" name="creationPath" value={value.path} sx={{}}>
							{allowedCreateTypes[value.contentTypeId].createPaths.map((path) => (
								<FormControlLabel
									key={path}
									value={path}
									control={<Radio />}
									onChange={handlePathChange}
									label={
										<Typography
											noWrap
											component="div"
											title={path}
											children={path}
											sx={{
												maxWidth: '100%'
											}}
										/>
									}
									disableTypography
								/>
							))}
						</RadioGroup>
					</FormControl>
				</Grid>
			)}
			{matchingCreateActions.length > 1 && (
				<Grid sx={{ display: 'flex', flexDirection: 'column' }}>
					<FormControl sx={{ mt: 1 }} fullWidth>
						<FormLabel id="creationDataSourceLabel">
							<FormattedMessage defaultMessage="Data Source" />
						</FormLabel>
						<RadioGroup
							aria-labelledby="creationDataSourceLabel"
							name="creationDataSource"
							value={value.actionKey ?? matchingCreateActions[0]?.actionKey ?? ''}
						>
							{matchingCreateActions.map((action) => (
								<FormControlLabel
									key={action.actionKey}
									value={action.actionKey}
									control={<Radio />}
									onChange={handleActionChange}
									label={action.dataSourceTitle}
								/>
							))}
						</RadioGroup>
					</FormControl>
				</Grid>
			)}

			<Grid
				sx={{
					width: '100%'
				}}
			>
				<FormControl fullWidth>
					<FormLabel id="contentTypeLabel" sx={{ minHeight: 28, display: 'flex', alignItems: 'center' }}>
						<FormattedMessage defaultMessage="Content Type" />
					</FormLabel>
					<SearchBar
						keyword={keywords}
						onChange={(value) => handleKeywordsChange(value)}
						showActionButton={!isEmpty(keywords)}
						sxs={{
							root: {
								background: 'none !important',
								border: 'none !important',
								borderRadius: 0,
								boxShadow: 'none',
								flexGrow: 1,
								py: 1
							},
							inputInput: { padding: '8px 5px' }
						}}
					/>
					<TypeList
						contentTypes={visibleTypes}
						compact={true}
						onCardClick={handleTypeChange}
						selectedTypeId={value.contentTypeId}
						disableSelected={false}
						skeleton={allowedTypes === undefined}
					/>
				</FormControl>
			</Grid>
		</Grid>
	);
}

// Internal/private component
function DataSourcePicker(props: { allowedPaths: AllowedPathsData[]; onChange(e, choice: AllowedPathsData): void }) {
	const { allowedPaths, onChange } = props;
	const handleChange = (event: SyntheticEvent) =>
		onChange?.(event, allowedPaths[(event.target as HTMLInputElement).value]);
	return (
		<FormControl>
			<FormLabel id="dataSourcePickerLabel">
				<FormattedMessage defaultMessage="Available Settings" />
			</FormLabel>
			<RadioGroup aria-labelledby="dataSourcePickerLabel" name="dataSourceConfig">
				{allowedPaths?.map((data, index) => (
					<FormControlLabel
						disableTypography
						key={index}
						value={index}
						control={<Radio />}
						label={
							<Box
								sx={{
									display: 'flex',
									flexDirection: 'column'
								}}
							>
								<Typography component="span" children={data.title} />
								<Typography variant="body2" color="textSecondary" component="span" children={data.path} />
							</Box>
						}
						onChange={handleChange}
					/>
				))}
			</RadioGroup>
		</FormControl>
	);
}

function findCreateAction(
	actions: readonly ResolvedDataSourceAction[],
	choice: CreateDataSourcePickerData
): ResolvedDataSourceAction | undefined {
	const matches = findCreateActions(actions, choice);
	return matches.find((action) => action.actionKey === choice.actionKey) ?? matches[0];
}

function findCreateActions(
	actions: readonly ResolvedDataSourceAction[],
	choice: CreateDataSourcePickerData
): ResolvedDataSourceAction[] {
	return actions.filter((action) => {
		if (action.kind !== 'create') return false;
		const matchesTarget = action.meta?.createTargets?.some(
			(target) =>
				target.contentTypeId === choice.contentTypeId &&
				target.strategy === choice.strategy &&
				(choice.strategy === 'embedded' || target.path === choice.path)
		);
		const matchesCreatePath =
			choice.strategy === 'shared' && action.meta?.createPaths?.some((path) => path === choice.path);
		return matchesTarget || matchesCreatePath;
	});
}

function createAddMenuOptions({
	refs,
	readonly,
	itemPickerDataSourceData
}: {
	refs: RefObject<{
		handleDataSourceOptionClick(event: ReactMouseEvent<HTMLLIElement, MouseEvent>, option: DataSourcePickerType): void;
	}>;
	itemPickerDataSourceData: ConsolidatedItemPickerData;
	readonly: boolean;
}): {
	menuOptions: ReactNode[];
	availableOptions: DataSourcePickerType[];
} {
	const { allowedCreateTypes, allowedCreatePaths, allowedBrowsePaths, allowedSearchPaths, allowedUploadPaths } =
		itemPickerDataSourceData;
	// Data sources may enable creation without naming a content type (e.g. shared-content with no default
	// type), in which case they only contribute the destination path and the types allowed there are
	// resolved when the picker opens.
	const createAllowed = Object.keys(allowedCreateTypes).length > 0 || allowedCreatePaths.length > 0;
	const menuOptions = [];

	const availableOptions: DataSourcePickerType[] = [];
	if (allowedSearchPaths.length > 0) availableOptions.push('search');
	if (allowedBrowsePaths.length > 0) availableOptions.push('browse');
	if (allowedUploadPaths.length > 0) availableOptions.push('upload');
	if (createAllowed) availableOptions.push('create');

	if (availableOptions.includes('search')) {
		menuOptions.push(
			<MenuItem
				key="search"
				disabled={readonly}
				onClick={(event) => refs.current.handleDataSourceOptionClick(event, 'search')}
			>
				<ListItemIcon sx={{ mr: 0 }}>
					<SearchRounded fontSize="small" />
				</ListItemIcon>
				<ListItemText children={<FormattedMessage id="words.search" defaultMessage="Search" />} />
			</MenuItem>
		);
	}
	if (availableOptions.includes('browse')) {
		menuOptions.push(
			<MenuItem
				key="browse"
				disabled={readonly}
				onClick={(event) => refs.current.handleDataSourceOptionClick(event, 'browse')}
			>
				<ListItemIcon sx={{ mr: 0 }}>
					<TravelExploreOutlined fontSize="small" />
				</ListItemIcon>
				<ListItemText children={<FormattedMessage id="words.browse" defaultMessage="Browse" />} />
			</MenuItem>
		);
	}
	if (availableOptions.includes('upload')) {
		menuOptions.push(
			<MenuItem
				key="upload"
				disabled={readonly}
				onClick={(event) => refs.current.handleDataSourceOptionClick(event, 'upload')}
			>
				<ListItemIcon sx={{ mr: 0 }}>
					<UploadFileOutlinedIcon fontSize="small" />
				</ListItemIcon>
				<ListItemText children={<FormattedMessage id="words.upload" defaultMessage="Upload" />} />
			</MenuItem>
		);
	}
	if (createAllowed) {
		menuOptions.push(
			<MenuItem
				key="create"
				disabled={readonly}
				onClick={(event) => refs.current.handleDataSourceOptionClick(event, 'create')}
			>
				<ListItemIcon sx={{ mr: 0 }}>
					<AddRounded fontSize="small" />
				</ListItemIcon>
				<ListItemText children={<FormattedMessage defaultMessage="Create" />} />
			</MenuItem>
		);
	}

	return { menuOptions, availableOptions };
}

function showUploadDialog({
	dispatch,
	path,
	siteId,
	onUploadComplete
}: {
	dispatch: ReduxDispatch;
	path: string;
	siteId: string;
	onUploadComplete: SingleFileUploadDialogProps['onUploadComplete'];
}) {
	const id = nanoid();
	dispatch(
		pushDialog({
			id,
			component: 'craftercms.components.SingleFileUploadDialog',
			props: {
				site: siteId,
				path,
				onUploadComplete: (result: FileUploadResult) => {
					onUploadComplete(result);
					dispatch(popDialog({ id }));
				}
			} as SingleFileUploadDialogProps
		})
	);
}

type FileMetadata = {
	fileType_smv?: string;
	fileSize_smv?: number;
	fileType_mvs?: string;
	fileType_s?: string;
	fileSize_s?: number;
};

/**
 * Returns an object with the appropriate file metadata fields based on the configuration.
 * @param fileType {string} - The file type (e.g., 'jpg', 'png').
 * @param fileSize {number} - The file size (e.g., 2048).
 * @param useSingleValueFilename {boolean} - Whether single value filename is used.
 * @param useMVS {boolean} - Whether multi-value support is used.
 * @returns {FileMetadata} An object containing the appropriate file metadata fields.
 * */
function getFileMetaData({
	fileType,
	fileSize,
	useSingleValueFilename,
	useMVS
}: {
	fileType: string;
	fileSize?: number;
	useSingleValueFilename: boolean;
	useMVS: boolean;
}): FileMetadata {
	const metaData: FileMetadata = {};
	if (!useSingleValueFilename && !useMVS) {
		metaData['fileType_smv'] = fileType;
		if (fileSize) metaData['fileSize_smv'] = fileSize;
	} else if (useMVS) {
		metaData['fileType_mvs'] = fileType;
		if (fileSize) metaData['fileSize_s'] = fileSize;
	} else if (useSingleValueFilename) {
		metaData['fileType_s'] = fileType;
		if (fileSize) metaData['fileSize_s'] = fileSize;
	}
	return metaData;
}

/**
 * Validates if a NodeSelectorItem represents a component (embedded or shared).
 *
 * @param item {NodeSelectorItem} - The NodeSelectorItem to validate.
 * @returns {boolean} True if the item is a component, false otherwise.
 */
function isItemComponent(item: NodeSelectorItem): boolean {
	return Boolean(
		// There are 3 scenarios when an item is considered a component:
		// 1. It has the 'component' property (embedded component).
		// 2. It has an 'include' property that starts with '/site/' (shared component).
		// 3. It has an 'include' property that does not point to an editable asset (shared component).
		item.component || (item.include && (item.include.startsWith('/site/') || !isEditableAsset(item.include)))
	);
}

/**
 * Validates and separates new items into valid and duplicate categories.
 * When allowDuplicates is true, validItems includes all items (existing + new, including duplicates).
 * When allowDuplicates is false, validItems excludes duplicate new items.
 *
 * @param newItems {NodeSelectorItem[]} - The array of new items to validate.
 * @param items {NodeSelectorItem[]} - The existing array of items to compare against.
 * @param allowDuplicates {boolean} - A flag indicating whether duplicates are allowed.
 * @returns {Object} An object containing two arrays:
 *   - `validItems`: All existing items plus new items (includes duplicates if allowDuplicates is true).
 *   - `duplicateItems`: The array of items that were identified as duplicates.
 */
function validateNewItems(
	newItems: NodeSelectorItem[],
	items: NodeSelectorItem[],
	allowDuplicates: boolean
): {
	validItems: NodeSelectorItem[];
	duplicateItems: NodeSelectorItem[];
} {
	const validItems: NodeSelectorItem[] = [...items];
	const duplicateItems: NodeSelectorItem[] = [];

	newItems.forEach((newItem) => {
		const isDuplicate = validItems.find((item) => item.key === newItem.key);
		if (isDuplicate) {
			duplicateItems.push(newItem);
			if (allowDuplicates) validItems.push(newItem);
		} else {
			validItems.push(newItem);
		}
	});

	return { validItems, duplicateItems };
}

/**
 * Displays a warning message for duplicate items that were not added.
 *
 * @param dispatch {ReduxDispatch} - The Redux dispatch function used to trigger the alert.
 * @param duplicateItems {NodeSelectorItem[]} - An array of duplicate items that were not added.
 */
function showDuplicatesWarning(dispatch: ReduxDispatch, duplicateItems: NodeSelectorItem[]) {
	if (duplicateItems.length) {
		showAlert({
			message: getCurrentIntl().formatMessage({
				defaultMessage: 'The following items are duplicates and were not added:'
			}),
			children: (
				<List>
					{duplicateItems.map((item) => (
						<ListItemText
							key={item.key}
							primary={item.value}
							secondary={item.include}
							slotProps={{
								primary: { noWrap: true },
								secondary: { noWrap: true }
							}}
						/>
					))}
				</List>
			),
			dispatch
		});
	}
}

export default NodeSelector;

/**
 * An embedded component has no ContentItem of its own. When the parent form has one (edit of a saved
 * item), workflow/publishing chrome can borrow it; create forms have no store item, so only the label
 * and type icon are shown.
 */
function EmbeddedItemDisplay({ label, showWorkflowState }: { label: string; showWorkflowState: boolean }) {
	const contextItem = useFormItem();
	const showState = Boolean(showWorkflowState && contextItem?.stateMap);
	return (
		<ItemDisplay
			// Create forms have no store item; ItemDisplay returns null for a nullish `item`, so fall
			// back to a minimal stub. State icons stay off via `showState` when there is no stateMap.
			item={{
				...(contextItem ?? { path: '', mimeType: 'application/xml' }),
				label,
				systemType: 'component'
			}}
			showWorkflowState={showState}
			showPublishingTarget={showState}
			showNavigableAsLinks={false}
		/>
	);
}
