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

import { ViewVersionDialogContainerProps } from './utils';
import DialogBody from '../DialogBody/DialogBody';
import React, { createContext, useEffect, useMemo, useRef, useState } from 'react';
import { fetchContentByCommitId } from '../../services/content';
import useActiveSiteId from '../../hooks/useActiveSiteId';
import { useContentTypes } from '../../hooks/useContentTypes';
import { getContentInstanceValueFromProp, parseContentXML } from '../../utils/content';
import { fromString } from '../../utils/xml';
import { ApiResponseErrorState } from '../ApiResponseErrorState';
import { LoadingState } from '../LoadingState';
import Box from '@mui/material/Box';
import { ResizeableDrawer } from '../ResizeableDrawer';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import List from '@mui/material/List';
import ContentFieldView from './ContentFieldView';
import { FormattedMessage, useIntl } from 'react-intl';
import { getStudioContentInternalFields } from '../../utils/contentType';
import FieldVersionToolbar from '../CompareVersionsDialog/FieldVersionToolbar';
import {
	initialFieldViewState,
	useVersionsDialogContext,
	VersionsDialogContextProps
} from '../CompareVersionsDialog/VersionsDialogContext';
import Button from '@mui/material/Button';
import { ErrorBoundary } from '../ErrorBoundary';
import { FieldAccordionPanel } from '../CompareVersionsDialog/FieldAccordionPanel';
import { ApiResponse, ContentTypeField } from '../../models';
import ContentInstance from '../../models/ContentInstance';
import { extractErrorPayload } from '../../utils/ajax';
import useActiveUser from '../../hooks/useActiveUser';
import { getViewVersionDialogViewModes, setViewVersionDialogViewModes } from '../../utils/state';
import TextView from './FieldTypesViews/TextView';

const VersionDialogContext = createContext(null);

