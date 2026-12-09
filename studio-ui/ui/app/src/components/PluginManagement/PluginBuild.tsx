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
import { FormattedMessage } from 'react-intl';
import Typography from '@mui/material/Typography';
import Tooltip from '@mui/material/Tooltip';
import Stack from '@mui/material/Stack';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import type { PluginBuildInfo } from '../../models/PluginDescriptor';
import { describePluginBuild, getPluginBuildStatus } from '../../utils/pluginBuild';

export interface PluginBuildProps {
	build?: PluginBuildInfo;
	/** The running Studio's version, `null` until it is known. */
	studioVersion: string | null;
}

/**
 * What a plugin declared at build time (see `definePlugin`). A plugin that was not built with the preset, or that was
 * not loaded in this session, has no build info: unknown, which is not the same as compatible.
 */
export function PluginBuild({ build, studioVersion }: PluginBuildProps) {
	const description = build && describePluginBuild(build);
	if (!description) {
		return (
			<Typography variant="body2" color="text.secondary">
				<FormattedMessage defaultMessage="Unknown" />
			</Typography>
		);
	}
	return (
		<Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
			<Typography variant="body2">{description}</Typography>
			{getPluginBuildStatus(build, studioVersion) === 'mismatch' && (
				<Tooltip
					title={
						<FormattedMessage
							defaultMessage="This plugin doesn't list CrafterCMS {studioLine} among the versions it supports, and this Studio runs {studioVersion}. It is loaded anyway, but it may not work."
							values={{ studioVersion, studioLine: studioVersion?.split('.').slice(0, 2).join('.') }}
						/>
					}
				>
					<WarningAmberRoundedIcon color="warning" fontSize="small" tabIndex={0} />
				</Tooltip>
			)}
		</Stack>
	);
}

export default PluginBuild;
