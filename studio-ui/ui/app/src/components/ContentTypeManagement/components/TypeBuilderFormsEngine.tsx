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

import React, { createElement, useEffect, useMemo, useRef, useState } from 'react';
import {
	FormsEngineFormApiContextProps,
	FormsEngineFormContextApi,
	ItemMetaContext,
	StableFormContext,
	StableFormContextProps,
	StableGlobalContext,
	useStableFormContext
} from '../../FormsEngine/lib/formsEngineContext';
import Box from '@mui/material/Box';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';
import { FormattedList, FormattedMessage, useIntl } from 'react-intl';
import Link from '@mui/material/Link';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import NavigateNextIcon from '@mui/icons-material/NavigateNextRounded';
import Tooltip from '@mui/material/Tooltip';
import IconButton from '@mui/material/IconButton';
import DriveFileMoveOutlined from '@mui/icons-material/DriveFileMoveOutlined';
import { XmlKeys } from '../../FormsEngine/lib/formConsts';
import DeleteRounded from '@mui/icons-material/DeleteRounded';
import Divider from '@mui/material/Divider';
import Button from '@mui/material/Button';
import ListItem from '@mui/material/ListItem';
import SwapCallsOutlined from '@mui/icons-material/SwapCallsOutlined';
import ListItemIcon from '@mui/material/ListItemIcon';
import ContentTypeFieldIcon from '../../../icons/ContentTypeField';
import ListItemText from '@mui/material/ListItemText';
import SectionAccordion from '../../FormsEngine/components/SectionAccordion';
import { renderFieldControl } from '../../FormsEngine/lib/renderControl';
import FormBackToTop from '../../FormsEngine/components/FormBackToTop';
import type {
	ContentType,
	ContentTypeField,
	ContentTypeSection,
	DataSource,
	NewContentTypeField
} from '../../../models/ContentType';
import {
	fooStableGlobalContext,
	getFieldFromType,
	PartialContentType,
	type readOnlyFieldIdsType,
	readOnlyFieldsIds
} from '../utils';
import ErrorBoundary from '../../ErrorBoundary/ErrorBoundary';
import Alert from '@mui/material/Alert';
import { controlMap } from '../controlMap';
import { ConfirmDropdown } from '../../ConfirmDropdown';
import { MoveFieldToSectionDialog } from './MoveFieldToSectionDialog';
import { useEnhancedDialogState } from '../../../hooks/useEnhancedDialogState';
import { SwapFieldDialog } from './SwapFieldDialog';
import { nanoid } from 'nanoid';
import MoveDownIcon from '@mui/icons-material/MoveDown';
import { findFieldsReferencingDataSource } from './editTypeWorkingCopy';
import { ReorderFieldsDialog, type ReorderFieldsDialogProps } from './ReorderFieldsDialog';
import AddCircleOutlineOutlinedIcon from '@mui/icons-material/AddCircleOutlineOutlined';
import { RepeatFieldContext } from '../repeatFieldContext';

interface TypeModeProps {
	type: ContentType;
}

interface FieldModeProps {
	field: ContentTypeField;
	fieldIdPath: string;
	sectionId: string;
	controlDescriptor: PartialContentType;
	isPanelReady?: boolean;
	onDeleteField(fieldIdPath: string, sectionId: string): void;
	onMoveFieldToSection(
		fieldIdPath: string,
		originSectionId: string,
		newSectionId: string,
		fieldIndex: number,
		isTargetRepeatGroup: boolean
	): void;
	onSwapField(fieldId: string, sectionId: string, newField: PartialContentType): void;
	onReorderRepGroupFields?(fields: ReorderFieldsDialogProps['fields'], fieldIdPath: string, sectionId: string): void;
	performCurrentFormErrorCheckAndWarning(): boolean | Promise<boolean>;
}

interface SectionModeProps {
	section: ContentTypeSection;
	isMainSection: boolean;
	onDeleteSection(section: ContentTypeSection): void;
	onReorderSectionFields?(fields: ReorderFieldsDialogProps['fields'], sectionId: string): void;
	onOpenInsertFieldDialog?(sectionId: string, fieldPath?: string): void;
}

interface DataSourceModeProps {
	dataSource: DataSource;
	onDeleteDataSource(dataSourceId: string): void;
}

