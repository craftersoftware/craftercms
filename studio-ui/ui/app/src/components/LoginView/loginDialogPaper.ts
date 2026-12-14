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
 * Light 0.96, dark 0.87. Rounded up from 0.955 and 0.868. The binding pair in both themes is the
 * hovered recovery link: 4.55:1 on the light tint over pure black, 4.53:1 on the dark tint over pure
 * white. One hundredth down fails it. The light outlined border is `text.secondary`; `border.control`
 * on that tint is under 3:1 below 0.97. Dark keeps `border.control` (3.99:1 at 0.87). A darker grey
 * there drops under 3:1 on the tint over white.
 */
export const loginDialogPaperAlpha = { light: 0.96, dark: 0.87 } as const;

const frostBlur = 'blur(16px) saturate(1.2)';

export const loginDialogPaperProps: Pick<PaperProps, 'sx' | 'style'> = {
	sx: (theme) => ({
		// 300px only while the viewport can hold the panel and MUI's 32px dialog margins.
		// Below that (320 CSS px) the floor would force horizontal overflow.
		minWidth: 'min(300px, calc(100% - 64px))',
		overflow: 'visible',
		backgroundColor: alpha(theme.palette.background.paper, loginDialogPaperAlpha[theme.palette.mode]),
		backgroundImage: 'none',
		backdropFilter: frostBlur,
		WebkitBackdropFilter: frostBlur,
		// Resting outline only. Hover stays `text.primary` and focus stays `primary.main` (MUI),
		// and the error outline stays `error.main`. Those already clear 3:1 at the alphas above.
		// Dark mode's `border.control` already clears; a darker grey does not, once the tint sits on white.
		...(theme.palette.mode === 'light' && {
			'& .MuiOutlinedInput-notchedOutline': {
				borderColor: theme.palette.text.secondary
			}
		}),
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
