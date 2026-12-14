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
import { alpha } from '@mui/material/styles';

/**
 * Sign-in surface. A tint of `background.paper`, with the dark elevation overlay removed.
 * 0.97. Floor 0.963: the light field border on that tint over pure black is 3.02:1, and 0.96 puts it
 * under 3:1. At 0.97 it is 3.04:1. Dark mode's floor is 0.868 (the hovered recovery link over white).
 */
export const loginDialogPaperAlpha = 0.97;

const frostBlur = 'blur(16px) saturate(1.2)';

export const loginDialogPaperProps: Pick<PaperProps, 'sx' | 'style'> = {
	sx: (theme) => ({
		// 300px only while the viewport can hold the panel and MUI's 32px dialog margins.
		// Below that (320 CSS px) the floor would force horizontal overflow.
		minWidth: 'min(300px, calc(100% - 64px))',
		overflow: 'visible',
		backgroundColor: alpha(theme.palette.background.paper, loginDialogPaperAlpha),
		backgroundImage: 'none',
		backdropFilter: frostBlur,
		WebkitBackdropFilter: frostBlur,
		// No blur, reduced transparency, or forced colours: the opaque paper, which already passes.
		'@supports not (backdrop-filter: blur(1px))': {
			backgroundColor: theme.palette.background.paper
		},
		'@media (prefers-reduced-transparency: reduce)': {
			backgroundColor: theme.palette.background.paper
		},
		'@media (forced-colors: active)': {
			backgroundColor: theme.palette.background.paper
		}
	}),
	// `backgroundImage: 'none'` above already wins over Paper's `var(--Paper-overlay)` rule.
	// Clearing the variable is only a safeguard if that rule ever changes.
	style: { '--Paper-overlay': 'none' } as CSSProperties
};