interface BaseProps extends Partial<FieldModeProps & SectionModeProps & DataSourceModeProps & TypeModeProps> {
	virtualType: ContentType;
	formApiContext: FormsEngineFormApiContextProps;
	stableFormContext: StableFormContextProps;
	onReorderTypeSections?(fields: ReorderFieldsDialogProps['fields']): void;
	onClose(): void | Promise<void>;
}

export type FieldFormViewProps = BaseProps & (TypeModeProps | FieldModeProps | SectionModeProps | DataSourceModeProps);

const typesWarnedAboutMissingSectionIds = new WeakSet<ContentType>();
const fallbackKeysBySection = new WeakMap<ContentTypeSection, string>();

/** Key for a section accordion. Uses the section id, or a stable generated key when the section has none. */
function getSectionKey(typeId: string, virtualType: ContentType, section: ContentTypeSection): string {
	if (section.id) return `${typeId}-${section.id}`;
	if (!typesWarnedAboutMissingSectionIds.has(virtualType)) {
		typesWarnedAboutMissingSectionIds.add(virtualType);
		console.warn(`Section "${section.title}" has no id. Using a generated key for it instead.`);
	}
	// Tied to the section object rather than its position, so reordering sections doesn't remount them.
	if (!fallbackKeysBySection.has(section)) fallbackKeysBySection.set(section, nanoid());
	return `${typeId}-${fallbackKeysBySection.get(section)}`;
}

function FieldFormViewBody(props: FieldFormViewProps) {
	const { virtualType, isPanelReady = true, onClose } = props;
	const containerRef = useRef<HTMLDivElement>(undefined);
	const stableFormContext = useStableFormContext();
	// We're using nanoid to generate a unique ID for the typeId. This is to ensure that the component re-renders
	// when the virtualType changes, so the autoFocus is set properly when the new set of fields render.
	const [typeId, setTypeId] = useState<string>(undefined);
	const isReadOnlyField = props.field && readOnlyFieldsIds.includes(props.field.id as readOnlyFieldIdsType);

	useEffect(() => {
		containerRef.current.scroll({ top: 0, behavior: 'smooth' });
		setTypeId(nanoid());
	}, [virtualType]);

	return (
		<Box
			sx={{
				height: 'var(--container-height)',
				display: 'flex',
				flexDirection: 'column'
			}}
		>
			<Box
				sx={{
					display: 'flex',
					justifyContent: 'space-between',
					alignItems: 'center',
					py: 2,
					px: 3
				}}
			>
				<Box
					sx={{
						display: 'flex',
						flexDirection: 'column',
						position: 'sticky',
						top: '0'
					}}
				>
					<Typography variant="h6">{pickPanelTitleByMode(props)}</Typography>
					{createElement(FieldBreadcrumbs, props)}
				</Box>
				<Box
					sx={{
						display: 'flex',
						alignItems: 'center'
					}}
				>
					{createElement(FieldActions, props)}
					{createElement(SectionActions, props)}
					{createElement(DataSourceActions, props)}
					{createElement(ContentTypeActions, props)}
					<Divider sx={{ ml: 1, mr: 2 }} orientation="vertical" flexItem />
					<Button variant="outlined" onClick={onClose}>
						<FormattedMessage defaultMessage="Done" />
					</Button>
				</Box>
			</Box>
			<Container ref={containerRef} maxWidth="md" sx={{ overflow: 'auto', flex: 1 }}>
				{createElement(FieldSwapper, props)}
				{isPanelReady &&
					virtualType.sections.map((section, sectionIndex) => (
						<SectionAccordion
							key={getSectionKey(typeId, virtualType, section)}
							section={section}
							colorize={false}
							renderControl={(fieldId, fieldIndex) => {
								const field = virtualType.fields[fieldId];
								if (!field)
									return (
										<Alert key={fieldId} severity="error">
											Field {fieldId} not found
										</Alert>
									);
								return renderFieldControl(
									field,
									stableFormContext.atoms.valueByFieldId,
									sectionIndex === 0 && fieldIndex === 0,
									field.id === 'id' && isReadOnlyField,
									virtualType,
									controlMap
								);
							}}
						/>
					))}
				<FormBackToTop containerRef={containerRef} />
			</Container>
		</Box>
	);
}

