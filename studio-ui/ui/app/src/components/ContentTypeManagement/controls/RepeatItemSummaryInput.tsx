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

import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import React, { useId } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import FormsEngineField from '../../FormsEngine/components/FormsEngineField';
import type { TypeBuilderControl } from '../utils';
import { useRepeatChildFields } from '../repeatFieldContext';

export type RepeatItemSummaryInputProps = TypeBuilderControl<string>;

/** Item Summary. The picker stores the chosen child field ids as a comma-separated list. */
export function RepeatItemSummaryInput(props: RepeatItemSummaryInputProps) {
	const { field, value = '', setValue, readonly, autoFocus } = props;
	const htmlId = useId();
	const { formatMessage } = useIntl();
	const childFields = useRepeatChildFields().filter((child) => Boolean(child.id));
	const selectedIds = value
		.split(',')
		.map((id) => id.trim())
		.filter(Boolean);
	// Keep an id that is already stored even if it is no longer a child, so opening the form does not drop it.
	const optionIds = [
		...childFields.map((child) => child.id),
		...selectedIds.filter((id) => !childFields.some((child) => child.id === id))
	];
	const childIds = new Set(childFields.map((child) => child.id));
	const unknownIds = selectedIds.filter((id, index, ids) => ids.indexOf(id) === index && !childIds.has(id));

	const labelFor = (id: string) => {
		const child = childFields.find((item) => item.id === id);
		return child ? `${child.name || child.id} (${child.id})` : id;
	};

	return (
		<FormsEngineField htmlFor={htmlId} field={field}>
			<Autocomplete
				multiple
				id={htmlId}
				disabled={readonly}
				options={optionIds}
				value={selectedIds}
				onChange={(_, nextIds) => setValue(nextIds.join(', '))}
				getOptionLabel={labelFor}
				renderValue={(ids, getItemProps) =>
					ids.map((id, index) => {
						const { key, ...itemProps } = getItemProps({ index });
						return <Chip key={key} size="small" label={labelFor(id)} {...itemProps} />;
					})
				}
				renderInput={(params) => (
					<TextField
						{...params}
						autoFocus={autoFocus}
						placeholder={selectedIds.length === 0 ? formatMessage({ defaultMessage: 'Select fields' }) : undefined}
					/>
				)}
			/>
			{unknownIds.length > 0 && (
				<Alert severity="warning" sx={{ mt: 1 }}>
					<FormattedMessage
						defaultMessage="Unknown or non-direct child {count, plural, one {field} other {fields}}: {ids}"
						values={{
							count: unknownIds.length,
							ids: unknownIds.join(', ')
						}}
					/>
				</Alert>
			)}
		</FormsEngineField>
	);
}

export default RepeatItemSummaryInput;
