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
// the MissingIcon tooltip (craftersoftware/craftercms#9658).
//
// Not created per usage: utils/componentRegistry.ts calls this once per distinct unknown id, when that id's lazy() entry
// (cached in the registry's `icons` map) first resolves; every later usage of the same id reuses that component.
// Why a per-id closure rather than one shared component: callers such as Widget and DialogStackItemContainer render the
// component type the registry returns without passing the id, so binding the id here is the only way the MissingIcon
// tooltip can name the missing icon. The displayName labels each one as `MissingIcon(<id>)` in React DevTools.
// Injected into the registry (rather than imported by it) so componentRegistry.ts doesn't import MUI and tests can swap
// it. Separate from MissingIcon.tsx, which only exports a component.

import { createElement, type ComponentType } from 'react';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import MissingIcon from './MissingIcon';

export function createMissingIcon(id: string): ComponentType<SvgIconProps> {
	function MissingIconFor(props: SvgIconProps) {
		return createElement(MissingIcon, { id, ...props });
	}
	MissingIconFor.displayName = `MissingIcon(${id})`;
	return MissingIconFor;
}

export default createMissingIcon;
