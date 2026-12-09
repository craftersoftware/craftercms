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

// What an icon id that doesn't resolve renders: the error icon with a tooltip telling the user to check the config. Used
// by SystemIcon for ids that aren't registered and by the component registry for `@mui/icons-material/*` ids that
// aren't in its icon table (utils/componentRegistry.ts), so both show the same message.

import React from 'react';
import ErrorRounded from '@mui/icons-material/ErrorRounded';
import Tooltip from '@mui/material/Tooltip';
import type { SvgIconProps } from '@mui/material/SvgIcon';

export function MissingIcon({ id, ...props }: SvgIconProps & { id: string }) {
	return (
		<Tooltip title={`Icon ${id} not found. Check config.`}>
			<ErrorRounded {...props} />
		</Tooltip>
	);
}

export function createMissingIcon(id: string) {
	return function MissingIconFor(props: SvgIconProps) {
		return <MissingIcon id={id} {...props} />;
	};
}

export default MissingIcon;
