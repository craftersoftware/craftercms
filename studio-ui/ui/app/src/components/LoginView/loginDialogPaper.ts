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

import type { CSSProperties } from 'react';
import type { PaperProps } from '@mui/material/Paper';

/**
 * Sign-in surface. Opaque `background.paper` in both modes, with the dark elevation overlay removed.
 * An 80% wash over `cogs.jpg` blends to about #cdcdcc, and primary text on that grey is 3.3:1.
 * On the elevated dark surface (#393939) the hovered recovery link is 4.0:1; on paper it is 6.6:1.
 */
export const loginDialogPaperProps: Pick<PaperProps, 'sx' | 'style'> = {
	sx: {
		minWidth: 300,
		overflow: 'visible',
		backgroundColor: (theme) => theme.palette.background.paper,
		backgroundImage: 'none'
	},
	// Paper paints the overlay from this variable, inline, so a class cannot override it.
	style: { '--Paper-overlay': 'none' } as CSSProperties
};
