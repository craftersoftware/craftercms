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

import OutlinedInput, { type OutlinedInputProps } from '@mui/material/OutlinedInput';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import ListItemText from '@mui/material/ListItemText';
import AddCircleOutlineOutlinedIcon from '@mui/icons-material/AddCircleOutlineOutlined';
import React, { useEffect, useId, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import FormsEngineField from '../../FormsEngine/components/FormsEngineField';
import type { TypeBuilderControl } from '../utils';
import { useRepeatChildFields } from '../repeatFieldContext';

export type RepeatItemTitleInputProps = TypeBuilderControl<string>;

/** Item Title template. The insert menu adds a `{fieldId}` placeholder for a direct child of the group. */
export function RepeatItemTitleInput(props: RepeatItemTitleInputProps) {
	const { field, value = '', setValue, readonly, autoFocus } = props;
	const htmlId = useId();
	const { formatMessage } = useIntl();
	const childFields = useRepeatChildFields().filter((child) => Boolean(child.id));
	const [menuAnchor, setMenuAnchor] = useState<HTMLButtonElement | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const pendingCursor = useRef<number | null>(null);

	// Set value directly, when typing in the input.
	const handleChange: OutlinedInputProps['onChange'] = (event) => setValue(event.currentTarget.value);

	// Set value when you pick a field from the menu.
	const insertPlaceholder = (fieldId: string) => {
		setMenuAnchor(null);
		const token = `{${fieldId}}`;
		const input = inputRef.current;
		const start = input?.selectionStart ?? value.length;
		const end = input?.selectionEnd ?? value.length;
		pendingCursor.current = start + token.length;
		setValue(`${value.slice(0, start)}${token}${value.slice(end)}`);
	};

	useEffect(() => {
		// Put the cursor back where it was when the value changed.
		if (pendingCursor.current === null || !inputRef.current) return;
		const cursor = pendingCursor.current;
		pendingCursor.current = null;
		inputRef.current.focus();
		inputRef.current.setSelectionRange(cursor, cursor);
	}, [value]);

	const insertLabel = formatMessage({ defaultMessage: 'Insert field' });

	return (
		<FormsEngineField htmlFor={htmlId} field={field}>
			<OutlinedInput
				id={htmlId}
				inputRef={inputRef}
				autoFocus={autoFocus}
				fullWidth
				value={value}
				onChange={handleChange}
				disabled={readonly}
				spellCheck={false}
				endAdornment={
					<Tooltip title={insertLabel}>
						<span>
							<IconButton
								size="small"
								aria-label={insertLabel}
								disabled={readonly || childFields.length === 0}
								onClick={(event) => setMenuAnchor(event.currentTarget)}
							>
								<AddCircleOutlineOutlinedIcon fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
				}
			/>
			<Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
				{childFields.map((child) => (
					<MenuItem key={child.id} onClick={() => insertPlaceholder(child.id)}>
						<ListItemText primary={child.name || child.id} secondary={`{${child.id}}`} />
					</MenuItem>
				))}
			</Menu>
		</FormsEngineField>
	);
}

export default RepeatItemTitleInput;
