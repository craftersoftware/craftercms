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

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import { defineMessages, FormattedMessage, useIntl, type MessageValue } from 'react-intl';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';
import {
	sendPasswordRecovery,
	setPassword as setPasswordService,
	validatePasswordResetToken
} from '../../services/auth';
import { asRelativeTime } from '../../utils/datetime';
import { isBlank, unescapeHTML } from '../../utils/string';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import { visuallyHidden } from '@mui/utils';
import LogInForm from '../LoginForm/LoginForm';
import MenuItem from '@mui/material/MenuItem';
import { fetchProductLanguages } from '../../services/configuration';
import queryString from 'query-string';
import TextField from '@mui/material/TextField';
import Snackbar from '@mui/material/Snackbar';
import PasswordTextField from '../PasswordTextField/PasswordTextField';
import { passwordRequirementMessages } from '../../env/i18n-legacy';
import { filter } from 'rxjs/operators';
import CredentialsErrorBanner from '../CredentialsErrorBanner/CredentialsErrorBanner';
import { buildStoredLanguageKey, dispatchLanguageChange, getCurrentLocale, setStoredLanguage } from '../../utils/i18n';
import CrafterCMSLogo from '../../icons/CrafterCMSLogo';
import LanguageRounded from '@mui/icons-material/LanguageRounded';
import Menu from '@mui/material/Menu';
import { useMount } from '../../hooks/useMount';
import { useDebouncedInput } from '../../hooks/useDebouncedInput';
import { PasswordStrengthDisplayPopper } from '../PasswordStrengthDisplayPopper';
import { USER_PASSWORD_MAX_LENGTH, USER_USERNAME_MAX_LENGTH } from '../UserManagement/utils';
import useTimer from '../../hooks/useTimer';
import { nnou } from '../../utils/object';
import useSnackbarDuration from '../../hooks/useSnackbarDuration';
import { mainLandmarkSx, STUDIO_MAIN_CONTENT_ID } from '../SkipToMainContent';
import { loginDialogPaperProps } from './loginDialogPaper';
import { focusRingOffset, focusRingWidth } from '../../styles/focusRing';
import { languageSelectorSx } from './languageSelectorSx';

export interface SystemLang {
	id: string;
	label: string;
}

interface LanguageDropDownProps {
	language: string;
	onChange: Function;
	languages: SystemLang[];
}

export interface LoginViewProps {
	xsrfToken: string;
	xsrfParamName: string;
	passwordRequirementsMinComplexity: number;
	lockedErrorMessage?: string;
	lockedTimeSeconds?: number;
}

type Modes = 'login' | 'recover' | 'reset';

type SubViewProps = React.PropsWithChildren<{
	token?: string;
	language?: string;
	setMode?: React.Dispatch<React.SetStateAction<Modes>>;
	passwordRequirementsMinComplexity?: number;
	children: React.ReactNode;
	isFetching: boolean;
	onSubmit: React.Dispatch<React.SetStateAction<boolean>>;
	classes?: Partial<Record<any, string>>;
	formatMessage: Function;
	onSnack: React.Dispatch<React.SetStateAction<{ open: boolean; message: string }>>;
	setLanguage: React.Dispatch<React.SetStateAction<string>>;
	onRecover: Function;
	xsrfParamName: string;
	xsrfToken: string;
	lockedErrorMessage?: string;
	lockedTimeSeconds?: number;
}>;

