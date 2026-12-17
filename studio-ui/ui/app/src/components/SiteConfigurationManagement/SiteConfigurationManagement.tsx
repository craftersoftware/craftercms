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

import React, { useContext, useEffect, useRef, useState } from 'react';
import { fetchActiveEnvironment } from '../../services/environment';
import { fetchConfigurationXML, fetchSiteConfigurationFiles, writeConfiguration } from '../../services/configuration';
import { SiteConfigurationFileWithId } from '../../models/SiteConfigurationFile';
import Box from '@mui/material/Box';
import List from '@mui/material/List';
import ListItemText, { listItemTextClasses } from '@mui/material/ListItemText';
import ListSubheader from '@mui/material/ListSubheader';
import { FormattedMessage, useIntl } from 'react-intl';
import Skeleton from '@mui/material/Skeleton';
import EmptyState from '../EmptyState/EmptyState';
import { translations } from './translations';
import { getTranslation } from '../../utils/i18n';
import { LoadingState } from '../LoadingState/LoadingState';
import AceEditor from '../AceEditor/AceEditor';
import GlobalAppToolbar from '../GlobalAppToolbar';
import ResizeableDrawer from '../ResizeableDrawer/ResizeableDrawer';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import MenuOpenRoundedIcon from '@mui/icons-material/MenuOpenRounded';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import PrimaryButton from '../PrimaryButton';
import DialogFooter from '../DialogFooter/DialogFooter';
import SecondaryButton from '../SecondaryButton';
import HelpOutlineRoundedIcon from '@mui/icons-material/HelpOutlineRounded';
import Button from '@mui/material/Button';
import ButtonGroup from '@mui/material/ButtonGroup';
import ConfirmDialog from '../ConfirmDialog/ConfirmDialog';
import informationGraphicUrl from '../../assets/information.svg';
import Typography from '@mui/material/Typography';
import { useDispatch } from 'react-redux';
import { fetchItemVersions } from '../../state/actions/versions';
import { fetchItemByPath } from '../../services/content';
import SearchBar from '../SearchBar/SearchBar';
import Alert, { alertClasses } from '@mui/material/Alert';
import { showHistoryDialog } from '../../state/actions/dialogs';
import { batchActions } from '../../state/actions/misc';
import { capitalize, stripCData } from '../../utils/string';
import { itemReverted, showSystemNotification } from '../../state/actions/system';
import { getHostToHostBus } from '../../utils/subjects';
import { filter, map } from 'rxjs/operators';
import { parseValidateDocument, serialize } from '../../utils/xml';
import { forkJoin } from 'rxjs';
import { encrypt } from '../../services/security';
import ResizeBar from '../ResizeBar';
import { useSelection } from '../../hooks/useSelection';
import { useActiveSiteId } from '../../hooks/useActiveSiteId';
import { useMount } from '../../hooks/useMount';
import { ConfirmDialogProps } from '../ConfirmDialog';
import { onSubmittingAndOrPendingChangeProps } from '../../hooks/useEnhancedDialogState';
import { findPendingEncryption, getConfigFileTargetKey } from './utils';
import { getConfigFileHeadings, selectConfigFilePromptComponent } from './headings';
import useUpdateRefs from '../../hooks/useUpdateRefs';
import { MAX_CONFIG_SIZE, UNDEFINED } from '../../utils/constants';
import { ApiResponseErrorState } from '../ApiResponseErrorState';
import { nnou } from '../../utils/object';
import { MaxLengthCircularProgress } from '../MaxLengthCircularProgress';
import useUnmount from '../../hooks/useUnmount';
import useActiveUser from '../../hooks/useActiveUser';
import { ProjectToolsRoutes } from '../../env/routes';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import { SiteToolsContext } from '../SiteTools/siteToolsContext';
import { nanoid } from 'nanoid';
import { popDialog } from '../../state/actions/dialogStack';
import { pushConfirmDialog, pushErrorDialog } from '../../utils/system';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Paper from '@mui/material/Paper';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import useSitesBranch from '../../hooks/useSitesBranch';
import Checkbox from '@mui/material/Checkbox';
import CircularProgress from '@mui/material/CircularProgress';
import Link from '@mui/material/Link';
import { enableStaging } from '../../services/sites';
import { fetchSites } from '../../state/actions/sites';
import { extractErrorPayload } from '../../utils/ajax';

const SKELETON_ROW_COUNT = 15;

interface SiteConfigurationManagementProps {
	embedded?: boolean;
	showAppsButton?: boolean;
	isSubmitting?: boolean;
	onSubmittingAndOrPendingChange?(value: onSubmittingAndOrPendingChangeProps): void;
	/** Config file id to select on load (e.g. `studio/site-config.xml`). */
	selectedConfigFileId?: string;
}

// Ace reserves the scrollbar space only while its vertical scrollbar is visible.
function trackScrollbarWidth(editor: AceAjax.Editor, onChange: (width: number) => void) {
	// `scrollBarV` is public in Ace but missing from the typings.
	const renderer = editor.renderer as unknown as {
		scrollBarV: { isVisible: boolean; getWidth(): number };
		on(eventName: string, callback: () => void): void;
	};
	const update = () => onChange(renderer.scrollBarV.isVisible ? renderer.scrollBarV.getWidth() : 0);
	renderer.on('scrollbarVisibilityChanged', update);
	renderer.on('resize', update);
	update();
}

