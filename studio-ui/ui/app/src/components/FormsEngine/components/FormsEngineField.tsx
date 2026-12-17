/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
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

import { ContentTypeField } from '../../../models';
import FormControl from '@mui/material/FormControl';
import type { SxProps, Theme } from '@mui/material/styles';
import Box from '@mui/material/Box';
import FieldStateIndicator, { useFieldStateIndicatorProps } from './FieldStateIndicator';
import Typography from '@mui/material/Typography';
import IconButton from '@mui/material/IconButton';
import MoreVertRounded from '@mui/icons-material/MoreVertRounded';
import Collapse from '@mui/material/Collapse';
import Alert, { alertClasses } from '@mui/material/Alert';
import FormHelperText from '@mui/material/FormHelperText';
import React, {
	forwardRef,
	PropsWithChildren,
	ReactNode,
	SyntheticEvent,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState
} from 'react';
import { isEmptyValue } from '../lib/validators';
import { fieldDescribedById, fieldDescriptionId, fieldErrorId, FormValidationAnnouncerContext } from '../lib/fieldA11y';
import FormLabel from '@mui/material/FormLabel';
import { FormattedMessage, useIntl } from 'react-intl';
import { HelpOutlineRounded } from '@mui/icons-material';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Divider from '@mui/material/Divider';
import ListItemText from '@mui/material/ListItemText';
import { SystemIconDescriptor } from '../../SystemIcon';
import {
	useFormApiContext,
	useItemMetaContext,
	useStableFormContext,
	useStableGlobalApiContext
} from '../lib/formsEngineContext';
import { atom, useAtomValue, useStore as useJotaiStore } from 'jotai';
import { isScopeActive, revealField } from '../lib/formVisibility';
import {
	changedFieldAtom,
	commitFormVisibility,
	controlHasNativeUndo,
	getAdditionalFieldIds,
	useStackSubmitting
} from '../lib/formUtils';
import { FieldValidityMessages, translateValidityMessage } from './FieldValidityMessages';
import { FieldDescribedByProvider } from './useControlAria';
import { XmlKeys } from '../lib/formConsts';
import { mergeSx } from '../lib/mergeSx';
import EditOutlined from '@mui/icons-material/EditOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { useDispatch } from 'react-redux';
import useSelection from '../../../hooks/useSelection';
import { pushDialog } from '../../../state/actions/dialogStack';
import { createComponentId } from '../../../utils/system';
import { clearFieldUndo, duringRollback, fieldMoveUndo, type FieldMoveUndo } from '../lib/fieldUndo';

const EMPTY_ADDITIONAL_VALUES: Record<string, unknown> = {};