const translations = {
	...defineMessages({
		loginDialogTitle: {
			id: 'loginView.dialogTitleText',
			defaultMessage: 'Login to CrafterCMS'
		},
		incorrectCredentialsMessage: {
			id: 'loginView.incorrectCredentialsMessage',
			defaultMessage: 'Incorrect username or password. Please try again.'
		},
		languageDropDownLabel: {
			id: 'words.language',
			defaultMessage: 'Language'
		},
		recoverYourPasswordViewTitle: {
			id: 'loginView.recoverYourPasswordIntroText',
			defaultMessage: 'If your username exists, an email will be sent to you with a reset link.'
		},
		recoverYourPasswordSuccessMessage: {
			id: 'loginView.recoverYourPasswordSuccessMessage',
			defaultMessage: 'If the user exists, a recovery email has been sent'
		},
		resetPasswordFieldPlaceholderLabel: {
			id: 'resetView.resetPasswordFieldPlaceholderLabel',
			defaultMessage: 'New Password'
		},
		resetPasswordConfirmFieldPlaceholderLabel: {
			id: 'resetView.resetPasswordConfirmFieldPlaceholderLabel',
			defaultMessage: 'Confirm Password'
		},
		resetPasswordSuccess: {
			id: 'resetView.resetPasswordSuccess',
			defaultMessage: 'Password successfully reset. Please login with your new password.'
		},
		resetPasswordError: {
			id: 'resetView.resetPasswordError',
			defaultMessage: 'Error resetting password. Token may be invalid or expired.'
		},
		resetPasswordInvalidToken: {
			id: 'resetView.resetPasswordInvalidToken',
			defaultMessage: 'Token validation failed.'
		}
	}),
	...defineMessages<{
		lockedAccountTryAgain: { fullTime: string; time: MessageValue };
	}>({
		lockedAccountTryAgain: {
			defaultMessage: 'Try again {fullTime, select, true {{time}} other {in {time} seconds}}'
		}
	})
};

const retrieveStoredLangPreferences = () =>
	Object.keys(window.localStorage).filter((key) => key.includes('_crafterStudioLanguage'));

const loginFormErrorId = 'loginFormError';
// Forgot-password marks the field only for an input failure. 1001 is invalid parameters,
// 6000 is user not found. The API returns success for an unknown user; other codes are not input errors.
const recoverInputErrorCodes = [1001, 6000];

function LoginView(props: SubViewProps) {
	const {
		children,
		isFetching,
		onSubmit,
		classes,
		setLanguage,
		onRecover,
		formatMessage,
		xsrfParamName,
		xsrfToken,
		language,
		lockedErrorMessage,
		lockedTimeSeconds
	} = props;
	const [username, setUsername] = useState(() => localStorage.getItem('username') ?? '');
	const [password, setPassword] = useState('');
	// The banner's box is in the first layout, so autofocus scrolls the username field with
	// that height already taken. HeaderView withholds the alert role until after mount.
	const qsError = queryString.parse(window.location.search).error;
	const rejectedCredentials = Boolean(qsError) && !lockedErrorMessage;
	const [error, setError] = useState(() =>
		rejectedCredentials ? formatMessage(translations.incorrectCredentialsMessage) : ''
	);
	const [errorDetail, setErrorDetail] = useState('');
	// Starting lock duration, announced once from visually hidden text. It does not change every second.
	const [errorAnnouncement, setErrorAnnouncement] = useState('');
	// Only a rejected login marks the fields invalid. The locked-account message is not a field error.
	const [credentialsFailed, setCredentialsFailed] = useState(rejectedCredentials);
	const initialLockAnnouncement = useRef<string | null>(null);
	const lockedTimer = useTimer(lockedTimeSeconds);
	const username$ = useDebouncedInput(
		useCallback(
			(user: string) => {
				const key = buildStoredLanguageKey(user);
				if (retrieveStoredLangPreferences().includes(key)) {
					setLanguage(window.localStorage.getItem(key));
				}
			},
			[setLanguage]
		),
		200
	);
	useMount(() => {
		username$.next(username);
	});
	useEffect(() => {
		if (lockedErrorMessage && nnou(lockedTimer)) {
			if (lockedTimer === 0) {
				initialLockAnnouncement.current = null;
				setError(null);
				setErrorDetail('');
				setErrorAnnouncement('');
				setCredentialsFailed(false);
			} else {
				if (initialLockAnnouncement.current == null && nnou(lockedTimeSeconds)) {
					const seconds = lockedTimeSeconds;
					initialLockAnnouncement.current = formatMessage(translations.lockedAccountTryAgain, {
						fullTime: seconds > 60,
						time: seconds > 60 ? asRelativeTime(Date.now() + seconds * 1000) : seconds
					});
					setError(`${unescapeHTML(lockedErrorMessage)}.`);
					setErrorAnnouncement(initialLockAnnouncement.current);
				}
				setErrorDetail(
					formatMessage(translations.lockedAccountTryAgain, {
						fullTime: lockedTimer > 60,
						time: lockedTimer > 60 ? asRelativeTime(Date.now() + lockedTimer * 1000) : lockedTimer
					})
				);
				setCredentialsFailed(false);
			}
		} else if (qsError) {
			initialLockAnnouncement.current = null;
			setError(formatMessage(translations.incorrectCredentialsMessage));
			setErrorDetail('');
			setErrorAnnouncement('');
			setCredentialsFailed(true);
			// This avoids keeping a stored language for a username that is incorrect.
			// e.g. wrong username submitted.
			localStorage.removeItem(buildStoredLanguageKey(username));
			localStorage.removeItem('username');
		}
	}, [formatMessage, qsError, username, lockedErrorMessage, lockedTimeSeconds, lockedTimer]);
	const handleSubmit = (e: any) => {
		if (isBlank(password) || isBlank(username)) {
			e.preventDefault();
			e.stopPropagation();
		} else {
			localStorage.setItem('username', username);
			setStoredLanguage(language, username);
			initialLockAnnouncement.current = null;
			setError('');
			setErrorDetail('');
			setErrorAnnouncement('');
			setCredentialsFailed(false);
			onSubmit(true);
		}
	};
	return (
		<>
			<DialogContent>
				<HeaderView
					error={error}
					errorDetail={errorDetail}
					errorAnnouncement={errorAnnouncement}
					introMessage=""
					classes={classes}
				/>
				<LogInForm
					children={children}
					classes={classes}
					onSubmit={handleSubmit}
					username={username}
					password={password}
					isFetching={isFetching}
					enableUsernameInput={true}
					invalidCredentials={credentialsFailed}
					credentialsErrorId={loginFormErrorId}
					onSetPassword={setPassword}
					onRecover={onRecover}
					onSetUsername={(user) => {
						setUsername(user);
						username$.next(user);
					}}
					xsrfParamName={xsrfParamName}
					xsrfToken={xsrfToken}
				/>
			</DialogContent>
		</>
	);
}

