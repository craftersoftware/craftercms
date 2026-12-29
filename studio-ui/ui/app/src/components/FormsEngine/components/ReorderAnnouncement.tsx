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

import Box from '@mui/material/Box';
import visuallyHidden from '@mui/utils/visuallyHidden';

/**
 * Polite status live region for the `announcement` from useReorderFocus ("Moved Alpha to position 2 of 3", or a
 * move to another field). Render it outside the list and keep it mounted, so the change is what gets read.
 * useReorderFocus clears the text before it repeats a sentence, so an identical announcement is still a change.
 */
export function ReorderAnnouncement({ message }: { message: string }) {
	return (
		<Box component="span" role="status" aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
			{message}
		</Box>
	);
}

export default ReorderAnnouncement;
