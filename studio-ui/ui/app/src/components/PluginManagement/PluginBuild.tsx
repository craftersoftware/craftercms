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

import React from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import Typography from '@mui/material/Typography';
import Tooltip from '@mui/material/Tooltip';
import Stack from '@mui/material/Stack';
import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import visuallyHidden from '@mui/utils/visuallyHidden';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import type { PluginBuildInfo } from '../../models/PluginDescriptor';
import { describePluginBuild, getPluginBuildStatus } from '../../utils/pluginBuild';

export interface PluginBuildProps {
	build?: PluginBuildInfo;
	/** The running Studio's version, `null` until it is known. */
	studioVersion: string | null;
	/**
	 * The build info is still being read (Plugin Management's manifest read, see `loadManifestBuilds`). Shown as a
	 * placeholder rather than Unknown, which would wrongly say the plugin was built without the preset.
	 */
	loading?: boolean;
}

/**
 * What a plugin declared at build time (see `definePlugin`). A plugin that was not built with the preset, or that was
 * not loaded in this session, has no build info: unknown, which is not the same as compatible. While its build info is
 * still being read (`loading`), a placeholder stands in for it.
 */
export function PluginBuild({ build, studioVersion, loading = false }: PluginBuildProps) {
	const { formatMessage } = useIntl();
	const description = build && describePluginBuild(build);
	if (!description && loading) {
		// A text line's height, like the versions it stands in for; the Skeleton takes its colour from the theme. The
		// Skeleton is only a picture, so it is hidden from assistive tech, and a visually hidden "Loading" says what the
		// cell holds meanwhile; without it a screen reader would read an empty "Built for" cell (#9661 review N2,
		// WCAG 4.1.3).
		return (
			<>
				<Skeleton variant="text" width={80} aria-hidden />
				<Box component="span" sx={visuallyHidden}>
					<FormattedMessage id="words.loading" defaultMessage="Loading" />
				</Box>
			</>
		);
	}
	if (!description) {
		return (
			<Typography variant="body2" color="text.secondary">
				<FormattedMessage id="words.unknown" defaultMessage="Unknown" />
			</Typography>
		);
	}
	// A string, not a <FormattedMessage>: MUI's Tooltip copies a string title to the child's aria-label, while an
	// element title only points aria-labelledby at the tooltip while it is open, which leaves the warning without a
	// name before then (as in #9465).
	const mismatch =
		getPluginBuildStatus(build, studioVersion) === 'mismatch' &&
		formatMessage(
			{
				defaultMessage:
					"This plugin doesn't list CrafterCMS {studioLine} among the versions it supports, and this Studio runs {studioVersion}. Studio doesn't block it from loading, but it may not work."
			},
			{ studioVersion, studioLine: studioVersion?.split('.').slice(0, 2).join('.') }
		);
	return (
		// Wraps under the versions when the column is narrow, so a long list never pushes the warning out of view.
		<Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
			<Typography variant="body2">{description}</Typography>
			{mismatch && (
				<Tooltip title={mismatch}>
					{/* The icon itself is aria-hidden (MUI's SvgIcon), so the focusable, named element is this wrapper. */}
					<Box component="span" role="img" tabIndex={0} sx={{ display: 'inline-flex' }}>
						<WarningAmberRoundedIcon color="warning" fontSize="small" />
					</Box>
				</Tooltip>
			)}
		</Stack>
	);
}

export default PluginBuild;
