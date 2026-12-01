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

import React, { ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import { useOpenedOnce } from '../../hooks/useOpenedOnce';
import useUpdateRefs from '../../hooks/useUpdateRefs';
import LoadFailureBoundary from '../ErrorBoundary/LoadFailureBoundary';
import AlertDialog from '../AlertDialog';
import DialogLoadingIndicator from '../DialogLoadingIndicator/DialogLoadingIndicator';
import PrimaryButton from '../PrimaryButton';
import SecondaryButton from '../SecondaryButton';

export interface MountOnFirstOpenProps {
	open: boolean;
	children: ReactNode;
	/** Closes the dialog. Used by the load-failure message, and to cancel the loading indicator. */
	onClose?(): void;
	/** Called once the message shown when the dialog's code fails to load is gone, in place of the dialog's own `onClosed`. */
	onClosed?(): void;
}

/**
 * Renders its children (usually a `lazy()` dialog) only once `open` has been `true` at least once. Rendering a lazy
 * component is what triggers the download of its chunk, even if the dialog is closed, so dialogs that are always present
 * in the tree but closed most of the time should be hosted by this component.
 *
 * Once opened, children remain mounted. This is on purpose: it lets the dialog play its exit transition, call `onClosed`
 * and keep the state it had before (the same as when it was always mounted). Each host has its own `Suspense` boundary so
 * the first load of the chunk doesn't hide any sibling that is already on screen. While the chunk downloads for the first
 * time, a loading indicator is shown (see `DialogLoadingIndicator`, which only appears if the load takes a while). If the
 * dialog is closed before its chunk arrives, the indicator goes away and `onClosed` is called right then, since the
 * dialog never rendered and so has no exit transition to wait for. Once the chunk arrives, the dialog mounts closed,
 * which doesn't call its `onClosed` again.
 *
 * If the children throw while loading (e.g. the chunk request fails), the failure stays here: a message is shown in
 * place of the dialog, with Retry (which requests the chunk again) and Close. The next time `open` becomes `true` the
 * load is also attempted again. For those retries to request the chunk anew, declare the lazy dialog with
 * `lazyWithRetry` instead of `lazy`.
 **/
export function MountOnFirstOpen(props: MountOnFirstOpenProps) {
	const { open, children, onClose, onClosed } = props;
	const mounted = useOpenedOnce(open);
	const openRef = useUpdateRefs(open);
	const onClosedRef = useUpdateRefs(onClosed);
	// Keyed so Retry remounts the boundary and the lazy content; `lazyWithRetry` then requests the chunk again
	// instead of rethrowing the cached rejection.
	const [attempt, setAttempt] = useState(0);
	// The message is also removed, without having been closed by the user, when the dialog opens again and retries the
	// load, or when Retry is pressed. In those cases the dialog is still (or again) open, so its `onClosed` (which
	// resets its state) must not run.
	const onMessageClosed = () => {
		if (!openRef.current) onClosedRef.current?.();
	};
	return mounted ? (
		<LoadFailureBoundary
			key={attempt}
			retryWhen={open}
			fallback={
				<LoadFailedDialog
					open={open}
					onClose={onClose}
					onClosed={onMessageClosed}
					onRetry={() => setAttempt((n) => n + 1)}
				/>
			}
		>
			<Suspense fallback={<PendingDialog open={open} onClose={onClose} onClosed={onClosed} />}>{children}</Suspense>
		</LoadFailureBoundary>
	) : null;
}

/**
 * Stands in for the dialog while its chunk downloads: shows the loading indicator while open and, when closed before the
 * dialog could render, calls `onClosed` in its place. The indicator can be cancelled (Escape, or a click on its
 * backdrop), which closes the dialog through `onClose`, so `onClosed` follows as it does for any other close. It only
 * reacts to a change from open to closed, so mounting while closed (e.g. if something inside an already loaded, closed
 * dialog suspends) doesn't call `onClosed`.
 */
function PendingDialog(props: { open: boolean; onClose?(): void; onClosed?(): void }) {
	const { open, onClose, onClosed } = props;
	const onClosedRef = useUpdateRefs(onClosed);
	const wasOpenRef = useRef(open);
	useEffect(() => {
		if (wasOpenRef.current && !open) onClosedRef.current?.();
		wasOpenRef.current = open;
	}, [open, onClosedRef]);
	return open ? <DialogLoadingIndicator onCancel={onClose} /> : null;
}

function LoadFailedDialog(props: { open: boolean; onClose?(): void; onClosed?(): void; onRetry?(): void }) {
	const { open, onClose, onClosed, onRetry } = props;
	return (
		<AlertDialog
			open={open}
			onClose={() => onClose?.()}
			onClosed={onClosed}
			body={<FormattedMessage defaultMessage="This dialog could not be loaded. Check your connection and try again." />}
			buttons={
				<>
					<PrimaryButton fullWidth onClick={() => onRetry?.()}>
						<FormattedMessage id="words.retry" defaultMessage="Retry" />
					</PrimaryButton>
					<SecondaryButton fullWidth onClick={() => onClose?.()}>
						<FormattedMessage defaultMessage="Close" />
					</SecondaryButton>
				</>
			}
		/>
	);
}

export default MountOnFirstOpen;
