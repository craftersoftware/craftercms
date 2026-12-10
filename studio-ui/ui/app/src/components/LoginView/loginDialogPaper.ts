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
 * An 80% wash over the photo, on the Dialog's 50% black backdrop, is about #cdcdcc in light
 * (primary text 3.3:1) and about #3f3f3f in dark (the hovered link is 3.7:1). On paper it is 6.6:1.
 */
export const loginDialogPaperProps: Pick<PaperProps, 'sx' | 'style'> = {
	sx: {
		// 300px only while the viewport can hold the panel and MUI's 32px dialog margins.
		// Below that (320 CSS px) the floor would force horizontal overflow.
		minWidth: 'min(300px, calc(100% - 64px))',
		overflow: 'visible',
		backgroundColor: (theme) => theme.palette.background.paper,
		backgroundImage: 'none'
	},
	// `backgroundImage: 'none'` above already wins over Paper's `var(--Paper-overlay)` rule.
	// Clearing the variable is only a safeguard if that rule ever changes.
	style: { '--Paper-overlay': 'none' } as CSSProperties
};