function RecoverView(props: SubViewProps) {
	const { children, isFetching, onSubmit, classes, formatMessage, onSnack, setMode } = props;
	const [username, setUsername] = useState(() => localStorage.getItem('username') ?? '');
	const [error, setError] = useState('');
	const [usernameInvalid, setUsernameInvalid] = useState(false);
	const onSubmitRecover = (e: any) => {
		e.preventDefault();
		e.stopPropagation();
		setError('');
		setUsernameInvalid(false);
		onSubmit(true);
		if (isBlank(username)) {
			onSubmit(false);
		} else {
			sendPasswordRecovery(username).subscribe({
				next() {
					onSubmit(false);
					setMode('login');
					onSnack({
						open: true,
						message: formatMessage(translations.recoverYourPasswordSuccessMessage)
					});
				},
				error(failure) {
					onSubmit(false);
					// sendPasswordRecovery already unwraps to the API response ({ code, message }) or rethrows the AjaxError.
					setUsernameInvalid(recoverInputErrorCodes.includes(failure?.code));
					setError(failure?.message ?? '');
				}
			});
		}
	};
	return (
		<form onSubmit={onSubmitRecover}>
			<DialogContent>
				<HeaderView
					error={error}
					classes={classes}
					introMessage={formatMessage(translations.recoverYourPasswordViewTitle)}
				/>
				{children}
				<TextField
					id="recoverFormUsernameField"
					name="username"
					fullWidth
					autoFocus
					disabled={isFetching}
					error={usernameInvalid}
					type="text"
					value={username}
					onChange={(e: any) => {
						setUsername(e.target.value);
						setUsernameInvalid(false);
						setError('');
					}}
					className={classes?.username}
					label={<FormattedMessage id="loginView.usernameTextFieldLabel" defaultMessage="Username" />}
					slotProps={{
						htmlInput: {
							maxLength: USER_USERNAME_MAX_LENGTH,
							autoComplete: 'username',
							...(usernameInvalid ? { 'aria-describedby': loginFormErrorId } : {})
						}
					}}
				/>
				<Button
					type="submit"
					color="primary"
					onClick={onSubmitRecover}
					disabled={isBlank(username) || isFetching}
					variant="contained"
					style={{ marginTop: 15 }}
					fullWidth
				>
					<FormattedMessage id="words.submit" defaultMessage="Submit" />
				</Button>
			</DialogContent>
			<DialogActions>
				<Button
					fullWidth
					type="button"
					color="primary"
					variant="text"
					disabled={isFetching}
					onClick={() => setMode('login')}
				>
					&laquo; <FormattedMessage id="loginView.recoverYourPasswordBackButtonLabel" defaultMessage="Back" />
				</Button>
			</DialogActions>
		</form>
	);
}

