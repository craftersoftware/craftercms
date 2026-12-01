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
import Portal from '@mui/material/Portal';
import PoliteStatus from '../PoliteStatus/PoliteStatus';
import useUpdateRefs from '../../hooks/useUpdateRefs';

export interface DialogLoadingIndicatorProps {
	/**
	 * Called when the user gives up waiting: on Escape, at any time while the indicator is mounted (even before it is
	 * revealed), or on a click on its backdrop once it is visible. Without it, the indicator can't be dismissed.
	 */
	onCancel?(): void;
}

const messages = defineMessages({ loading: { id: 'words.loading', defaultMessage: 'Loading' } });

/**
 * Suspense fallback for a lazily loaded dialog: a backdrop spinner, revealed after 400 ms so fast loads don't flash.
 * The status region is mounted from the start and receives its text on reveal, since screen readers announce changes to
 * the text of a live region and not the text it mounts with. It is rendered in a portal at the document body: an open
 * dialog (e.g. History, under View Version) sets aria-hidden on its siblings, which would silence a region inside them.
 * The backdrop covers the page, so if the chunk stalls `onCancel` is the way out. Escape is handled in the capture phase
 * and stopped, so it only cancels the pending dialog and doesn't also close the dialog it is opening over.
 */
export function DialogLoadingIndicator(props: DialogLoadingIndicatorProps) {
	const { onCancel } = props;
	const { formatMessage } = useIntl();
	const [reveal, setReveal] = useState(false);
	const onCancelRef = useUpdateRefs(onCancel);
	const cancellable = Boolean(onCancel);
	useEffect(() => {
		if (!cancellable) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				event.stopPropagation();
				onCancelRef.current?.();
			}
		};
		document.addEventListener('keydown', onKeyDown, true);
		return () => document.removeEventListener('keydown', onKeyDown, true);
	}, [cancellable, onCancelRef]);
	useEffect(() => {
		const timeout = setTimeout(() => setReveal(true), 400);
		return () => clearTimeout(timeout);
	}, []);
	return (
		<>
			<Backdrop
				open={reveal}
				onClick={reveal && cancellable ? () => onCancelRef.current?.() : undefined}
				sx={{ color: '#fff', zIndex: (theme) => theme.zIndex.modal + 1 }}
			>
				<CircularProgress color="inherit" aria-label={formatMessage(messages.loading)} />
			</Backdrop>
			<Portal>
				<PoliteStatus message={reveal ? formatMessage(messages.loading) : ''} />
			</Portal>
		</>
	);
}

export default DialogLoadingIndicator;