export function ViewVersionDialogContainer(props: ViewVersionDialogContainerProps) {
	const { version, showXml, data: preFetchedData, error } = props;
	const [content, setContent] = useState<ContentInstance>(preFetchedData?.content);
	const [xml, setXml] = useState<string>(preFetchedData?.xml);
	const [fetchError, setFetchError] = useState<ApiResponse>(null);
	// A new version must not keep the previous body on screen while its request is in flight.
	const versionKey = version ? `${version.path}\0${version.versionNumber}` : '';
	const [trackedVersionKey, setTrackedVersionKey] = useState(versionKey);
	if (versionKey !== trackedVersionKey) {
		setTrackedVersionKey(versionKey);
		setContent(null);
		setXml(null);
		setFetchError(null);
	}
	const siteId = useActiveSiteId();
	const contentTypesById = useContentTypes();
	const { formatMessage } = useIntl();
	const contentTypeFields: ContentTypeField[] = useMemo(() => {
		return content && (preFetchedData?.fields || contentTypesById?.[content.craftercms.contentTypeId].fields)
			? [
					...Object.values(preFetchedData?.fields ?? contentTypesById?.[content.craftercms.contentTypeId].fields),
					...(content.craftercms ? getStudioContentInternalFields(formatMessage) : [])
				]
			: [];
	}, [content, contentTypesById, formatMessage, preFetchedData?.fields]);
	const [{ fieldsViewState }] = useVersionsDialogContext();
	const isViewDataReady = Boolean(content && xml);
	const [selectedField, setSelectedField] = useState<ContentTypeField>(null);
	const context = useMemo(() => ({ content, fields: contentTypeFields }), [content, contentTypeFields]);
	const sidebarRefs = useRef({});
	const fieldsRefs = useRef({});
	const fieldsViewStateRef = useRef<VersionsDialogContextProps['fieldsViewState']>(undefined);
	fieldsViewStateRef.current = fieldsViewState;
	const { username } = useActiveUser();
	const [accordionView, setAccordionView] = useState<boolean>(getViewVersionDialogViewModes(username) ?? false);

	useEffect(() => {
		if (preFetchedData) {
			setContent(preFetchedData.content);
			setXml(preFetchedData.xml);
		}
	}, [preFetchedData]);

	useEffect(() => {
		if (version) {
			const subscription = fetchContentByCommitId(siteId, version.path, version.versionNumber).subscribe({
				next: (content) => {
					setContent(parseContentXML(fromString(content as string), version.path, contentTypesById, {}));
					setXml(content as string);
					setFetchError(null);
				},
				error: (err) => {
					setFetchError(extractErrorPayload(err));
				}
			});
			// Unsubscribing cancels the request and drops results for a previous version or site.
			return () => subscription.unsubscribe();
		}
	}, [version, siteId, contentTypesById]);

	useEffect(() => {
		if (contentTypeFields?.length) {
			setSelectedField(contentTypeFields[0]);
		}
	}, [contentTypeFields]);

	useEffect(() => {
		contentTypeFields?.forEach((field) => {
			sidebarRefs.current[field.id] = React.createRef<HTMLDivElement>();
			fieldsRefs.current[field.id] = React.createRef<HTMLDivElement>();
			fieldsViewStateRef.current[field.id] = initialFieldViewState;
		});
	}, [contentTypeFields]);

	const onSelectField = (field: ContentTypeField) => {
		setSelectedField(field);
		sidebarRefs.current[field.id].current?.scrollIntoView({ behavior: 'smooth' });
	};

	const onSelectFieldFromList = (field: ContentTypeField) => {
		if (accordionView) {
			fieldsRefs.current[field.id].current?.scrollIntoView({ behavior: 'smooth' });
		}
		setSelectedField(field);
	};

	const onSetAccordionView = (value: boolean) => {
		setAccordionView(value);
		setViewVersionDialogViewModes(username, value);
	};

	return (
		<DialogBody sx={{ overflow: 'auto', minHeight: '50vh', p: 0 }}>
			<VersionDialogContext.Provider value={context}>
				{fetchError || error ? (
					<ApiResponseErrorState error={fetchError ?? error} />
				) : !isViewDataReady ? (
					<LoadingState />
				) : showXml ? (
					<TextView xml={xml} editorProps={{ height: '100%' }} />
				) : (
					<>
						<ResizeableDrawer
							open={true}
							width={280}
							sxs={{
								drawerBody: {
									display: 'flex',
									flexDirection: 'column',
									overflowY: 'inherit'
								},
								drawerPaper: {
									overflow: 'hidden',
									position: 'absolute'
								}
							}}
						>
							<List sx={{ flexGrow: 1, overflow: 'auto', p: 0 }}>
								{contentTypeFields.map((field) => (
									<ListItemButton
										key={field.id}
										onClick={() => onSelectFieldFromList(field)}
										selected={selectedField?.id === field.id}
										ref={sidebarRefs.current[field.id]}
									>
										<ListItemText primary={field.name} secondary={`${field.id} - ${field.type}`} sx={{ m: 0 }} />
									</ListItemButton>
								))}
							</List>
							<Box
								sx={{
									width: '100%',
									borderTop: 1,
									borderColor: 'divider'
								}}
							>
								<Button onClick={() => onSetAccordionView(!accordionView)}>
									{accordionView ? (
										<FormattedMessage defaultMessage="Single Field" />
									) : (
										<FormattedMessage defaultMessage="All Fields" />
									)}
								</Button>
							</Box>
						</ResizeableDrawer>
						<Box sx={{ marginLeft: '280px', height: '100%', overflowY: 'auto', p: 2 }}>
							<ErrorBoundary>
								{accordionView ? (
									contentTypeFields.map((field) => (
										<FieldAccordionPanel
											key={field.id}
											field={field}
											fieldRef={fieldsRefs.current[field.id]}
											selected={selectedField?.id === field.id}
											summary={
												<FieldVersionToolbar
													field={field}
													contentTypeFields={contentTypeFields}
													showFieldsNavigation={false}
													isDiff={false}
													justContent={true}
												/>
											}
											details={
												<ContentFieldView
													content={content && getContentInstanceValueFromProp(content, field.id)}
													field={field}
													xml={xml}
													onSelectField={onSelectField}
													dynamicHeight
												/>
											}
										/>
									))
								) : selectedField ? (
									<>
										<FieldVersionToolbar
											field={selectedField}
											contentTypeFields={contentTypeFields}
											isDiff={false}
											onSelectField={onSelectField}
										/>
										<Box
											sx={{
												height: 'calc(100% - 68px)',
												display: 'flex',
												flexDirection: 'column'
											}}
										>
											<ContentFieldView
												content={content && getContentInstanceValueFromProp(content, selectedField.id)}
												field={selectedField}
												xml={xml}
												onSelectField={onSelectField}
											/>
										</Box>
									</>
								) : (
									<></>
								)}
							</ErrorBoundary>
						</Box>
					</>
				)}
			</VersionDialogContext.Provider>
		</DialogBody>
	);
}

export default ViewVersionDialogContainer;
