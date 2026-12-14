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
 * Light 0.78, dark 0.80. Rounded up from 0.779 and 0.792.
 * Light binds on the error outline (`error.main`, not recolored): 3.01:1 over pure black at 0.78,
 * and 2.92:1 at 0.77. The recovery link is `primary.dark` and the error label is `error.dark`.
 * Dark binds on the resting field border (`border.control`): 3.13:1 over pure white at 0.80, and
 * 2.99:1 at 0.79. The recovery link and the error label are `text.primary`. Both themes underline the
 * link on hover. The focused field label uses the link colour. The focus ring and the focused border
 * stay `primary.main`. The light outline stays `text.secondary`.
 */
export const loginDialogPaperAlpha = { light: 0.78, dark: 0.8 } as const;

const frostBlur = 'blur(16px) saturate(1.2)';

export const loginDialogPaperProps: Pick<PaperProps, 'sx' | 'style'> = {
	sx: (theme) => {
		const linkColor = theme.palette.mode === 'light' ? theme.palette.primary.dark : theme.palette.text.primary;
		const labelColor = theme.palette.mode === 'light' ? theme.palette.error.dark : theme.palette.text.primary;
		return {
			// 300px only while the viewport can hold the panel and MUI's 32px dialog margins.
			// Below that (320 CSS px) the floor would force horizontal overflow.
			minWidth: 'min(300px, calc(100% - 64px))',
			overflow: 'visible',
			backgroundColor: alpha(theme.palette.background.paper, loginDialogPaperAlpha[theme.palette.mode]),
			backgroundImage: 'none',
			backdropFilter: frostBlur,
			WebkitBackdropFilter: frostBlur,
			// Resting outline only, and only in light mode. Hover stays `text.primary`, focus stays
			// `primary.main`, and the error outline stays `error.main`. Dark keeps `border.control`:
			// a darker grey falls under 3:1 on this tint over white.
			...(theme.palette.mode === 'light' && {
				'& .MuiOutlinedInput-notchedOutline': {
					borderColor: theme.palette.text.secondary
				}
			}),
			// Recovery link, and the other text buttons on this paper. Not the Language control:
			// that one is outside the form and stays white on the photograph.
			'& form .MuiButton-text': {
				color: linkColor,
				'--variant-textColor': linkColor,
				'@media (hover: hover)': {
					'&:hover': {
						'--variant-textBg': alpha(linkColor, theme.palette.action.hoverOpacity),
						// Rest and hover share a colour in both modes, and the wash alone is 1.06:1 in light.
						textDecoration: 'underline'
					}
				}
			},
			// The recover view's autofocused label floats on the bare tint. `primary.main` there is 3.11:1
			// light and 4.00:1 dark. The error rule is listed after this one, so a focused error label
			// keeps `labelColor`.
			'& .MuiInputLabel-root.Mui-focused': {
				color: linkColor
			},
			'& .MuiInputLabel-root.Mui-error': {
				color: labelColor
			},
			// Password-mismatch helper text sits on the tint. `error.main` there is the same miss as the
			// old error label. Placeholder text is `text.secondary` on the opaque field, which already passes.
			'& .MuiFormHelperText-root.Mui-error': {
				color: labelColor
			},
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
		};
	},
	// `backgroundImage: 'none'` above already wins over Paper's `var(--Paper-overlay)` rule.
	// Clearing the variable is only a safeguard if that rule ever changes.
	style: { '--Paper-overlay': 'none' } as CSSProperties
};
