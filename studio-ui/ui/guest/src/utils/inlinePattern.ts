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

/**
 * Whether a plain-text inline edit breaks the field's `pattern` constraint. Mirrors the form's input validation: an empty
 * value is never a violation (that's what `required` is for), the pattern is matched unanchored, and a pattern that isn't
 * a valid regular expression is ignored rather than blocking the author from saving.
 */
export function violatesPattern(value: string, pattern: string | null | undefined): boolean {
	if (!pattern || value == null || value.trim() === '') return false;
	try {
		return !value.match(pattern);
	} catch {
		return false;
	}
}
