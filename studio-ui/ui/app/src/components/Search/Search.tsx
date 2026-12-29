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

import { CheckedFilter, initialSearchParameters, SearchProps, serializeSearchFilters, useSearchState } from './utils';
import SearchUI from '../SearchUI';
import React, { useEffect, useMemo, useState } from 'react';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import { Subject } from 'rxjs';
import { useSpreadState } from '../../hooks/useSpreadState';
import { Filter } from '../../models/Search';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { reversePluckProps } from '../../utils/object';
import LookupTable from '../../models/LookupTable';
import { UNDEFINED } from '../../utils/constants';
import useMount from '../../hooks/useMount';
import { createPresenceTable } from '../../utils/array';

export function Search(props: SearchProps) {
	const {
		mode = 'default',
		onSelect,
		embedded = false,
		onAcceptSelection,
		onClose,
		initialParameters: initialParametersProp,
		preselectedPaths = [],
		disableChangePreselected = true
	} = props;
	const preselectedLookup = createPresenceTable(preselectedPaths);

	// region State
	const [filters, setFilters] = useSpreadState({
		sortBy: initialParametersProp?.sortBy,
		sortOrder: initialParametersProp?.sortOrder
	});
	const [keyword, setKeyword] = useState('');
	const [checkedFilters, setCheckedFilters] = useState<LookupTable<CheckedFilter>>({});
	const [searchParameters, setSearchParameters] = useSpreadState({
		...initialSearchParameters,
		...initialParametersProp
	});
	// endregion

	// region Hooks
	const theme = useTheme();
	const onSearch$ = useMemo(() => new Subject<string>(), []);
	const desktopScreen = useMediaQuery(theme.breakpoints.up('md'));
	const {
		error,
		isFetching,
		areAllSelected,
		selected,
		onActionClicked,
		selectionOptions,
		onHeaderButtonClick,
		handleClearSelected,
		handleSelect,
		handleSelectAll,
		onPreview,
		guestBase,
		searchResults,
		selectedPath,
		clearPath,
		onSelectedPathChanges,
		drawerOpen,
		toggleDrawer,
		currentView,
		handleChangeView
	} = useSearchState({
		searchParameters,
		preselectedPaths,
		disableChangePreselected,
		onSelect
	});

	useMount(() => {
		// Set initial filters coming from props to checkedFilters
		setCheckedFilters(serializeSearchFilters(initialParametersProp?.filters));
	});
	// endregion

	// region Callbacks

	const clearFilter = (facet: string) => {
		setSearchParameters({ filters: { ...searchParameters.filters, [facet]: undefined }, offset: 0 });
		setCheckedFilters({ ...reversePluckProps(checkedFilters, facet) });
	};

	const clearFilters = () => {
		setCheckedFilters({});
		// TODO: Should change the path clearing to depend on a more specific prop (e.g. `pathLock`)
		if (mode !== 'select') {
			handleFilterChange({ name: 'path', value: UNDEFINED });
			onSelectedPathChanges(UNDEFINED);
			clearPath();
		}
		setSearchParameters({ ...initialSearchParameters });
	};

	const handleFilterChange = (filter: Filter, isFilter?: boolean) => {
		switch (filter.name) {
			case 'path':
			case 'sortBy':
			case 'sortOrder': {
				setFilters({ [filter.name]: filter.value });
				setSearchParameters({ [filter.name]: filter.value, offset: 0 });
				break;
			}
			default: {
				const filters = { ...searchParameters.filters };
				if (filter.value.includes('TODATE')) {
					let id = filter.value.split('ID');
					let range = id[0].split('TODATE');
					filters[filter.name] = {
						date: true,
						id: id[1],
						min: range[0] !== 'null' ? range[0] : null,
						max: range[1] !== 'null' ? range[1] : null
					};
					setCheckedFilters({ ...checkedFilters, [filter.name]: filter.value });
				} else if (filter.value.includes('TO')) {
					let range = filter.value.split('TO');
					filters[filter.name] = {
						min: range[0] !== null && range[0] !== '' ? range[0] : null,
						max: range[1] !== null && range[1] !== '' ? range[1] : null
					};
					setCheckedFilters({ ...checkedFilters, [filter.name]: filter.value });
				} else {
					// for this filters checkedFilters is already handle on onCheckedFiltersChanges
					filters[filter.name] = filter.value;
				}
				setSearchParameters({ filters, offset: 0 });
				break;
			}
		}
	};

	const handleSearchKeyword = (keyword: string) => {
		setKeyword(keyword);
		onSearch$.next(keyword);
	};

	const handleChangePage = (event: React.MouseEvent<HTMLButtonElement, MouseEvent> | null, newPage: number) => {
		setSearchParameters({ offset: newPage * searchParameters.limit });
	};

	const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
		// A later page's offset can sit past the new last page, which would show no rows and an empty status.
		setSearchParameters({ limit: parseInt(event.target.value, 10), offset: 0 });
	};

	const onCheckedFiltersChanges = (checkedFilters: LookupTable<CheckedFilter>) => {
		setCheckedFilters(checkedFilters);
	};

	// endregion

	// region Effects
	useEffect(() => {
		const subscription = onSearch$.pipe(debounceTime(400), distinctUntilChanged()).subscribe((keywords: string) => {
			// Standalone Search drops offset from the URL when the query changes. Keep the same first page here.
			setSearchParameters({ keywords, offset: 0 });
		});
		return () => subscription.unsubscribe();
	}, [onSearch$, setSearchParameters]);

	useEffect(() => {
		// A refresh can shrink the total while a later page is still requested. That response has a
		// positive total and no rows, so SearchUI leaves the status empty and the caption reads past the end.
		// Recover only from the response for the offset currently requested: a superseded later-page
		// response can be empty even when the page the user moved to is still valid.
		const currentOffset = searchParameters.offset ?? 0;
		if (
			searchResults != null &&
			(searchResults.offset ?? 0) === currentOffset &&
			searchResults.total > 0 &&
			searchResults.items.length === 0 &&
			currentOffset > 0
		) {
			setSearchParameters({ offset: 0 });
		}
	}, [searchResults, searchParameters.offset, setSearchParameters]);
	// endregion

	return (
		<SearchUI
			error={error}
			isFetching={isFetching}
			sortBy={filters.sortBy}
			sortOrder={filters.sortOrder}
			currentView={currentView}
			embedded={embedded}
			keyword={keyword}
			mode={mode}
			checkedFilters={checkedFilters}
			desktopScreen={desktopScreen}
			drawerOpen={drawerOpen}
			searchResults={searchResults}
			selectedPath={selectedPath}
			clearFilter={clearFilter}
			toggleDrawer={toggleDrawer}
			clearFilters={clearFilters}
			handleChangeView={handleChangeView}
			handleFilterChange={handleFilterChange}
			handleSearchKeyword={handleSearchKeyword}
			onSelectedPathChanges={onSelectedPathChanges}
			onCheckedFiltersChanges={onCheckedFiltersChanges}
			areAllSelected={areAllSelected}
			guestBase={guestBase}
			handleChangePage={handleChangePage}
			handleChangeRowsPerPage={handleChangeRowsPerPage}
			handleClearSelected={handleClearSelected}
			handleSelect={handleSelect}
			handleSelectAll={handleSelectAll}
			onAcceptSelection={onAcceptSelection}
			onActionClicked={onActionClicked}
			onClose={onClose}
			onHeaderButtonClick={onHeaderButtonClick}
			onPreview={onPreview}
			searchParameters={searchParameters}
			selected={selected}
			selectionOptions={selectionOptions}
			preselectedLookup={preselectedLookup}
			disableChangePreselected={disableChangePreselected}
		/>
	);
}

export default Search;
