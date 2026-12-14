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

import type { CSSObject, Theme } from '@mui/material/styles';
import { focusRingOffset, focusRingWidth } from '../../styles/focusRing';

/**
 * Sign-in language control. It is positioned under the dialog, on `cogs.jpg`, above the dialog
 * scrim and outside the paper. The shared brand-blue ring is the wrong stroke there: on the
 * scrimmed photo it is 1.33:1 (`#0068DA`) and 1.56:1 (`#54A6FF`) against the lightest pixel, under
 * the 3:1 of WCAG 2.1 SC 1.4.11. Theme white, at the shared ring's width and offset, is 3.95:1 on
 * that pixel and 20.97:1 on the darkest, in both themes. The label stays white. Measured at the
 * sizes checked, the lightest pixel under the label is 4.44:1 at 1366×768 and 4.48:1 at 600×800,
 * with medians of about 5:1 or more.
 */
export function languageSelectorSx(theme: Theme): CSSObject {
	const white = theme.palette.common.white;
	return {
		position: 'absolute',
		// One spacing unit lower than the old -50px. Without it the ring's top edge sits about
		// 1.5px under the panel and reads as part of that edge.
		bottom: `calc(-50px - ${theme.spacing(1)})`,
		width: '100%',
		color: white,
		// Button paints the label from this variable (`color: var(--variant-textColor)`).
		'--variant-textColor': white,
		// Two classes on the theme rule (`.MuiButtonBase-root.Mui-focusVisible`) tie a single
		// `&.Mui-focusVisible`, which then wins only on insertion order. Doubling the generated class
		// makes it win regardless of order. The longhands match the ones the theme sets.
		'&&.Mui-focusVisible': {
			outlineStyle: 'solid',
			outlineColor: white,
			outlineWidth: focusRingWidth,
			outlineOffset: `${focusRingOffset}px`,
			// The theme ring also sets a shadow variable. The indicator here is the white stroke.
			boxShadow: 'none'
		}
	};
}