/** Whether `node` is the button or comes after it in document order. The portal menu renders at the end of the body. */
function isButtonOrFollows(button: Node | null | undefined, node: Node) {
	return !button || node === button || Boolean(button.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/** The `length/max` counter shown next to a field label, or null when there is neither. */
function createLengthBlock({ length, max }: { length: number; max: number }) {
	const pieces = [];
	if (length != null) {
		pieces.push(`${length}`);
	}
	if (max != null) {
		pieces.push(`/${max}`);
	}

	return pieces.length ? (
		<Typography variant="body2" color="textSecondary" children={pieces.join('')} sx={{ mr: 1 }} />
	) : null;
}

export type FormsEngineFieldProps = PropsWithChildren<{
	field: ContentTypeField;
	autoFocus?: boolean;
	htmlFor?: string;
	/**
	 * Id the description and error ids derive from, for a control the label's `htmlFor` does not point at
	 * (a select, the rich text editor). Ignored when `htmlFor` is set. See `useFieldControlA11y`.
	 */
	controlId?: string;
	labelId?: string;
	value?: unknown;
	min?: number;
	max?: number;
	length?: number;
	action?: ReactNode;
	isValid?: boolean;
	sx?: SxProps<Theme>;
	className?: string;
	menu?: false;
	menuOptions?: Array<
		| {
				id: string;
				text: ReactNode;
				icon?: SystemIconDescriptor;
		  }
		| 'divider'
	>;
	onMenuOptionClick?(e: SyntheticEvent, optionId: string, closeMenu: () => void): void;
}>;

/**
 * The `FormsEngineField` props that are a stable contract for plugin controls that opt out of the default
 * wrapper (`fieldChrome: false`) and wrap themselves. Every other prop is host-internal and may change.
 */
export type FormsEngineFieldPublicProps = Pick<
	FormsEngineFieldProps,
	| 'field'
	| 'children'
	| 'htmlFor'
	| 'labelId'
	| 'length'
	| 'max'
	| 'action'
	| 'menu'
	| 'menuOptions'
	| 'onMenuOptionClick'
	| 'sx'
	| 'className'
>;

export const FormsEngineField = forwardRef<HTMLDivElement, FormsEngineFieldProps>(function (props, ref) {
	const {
		children,
		field,
		max,
		min,
		length,
		action,
		htmlFor,
		controlId: controlIdProp,
		labelId,
		autoFocus,
		menu = true,
		menuOptions,
		onMenuOptionClick,
		sx,
		className
	} = props;
	const { sourceMap } = useItemMetaContext();
	const stableForm = useStableFormContext();
	const { changedFieldIds, atoms } = stableForm;
	const jotai = useJotaiStore();
	const visibility = useAtomValue(atoms.formVisibility);
	const stackSubmitting = useStackSubmitting();
	const scopeActive = isScopeActive(visibility.active);
	const formApi = useFormApiContext();
	const globalApi = useStableGlobalApiContext();
	const { formatMessage } = useIntl();
	const fieldId = field.id;
	const sourcePath = fieldId !== XmlKeys['fileName'] ? sourceMap?.[fieldId] : undefined;
	// Subscribe to the one source item's label rather than the whole `itemsByPath` slice, so unrelated item updates
	// don't re-render every field.
	const sourceLabel = useSelection<string | undefined>((state) =>
		sourcePath ? state.content.itemsByPath[sourcePath]?.label : undefined
	);
	const editSourceLabel = formatMessage({ defaultMessage: 'Edit {item}' }, { item: sourceLabel ?? sourcePath });
	const labelRef = useRef<HTMLLabelElement>(null);
	const menuButtonRef = useRef<HTMLButtonElement>(undefined);
	const [openMenu, setOpenMenu] = useState(false);
	const [showHelp, setShowHelp] = useState(false);
	const generatedId = useId();
	const menuId = `${generatedId}-options-menu`;
	// Whether focus is on the Options button or on something after it (the control, the options menu, which renders
	// in a portal but is a React child). Help and the field action come before the button, and focus on them must
	// not make the button a tab stop, or Tab from Help would land on it ahead of the control.
	const [hasFocusWithin, setHasFocusWithin] = useState(false);
	// A field whose control can't take focus (read-only, disabled, Uuid, Label) has no other way in, so its button stays tabbable.
	const [hasOtherTabStop, setHasOtherTabStop] = useState(true);
	useLayoutEffect(() => {
		const root = menuButtonRef.current?.closest('[data-field-id]');
		if (!root) return undefined;
		const recheckTabStops = () =>
			setHasOtherTabStop(
				Array.from(
					root.querySelectorAll<HTMLElement>(
						'a[href], button, input:not([type="hidden"]), select, textarea, iframe, [tabindex], [contenteditable="true"]'
					)
				).some((el) => {
					// MUI Collapse hides its closed content with `visibility: hidden`, which checkVisibility() only
					// reports with `visibilityProperty`. Where the method is missing, read the computed style.
					const visible =
						el.checkVisibility?.({ visibilityProperty: true }) ?? window.getComputedStyle(el).visibility !== 'hidden';
					return (
						el !== menuButtonRef.current &&
						isButtonOrFollows(menuButtonRef.current, el) &&
						el.tabIndex >= 0 &&
						!el.matches(':disabled') &&
						visible
					);
				})
			);
		const check = () => {
			recheckTabStops();
			// Removing the focused control fires no blur, so the flag would stay set with focus elsewhere.
			const active = document.activeElement;
			if (!active || !(root.contains(active) || document.getElementById(menuId)?.contains(active))) {
				setHasFocusWithin(false);
			}
		};
		check();
		const observer = new MutationObserver(check);
		observer.observe(root, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['disabled', 'tabindex']
		});
		return () => observer.disconnect();
	}, [menu, showHelp, menuId]);
	const customControls = useSelection((state) => state.uiConfig?.controls);
	const additionalFieldIds = useMemo(() => getAdditionalFieldIds(field, customControls), [field, customControls]);
	const hasNativeUndo = useMemo(() => controlHasNativeUndo(field.type, customControls), [field.type, customControls]);
	const hasChanges = useAtomValue(changedFieldAtom(changedFieldIds, field.id, additionalFieldIds));
	const additionalValuesAtom = useMemo(
		() =>
			additionalFieldIds.length
				? atom((get) => {
						const values: Record<string, unknown> = {};
						for (const id of additionalFieldIds) {
							const fieldAtom = atoms.valueByFieldId[id];
							if (fieldAtom) values[id] = get(fieldAtom);
						}
						return values;
					})
				: atom(EMPTY_ADDITIONAL_VALUES),
		[additionalFieldIds, atoms.valueByFieldId]
	);
	const additionalValues = useAtomValue(additionalValuesAtom);
	const [undoEntry, setUndoEntry] = useState<
		{ type: 'value'; previous: unknown; additional: Record<string, unknown> } | FieldMoveUndo | null
	>(null);
	// The move itself is deleted from the registry. A field that still holds it shows nothing once it renders.
	const visibleUndo = undoEntry?.type === 'move' ? (fieldMoveUndo(stableForm, fieldId) ?? null) : undoEntry;
	const hasHelpText = Boolean(field.helpText);
	const hasDescription = Boolean(field.description);
	const lengthBlock = createLengthBlock({ length, max });
	// The label icon and the control border share this verdict, including a control's isValid override.
	const fieldState = useFieldStateIndicatorProps(field, atoms, { isValid: props.isValid });
	const { validityData, value } = fieldState;
	const isRequired = fieldState.props.isRequired;
	const isValid = fieldState.props.isValid;
	const indicatorProps = fieldState.props;
	const dispatch = useDispatch();
	const announceValidation = useContext(FormValidationAnnouncerContext);
	// The value atom is the edit signal. Select, the rich-text iframe, pickers and the node selector
	// change it without a bubbling input event. The flag is recorded after commit, before paint, so the
	// first blur after an edit still sees it. Controller setValue and rollback tag the write and are ignored.
	const editedRef = useRef(false);
	const committedValueRef = useRef(value);
	const committedAdditionalRef = useRef(additionalValues);
	const systemWriteRef = useRef(false);
	// One undo step per gesture. The snapshot is the value before the first write. Later writes in the
	// burst keep it. The burst ends when focus leaves the field, or after a second with no writes.
	const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const endBurst = useCallback(() => {
		if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
		burstTimerRef.current = null;
	}, []);
	useEffect(() => () => endBurst(), [endBurst]);
	const fieldUpdates$ = stableForm.fieldUpdates$;
	const trackedFieldIds = useMemo(() => new Set([fieldId, ...additionalFieldIds]), [fieldId, additionalFieldIds]);
	useLayoutEffect(() => {
		if (!fieldUpdates$) return undefined;
		const subscription = fieldUpdates$.subscribe((update) => {
			if (!trackedFieldIds.has(update.fieldId)) return;
			// The latest write decides. A same-value controller setValue or rollback still emits, and the
			// value effect does not run, so leaving the flag true would swallow the author's next edit.
			systemWriteRef.current = Boolean(update.origin);
		});
		return () => subscription.unsubscribe();
	}, [fieldUpdates$, trackedFieldIds]);
	useLayoutEffect(() => {
		const valueChanged = !Object.is(committedValueRef.current, value);
		const additionalChanged = additionalFieldIds.some(
			(id) => !Object.is(committedAdditionalRef.current[id], additionalValues[id])
		);
		if (!valueChanged && !additionalChanged) return;
		const previous = committedValueRef.current;
		const previousAdditional = committedAdditionalRef.current;
		committedValueRef.current = value;
		committedAdditionalRef.current = additionalValues;
		// If the write is internal (a rollback or controller), clear the undo entry and the flag.
		if (systemWriteRef.current) {
			systemWriteRef.current = false;
			endBurst();
			clearFieldUndo(stableForm, fieldId);
			setUndoEntry(null);
			return;
		}
		editedRef.current = true;
		// While a move is registered, this value update is that move. Another action removes it first.
		const move = fieldMoveUndo(stableForm, fieldId);
		if (move) {
			endBurst();
			setUndoEntry(move);
			return;
		}
		if (hasNativeUndo) {
			endBurst();
			clearFieldUndo(stableForm, fieldId);
			setUndoEntry(null);
			return;
		}
		// The first write of a gesture takes the snapshot. Writes that follow keep it.
		if (!burstTimerRef.current) setUndoEntry({ type: 'value', previous, additional: previousAdditional });
		if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
		burstTimerRef.current = setTimeout(endBurst, 1000);
	}, [value, additionalValues, additionalFieldIds, stableForm, fieldId, hasNativeUndo, endBurst]);
	// The label id is the group name. A control with no label id passes the id `useFieldControlA11y` uses.
	const describedByBase = fieldDescribedById(labelId, htmlFor || controlIdProp || generatedId);
	const menuButtonId = `${generatedId}-options-button`;
	const handleCloseMenu = () => setOpenMenu(false);
	const handleRollback = () => {
		if (stackSubmitting) return;
		formApi.rollbackField(field.id);
	};
	const handleUndo = () => {
		if (stackSubmitting || !visibleUndo) return;
		endBurst();
		if (visibleUndo.type === 'move') {
			setUndoEntry(null);
			visibleUndo.run();
			return;
		}
		const { previous, additional } = visibleUndo;
		setUndoEntry(null);
		duringRollback([stableForm], () => {
			const fieldAtom = atoms.valueByFieldId[fieldId];
			if (fieldAtom) jotai.set(fieldAtom, previous);
			for (const id of additionalFieldIds) {
				const additionalAtom = atoms.valueByFieldId[id];
				if (additionalAtom && id in additional) jotai.set(additionalAtom, additional[id]);
			}
		});
	};
	const isInMenu = (node: Node) => Boolean(document.getElementById(menuId)?.contains(node));
	const handleFieldFocus = (event: React.FocusEvent<HTMLDivElement>) =>
		setHasFocusWithin(isButtonOrFollows(menuButtonRef.current, event.target) || isInMenu(event.target));
	const handleFieldBlur = (event: React.FocusEvent<HTMLDivElement>) => {
		const next = event.relatedTarget;
		// The menu renders in a portal, so a target inside it is not a DOM descendant but still counts as inside.
		const nextNode = next instanceof Node ? next : null;
		const inside = nextNode != null && (event.currentTarget.contains(nextNode) || isInMenu(nextNode));
		setHasFocusWithin(
			nextNode != null && inside && (isButtonOrFollows(menuButtonRef.current, nextNode) || isInMenu(nextNode))
		);
		if (inside) return;
		// A blur that starts in the control's own portal (a popover or picker) stays in the gesture. The idle timeout ends it.
		if (event.currentTarget.contains(event.target)) endBurst();
		if (isValid || validityData.state !== 'hasData') return;
		const errorText = (validityData.data?.messages ?? [])
			.map((messageData) => translateValidityMessage(messageData, formatMessage))
			.join(' ');
		if (!errorText) return;
		// Blur announces only edited fields, to cut noise while tabbing.
		// Untouched invalid fields still expose their error on focus through aria-describedby, and a failed
		// Save still announces the full error count and summary, so nothing is lost.
		if (!editedRef.current) return;
		announceValidation(formatMessage({ defaultMessage: '{field}: {error}' }, { field: field.name, error: errorText }));
	};
	useEffect(() => {
		// Offer controls the option to focus on the label when the field is rendered.
		if (autoFocus) {
			labelRef.current?.focus();
		}
	}, [autoFocus]);
	const errorShown = !isValid && validityData.state === 'hasData';
	const helpId = hasHelpText && showHelp ? `${describedByBase}-help` : undefined;
	const descriptionId = hasDescription ? fieldDescriptionId(describedByBase) : undefined;
	const errorId = errorShown ? fieldErrorId(describedByBase) : undefined;
	const describedByIds = [helpId, descriptionId, errorId].filter((id): id is string => Boolean(id));
	return (
		<FormControl
			ref={ref}
			fullWidth
			error={!isValid}
			variant="standard"
			data-field-id={fieldId}
			required={isRequired}
			className={className}
			onFocus={handleFieldFocus}
			onBlur={handleFieldBlur}
			sx={mergeSx({ '.MuiFormLabel-asterisk': { display: 'none' } }, sx)}
		>
			<FieldDescribedByProvider value={{ labelId, describedByIds }}>
				<Box
					sx={{
						display: 'flex',
						justifyContent: 'space-between',
						alignItems: 'center'
					}}
				>
					<Box
						sx={{
							display: 'flex',
							alignItems: 'center'
						}}
					>
						<FormLabel
							htmlFor={htmlFor}
							id={labelId}
							component="label"
							ref={labelRef}
							tabIndex={autoFocus ? 0 : undefined}
						>
							{field.name}
						</FormLabel>
						<FieldStateIndicator {...indicatorProps} announce={false} />
						{hasHelpText && (
							<IconButton
								size="small"
								onClick={() => setShowHelp(!showHelp)}
								aria-expanded={showHelp}
								aria-label={formatMessage({ defaultMessage: 'Help for {fieldName}' }, { fieldName: field.name })}
							>
								<HelpOutlineRounded fontSize="small" />
							</IconButton>
						)}
					</Box>
					<Box
						sx={{
							display: 'flex',
							alignItems: 'center'
						}}
					>
						{lengthBlock}
						{action}
						{menu && (
							<>
								{/*
								 * The button is tabbable only while focus is inside the field, so it adds no tab stop per field,
								 * unless the field has no other tab stop and this is the only way in.
								 * It precedes the control in the DOM, so Shift+Tab from the control reaches it. A keyboard
								 * shortcut is not offered: every candidate clashes with a browser, screen reader, native text
								 * input, select or TinyMCE binding.
								 */}
								<IconButton
									size="small"
									id={menuButtonId}
									tabIndex={hasFocusWithin || openMenu || !hasOtherTabStop ? 0 : -1}
									ref={menuButtonRef}
									onClick={() => setOpenMenu(true)}
									aria-label={formatMessage({ defaultMessage: 'Options for {fieldName}' }, { fieldName: field.name })}
									aria-haspopup="menu"
									aria-expanded={openMenu}
									aria-controls={openMenu ? menuId : undefined}
								>
									<MoreVertRounded fontSize="small" />
								</IconButton>
								<Menu
									open={openMenu}
									anchorEl={menuButtonRef.current}
									onClose={handleCloseMenu}
									onClick={handleCloseMenu}
									slotProps={{ list: { id: menuId, 'aria-labelledby': menuButtonId } }}
								>
									<MenuItem
										onClick={() => {
											dispatch(
												pushDialog({
													component: createComponentId('FieldInformationDialog'),
													props: { field }
												})
											);
										}}
									>
										<ListItemText>
											<FormattedMessage defaultMessage="Field Information" />
										</ListItemText>
									</MenuItem>
									{scopeActive && (
										<MenuItem
											disabled={stackSubmitting}
											onClick={() => {
												if (stackSubmitting) return;
												const reveal = revealField(jotai.get(atoms.formVisibility), field.id);
												commitFormVisibility(jotai.set, atoms, reveal.state, reveal.fieldId);
												if (stableForm.itemFormMode) jotai.set(stableForm.itemFormMode, 'full');
											}}
										>
											<ListItemText>
												<FormattedMessage defaultMessage="View in form" />
											</ListItemText>
										</MenuItem>
									)}
									{(visibleUndo || hasChanges) && <Divider />}
									{visibleUndo && (
										<MenuItem disabled={stackSubmitting} onClick={handleUndo}>
											<ListItemText>
												<FormattedMessage defaultMessage="Undo last change" />
											</ListItemText>
										</MenuItem>
									)}
									{hasChanges && (
										<MenuItem disabled={stackSubmitting} onClick={handleRollback}>
											<ListItemText>
												<FormattedMessage defaultMessage="Reset changes" />
											</ListItemText>
										</MenuItem>
									)}
									{menuOptions && <Divider />}
									{menuOptions?.map((option, index) =>
										option === 'divider' ? (
											<Divider key={`divider_${index}`} />
										) : (
											<MenuItem key={option.id} onClick={(e) => onMenuOptionClick?.(e, option.id, handleCloseMenu)}>
												<ListItemText children={option.text} />
											</MenuItem>
										)
									)}
								</Menu>
							</>
						)}
					</Box>
				</Box>
				{hasHelpText && (
					<Collapse in={showHelp}>
						<Alert role="note" severity="info" variant="outlined" sx={{ border: 'none' }}>
							<Typography
								variant="body2"
								component="section"
								color="textSecondary"
								id={helpId}
								dangerouslySetInnerHTML={{ __html: field.helpText }}
								sx={{ 'p:first-of-type:last-of-type': { margin: 0 } }}
							/>
						</Alert>
					</Collapse>
				)}
				{sourcePath && (
					<Alert
						role="note"
						variant="standard"
						severity="info"
						icon={
							<IconButton
								href="https://craftercms.com/docs/current/by-role/developer/common/content-modeling/content-inheritance.html"
								size="small"
								color="inherit"
								target="_blank"
								component="a"
								aria-label={formatMessage({ defaultMessage: 'Learn more about content inheritance' })}
								title={formatMessage({ defaultMessage: 'Learn more about content inheritance' })}
								sx={{ p: 0 }}
							>
								<InfoOutlinedIcon />
							</IconButton>
						}
						action={
							<>
								<IconButton
									color="inherit"
									size="small"
									sx={{ px: 0.5, minWidth: 0 }}
									onClick={() => {
										globalApi.pushForm({
											update: { path: sourcePath }
										});
									}}
									aria-label={editSourceLabel}
									title={editSourceLabel}
								>
									<EditOutlined fontSize="small" />
								</IconButton>
							</>
						}
						sx={{
							px: 1,
							mb: 0.625,
							borderRadius: 5,
							alignItems: 'center',
							[`.${alertClasses.message}`]: { display: 'flex', alignItems: 'center' },
							[`.${alertClasses.action}`]: { mr: 0 },
							[`.${alertClasses.icon}`]: { mr: 1 }
						}}
					>
						{isEmptyValue(field, value) ? (
							<FormattedMessage
								defaultMessage="Value is inherited from {label}"
								values={{ label: sourceLabel ?? sourcePath }}
							/>
						) : (
							<FormattedMessage
								defaultMessage="Inherited value from {label} is overridden"
								values={{ label: sourceLabel ?? sourcePath }}
							/>
						)}
					</Alert>
				)}
				{children}
				{hasDescription && <FormHelperText id={descriptionId}>{field.description}</FormHelperText>}
				{/* Rendered while invalid, even with no messages, so the control's aria-describedby always resolves. */}
				{errorShown && (
					<Box id={errorId}>
						<FieldValidityMessages messages={validityData.data?.messages} />
					</Box>
				)}
			</FieldDescribedByProvider>
		</FormControl>
	);
});

export default FormsEngineField;
