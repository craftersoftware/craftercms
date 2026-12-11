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

// Builds the component the component registry renders for an icon id that is not in its icon table, so the id shows in
// the MissingIcon tooltip (utils/componentRegistry.ts). Separate from MissingIcon.tsx, which only exports a component.

import { createElement, type ComponentType } from 'react';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import MissingIcon from './MissingIcon';

export function createMissingIcon(id: string): ComponentType<SvgIconProps> {
	return function MissingIconFor(props: SvgIconProps) {
		return createElement(MissingIcon, { id, ...props });
	};
}

export default createMissingIcon;
