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

import React, { useEffect, useId, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import FormsEngineField from '../../FormsEngine/components/FormsEngineField';
import AceEditor from '../../AceEditor/AceEditor';
import { TypeBuilderControl } from '../utils';
import { getPropertyValue, isFieldReadOnly } from '../../FormsEngine/lib/formUtils';
import { fieldDescribedById, useFieldControlA11y } from '../../FormsEngine/lib/fieldA11y';

export type JsonCustomValueProps = TypeBuilderControl<string>;

/** Approximate rendered height of an Ace line, in px, for the 14px font set on AceEditor. */
const LINE_HEIGHT = 21;

/**
 * Edits a JSON string in an Ace editor (JSON mode, so syntax errors are flagged in the gutter).
 * The value is kept as the raw string the author types. The `json-custom-value` validator reports invalid JSON.
 */
export function JsonCustomValue(props: JsonCustomValueProps) {
	const { field, value, setValue, readonly: formReadonly, autoFocus, inputId, labelId } = props;
	const generatedId = useId();
	const controlId = inputId || generatedId;
	const a11y = useFieldControlA11y(field, fieldDescribedById(labelId, controlId));
	const readonly = isFieldReadOnly(field, formReadonly);
	const rows = getPropertyValue(field.properties, 'rows', 10) as number;
	const editorRef = useRef<AceAjax.Editor>(null);

	// AceEditor replaces the editor content (and resets the cursor and undo history) whenever its `value` prop changes.
	// To keep typing smooth, the editor is fed only values that did not originate from the editor itself
	// (e.g. the form being reset), and not the ones it just emitted.
	const lastEmittedRef = useRef(value);
	const [editorValue, setEditorValue] = useState(value ?? '');
	useEffect(() => {
		if (value !== lastEmittedRef.current) {
			lastEmittedRef.current = value;
			setEditorValue(value ?? '');
		}
	}, [value]);

	const handleChange = () => {
		const newValue = editorRef.current?.getValue() ?? '';
		if (newValue !== lastEmittedRef.current) {
			lastEmittedRef.current = newValue;
			setValue(newValue);
		}
	};

	return (
		<FormsEngineField controlId={controlId} labelId={labelId} field={field} length={value?.length}>
			<Box
				role="group"
				aria-labelledby={labelId}
				aria-describedby={a11y['aria-describedby']}
				aria-invalid={a11y['aria-invalid'] ? 'true' : undefined}
				sx={{
					position: 'relative',
					height: rows * LINE_HEIGHT,
					border: 1,
					borderColor: a11y['aria-invalid'] ? 'error.main' : 'divider',
					borderRadius: 1,
					overflow: 'hidden'
				}}
			>
				<AceEditor
					ref={editorRef}
					mode="ace/mode/json"
					autoFocus={autoFocus}
					readOnly={readonly}
					fontSize={14}
					tabSize={2}
					useSoftTabs
					showLineNumbers={false}
					showPrintMargin={false}
					showGutter={false}
					value={editorValue}
					onChange={handleChange}
				/>
			</Box>
		</FormsEngineField>
	);
}

export default JsonCustomValue;
