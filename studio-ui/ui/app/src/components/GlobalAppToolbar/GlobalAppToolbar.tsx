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

import React, { useLayoutEffect, useRef } from 'react';
import Typography from '@mui/material/Typography';
import LauncherOpenerButton from '../LauncherOpenerButton';
import LogoAndMenuBundleButton from '../LogoAndMenuBundleButton';
import { defineMessages, useIntl } from 'react-intl';
import ViewToolbar, { ViewToolbarClassKey } from '../ViewToolbar/ViewToolbar';
import { useGlobalAppState } from '../GlobalApp';
import { PartialSxRecord } from '../../models';
import Box from '@mui/material/Box';
import { typographyClasses } from '@mui/material';
import { SxProps } from '@mui/system';
import { Theme } from '@mui/material/styles';
/**
 * Below MUI's `sm` breakpoint (600px) the 240px sidebar push, or a single-line toolbar, is wider than the
 * viewport. WCAG 2.1 SC 1.4.10 is 320px, which sits inside this range. Desktop (`sm` and up) is unchanged.
 * Matches `theme.breakpoints.down('sm')`.
 */
export const GLOBAL_APP_REFLOW_QUERY = '@media (max-width:599.95px)';

/** Published on the shell that contains this toolbar, so the global sidebar can sit below it. */
export const GLOBAL_TOOLBAR_HEIGHT_PROPERTY = '--craftercms-global-toolbar-height';

function plainSx(sx: SxProps<Theme> | undefined): Record<string, unknown> {
	return sx && typeof sx === 'object' && !Array.isArray(sx) ? (sx as Record<string, unknown>) : {};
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
	const toolbarRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const toolbar = toolbarRef.current;
		if (!toolbar || typeof ResizeObserver === 'undefined') return;
		const publish = () => {
			const height = Math.ceil(toolbar.getBoundingClientRect().height);
			// The drawer is a sibling of main, so the variable has to live on their shared parent.
			const shell = toolbar.closest('main')?.parentElement;
			if (height > 0 && shell) shell.style.setProperty(GLOBAL_TOOLBAR_HEIGHT_PROPERTY, `${height}px`);
		};
		publish();
		const observer = new ResizeObserver(publish);
		observer.observe(toolbar);
		return () => observer.disconnect();
	}, []);

	return (
		<ViewToolbar
			ref={toolbarRef}
			elevation={props.elevation}
			classes={props.classes}
			sxs={{
				appBar: sxs?.appBar,
				toolbar: {
					...plainSx(sxs?.toolbar),
					// The projects toolbar (title, Create Project, view toggle) does not fit on one line below sm.
					[GLOBAL_APP_REFLOW_QUERY]: {
						flexWrap: 'wrap',
						height: 'auto',
						maxWidth: '100%',
						rowGap: 0.5
					}
				}
			}}
		>
			{showHamburgerMenuButton && Boolean(setState) && (
				<LogoAndMenuBundleButton
					showCrafterIcon={showAppsButton}
					aria-label={formatMessage(translations.toggleSidebar)}
					onClick={() => setState({ openSidebar: !openSidebar })}
				/>
			)}
			{startContent}
			{Boolean(title || subtitle) && (
				<Box
					component="section"
					className={props.classes?.headings}
					sx={{
						marginLeft: '10px',
						display: 'flex',
						flexDirection: 'column',
						alignItems: 'flex-start!important',
						overflow: 'hidden',
						[`& .${typographyClasses.root}`]: {
							overflow: 'hidden',
							textOverflow: 'ellipsis',
							whiteSpace: 'nowrap'
						},
						...plainSx(sxs?.headings),
						[GLOBAL_APP_REFLOW_QUERY]: {
							// Shrink and ellipsis instead of widening the page. Don't grow, so a short title
							// stays next to the actions the way it does on desktop.
							minWidth: 0,
							flex: '0 1 auto'
						}
					}}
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
				sx={{
					marginLeft: '25px',
					display: 'flex',
					alignItems: 'center',
					whiteSpace: 'nowrap',
					...plainSx(sxs?.leftContent),
					[GLOBAL_APP_REFLOW_QUERY]: {
						maxWidth: '100%',
						whiteSpace: 'normal',
						'& .MuiButton-root': {
							maxWidth: '100%',
							whiteSpace: 'normal',
							height: 'auto'
						}
					}
				}}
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
