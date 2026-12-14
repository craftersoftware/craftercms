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

import React from 'react';
import Typography from '@mui/material/Typography';
import LauncherOpenerButton from '../LauncherOpenerButton';
import LogoAndMenuBundleButton from '../LogoAndMenuBundleButton';
import { defineMessages, useIntl } from 'react-intl';
import ViewToolbar, { ViewToolbarClassKey } from '../ViewToolbar/ViewToolbar';
import { useGlobalAppState } from '../GlobalApp';
import { useGlobalAppShell } from '../GlobalApp/GlobalAppShellContext';
import { GLOBAL_APP_REFLOW_QUERY, GLOBAL_APP_SIDEBAR_ID } from '../GlobalApp/globalAppReflow';
import { PartialSxRecord } from '../../models';
import Box from '@mui/material/Box';
import { typographyClasses } from '@mui/material';
import { SxProps } from '@mui/system';
import { Theme } from '@mui/material/styles';

/** One sx level. MUI maps only the top of an sx array, so a caller's array must be spread in. */
function sxItems(sx: SxProps<Theme> | undefined): SxProps<Theme>[] {
	if (sx == null) {
		return [];
	}
	return Array.isArray(sx) ? sx : [sx];
}

export type GlobalAppToolbarClassKey =
	ViewToolbarClassKey | 'headings' | 'subtitle' | 'leftContent' | 'rightContent' | 'ellipsis';

export interface GlobalAppToolbarProps {
	elevation?: number;
	title?: React.ReactNode;
	subtitle?: React.ReactNode;
	leftContent?: React.ReactNode;
	rightContent?: React.ReactNode;
	classes?: Partial<Record<GlobalAppToolbarClassKey, string>>;
	sxs?: PartialSxRecord<GlobalAppToolbarClassKey>;
	startContent?: React.ReactNode;
	showHamburgerMenuButton?: boolean;
	showAppsButton?: boolean;
	/** Page title heading. Nested toolbars pass `h2`, or `h3` under a dialog title, so the view keeps a single h1. */
	titleComponent?: 'h1' | 'h2' | 'h3';
	subtitleComponent?: 'h2' | 'h3' | 'p';
}

const translations = defineMessages({
	toggleSidebar: {
		id: 'globalAppToolbar.toggleSidebar',
		defaultMessage: 'Toggle Sidebar'
	}
});

export const GlobalAppToolbar = React.memo<GlobalAppToolbarProps>(function (props) {
	const {
		title,
		subtitle,
		leftContent,
		rightContent,
		showHamburgerMenuButton = true,
		showAppsButton = true,
		startContent,
		sxs,
		titleComponent = 'h1',
		subtitleComponent = 'h2'
	} = props;
	const { formatMessage } = useIntl();
	const [{ openSidebar }, setState] = useGlobalAppState();
	// Present only inside the global shell. Project tools keep toggling the persisted sidebar.
	const shell = useGlobalAppShell();
	const sidebarOpen = shell ? shell.sidebarOpen : openSidebar;

	return (
		<ViewToolbar
			elevation={props.elevation}
			classes={props.classes}
			sxs={{
				appBar: sxs?.appBar,
				toolbar: [
					...sxItems(sxs?.toolbar),
					{
						// The projects toolbar (title, Create Project, view toggle) does not fit on one line below sm.
						[GLOBAL_APP_REFLOW_QUERY]: {
							flexWrap: 'wrap',
							height: 'auto',
							maxWidth: '100%',
							rowGap: 0.5,
							// space-between pins the title to the far end of a wrapped first row (toggle + title).
							// Pack to the start instead. rightContent's margin-left: auto still keeps the actions
							// at the end of their row, including when 480 to 599px still fits on one line.
							justifyContent: 'flex-start'
						}
					}
				]
			}}
		>
			{showHamburgerMenuButton && Boolean(setState) && (
				<LogoAndMenuBundleButton
					showCrafterIcon={showAppsButton}
					aria-label={formatMessage(translations.toggleSidebar)}
					aria-expanded={sidebarOpen}
					// The persistent paper stays mounted, so the id exists while closed on desktop.
					// The temporary paper is mounted only while open.
					aria-controls={shell && (sidebarOpen || !shell.narrow) ? GLOBAL_APP_SIDEBAR_ID : undefined}
					onClick={() => (shell ? shell.toggleSidebar() : setState({ openSidebar: !openSidebar }))}
				/>
			)}
			{startContent}
			{Boolean(title || subtitle) && (
				<Box
					component="section"
					className={props.classes?.headings}
					sx={[
						{
							marginLeft: '10px',
							display: 'flex',
							flexDirection: 'column',
							alignItems: 'flex-start!important',
							overflow: 'hidden',
							[`& .${typographyClasses.root}`]: {
								overflow: 'hidden',
								textOverflow: 'ellipsis',
								whiteSpace: 'nowrap'
							}
						},
						...sxItems(sxs?.headings),
						{
							[GLOBAL_APP_REFLOW_QUERY]: {
								// Shrink and ellipsis instead of widening the page. Don't grow, so a short title
								// stays beside the toggle when the row wraps.
								minWidth: 0,
								flex: '0 1 auto'
							}
						}
					]}
				>
					{title && (
						<Typography
							variant="h5"
							component={titleComponent}
							className={props.classes?.ellipsis}
							sx={{
								overflow: 'hidden',
								textOverflow: 'ellipsis',
								whiteSpace: 'nowrap',
								...sxs?.ellipsis
							}}
						>
							{title}
						</Typography>
					)}
					{subtitle && (
						<Typography
							variant="body2"
							component={subtitleComponent}
							color="textSecondary"
							className={props.classes?.subtitle}
							sx={sxs?.subtitle}
						>
							{subtitle}
						</Typography>
					)}
				</Box>
			)}
			<Box
				component="section"
				className={props.classes?.leftContent}
				sx={[
					{
						marginLeft: '25px',
						display: 'flex',
						alignItems: 'center',
						whiteSpace: 'nowrap'
					},
					...sxItems(sxs?.leftContent),
					{
						[GLOBAL_APP_REFLOW_QUERY]: {
							maxWidth: '100%',
							whiteSpace: 'normal',
							// An empty section still carried a 25px margin, which wrapped toolbars that fit on
							// one line (Audit, Encryption).
							'&:empty': { marginLeft: 0 },
							'& .MuiButton-root': {
								maxWidth: '100%',
								whiteSpace: 'normal',
								height: 'auto'
							}
						}
					}
				]}
			>
				{leftContent}
			</Box>
			<Box
				component="section"
				className={props.classes?.rightContent}
				sx={{
					marginLeft: 'auto',
					display: 'flex',
					alignItems: 'center',
					whiteSpace: 'nowrap',
					...sxs?.rightContent
				}}
			>
				{rightContent}
			</Box>
			{showAppsButton && <LauncherOpenerButton />}
		</ViewToolbar>
	);
});

export default GlobalAppToolbar;
