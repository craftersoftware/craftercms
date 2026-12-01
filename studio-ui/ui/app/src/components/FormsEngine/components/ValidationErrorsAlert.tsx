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

import { useContext, useEffect } from 'react';
import Alert from '@mui/material/Alert';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { useIntl, type IntlShape } from 'react-intl';
import type { MinimumRequirementsNotice } from '../lib/minimumSaveRequirements';
import { FormValidationAnnouncerContext } from '../lib/fieldA11y';

function alertSentence(
	formatMessage: IntlShape['formatMessage'],
	count: number,
	notice: MinimumRequirementsNotice | undefined
): string {
	if (!notice) {
		return formatMessage(
			{
				defaultMessage:
					'{count, plural, one {The form has a validation error. This will save as a draft until the error is fixed.} other {The form has # validation errors. This will save as a draft until the errors are fixed.}}'
			},
			{ count }
		);
	}
	switch (notice.copy) {
		case 'both':
			return formatMessage(
				{ defaultMessage: '{fileName} and {internalName} are required to save this content.' },
				{ fileName: notice.fileName, internalName: notice.internalName }
			);
		case 'fileName':
			return formatMessage(
				{ defaultMessage: '{fileName} is required to save this content.' },
				{ fileName: notice.fileName }
			);
		default:
			return formatMessage(
				{ defaultMessage: '{internalName} is required to save this content.' },
				{ internalName: notice.internalName }
			);
	}
}

export function ValidationErrorsAlert(props: {
	/** Lets the Save button point `aria-describedby` at the sentence, not the Show button. */
	id?: string;
	count: number;
	fieldName?: string;
	/** Set when no save, not even a draft, would be written. Replaces the draft wording. */
	minimumRequirements?: MinimumRequirementsNotice;
	onShow(): void;
}) {
	const { formatMessage } = useIntl();
	const announce = useContext(FormValidationAnnouncerContext);
	const showLabel = props.fieldName
		? formatMessage({ defaultMessage: 'Show {field}' }, { field: props.fieldName })
		: formatMessage({ defaultMessage: 'Show the field' });
	const sentence = alertSentence(formatMessage, props.count, props.minimumRequirements);
	// The panel is mounted already filled. A polite live region inserted that way is unreliable, and
	// role="alert" (the MUI default) would be assertive. The form's always-mounted region speaks the
	// sentence. The Show button stays out of that text.
	useEffect(() => {
		announce(sentence);
	}, [announce, sentence]);
	return (
		<Alert role="note" severity="warning" icon={<WarningAmberRounded fontSize="inherit" />}>
			<Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
				<Box id={props.id}>{sentence}</Box>
				<Button color="inherit" size="small" onClick={props.onShow} sx={{ mt: 1 }}>
					{showLabel}
				</Button>
			</Box>
		</Alert>
	);
}

export default ValidationErrorsAlert;
