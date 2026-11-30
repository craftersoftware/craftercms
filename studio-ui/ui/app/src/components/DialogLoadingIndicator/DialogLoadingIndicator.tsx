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

import React, { useEffect, useState } from 'react';
import { defineMessages, useIntl } from 'react-intl';
import Backdrop from '@mui/material/Backdrop';
import CircularProgress from '@mui/material/CircularProgress';
import PoliteStatus from '../PoliteStatus/PoliteStatus';

const messages = defineMessages({ loading: { id: 'words.loading', defaultMessage: 'Loading' } });

/** Suspense fallback for a lazily loaded dialog: a backdrop spinner, revealed after 200 ms so fast loads don't flash. */
export function DialogLoadingIndicator() {
	const { formatMessage } = useIntl();
	const [reveal, setReveal] = useState(false);
	useEffect(() => {
		const timeout = setTimeout(() => setReveal(true), 200);
		return () => clearTimeout(timeout);
	}, []);
	const loadingLabel = formatMessage(messages.loading);
	return (
		<>
			<PoliteStatus message={reveal ? loadingLabel : ''} />
			<Backdrop open={reveal} sx={{ color: '#fff', zIndex: (theme) => theme.zIndex.modal + 1 }}>
				<CircularProgress color="inherit" aria-label={loadingLabel} />
			</Backdrop>
		</>
	);
}

export default DialogLoadingIndicator;