export function TypeBuilderFormsEngine(props: FieldFormViewProps) {
	const { stableFormContext, formApiContext } = props;
	const itemMetaContext = stableFormContext.itemMeta;
	const repeatChildFields = useMemo(
		() =>
			props.field?.type === 'repeat'
				? Object.values(props.field.fields ?? {}).filter((child) => Boolean(child?.id))
				: [],
		[props.field]
	);
	return (
		<ErrorBoundary>
			<StableGlobalContext.Provider value={fooStableGlobalContext}>
				<FormsEngineFormContextApi.Provider value={formApiContext}>
					<StableFormContext.Provider value={stableFormContext}>
						<ItemMetaContext.Provider value={itemMetaContext}>
							<RepeatFieldContext.Provider value={repeatChildFields}>
								{createElement(FieldFormViewBody, props)}
							</RepeatFieldContext.Provider>
						</ItemMetaContext.Provider>
					</StableFormContext.Provider>
				</FormsEngineFormContextApi.Provider>
			</StableGlobalContext.Provider>
		</ErrorBoundary>
	);
}

function FieldBreadcrumbs(props: FieldFormViewProps): React.ReactNode {
	if (!props.field) return;
	const fieldPathIds = props.fieldIdPath?.split('.') ?? [];
	return (
		fieldPathIds.length > 1 && (
			<Breadcrumbs separator={<NavigateNextIcon fontSize="small" />}>
				{fieldPathIds.map((id) => {
					// Retrieve the fieldPathId by removing everything after `id` in fieldPathIds
					const currentFieldPathId = fieldPathIds.slice(0, fieldPathIds.indexOf(id) + 1).join('.');
					const currentField = props.type ? getFieldFromType(props.type, currentFieldPathId) : undefined;
					return (
						<Typography variant="body2" key={id}>
							{currentField?.name ?? id}
						</Typography>
					);
				})}
			</Breadcrumbs>
		)
	);
}

function FieldActions(props: FieldFormViewProps): React.JSX.Element {
	const {
		field,
		fieldIdPath,
		sectionId,
		controlDescriptor,
		onDeleteField,
		onMoveFieldToSection,
		type,
		onReorderRepGroupFields,
		performCurrentFormErrorCheckAndWarning
	} = props;
	const { formatMessage } = useIntl();
	const [openMoveFieldDialog, setOpenMoveFieldDialog] = useState(false);
	const [openReorderFieldsDialog, setOpenReorderFieldsDialog] = useState(false);
	if (!field) return;
	const fields = Object.values(field.fields ?? {}).map((f) => ({ key: f.id, value: f.name })) || [];

	const onOpenMoveFieldDialog = async () => {
		if (!(await performCurrentFormErrorCheckAndWarning())) return;
		setOpenMoveFieldDialog(true);
	};

	const handleMoveFieldToSection: FieldFormViewProps['onMoveFieldToSection'] = (
		fieldId,
		originSectionId,
		newSectionId,
		fieldIndex,
		isRepeatGroup
	) => {
		setOpenMoveFieldDialog(false);
		onMoveFieldToSection?.(fieldIdPath, originSectionId, newSectionId, fieldIndex, isRepeatGroup);
	};

	const onReorderFields = (newFields: ReorderFieldsDialogProps['fields']) => {
		setOpenReorderFieldsDialog(false);
		onReorderRepGroupFields?.(newFields, fieldIdPath, sectionId);
	};
	const reorderFieldsLabel = formatMessage(
		{ defaultMessage: 'Reorder fields in {fieldName}' },
		{ fieldName: field.name }
	);
	const moveFieldLabel = formatMessage(
		{ defaultMessage: 'Move {fieldName} to another section' },
		{ fieldName: field.name }
	);
	const deleteFieldLabel = formatMessage({ defaultMessage: 'Delete {fieldName}' }, { fieldName: field.name });

	return (
		<>
			{field.type === 'repeat' && Object.keys(field.fields ?? {}).length > 0 && (
				<Tooltip title={reorderFieldsLabel}>
					<IconButton onClick={() => setOpenReorderFieldsDialog(true)} aria-label={reorderFieldsLabel}>
						<MoveDownIcon />
					</IconButton>
				</Tooltip>
			)}
			<Tooltip title={moveFieldLabel}>
				<IconButton onClick={() => onOpenMoveFieldDialog()} aria-label={moveFieldLabel}>
					<DriveFileMoveOutlined />
				</IconButton>
			</Tooltip>
			{field.id !== XmlKeys.internalName && field.id !== XmlKeys.fileName && (
				<ConfirmDropdown
					icon={DeleteRounded}
					iconTooltip={deleteFieldLabel}
					confirmHelperText={
						!(field as NewContentTypeField).NEW ? (
							<FormattedMessage
								defaultMessage={'Delete "{fieldName} ({fieldId})"?'}
								values={{
									fieldName: field.name,
									fieldId: field.id
								}}
							/>
						) : (
							<FormattedMessage defaultMessage="Delete new field?" />
						)
					}
					cancelText={<FormattedMessage defaultMessage="No" />}
					confirmText={<FormattedMessage defaultMessage="Yes" />}
					onConfirm={() => onDeleteField?.(fieldIdPath, sectionId)}
				/>
			)}
			<MoveFieldToSectionDialog
				fieldIdPath={fieldIdPath}
				field={field}
				sectionId={sectionId}
				type={type}
				controlDescriptor={controlDescriptor}
				open={openMoveFieldDialog}
				onClose={() => setOpenMoveFieldDialog(false)}
				onMoveFieldToSection={handleMoveFieldToSection}
			/>
			<ReorderFieldsDialog
				fields={fields}
				open={openReorderFieldsDialog}
				onClose={() => setOpenReorderFieldsDialog(false)}
				onReorderFields={onReorderFields}
			/>
		</>
	);
}

