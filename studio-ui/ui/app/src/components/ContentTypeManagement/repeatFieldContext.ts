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

import { createContext, useContext } from 'react';
import type { ContentTypeField } from '../../models/ContentType';

/** Direct child fields of the repeating group being edited. Empty when the open form is not a repeat. */
export const RepeatFieldContext = createContext<ContentTypeField[]>([]);

export function useRepeatChildFields(): ContentTypeField[] {
	return useContext(RepeatFieldContext);
}