export function SiteConfigurationManagement(props: SiteConfigurationManagementProps) {
	const { embedded, showAppsButton, onSubmittingAndOrPendingChange, isSubmitting, selectedConfigFileId } = props;
	const site = useActiveSiteId();
	const { byId: sitesById } = useSitesBranch();
	const stagingEnabled = Boolean(sitesById?.[site]?.stagingEnabled);
	const { username } = useActiveUser();
	const [enableStagingConfirm, setEnableStagingConfirm] = useState({
		open: false,
		checked: false,
		submitting: false
	});
	const [stagingInfoDialogOpen, setStagingInfoDialogOpen] = useState(false);
	const sessionStorageKey = `craftercms.${username}.projectToolsConfigurationData.${site}`;
	const baseUrl = useSelection<string>((state) => state.env.authoringBase);
	const { formatMessage } = useIntl();
	const [environment, setEnvironment] = useState<string>();
	const [files, setFiles] = useState<SiteConfigurationFileWithId[]>();
	const [selectedConfigFile, setSelectedConfigFile] = useState<SiteConfigurationFileWithId>(() => {
		const sessionFile = JSON.parse(sessionStorage.getItem(sessionStorageKey))?.selectedConfigFile ?? null;
		if (!sessionFile) {
			return null;
		}
		// Use the session file when opening the tool normally, or when it is the same file as selectedConfigFileId.
		// If selectedConfigFileId points at a different file, skip restore here so sessionStorage stays available later.
		if (!selectedConfigFileId || sessionFile.id === selectedConfigFileId) {
			return sessionFile;
		}
		return null;
	});
	const [changesRecoveredOnMount] = useState<boolean>(() => selectedConfigFile !== null);
	const ignoreEnv = selectedConfigFile?.path === 'site-policy-config.xml';
	const [selectedConfigFileXml, setSelectedConfigFileXml] = useState(null);
	const [configError, setConfigError] = useState(null);
	const [selectedSampleConfigFileXml, setSelectedSampleConfigFileXml] = useState(null);
	const [loadingXml, setLoadingXml] = useState(true);
	const [encrypting, setEncrypting] = useState(false);
	const [loadingSampleXml, setLoadingSampleXml] = useState(false);
	const [sampleError, setSampleError] = useState(null);
	const [showSampleEditor, setShowSampleEditor] = useState(false);
	const [width, setWidth] = useState(240);
	const [openDrawer, setOpenDrawer] = useState(true);
	const [leftEditorWidth, setLeftEditorWidth] = useState<number>(null);
	const [disabledSaveButton, setDisabledSaveButton] = useState(true);
	const [confirmDialogProps, setConfirmDialogProps] = useState<ConfirmDialogProps>(null);
	const [keyword, setKeyword] = useState('');
	// Key of the site, file and environment whose XML is in the editor. Null until that XML loads.
	const [loadedTargetKey, setLoadedTargetKey] = useState<string>(null);
	const currentTargetKey =
		selectedConfigFile && environment
			? getConfigFileTargetKey(site, selectedConfigFile.id, ignoreEnv ? null : environment)
			: null;
	const editorMatchesSelection = loadedTargetKey !== null && loadedTargetKey === currentTargetKey;
	// Counts the times the editor content was reset to load a site, file or environment. A save completion belongs to
	// the session that started it, even when the same target is selected again by the time it completes.
	const editorSessionRef = useRef(0);
	// Content the server holds when it differs from `selectedConfigFileXml`, the editor's value. That happens when the
	// author kept typing while a write was pending: the editor keeps its text, so its bound value stays the pre-save one.
	const savedXmlRef = useRef<string>(null);
	// The editing session of the write that is in flight, or null. Saves of that session are serialized, including the Ace
	// keyboard shortcut, which does not look at the button, so the responses of two writes cannot arrive out of order and
	// replace a newer baseline with an older one. Another file or a reload is a new session and can save meanwhile.
	const writeInFlightRef = useRef<number>(null);
	// Counts completed writes, so a baseline fetched in the background is not applied over one a write just set.
	const writesCompletedRef = useRef(0);
	const dispatch = useDispatch();
	const setTool = useContext(SiteToolsContext)?.setTool;
	const refs = useUpdateRefs({
		disabledSaveButton,
		selectedConfigFile,
		setTool,
		currentTargetKey
	});
	const functionRefs = useUpdateRefs({
		onSubmittingAndOrPendingChange
	});
	const editorRef = useRef<any>({
		container: null
	});
	const [contentSize, setContentSize] = useState(0);
	// Width of the Ace editor's vertical scrollbar (0 when hidden or when the OS uses overlay scrollbars).
	const [editorScrollbarWidth, setEditorScrollbarWidth] = useState(0);
	const [sampleEditorScrollbarWidth, setSampleEditorScrollbarWidth] = useState(0);

	useMount(() => {
		if (changesRecoveredOnMount) {
			dispatch(
				showSystemNotification({
					message: formatMessage({ defaultMessage: 'Unsaved changes were restored on to the editor.' }),
					options: { variant: 'info' }
				})
			);
		}
		fetchActiveEnvironment().subscribe({
			next(env) {
				setEnvironment(env);
			},
			error({ response }) {
				dispatch(pushErrorDialog({ props: { error: response } }));
			}
		});
	});

	useUnmount(() => {
		if (!refs.current.disabledSaveButton) {
			sessionStorage.setItem(
				sessionStorageKey,
				JSON.stringify({
					content: editorRef.current.getValue(),
					selectedConfigFile: refs.current.selectedConfigFile
				})
			);
			const title = getTranslation(refs.current.selectedConfigFile.title, translations, formatMessage);
			const dialogId = nanoid();
			if (refs.current.setTool) {
				dispatch(
					pushConfirmDialog({
						id: dialogId,
						props: {
							body: formatMessage({ defaultMessage: 'You left unsaved changes on "{title}"' }, { title }),
							onCancel: () => {
								dispatch(popDialog({ id: dialogId }));
								sessionStorage.removeItem(sessionStorageKey);
							},
							onOk: () => {
								dispatch(popDialog({ id: dialogId }));
								refs.current.setTool(ProjectToolsRoutes.Configuration);
							},
							okButtonText: <FormattedMessage defaultMessage="Go back and recover changes" />,
							cancelButtonText: <FormattedMessage defaultMessage="Discard changes" />
						}
					})
				);
			} else {
				dispatch(
					pushConfirmDialog({
						id: dialogId,
						props: {
							body: formatMessage(
								{
									defaultMessage:
										'You left unsaved changes on "{title}". You may go back to configuration now if you wish to recover or ignore to discard changes.'
								},
								{ title }
							),
							onOk: () => {
								dispatch(popDialog({ id: dialogId }));
							}
						}
					})
				);
			}
		}
	});

	useEffect(() => {
		if (site && environment !== UNDEFINED) {
			fetchSiteConfigurationFiles(site, environment).subscribe({
				next(files) {
					const configFiles = files.map((file) => ({ ...file, id: `${file.module}/${file.path}` }));
					setFiles(configFiles);
					if (selectedConfigFileId) {
						setSelectedConfigFile(
							(current) => current ?? configFiles.find((f) => f.id === selectedConfigFileId) ?? null
						);
					}
				},
				error({ response }) {
					dispatch(pushErrorDialog({ props: { error: response.response } }));
				}
			});
		}
	}, [environment, site, dispatch, selectedConfigFileId]);

	useEffect(() => {
		if (selectedConfigFile && environment) {
			const targetKey = getConfigFileTargetKey(site, selectedConfigFile.id, ignoreEnv ? null : environment);
			// Drop the previous XML so it cannot be saved to another site, file or environment while this one loads.
			editorSessionRef.current += 1;
			savedXmlRef.current = null;
			setLoadedTargetKey(null);
			setSelectedConfigFileXml(null);
			setContentSize(0);
			setDisabledSaveButton(true);
			functionRefs.current.onSubmittingAndOrPendingChange?.({ hasPendingChanges: false });
			setConfigError(null);
			const sessionData = JSON.parse(sessionStorage.getItem(sessionStorageKey));
			const sessionMatchesSelection = sessionData?.selectedConfigFile?.id === selectedConfigFile.id;
			if (sessionMatchesSelection && sessionData?.content) {
				setSelectedConfigFileXml(sessionData.content);
				setContentSize(sessionData.content.length);
				setDisabledSaveButton(false);
				setLoadedTargetKey(targetKey);
				sessionStorage.removeItem(sessionStorageKey);
				setLoadingXml(false);
				// The restored text is unsaved, so the baseline for pending changes is what the server holds, not that text.
				// Otherwise editing and going back to the restored text would report no changes, and closing the tool would
				// skip the recovery copy. When the server XML cannot be read, the restored text stays the baseline.
				const session = editorSessionRef.current;
				const writesCompleted = writesCompletedRef.current;
				const applyServerBaseline = (xml: string) => {
					if (editorSessionRef.current === session && writesCompletedRef.current === writesCompleted) {
						savedXmlRef.current = xml;
						// The author may have edited before the server text arrived, so the pending state was computed against
						// the restored text. Compute it again against the baseline that applies now.
						const current = editorRef.current?.getValue?.();
						if (typeof current === 'string') {
							const pending = current !== xml;
							setDisabledSaveButton(!pending);
							functionRefs.current.onSubmittingAndOrPendingChange?.({ hasPendingChanges: pending });
						}
					}
				};
				const baselineSubscription = fetchConfigurationXML(
					site,
					selectedConfigFile.path,
					selectedConfigFile.module,
					ignoreEnv ? null : environment
				).subscribe({
					next: (xml) => applyServerBaseline(xml ?? ''),
					error: ({ response }) => {
						if (response?.response?.code === 7000) {
							applyServerBaseline('');
						}
					}
				});
				return () => baselineSubscription.unsubscribe();
			} else {
				setLoadingXml(true);
				const subscription = fetchConfigurationXML(
					site,
					selectedConfigFile.path,
					selectedConfigFile.module,
					ignoreEnv ? null : environment
				).subscribe({
					next(xml) {
						setSelectedConfigFileXml(xml ?? '');
						setContentSize(xml?.length ?? 0);
						setLoadedTargetKey(targetKey);
						setLoadingXml(false);
					},
					error({ response }) {
						if (response.response.code === 7000) {
							setSelectedConfigFileXml('');
							setLoadedTargetKey(targetKey);
						} else {
							setConfigError(response.response);
						}
						setLoadingXml(false);
					}
				});
				return () => subscription.unsubscribe();
			}
		}
	}, [selectedConfigFile, environment, site, ignoreEnv, refs, functionRefs, sessionStorageKey]);

	// Item Revert Propagation
	useEffect(() => {
		const hostToHost$ = getHostToHostBus();
		const subscription = hostToHost$
			.pipe(filter((e) => itemReverted.type === e.type))
			.subscribe(({ type, payload }) => {
				if (payload.target.endsWith(selectedConfigFile.path)) {
					setSelectedConfigFile({ ...selectedConfigFile });
				}
			});
		return () => {
			subscription.unsubscribe();
		};
	}, [dispatch, selectedConfigFile]);

	const onToggleDrawer = () => {
		setOpenDrawer(!openDrawer);
	};

	const showXmlParseError = (error: string) => {
		dispatch(
			showSystemNotification({
				message: formatMessage(translations.xmlContainsErrors, {
					errors: error
				}),
				options: {
					variant: 'error'
				}
			})
		);
	};

	const onEncryptClick = () => {
		const content = editorRef.current.getValue();
		const doc = parseValidateDocument(content);
		if (typeof doc === 'string') {
			showXmlParseError(doc);
			return;
		}
		const tags = doc.querySelectorAll('[encrypted]');
		const items = findPendingEncryption(tags);
		if (items.length) {
			setEncrypting(true);
			forkJoin(
				items.map(({ tag, text }) => encrypt(stripCData(text), site).pipe(map((text) => ({ tag, text }))))
			).subscribe({
				next(encrypted) {
					encrypted.forEach(({ text, tag }) => {
						tag.innerHTML = `\${enc:${text}}`;
						tag.setAttribute('encrypted', 'true');
					});
					editorRef.current.setValue(serialize(doc), -1);
					setEncrypting(false);
				},
				error({ response: { response } }) {
					dispatch(pushErrorDialog({ props: { error: response } }));
				}
			});
		} else {
			setConfirmDialogProps({
				open: true,
				imageUrl: informationGraphicUrl,
				title: tags.length ? formatMessage(translations.allEncrypted) : formatMessage(translations.noEncryptItems),
				onOk: onConfirmDialogClose,
				onClose: onConfirmDialogClose,
				onClosed: onConfirmDialogClosed
			});
		}
	};

	const onEncryptHelpClick = () => {
		setConfirmDialogProps({
			open: true,
			maxWidth: 'sm',
			onOk: onConfirmDialogClose,
			onClose: onConfirmDialogClose,
			onClosed: onConfirmDialogClosed,
			imageUrl: informationGraphicUrl,
			title: formatMessage(translations.encryptMarked),
			sxs: { title: { typography: 'subtitle1', textAlign: 'left', paddingBottom: '1em' } },
			children: (
				<Box
					component="section"
					sx={{
						textAlign: 'left',
						'& .text-margin': {
							marginBottom: '1em'
						}
					}}
				>
					<Typography className="text-margin" variant="body2">
						{formatMessage(translations.encryptHintPt1)}
					</Typography>
					<Typography variant="body2">{formatMessage(translations.encryptHintPt2, bold)}</Typography>
					<Typography className="text-margin" variant="body2">
						{formatMessage(translations.encryptHintPt3, tags)}
					</Typography>
					<Typography variant="body2">{formatMessage(translations.encryptHintPt4, bold)}</Typography>
					<Typography className="text-margin" variant="body2">
						{formatMessage(translations.encryptHintPt5, tagsAndCurls)}
					</Typography>
					<Typography className="text-margin" variant="body2">
						{formatMessage(translations.encryptHintPt6)}
					</Typography>
					<ul>
						<li>
							<Typography variant="body2">{formatMessage(translations.encryptHintPt7)}</Typography>
						</li>
						<li>
							<Typography variant="body2">{formatMessage(translations.encryptHintPt8)}</Typography>
						</li>
						<li>
							<Typography variant="body2">{formatMessage(translations.encryptHintPt9)}</Typography>
						</li>
					</ul>
				</Box>
			)
		});
	};

	const onViewSampleClick = () => {
		if (showSampleEditor) {
			setLeftEditorWidth(null);
		}
		setLoadingSampleXml(true);
		setShowSampleEditor(!showSampleEditor);
		if (showSampleEditor === false) {
			setSampleError(null);
			fetchConfigurationXML(
				'studio_root',
				`/configuration/samples/${selectedConfigFile.samplePath}`,
				selectedConfigFile.module,
				environment
			).subscribe({
				next(xml) {
					setSelectedSampleConfigFileXml(xml);
					setLoadingSampleXml(false);
				},
				error({ response }) {
					setSampleError(response.response);
					setLoadingSampleXml(false);
				}
			});
		}
	};

	const onClean = () => {
		if (showSampleEditor) {
			setShowSampleEditor(false);
		}
		if (leftEditorWidth !== null) {
			setLeftEditorWidth(null);
		}
		if (encrypting !== null) {
			setEncrypting(false);
		}
		if (!disabledSaveButton) {
			setDisabledSaveButton(true);
		}
		functionRefs.current.onSubmittingAndOrPendingChange?.({ hasPendingChanges: false, isSubmitting: false });
	};

	const onListItemClick = (file: SiteConfigurationFileWithId) => {
		if (file.id !== selectedConfigFile?.id) {
			setLoadingXml(true);
			setSelectedConfigFile(file);
		}
		onClean();
	};

	const onUnsavedChangesOk = (file: SiteConfigurationFileWithId) => {
		setConfirmDialogProps({ ...confirmDialogProps, open: false });
		onListItemClick(file);
	};

	const onConfirmDialogClose = () => {
		setConfirmDialogProps({ ...confirmDialogProps, open: false });
	};

	const onConfirmDialogClosed = () => {
		setConfirmDialogProps(null);
	};

	const onEditorResize = (width: number) => {
		if (width > 240) {
			setLeftEditorWidth(width);
		}
	};

	const onEditorChanges = () => {
		const currentEditorValue = editorRef.current.getValue();
		if ((savedXmlRef.current ?? selectedConfigFileXml) !== currentEditorValue) {
			setDisabledSaveButton(false);
			functionRefs.current.onSubmittingAndOrPendingChange?.({ hasPendingChanges: true });
		} else {
			setDisabledSaveButton(true);
			functionRefs.current.onSubmittingAndOrPendingChange?.({ hasPendingChanges: false });
		}
		setContentSize(currentEditorValue.length);
	};

	const onShowHistory = () => {
		fetchItemByPath(site, `/config/${selectedConfigFile.module}/${selectedConfigFile.path}`).subscribe((item) => {
			dispatch(
				batchActions([
					fetchItemVersions({
						isConfig: true,
						environment: environment,
						module: selectedConfigFile.module,
						item
					}),
					showHistoryDialog({})
				])
			);
		});
	};

	const onCancel = () => {
		onClean();
		setSelectedConfigFile(null);
	};

	const showUnsavedChangesConfirm = (file: SiteConfigurationFileWithId) => {
		setConfirmDialogProps({
			open: true,
			title: <FormattedMessage id="siteConfigurationManagement.unsavedChangesTitle" defaultMessage="Unsaved changes" />,
			body: (
				<FormattedMessage
					id="siteConfigurationManagement.unsavedChangesSubtitle"
					defaultMessage="You have unsaved changes, do you want to leave?"
				/>
			),
			onClosed: onConfirmDialogClosed,
			onOk: () => onUnsavedChangesOk(file),
			onCancel: onConfirmDialogClose
		});
	};

	const onSave = () => {
		// The editor may still hold the XML of a previous site, file or environment while the current one loads.
		if (!editorMatchesSelection || writeInFlightRef.current === editorSessionRef.current) {
			return;
		}
		const savedTargetKey = loadedTargetKey;
		const savedEditorSession = editorSessionRef.current;
		const content = editorRef.current.getValue();
		const doc = parseValidateDocument(content);
		if (typeof doc === 'string') {
			showXmlParseError(doc);
			return;
		}
		const unencryptedItems = findPendingEncryption(doc.querySelectorAll('[encrypted]'));
		const errors = editorRef.current
			.getSession()
			.getAnnotations()
			.filter((annotation) => {
				return annotation.type === 'error';
			});

		if (errors.length) {
			dispatch(
				showSystemNotification({
					message: formatMessage(translations.documentError),
					options: {
						variant: 'error'
					}
				})
			);
		} else {
			if (unencryptedItems.length === 0) {
				functionRefs.current.onSubmittingAndOrPendingChange?.({ isSubmitting: true });
				writeInFlightRef.current = savedEditorSession;
				writeConfiguration(
					site,
					selectedConfigFile.path,
					selectedConfigFile.module,
					content,
					ignoreEnv ? null : environment
				).subscribe({
					next: () => {
						if (writeInFlightRef.current === savedEditorSession) writeInFlightRef.current = null;
						writesCompletedRef.current += 1;
						dispatch(
							showSystemNotification({
								message: formatMessage(translations.configSaved)
							})
						);
						// The completion applies only to the editing session that started the write. A different file may have been
						// selected, or loaded again, while the write was in progress. The editor may also have been edited since,
						// and those edits stay in the editor and stay pending.
						const sameSession =
							editorSessionRef.current === savedEditorSession && refs.current.currentTargetKey === savedTargetKey;
						if (sameSession && editorRef.current?.getValue?.() === content) {
							savedXmlRef.current = null;
							functionRefs.current.onSubmittingAndOrPendingChange?.({ isSubmitting: false, hasPendingChanges: false });
							setDisabledSaveButton(true);
							setSelectedConfigFileXml(content);
						} else {
							// Edits made since stay in the editor and stay pending. Going back to the pre-save text is still a
							// change from what the server holds. The baseline moves to the saved content, and the editor differs
							// from it, so the editor is pending even if it matched the previous baseline.
							if (sameSession) {
								savedXmlRef.current = content;
								setDisabledSaveButton(false);
								functionRefs.current.onSubmittingAndOrPendingChange?.({ isSubmitting: false, hasPendingChanges: true });
							} else if (writeInFlightRef.current === null) {
								// A write of a newer editing session may still be in flight, which keeps the tool submitting.
								functionRefs.current.onSubmittingAndOrPendingChange?.({ isSubmitting: false });
							}
						}
					},
					error: (error) => {
						// Reset before anything that can throw. A gateway error or a network failure has no parsed body.
						if (writeInFlightRef.current === savedEditorSession) writeInFlightRef.current = null;
						if (writeInFlightRef.current === null) {
							functionRefs.current.onSubmittingAndOrPendingChange?.({ isSubmitting: false });
						}
						// Without a parsed body this is still an error with the status, so the dialog says that the save failed.
						dispatch(pushErrorDialog({ props: { error: extractErrorPayload(error) } }));
					}
				});
			} else {
				let tags;
				if (unencryptedItems.length > 1) {
					tags = unencryptedItems.map((item) => {
						return formatMessage(translations.encryptionSingleDetail, {
							name: item.tag.tagName,
							value: item.text,
							br: <br key={item.text} />
						});
					});
				} else {
					tags = formatMessage(translations.encryptionSingleDetail, {
						name: unencryptedItems[0].tag.tagName,
						value: unencryptedItems[0].text,
						br: null
					});
				}

				setConfirmDialogProps({
					open: true,
					imageUrl: informationGraphicUrl,
					title: formatMessage(translations.pendingEncryption, {
						itemCount: unencryptedItems.length,
						tags,
						br: unencryptedItems.length ? <br key={unencryptedItems.length} /> : null
					}),
					onOk: onConfirmDialogClose,
					onClose: onConfirmDialogClose,
					onClosed: onConfirmDialogClosed
				});
			}
		}
	};

	// The Ace save command is bound once per editor, so it calls the latest save handler through this ref.
	const onSaveRef = useUpdateRefs(onSave);

	const bold = {
		bold: (msg) => (
			<strong key={msg} className="bold">
				{msg}
			</strong>
		)
	};

	const tags = { lt: '<', gt: '>' };

	const tagsAndCurls = Object.assign({ lc: '{', rc: '}' }, tags);
	const hideConfigurationFilesLabel = formatMessage({
		id: 'siteConfigurationManagement.hideConfigurationFiles',
		defaultMessage: 'Hide configuration files'
	});
	const showConfigurationFilesLabel = formatMessage({
		id: 'siteConfigurationManagement.showConfigurationFiles',
		defaultMessage: 'Show configuration files'
	});
	const isProjectConfigurationXml =
		selectedConfigFile?.module === 'studio' && selectedConfigFile?.path === 'site-config.xml';

	const onEnableStagingSwitch = (_: React.ChangeEvent<HTMLInputElement>, checked: boolean) => {
		if (checked) {
			setEnableStagingConfirm({ open: true, checked: false, submitting: false });
		}
	};

	// Shared by the cancel button, Escape and backdrop click. Dismissal is ignored while enabling staging.
	const onDismissEnableStagingConfirm = () => {
		if (!enableStagingConfirm.submitting) {
			setEnableStagingConfirm({ open: false, checked: false, submitting: false });
		}
	};

	const onConfirmEnableStaging = () => {
		setEnableStagingConfirm((state) => ({ ...state, submitting: true }));
		dispatch(
			showSystemNotification({
				message: formatMessage({ defaultMessage: 'Enabling staging… this can take several minutes' })
			})
		);
		enableStaging(site).subscribe({
			next() {
				dispatch(
					batchActions([
						showSystemNotification({
							message: formatMessage({ defaultMessage: 'Staging enabled' })
						}),
						fetchSites()
					])
				);
				setEnableStagingConfirm({ open: false, checked: false, submitting: false });
			},
			error(error) {
				setEnableStagingConfirm((state) => ({ ...state, submitting: false }));
				dispatch(pushErrorDialog({ props: { error: extractErrorPayload(error) } }));
			}
		});
	};

	const onAceInit = (editor: AceAjax.Editor) => {
		editor.commands.addCommand({
			name: 'saveToCrafter',
			bindKey: { win: 'Ctrl-S', mac: 'Command-S' },
			exec: () => onSaveRef.current(),
			readOnly: false
		});
		trackScrollbarWidth(editor, setEditorScrollbarWidth);
	};

	const onSampleAceInit = (editor: AceAjax.Editor) => trackScrollbarWidth(editor, setSampleEditorScrollbarWidth);

	return (
		<Box
			component="section"
			sx={{
				display: 'flex',
				height: '100%',
				position: 'relative',
				flexDirection: 'column'
			}}
		>
			{!embedded && (
				<GlobalAppToolbar
					title={<FormattedMessage id="siteConfigurationManagement.title" defaultMessage="Configuration" />}
					showAppsButton={showAppsButton}
				/>
			)}
			<ResizeableDrawer
				belowToolbar={!embedded}
				open={openDrawer}
				width={width}
				sxs={{
					drawerPaper: {
						position: 'absolute',
						...(embedded && { top: 0 })
					}
				}}
				onWidthChange={setWidth}
			>
				<List
					sx={{
						width: '100%',
						overflow: 'auto',
						height: '100%'
					}}
					component="nav"
					aria-label={formatMessage({
						id: 'siteConfigurationManagement.configurationFiles',
						defaultMessage: 'Configuration files'
					})}
					dense
					subheader={
						<ListSubheader
							component="div"
							sx={(theme) => ({
								background: theme.palette.background.paper,
								padding: 0,
								borderBottom: `1px solid ${theme.palette.divider}`
							})}
						>
							{environment ? (
								<>
									<Tooltip
										placement="top"
										title={
											<FormattedMessage
												id="siteConfigurationManagement.environment"
												defaultMessage='The active environment is "{environment}"'
												values={{ environment }}
											/>
										}
									>
										<Alert
											role="note"
											severity="info"
											sx={{
												borderRadius: 0,
												[`& .${alertClasses.message}`]: {
													overflow: 'hidden',
													textOverflow: 'ellipsis',
													whiteSpace: 'nowrap'
												}
											}}
										>
											<FormattedMessage
												id="siteConfigurationManagement.activeEnvironment"
												defaultMessage="{environment} Environment"
												values={{ environment: capitalize(environment) }}
											/>
										</Alert>
									</Tooltip>
									<SearchBar
										sxs={{
											root: {
												borderRadius: '0 !important',
												border: 0,
												'&.focus': {
													border: '0 !important',
													boxShadow: 'none'
												}
											}
										}}
										keyword={keyword}
										onChange={setKeyword}
										showActionButton={Boolean(keyword)}
										autoFocus
									/>
								</>
							) : (
								<Box
									component="section"
									sx={{
										display: 'flex',
										alignItems: 'center',
										flexDirection: 'column',
										padding: '10px'
									}}
								>
									<Skeleton height={34} width="100%" />
									<Skeleton height={34} width="100%" />
								</Box>
							)}
						</ListSubheader>
					}
				>
					{files
						? files
								.filter(
									(file) =>
										file.path.toLowerCase().includes(keyword) ||
										getTranslation(file.title, translations, formatMessage).toLowerCase().includes(keyword) ||
										getTranslation(file.description, translations, formatMessage).toLowerCase().includes(keyword)
								)
								.map((file, i) => (
									<ListItemButton
										selected={file.id === selectedConfigFile?.id}
										aria-current={file.id === selectedConfigFile?.id ? 'true' : undefined}
										onClick={() => {
											if (!disabledSaveButton && file.id !== selectedConfigFile?.id) {
												showUnsavedChangesConfirm(file);
											} else {
												onListItemClick(file);
											}
										}}
										key={i}
										dense
										divider={i < files.length - 1}
									>
										<ListItemText
											sx={{
												[`& .${listItemTextClasses.primary}, & .${listItemTextClasses.secondary}`]: {
													overflow: 'hidden',
													textOverflow: 'ellipsis',
													whiteSpace: 'nowrap'
												}
											}}
											slotProps={{
												primary: {
													title: getTranslation(file.title, translations, formatMessage)
												},
												secondary: {
													title: getTranslation(file.description, translations, formatMessage)
												}
											}}
											primary={getTranslation(file.title, translations, formatMessage)}
											secondary={getTranslation(file.description, translations, formatMessage)}
										/>
									</ListItemButton>
								))
						: Array(SKELETON_ROW_COUNT)
								.fill(null)
								.map((x, i) => (
									<ListItem component="div" aria-hidden="true" key={i} dense divider={i < SKELETON_ROW_COUNT - 1}>
										<ListItemText
											primary={<Skeleton height={15} width="80%" />}
											secondary={<Skeleton height={15} width="60%" />}
											sx={{
												[`& .${listItemTextClasses.primary}, & .${listItemTextClasses.secondary}`]: {
													height: '20px'
												}
											}}
										/>
									</ListItem>
								))}
				</List>
			</ResizeableDrawer>
			{selectedConfigFile ? (
				<Box
					sx={{
						display: 'flex',
						flexGrow: 1,
						flexDirection: loadingXml ? 'row' : 'column',
						paddingLeft: openDrawer ? `${width}px` : 0
					}}
				>
					{configError ? (
						<ApiResponseErrorState error={configError} sxs={{ root: { height: 'calc(100% - 65px)' } }} />
					) : loadingXml ? (
						<LoadingState />
					) : nnou(selectedConfigFileXml) ? (
						<>
							<GlobalAppToolbar
								sxs={{
									appBar: { pr: 0, overflow: 'visible' },
									toolbar: { pr: '0px !important', overflow: 'visible', '& > section': { overflow: 'visible' } },
									rightContent: { overflow: 'visible' }
								}}
								showHamburgerMenuButton={false}
								showAppsButton={false}
								{...getConfigFileHeadings(embedded)}
								startContent={
									<IconButton
										onClick={onToggleDrawer}
										size="large"
										aria-label={openDrawer ? hideConfigurationFilesLabel : showConfigurationFilesLabel}
									>
										{openDrawer ? <MenuOpenRoundedIcon /> : <MenuRoundedIcon />}
									</IconButton>
								}
								title={getTranslation(selectedConfigFile.title, translations, formatMessage)}
								subtitle={getTranslation(selectedConfigFile.description, translations, formatMessage)}
								rightContent={
									<>
										<Box sx={{ display: 'flex', alignItems: 'center', position: 'relative', pr: 2 }}>
											<ButtonGroup variant="outlined" sx={{ marginRight: '15px' }}>
												<SecondaryButton disabled={encrypting} onClick={onEncryptClick} loading={encrypting}>
													{formatMessage(translations.encryptMarked)}
												</SecondaryButton>
												<Button
													size="small"
													onClick={onEncryptHelpClick}
													aria-label={formatMessage({
														id: 'siteConfigurationManagement.encryptionHelp',
														defaultMessage: 'Encryption help'
													})}
												>
													<HelpOutlineRoundedIcon />
												</Button>
											</ButtonGroup>
											<SecondaryButton onClick={onViewSampleClick}>
												{showSampleEditor ? (
													<FormattedMessage id="siteConfigurationManagement.hideSample" defaultMessage="Hide Sample" />
												) : (
													<FormattedMessage id="siteConfigurationManagement.viewSample" defaultMessage="View Sample" />
												)}
											</SecondaryButton>
										</Box>
										{isProjectConfigurationXml && (
											<Paper
												elevation={0}
												sx={{
													position: 'absolute',
													top: '100%',
													right: `${showSampleEditor ? sampleEditorScrollbarWidth : editorScrollbarWidth}px`,
													zIndex: 2,
													display: 'flex',
													alignItems: 'center',
													py: 1,
													px: 2.5,
													borderRadius: 0,
													borderBottomLeftRadius: 4,
													bgcolor: 'background.paper',
													borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
													borderLeft: (theme) => `1px solid ${theme.palette.divider}`,
													boxShadow: 'none'
												}}
											>
												{stagingEnabled ? (
													<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
														<Typography color="textSecondary">
															<FormattedMessage defaultMessage="Staging is enabled" />
														</Typography>
														<Tooltip title={<FormattedMessage defaultMessage="Learn more about staging" />}>
															<IconButton
																size="small"
																aria-label={formatMessage({ defaultMessage: 'Staging info' })}
																onClick={() => setStagingInfoDialogOpen(true)}
															>
																<InfoOutlinedIcon fontSize="small" />
															</IconButton>
														</Tooltip>
													</Box>
												) : (
													<FormControlLabel
														sx={{
															mr: 0,
															gap: 1,
															'& .MuiFormControlLabel-label': { color: 'text.secondary' }
														}}
														control={
															<Switch size="small" sx={{ ml: 0.5 }} checked={false} onChange={onEnableStagingSwitch} />
														}
														label={<FormattedMessage defaultMessage="Enable Staging" />}
													/>
												)}
											</Paper>
										)}
									</>
								}
							/>
							<Box
								sx={{
									display: 'flex',
									flexGrow: 1,
									position: 'relative'
								}}
							>
								<AceEditor
									ref={editorRef}
									sxs={{
										root: {
											display: 'flex',
											width: leftEditorWidth ? `${leftEditorWidth}px` : 'auto',
											flexGrow: leftEditorWidth ? 0 : 1
										},
										editorRoot: {
											margin: 0,
											opacity: encrypting ? 0.5 : 1,
											border: 0,
											borderRadius: 0
										}
									}}
									mode="ace/mode/xml"
									theme="ace/theme/textmate"
									readOnly={encrypting}
									autoFocus={true}
									onChange={onEditorChanges}
									value={selectedConfigFileXml}
									onInit={onAceInit}
								/>
								{showSampleEditor && (
									<>
										<ResizeBar onWidthChange={onEditorResize} element={editorRef.current.container} />
										{sampleError ? (
											<ApiResponseErrorState
												error={sampleError}
												sxs={{
													root: {
														maxWidth: '50%',
														margin: '0 auto',
														'& p': {
															wordBreak: 'break-word'
														}
													}
												}}
											/>
										) : loadingSampleXml ? (
											<LoadingState />
										) : nnou(selectedSampleConfigFileXml) ? (
											<AceEditor
												sxs={{
													root: {
														display: 'flex',
														flex: '1 1 auto'
													},
													editorRoot: {
														border: 0,
														borderRadius: 0,
														margin: 0
													}
												}}
												mode="ace/mode/xml"
												theme="ace/theme/textmate"
												autoFocus={false}
												readOnly={true}
												value={selectedSampleConfigFileXml}
												onInit={onSampleAceInit}
											/>
										) : (
											<></>
										)}
									</>
								)}
							</Box>
							<DialogFooter>
								<SecondaryButton disabled={encrypting} sx={{ marginRight: 'auto' }} onClick={onShowHistory}>
									<FormattedMessage id="siteConfigurationManagement.history" defaultMessage="History" />
								</SecondaryButton>
								<SecondaryButton disabled={encrypting} onClick={onCancel}>
									<FormattedMessage id="words.cancel" defaultMessage="Cancel" />
								</SecondaryButton>
								<PrimaryButton
									disabled={
										disabledSaveButton ||
										!editorMatchesSelection ||
										encrypting ||
										isSubmitting ||
										contentSize > MAX_CONFIG_SIZE
									}
									onClick={onSave}
								>
									<FormattedMessage id="words.save" defaultMessage="Save" />
								</PrimaryButton>
								<MaxLengthCircularProgress
									sxs={{ circularProgress: { width: '35px !important', height: '35px !important' } }}
									max={MAX_CONFIG_SIZE}
									current={contentSize}
									renderThresholdPercentage={90}
								/>
							</DialogFooter>
						</>
					) : (
						<></>
					)}
				</Box>
			) : (
				<Box
					sx={{
						display: 'flex',
						alignItems: 'center',
						flexGrow: 1,
						justifyContent: 'center',
						paddingLeft: openDrawer && `${width}px`
					}}
				>
					<EmptyState
						title={
							<FormattedMessage
								id="siteConfigurationManagement.selectConfigFile"
								defaultMessage="Please choose a config file from the left."
							/>
						}
						titleComponent={selectConfigFilePromptComponent}
						image={`${baseUrl}/static-assets/images/choose_option.svg`}
					/>
				</Box>
			)}
			<ConfirmDialog open={false} {...confirmDialogProps} />
			<ConfirmDialog
				open={enableStagingConfirm.open}
				disableBackdropClick={enableStagingConfirm.submitting}
				disableEscapeKeyDown={enableStagingConfirm.submitting}
				body={
					enableStagingConfirm.submitting ? (
						<Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
							<CircularProgress size={24} />
							<Typography>
								<FormattedMessage defaultMessage="Enabling staging… this can take several minutes" />
							</Typography>
						</Box>
					) : (
						<>
							<Typography>
								<FormattedMessage
									defaultMessage="Enable staging for “{siteId}”. This cannot be undone."
									values={{ siteId: site }}
								/>
							</Typography>
							<Box component="ul" sx={{ mt: 2, pl: 1, textAlign: 'left', listStylePosition: 'inside' }}>
								<Typography>
									<li>
										<FormattedMessage defaultMessage="If the project is already published, live content and assets are copied into staging first. On large projects this can take several minutes and use additional storage." />
									</li>
									<li>
										<FormattedMessage defaultMessage="With serverless delivery, a staging target and cloud storage are also provisioned." />
									</li>
									<li>
										<FormattedMessage defaultMessage="Removing staging later means recreating the project." />
									</li>
								</Typography>
							</Box>
							<Alert severity="warning" icon={false} sx={{ mt: 3 }}>
								<FormControlLabel
									sx={{ textAlign: 'left' }}
									control={
										<Checkbox
											color="primary"
											checked={enableStagingConfirm.checked}
											onChange={() => setEnableStagingConfirm((state) => ({ ...state, checked: !state.checked }))}
										/>
									}
									label={<FormattedMessage defaultMessage="I understand enabling staging is irreversible." />}
								/>
							</Alert>
						</>
					)
				}
				okButtonText={<FormattedMessage defaultMessage="Enable Staging" />}
				disableOkButton={!enableStagingConfirm.checked || enableStagingConfirm.submitting}
				disableCancelButton={enableStagingConfirm.submitting}
				onOk={onConfirmEnableStaging}
				onCancel={onDismissEnableStagingConfirm}
				onClose={onDismissEnableStagingConfirm}
			/>
			<ConfirmDialog
				open={stagingInfoDialogOpen}
				body={
					<Box sx={{ textAlign: 'left' }}>
						<Typography>
							<FormattedMessage defaultMessage="Staging cannot be turned off later — removing it means recreating the project." />
						</Typography>
						<Box component="ul" sx={{ m: 0, mt: 1.5, p: 0, pl: '1.25em' }}>
							<Typography>
								<li>
									<FormattedMessage defaultMessage="Staging publishing becomes available." />
								</li>
								<li>
									<FormattedMessage defaultMessage="If the project is already published, live content and assets are copied into staging first. On large projects this can take several minutes and use additional storage." />
								</li>
								<li>
									<FormattedMessage defaultMessage="With serverless delivery, a staging target and cloud storage are also provisioned." />
								</li>
							</Typography>
						</Box>
						<Typography sx={{ mt: 2 }}>
							<FormattedMessage
								defaultMessage="For more details, see the <a>staging documentation</a>."
								values={{
									a: (msg) => (
										<Link
											href="https://craftercms.com/docs/current/by-role/common/staging.html"
											underline="hover"
											target="_blank"
											rel="noopener noreferrer"
										>
											{msg}
										</Link>
									)
								}}
							/>
						</Typography>
					</Box>
				}
				onOk={() => setStagingInfoDialogOpen(false)}
				onClose={() => setStagingInfoDialogOpen(false)}
			/>
		</Box>
	);
}

export default SiteConfigurationManagement;