const fileNameTypeIds = ['file-name', 'auto-filename'];

function FieldSwapper(props: FieldFormViewProps): React.JSX.Element {
	const { field, fieldIdPath, sectionId, controlDescriptor, onSwapField } = props;
	const { formatMessage } = useIntl();
	const swapFieldDialogState = useEnhancedDialogState();
	if (!props.field) return;

	const handleSwapField = (newField: PartialContentType) => {
		onSwapField?.(field.id, sectionId, newField);
		swapFieldDialogState.onClose();
	};
	const swapFieldLabel =
		field.id === 'file-name'
			? formatMessage({ defaultMessage: 'Swap {fieldName}' }, { fieldName: controlDescriptor.name })
			: '';

	return (
		<>
			<ListItem
				component="div"
				secondaryAction={
					field.id === 'file-name' &&
					!fieldIdPath?.includes('.') && (
						<Tooltip title={swapFieldLabel}>
							<IconButton onClick={() => swapFieldDialogState.onOpen()} aria-label={swapFieldLabel}>
								<SwapCallsOutlined />
							</IconButton>
						</Tooltip>
					)
				}
			>
				<ListItemIcon>
					<ContentTypeFieldIcon />
				</ListItemIcon>
				<ListItemText
					primary={controlDescriptor.name}
					secondary={
						<>
							{controlDescriptor.description || controlDescriptor.id}
							{controlDescriptor.metadata?.docsUrl && (
								<>
									<br />
									<FormattedMessage
										defaultMessage="See the <a>documentation</a> for details."
										values={{
											a: (msg) => (
												<Link
													href={controlDescriptor.metadata.docsUrl}
													underline="hover"
													target="_blank"
													rel="noopener noreferrer"
												>
													{msg}
												</Link>
											)
										}}
									/>
								</>
							)}
						</>
					}
				/>
			</ListItem>
			<SwapFieldDialog
				currentFieldType={field.type}
				open={swapFieldDialogState.open}
				onClose={swapFieldDialogState.onClose}
				onSwapField={handleSwapField}
				allowedTypeIds={fileNameTypeIds}
			/>
		</>
	);
}

