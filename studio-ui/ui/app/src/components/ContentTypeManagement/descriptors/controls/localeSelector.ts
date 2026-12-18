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

import { createElement, type ReactNode } from 'react';
import Link from '@mui/material/Link';
import { createVirtualSection, DescriptorContentType } from '../../utils';
import { defineMessage } from 'react-intl';
import { commonFieldPropertiesDescriptors } from './commonDescriptors';
import { localizationDocsUrl } from '../../../FormsEngine/controls/LocaleSelector';

export const localeSelectorDescriptor: DescriptorContentType = {
	id: 'locale-selector',
	name: defineMessage({ defaultMessage: 'Locale Selector' }),
	description: [
		defineMessage({
			defaultMessage:
				'Requires locales to be configured for the project. See the <a>localization documentation</a> for details.'
		}),
		{
			a: (chunks: ReactNode) =>
				createElement(
					Link,
					{
						href: localizationDocsUrl,
						underline: 'hover',
						target: '_blank',
						rel: 'noopener noreferrer',
						onClick: (event: { stopPropagation(): void }) => event.stopPropagation()
					},
					chunks
				)
		}
	],
	sections: [
		createVirtualSection({
			id: 'properties',
			title: defineMessage({ defaultMessage: 'Options' }),
			fields: ['readonly']
		}),
		createVirtualSection({
			id: 'constraints',
			title: defineMessage({ defaultMessage: 'Constraints' }),
			fields: ['required']
		})
	],
	fields: {
		readonly: commonFieldPropertiesDescriptors['readonly'],
		required: commonFieldPropertiesDescriptors['required']
	},
	metadata: {
		rootOnly: true
	}
};

export default localeSelectorDescriptor;