function ResetView(props: SubViewProps) {
	const {
		children,
		isFetching,
		onSubmit,
		classes,
		formatMessage,
		onSnack,
		setMode,
		token,
		passwordRequirementsMinComplexity
	} = props;
	const [newPassword, setNewPassword] = useState('');
	const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
	const [isValid, setValid] = useState<boolean>(null);
	const [passwordsMismatch, setPasswordMismatch] = useState(false);
	const [error, setError] = useState('');
	const [anchorEl, setAnchorEl] = useState(null);
	const submitDisabled = newPassword === '' || isFetching || !isValid;
	useEffect(() => {
		if (isBlank(newPasswordConfirm) || newPasswordConfirm === newPassword) {
			setPasswordMismatch(false);
		} else if (newPasswordConfirm !== newPassword) {
			setPasswordMismatch(true);
		}
	}, [newPassword, newPasswordConfirm]);
	useEffect(() => {
		validatePasswordResetToken(token)
			.pipe(filter((isValid) => !isValid))
			.subscribe(
				() => {
					setError(formatMessage(translations.resetPasswordInvalidToken));
				},
				() => {
					setError(formatMessage(translations.resetPasswordInvalidToken));
				}
			);
	}, [formatMessage, token]);
	const submit = (e: any) => {
		e.preventDefault();
		e.stopPropagation();
		if (!isBlank(newPassword) && !isBlank(newPasswordConfirm)) {
			onSubmit(true);
			setPasswordService(token, newPassword, newPasswordConfirm).subscribe(
				() => {
					onSubmit(false);
					setMode('login');
					onSnack({ open: true, message: formatMessage(translations.resetPasswordSuccess) });
				},
				() => {
					onSubmit(false);
					setError(formatMessage(translations.resetPasswordError));
				}
			);
		}
	};
	return (
		<form onSubmit={submit}>
			<DialogContent>
				<HeaderView
					error={error}
					classes={classes}
					introMessage={
						<FormattedMessage
							id="loginView.resetYourPasswordIntroText"
							defaultMessage="Please enter your new password"
						/>
					}
				/>
				<PasswordStrengthDisplayPopper
					open={Boolean(anchorEl)}
					anchorEl={anchorEl}
					placement="top"
					value={newPassword}
					passwordRequirementsMinComplexity={passwordRequirementsMinComplexity}
					onValidStateChanged={setValid}
				/>
				<PasswordTextField
					id="resetFormPasswordField"
					fullWidth
					error={isValid !== null && !isValid}
					value={newPassword}
					onChange={(e) => setNewPassword(e.target.value)}
					className={classes?.resetPassword}
					sxs={{ root: { mb: 0 } }}
					placeholder={formatMessage(translations.resetPasswordFieldPlaceholderLabel)}
					onFocus={(e) => setAnchorEl(e.target)}
					onBlur={() => setAnchorEl(null)}
					slotProps={{
						htmlInput: { maxLength: USER_PASSWORD_MAX_LENGTH, autoComplete: 'new-password' }
					}}
				/>
				<PasswordTextField
					id="resetFormPasswordConfirmField"
					fullWidth
					helperText={
						passwordsMismatch ? formatMessage(passwordRequirementMessages.passwordConfirmationMismatch) : null
					}
					error={passwordsMismatch}
					value={newPasswordConfirm}
					onChange={(e) => setNewPasswordConfirm(e.target.value)}
					className={classes?.resetPassword}
					sxs={{ root: { mb: 0 } }}
					placeholder={formatMessage(translations.resetPasswordConfirmFieldPlaceholderLabel)}
					slotProps={{
						htmlInput: { maxLength: USER_PASSWORD_MAX_LENGTH, autoComplete: 'new-password' }
					}}
				/>
				{children}
			</DialogContent>
			<DialogActions>
				<Button type="submit" color="primary" disabled={submitDisabled} variant="contained" fullWidth>
					<FormattedMessage id="words.submit" defaultMessage="Submit" />
				</Button>
			</DialogActions>
		</form>
	);
}

