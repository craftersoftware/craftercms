/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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

import { immutableEmptyObject } from '../../../../utils/object';
import { createValidation, createVirtualSection, DescriptorContentType } from '../../utils';
import { defineMessage } from 'react-intl';

export const repeatDescriptor: DescriptorContentType = {
	id: 'repeat',
	name: defineMessage({ defaultMessage: 'Repeating Group' }),
	description: defineMessage({ defaultMessage: 'Group of fields that can be repeated' }),
	sections: [
		createVirtualSection({
			id: 'properties',
			title: defineMessage({ defaultMessage: 'Options' }),
			fields: ['minOccurs', 'maxOccurs', 'itemTitle', 'itemSummary']
		})
	],
	fields: {
		minOccurs: {
			id: 'minOccurs',
			type: 'int',
			name: defineMessage({ defaultMessage: 'Minimum Occurrences' }),
			description: defineMessage({
				defaultMessage: 'Enter 0 or leave blank for no minimum.'
			}),
			defaultValue: 0,
			// See utils/countLimits.ts.
			validations: {
				itemCount: createValidation('itemCount', { role: 'min', partner: 'maxOccurs' })
			}
		},
		maxOccurs: {
			id: 'maxOccurs',
			// '*' or blank means no maximum. 0 is not accepted. See utils/countLimits.ts.
			type: 'string',
			name: defineMessage({ defaultMessage: 'Maximum Occurrences' }),
			description: defineMessage({
				defaultMessage: "Use '*' or leave blank for no maximum. Any other value must be an integer of 1 or more."
			}),
			defaultValue: '*',
			validations: {
				itemCount: createValidation('itemCount', { role: 'max', partner: 'minOccurs' })
			}
		},
		itemTitle: {
			id: 'itemTitle',
			type: 'repeat-item-title',
			name: defineMessage({ defaultMessage: 'Item Title' }),
			description: defineMessage({
				defaultMessage:
					"Template for the main line of each item, e.g. '{name_s}'. Use the variable names of the fields in the group. Write \\'{' for a literal brace."
			}),
			defaultValue: '',
			validations: immutableEmptyObject
		},
		itemSummary: {
			id: 'itemSummary',
			type: 'repeat-item-summary',
			name: defineMessage({ defaultMessage: 'Item Summary' }),
			description: defineMessage({
				defaultMessage:
					'Comma-separated variable names of the fields to show on the second line of each item, e.g. url_s, active_b.'
			}),
			defaultValue: '',
			validations: immutableEmptyObject
		},
		defaultValue: {
			id: 'defaultValue',
			type: 'json-custom-value',
			name: defineMessage({ defaultMessage: 'Default Value' }),
			description: defineMessage({
				defaultMessage:
					'A JSON array of items used when the field has no value. Each item is an object keyed by the variable names of the fields in the group.'
			}),
			defaultValue: undefined,
			validations: immutableEmptyObject,
			properties: {
				rows: { name: 'rows', type: 'int', value: 15 }
			}
		}
	},
	metadata: {
		suffixes: ['_o']
	}
};

export default repeatDescriptor;
