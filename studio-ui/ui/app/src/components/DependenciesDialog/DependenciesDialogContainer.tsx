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

import { useSpreadState } from '../../hooks/useSpreadState';
import { DependenciesDialogBaseProps, DependenciesDialogContainerProps, dialogInitialState } from './utils';
import React, { useCallback, useEffect, useState } from 'react';
import { ApiResponse } from '../../models/ApiResponse';
import { useActiveSiteId } from '../../hooks/useActiveSiteId';
import { useSelection } from '../../hooks/useSelection';
import { useDispatch } from 'react-redux';
import { ContentItem } from '../../models/Item';
import { pushDialog } from '../../state/actions/dialogStack';
import { createComponentId } from '../../utils/system';
import { batchActions } from '../../state/actions/misc';
import { fetchItemVersions } from '../../state/actions/versions';
import { getRootPath } from '../../utils/path';
import { fetchDependant, fetchSimpleDependencies } from '../../services/dependencies';
import { isEditableAsset, openItemEditor } from '../../utils/content';
import DependenciesDialogUI from './DependenciesDialogUI';
import useMount from '../../hooks/useMount';
import { map, switchMap } from 'rxjs/operators';
import { fetchContentItems } from '../../services/content';
import { of } from 'rxjs';
import { extractErrorPayload } from '../../utils/ajax';

export function DependenciesDialogContainer(props: DependenciesDialogContainerProps) {
	const { item, dependenciesShown = 'depends-on-me', rootPath } = props;
	const [dialog, setDialog] = useSpreadState({
		...dialogInitialState,
		item,
		dependenciesShown
	});
	const [deps, setDeps] = useState(null);
	const [error, setError] = useState<ApiResponse>(null);
	const siteId = useActiveSiteId();
	const authoringBase = useSelection<string>((state) => state.env.authoringBase);
	const [contextMenu, setContextMenu] = useSpreadState({
		el: null,
		dependency: null
	});
	const dispatch = useDispatch();

	const handleEditorDisplay = (item: ContentItem) => {
		openItemEditor(item, authoringBase, siteId, dispatch);
	};

	const handleHistoryDisplay = (item: ContentItem) => {
		dispatch(
			batchActions([
				fetchItemVersions({
					item,
					rootPath: getRootPath(item.path)
				}),
				pushDialog({
					component: createComponentId('HistoryDialog')
				})
			])
		);
	};

	const getDepsItems = useCallback(
		(siteId: string, path: string, dependenciesShown: string, newItem?: boolean) => {
			if (dependenciesShown === 'depends-on') {
				if (dialog.dependantItems === null || newItem) {
					fetchDependant(siteId, path)
						.pipe(
							map((lightItems) => (lightItems ?? []).map((item) => item.path)),
							// Items of type 'ContentItem' are needed in this component (fetchDependant returns LightItem[])
							// ContentItems are needed to display the proper set of actions on each item.
							switchMap((paths) => (paths.length ? fetchContentItems(siteId, paths) : of([])))
						)
						.subscribe({
							next: (response) => {
								const dependantItems = response;
								setDialog({
									dependantItems,
									...(newItem ? { dependencies: null } : {})
								});
								setDeps(dependantItems);
							},
							error: (error) => setError(extractErrorPayload(error))
						});
				} else {
					setDeps(dialog.dependantItems);
				}
			} else {
				if (dialog.dependencies === null || newItem) {
					fetchSimpleDependencies(siteId, path)
						.pipe(
							map((lightItems) => (lightItems ?? []).map((item) => item.path)),
							// Items of type 'ContentItem' are needed in this component (fetchSimpleDependencies returns LightItem[])
							// ContentItems are needed to display the proper set of actions on each item.
							switchMap((paths) => (paths.length ? fetchContentItems(siteId, paths) : of([])))
						)
						.subscribe(
							(response) => {
								const dependencies = response;
								setDialog({
									dependencies,
									...(newItem ? { dependantItems: null } : {})
								});
								setDeps(dependencies);
							},
							(error) => setError(extractErrorPayload(error))
						);
				} else {
					setDeps(dialog.dependencies);
				}
			}
		},
		[dialog.dependantItems, dialog.dependencies, setDialog]
	);

	useEffect(() => {
		setDialog({ item });
	}, [item, setDialog]);

	useEffect(() => {
		setDialog({ dependenciesShown });
	}, [dependenciesShown, setDialog]);

	useMount(() => {
		getDepsItems(siteId, item.path, dependenciesShown, true);
	});

	const setCompactView = (active: boolean) => {
		setDialog({ compactView: active });
	};

	const setShowTypes = (showTypes: string) => {
		setDialog({ showTypes });
	};

	const setItem = (item: ContentItem) => {
		setDialog({ item });
		getDepsItems(siteId, item.path, dialog.dependenciesShown, true);
	};

	const setDependenciesShow = (dependenciesShown: DependenciesDialogBaseProps['dependenciesShown']) => {
		setDeps(null);
		setDialog({ dependenciesShown });
		getDepsItems(siteId, dialog.item.path, dependenciesShown);
	};

	const handleContextMenuClick = (event: React.MouseEvent<HTMLButtonElement>, dependency: ContentItem) => {
		setContextMenu({
			el: event.currentTarget,
			dependency
		});
	};

	const handleContextMenuClose = () => {
		setContextMenu({
			el: null,
			dependency: null
		});
	};

	return (
		<DependenciesDialogUI
			dependencies={deps}
			item={dialog.item}
			rootPath={rootPath}
			setItem={setItem}
			compactView={dialog.compactView}
			setCompactView={setCompactView}
			showTypes={dialog.showTypes}
			setShowTypes={setShowTypes}
			dependenciesShown={dialog.dependenciesShown}
			setDependenciesShown={setDependenciesShow}
			isEditableItem={isEditableAsset}
			handleEditorDisplay={handleEditorDisplay}
			handleHistoryDisplay={handleHistoryDisplay}
			contextMenu={contextMenu}
			handleContextMenuClick={handleContextMenuClick}
			handleContextMenuClose={handleContextMenuClose}
			error={error}
		/>
	);
}

export default DependenciesDialogContainer;