function HeaderView({
	error,
	errorDetail,
	errorAnnouncement,
	introMessage,
	classes
}: {
	error?: string | null;
	errorDetail?: string;
	errorAnnouncement?: string;
	introMessage?: React.ReactNode;
	classes?: { errorMessage?: string; recoverInfoMessage?: string };
}) {
	// A role="alert" in the first paint is often ignored. #9376 inserts it afterwards: the same
	// element type without a new key only updates attributes, which is not an insertion. The first
	// paint still draws the banner, hidden from assistive tech, so the box is there for autofocus.
	const [spoken, setSpoken] = useState(false);
	useEffect(() => {
		// eslint-disable-next-line react-hooks/set-state-in-effect -- the announce-once role="alert" node has to be inserted after mount
		setSpoken(true);
	}, []);
	// A lock alert's visible text is the message. The starting duration is visually hidden inside
	// the alert so it is announced once. The sibling is the visual countdown and is not a live
	// region, so later ticks are not announced again.
	if (error) {
		return (
			<>
				<CredentialsErrorBanner
					key={spoken ? 'error' : 'reserved'}
					id={spoken ? loginFormErrorId : undefined}
					live={spoken}
					className={classes?.errorMessage}
					sx={{ marginBottom: (theme) => theme.spacing(1) }}
				>
					{error}
					{errorAnnouncement ? (
						<Box component="span" sx={visuallyHidden}>
							{'\u00A0'}
							{errorAnnouncement}
						</Box>
					) : null}
				</CredentialsErrorBanner>
				{errorDetail ? (
					<Typography component="span" variant="body2" sx={{ display: 'block', textAlign: 'center', mb: 1 }}>
						{errorDetail}
					</Typography>
				) : null}
			</>
		);
	}
	return (
		<Typography
			key="info"
			variant="body2"
			className={classes?.recoverInfoMessage}
			sx={{
				maxWidth: 300,
				textAlign: 'center',
				margin: (theme) => `0 auto ${theme.spacing(1.5)}`
			}}
		>
			{introMessage}
		</Typography>
	);
}

function UnrecognizedView({ classes }: { classes?: SubViewProps['classes'] }) {
	return (
		<DialogContent>
			<Typography
				variant="body2"
				className={classes?.recoverInfoMessage}
				sx={{
					maxWidth: 300,
					textAlign: 'center',
					margin: (theme) => `0 auto ${theme.spacing(1.5)}`
				}}
			>
				<FormattedMessage defaultMessage="Unrecognized mode." />
			</Typography>
		</DialogContent>
	);
}

function LanguageDropDown(props: LanguageDropDownProps) {
	const { formatMessage } = useIntl();
	const buttonRef = useRef(undefined);
	const [openMenu, setOpenMenu] = useState(false);
	const { language, languages, onChange } = props;
	return (
		<>
			<Button ref={buttonRef} onClick={() => setOpenMenu(true)} sx={languageSelectorSx} startIcon={<LanguageRounded />}>
				{formatMessage(translations.languageDropDownLabel)}
				{/* The ring is an outline, so it does not grow the scroll height. This box does. */}
				<Box
					component="span"
					aria-hidden
					sx={{
						position: 'absolute',
						left: 0,
						width: '100%',
						pointerEvents: 'none',
						bottom: `-${focusRingWidth + focusRingOffset}px`,
						height: `${focusRingWidth + focusRingOffset}px`
					}}
				/>
			</Button>
			<Menu
				anchorEl={buttonRef.current}
				anchorOrigin={{ horizontal: 'center', vertical: 'center' }}
				open={openMenu}
				onClose={() => setOpenMenu(false)}
			>
				{languages?.map(({ id, label }) => (
					<MenuItem
						selected={id === language}
						key={id}
						onClick={() => {
							setOpenMenu(false);
							onChange(id);
						}}
					>
						{label}
					</MenuItem>
				))}
			</Menu>
		</>
	);
}

