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

import { defineMessage } from 'react-intl';

export const macroCreatorLookupTable = {
	objectId: {
		macro: '{objectId}',
		description: defineMessage({ defaultMessage: 'Inserts a GUID.' })
	},
	year: {
		macro: '{year}',
		description: defineMessage({ defaultMessage: 'Inserts the current year (4-digit year).' })
	},
	yyyy: {
		macro: '{yyyy}',
		description: defineMessage({ defaultMessage: 'Inserts the current year (4-digit year).' })
	},
	month: {
		macro: '{month}',
		description: defineMessage({ defaultMessage: 'Inserts the current month (2-digit month of the year).' })
	},
	mm: {
		macro: '{mm}',
		description: defineMessage({ defaultMessage: 'Inserts the current month (2-digit month of the year).' })
	},
	dd: {
		macro: '{dd}',
		description: defineMessage({ defaultMessage: 'Inserts the current day (2-digit day of the month).' })
	}
};