function SectionActions(props: FieldFormViewProps): React.JSX.Element {
	const { section, isMainSection, onDeleteSection, onReorderSectionFields, onOpenInsertFieldDialog } = props;
	const { formatMessage } = useIntl();
	const [openReorderFieldsDialog, setOpenReorderFieldsDialog] = useState(false);
	if (!section) return;
	const fields = section.fields.map((field) => ({ key: field, value: field })) || [];

	const onReorderFields = (newFields: ReorderFieldsDialogProps['fields']) => {
		setOpenReorderFieldsDialog(false);
		onReorderSectionFields?.(newFields, section.id);
	};
	const reorderSectionFieldsLabel = formatMessage(
		{ defaultMessage: 'Reorder fields in {section}' },
		{ section: section.title }
	);
	const addFieldLabel = formatMessage({ defaultMessage: 'Add field to {section}' }, { section: section.title });
	const deleteSectionLabel = formatMessage({ defaultMessage: 'Delete {section}' }, { section: section.title });

	return (
		<>
			{section.fields?.length > 0 ? (
				<Tooltip title={reorderSectionFieldsLabel}>
					<IconButton onClick={() => setOpenReorderFieldsDialog(true)} aria-label={reorderSectionFieldsLabel}>
						<MoveDownIcon />
					</IconButton>
				</Tooltip>
			) : (
				<Tooltip title={addFieldLabel}>
					<IconButton onClick={() => onOpenInsertFieldDialog?.(section.id)} aria-label={addFieldLabel}>
						<AddCircleOutlineOutlinedIcon />
					</IconButton>
				</Tooltip>
			)}
			{!isMainSection && (
				<ConfirmDropdown
					icon={DeleteRounded}
					iconTooltip={deleteSectionLabel}
					confirmHelperText={
						<FormattedMessage defaultMessage={'Delete "{title}"?'} values={{ title: section.title }} />
					}
					cancelText={<FormattedMessage defaultMessage="No" />}
					confirmText={<FormattedMessage defaultMessage="Yes" />}
					onConfirm={() => onDeleteSection?.(section)}
				/>
			)}
			<ReorderFieldsDialog
				fields={fields}
				open={openReorderFieldsDialog}
				onClose={() => setOpenReorderFieldsDialog(false)}
				onReorderFields={onReorderFields}
			/>
		</>
	);
}

function DataSourceActions(props: FieldFormViewProps): React.JSX.Element {
	const { dataSource, onDeleteDataSource, type } = props;
	const { formatMessage } = useIntl();
	if (!dataSource) return;
	const referencingFields = type ? findFieldsReferencingDataSource(type, dataSource.id) : [];
	const referencingFieldNames = (
		<FormattedList type="conjunction" value={referencingFields.map((field) => field.name)} />
	);
	return (
		<>
			<ConfirmDropdown
				icon={DeleteRounded}
				iconTooltip={formatMessage({ defaultMessage: 'Delete {name}' }, { name: dataSource.title })}
				confirmHelperText={
					referencingFields.length > 0 ? (
						<FormattedMessage
							defaultMessage={'Delete "{name}"? It is used by: {fields}'}
							values={{ name: dataSource.title, fields: referencingFieldNames }}
						/>
					) : (
						<FormattedMessage defaultMessage={'Delete "{name}"?'} values={{ name: dataSource.title }} />
					)
				}
				sx={{ menuPaper: { maxWidth: 360 } }}
				cancelText={<FormattedMessage defaultMessage="No" />}
				confirmText={<FormattedMessage defaultMessage="Yes" />}
				onConfirm={() => {
					onDeleteDataSource?.(dataSource.id);
				}}
			/>
		</>
	);
}

function ContentTypeActions(props: FieldFormViewProps): React.JSX.Element {
	const { section, field, dataSource, type, onReorderTypeSections } = props;
	const { formatMessage } = useIntl();
	const [openReorderFieldsDialog, setOpenReorderFieldsDialog] = useState(false);
	if (section || field || dataSource) return;

	const sections = type.sections.map((section) => ({ key: section.id, value: section.title, content: section })) || [];

	const onReorderSections = (newSections: ReorderFieldsDialogProps['fields']) => {
		setOpenReorderFieldsDialog(false);
		onReorderTypeSections?.(newSections);
	};
	const reorderSectionsLabel = formatMessage({ defaultMessage: 'Reorder sections' });

	return (
		<>
			<Tooltip title={reorderSectionsLabel}>
				<IconButton onClick={() => setOpenReorderFieldsDialog(true)} aria-label={reorderSectionsLabel}>
					<MoveDownIcon />
				</IconButton>
			</Tooltip>
			<ReorderFieldsDialog
				fields={sections}
				open={openReorderFieldsDialog}
				onClose={() => setOpenReorderFieldsDialog(false)}
				onReorderFields={onReorderSections}
			/>
		</>
	);
}

function pickPanelTitleByMode(props: FieldFormViewProps): React.JSX.Element {
	if (props.field) {
		return <FormattedMessage defaultMessage="Edit Field" />;
	} else if (props.section) {
		return <FormattedMessage defaultMessage="Edit Section" />;
	} else if (props.dataSource) {
		return <FormattedMessage defaultMessage="Edit Data Source" />;
	} else if (props.type) {
		return <FormattedMessage defaultMessage="Edit Type" />;
	}
}

export default TypeBuilderFormsEngine;