export function LoginViewContainer(props: LoginViewProps) {
	const { formatMessage } = useIntl();
	const token = queryString.parse(window.location.search).token as string;
	const { xsrfToken, xsrfParamName, passwordRequirementsMinComplexity, lockedErrorMessage, lockedTimeSeconds } = props;

	const [mode, setMode] = useState<Modes>(token ? 'reset' : 'login');
	const [language, setLanguage] = useState(() => getCurrentLocale());
	const [languages, setLanguages] = useState<SystemLang[]>();
	const [snack, onSnack] = useState<{ open: boolean; message: string; autoHideDuration?: number }>({
		open: false,
		message: ''
	});
	const autoHideDuration = useSnackbarDuration();
	const [isFetching, onSubmit] = useState(false);

	let [CurrentView, setCurrentView] = useState<React.ElementType>(() => LoginView);
	let currentViewProps: SubViewProps = {
		setMode,
		token,
		language,
		formatMessage,
		isFetching,
		onSubmit,
		onSnack,
		passwordRequirementsMinComplexity,
		setLanguage,
		onRecover: () => setMode('recover'),
		xsrfToken,
		xsrfParamName,
		children: null,
		lockedErrorMessage,
		lockedTimeSeconds
	};

	// Retrieve Platform Languages.
	useEffect(() => {
		fetchProductLanguages().subscribe(setLanguages);
	}, []);

	// View specific adjustments (based on mode).
	useEffect(() => {
		switch (mode) {
			case 'login':
				setCurrentView(() => LoginView);
				break;
			case 'recover':
				setCurrentView(() => RecoverView);
				const EVENT = 'keydown';
				const handler = (e: any) => {
					if (e.key === 'Escape') {
						setMode('login');
					}
				};
				document.addEventListener(EVENT, handler, false);
				return () => {
					document.removeEventListener(EVENT, handler, false);
				};
			case 'reset':
				setCurrentView(() => ResetView);
				break;
			default:
				setCurrentView(() => UnrecognizedView);
				break;
		}
	}, [mode]);

	// Dispatch custom event when language is changed.
	useEffect(() => {
		if (language) {
			setStoredLanguage(language);
			dispatchLanguageChange(language);
		}
	}, [language]);

	// The message already names the product. Do not prefix "CrafterCMS - " again.
	const loginTitle = formatMessage(translations.loginDialogTitle);
	useEffect(() => {
		document.title = loginTitle;
	}, [loginTitle]);

	return (
		<>
			<Dialog
				fullWidth
				open={true}
				maxWidth="xs"
				// Scroll the dialog, not the paper. The paper stays overflow:visible so the language
				// control under it is not clipped. `safe center` keeps today's centering when the
				// panel fits, and pins it to the start when it does not, so the top stays reachable.
				scroll="body"
				sx={(theme) => ({
					transition: 'all 600ms ease',
					'& .MuiInput-input': { backgroundColor: theme.palette.background.paper },
					// Focus scrolls a control's border box to the viewport edge, which clips the
					// outline. One rule covers every button in this dialog, including the language
					// control under the panel. The spacer on that control is what gives the margin
					// room to scroll into.
					'& .MuiButtonBase-root': {
						scrollMarginBlock: `${focusRingWidth + focusRingOffset}px`
					},
					'& .MuiFormControl-root, & .MuiButton-root': {
						marginBottom: theme.spacing(1),
						'&.last-before-button': { marginBottom: theme.spacing(2) }
					},
					opacity: isFetching ? 0.2 : 1
				})}
				slotProps={{
					paper: loginDialogPaperProps,
					container: {
						sx: {
							display: 'flex',
							flexDirection: 'column',
							alignItems: 'center',
							justifyContent: 'center',
							'@supports (justify-content: safe center)': {
								justifyContent: 'safe center'
							},
							'&::after': { display: 'none' }
						}
					}
				}}
				aria-labelledby="loginDialog"
			>
				<Box component="main" id={STUDIO_MAIN_CONTENT_ID} tabIndex={-1} sx={mainLandmarkSx}>
					<DialogTitle id="loginDialog" component="h1">
						<Box component="span" sx={visuallyHidden}>
							{formatMessage(translations.loginDialogTitle)}
						</Box>
						<CrafterCMSLogo
							sxs={{
								root: {
									maxWidth: 250,
									display: 'block',
									margin: (theme) => `${theme.spacing(2)} auto ${theme.spacing(1)}`
								}
							}}
							width="auto"
							alt=""
						/>
					</DialogTitle>
					<CurrentView {...currentViewProps} />
					<LanguageDropDown language={language} languages={languages} onChange={setLanguage} />
				</Box>
			</Dialog>
			<Snackbar
				open={snack.open}
				autoHideDuration={snack.autoHideDuration ?? autoHideDuration}
				onClose={() => onSnack({ open: false, message: '' })}
				anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
				message={snack.message}
			/>
		</>
	);
}

export default LoginViewContainer;
