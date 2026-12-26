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

import { DialogStackItem } from '../../models';
import { EnhancedDialogProps } from '../EnhancedDialog';
import { useDispatch } from 'react-redux';
import React, { createElement, ElementType, ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { components } from '../../utils/constants';
import AlertDialog from '../AlertDialog';
import infoImgUrl from '../../assets/information.svg';
import PrimaryButton from '../PrimaryButton';
import SecondaryButton from '../SecondaryButton';
import { FormattedMessage } from 'react-intl';
import { closeDialog, popDialog, updateDialogState } from '../../state/actions/dialogStack';
import { displayWithPendingChangesConfirm } from '../../utils/ui';
import useUpdateRefs from '../../hooks/useUpdateRefs';
import LoadFailureBoundary from '../ErrorBoundary/LoadFailureBoundary';
import DialogLoadingIndicator from '../DialogLoadingIndicator/DialogLoadingIndicator';
import { isFailedLoad } from '../../utils/lazyWithRetry';

export function DialogStackItemContainer(props: DialogStackItem<EnhancedDialogProps>) {
	const { id, component } = props;
	const dispatch = useDispatch();
	const isUnknownComponent = typeof component === 'string' && !components.has(component);
	const DialogComponent = useMemo(() => pickDialogComponent(component), [component]);
	const callbackProps = useCreateCallbackProps(props, isUnknownComponent);
	const [attempt, setAttempt] = useState(0);
	const mountedRef = useRef(false);
	const open = props.props?.open ?? true;
	const handlePop = () => {
		// Close on the error dialog: always run onClose and pop. Call onClosed only when the dialog never mounted
		// (failed chunk, or a throw on the first render). After a later crash the dialog already unmounted, so its
		// own onClosed has run (e.g. EnhancedDialog's OnClosedInvoker).
		callbackProps.onClose?.({}, 'escapeKeyDown');
		if (!mountedRef.current) {
			props.props?.onClosed?.();
		}
		dispatch(popDialog({ id }));
	};

	return (
		<LoadFailureBoundary
			key={attempt}
			retryWhen={open}
			fallback={(error) =>
				isFailedLoad(error) ? (
					<AlertDialog
						open={open}
						onClose={handlePop}
						body={
							<FormattedMessage defaultMessage="This dialog could not be loaded. Check your connection and try again." />
						}
						buttons={
							<>
								<PrimaryButton fullWidth onClick={() => setAttempt((n) => n + 1)}>
									<FormattedMessage id="words.retry" defaultMessage="Retry" />
								</PrimaryButton>
								<SecondaryButton fullWidth onClick={handlePop}>
									<FormattedMessage id="words.close" defaultMessage="Close" />
								</SecondaryButton>
							</>
						}
					/>
				) : (
					<AlertDialog
						open={open}
						onClose={handlePop}
						body={<FormattedMessage defaultMessage="This dialog encountered an error." />}
						buttons={
							<PrimaryButton fullWidth onClick={handlePop}>
								<FormattedMessage id="words.close" defaultMessage="Close" />
							</PrimaryButton>
						}
					/>
				)
			}
		>
			<Suspense fallback={open ? <DialogLoadingIndicator onCancel={handlePop} /> : null}>
				<DialogMountTracker mountedRef={mountedRef}>
					{createElement(DialogComponent, { ...props.props, ...callbackProps })}
				</DialogMountTracker>
			</Suspense>
		</LoadFailureBoundary>
	);
}

function DialogMountTracker({ mountedRef, children }: { mountedRef: { current: boolean }; children: ReactNode }) {
	useEffect(() => {
		mountedRef.current = true;
	}, [mountedRef]);
	return children;
}

function pickDialogComponent(component: string | ElementType) {
	if (typeof component === 'string') {
		if (components.has(component)) {
			return components.get(component) as ElementType<EnhancedDialogProps>;
		} else {
			return createUnknownComponent(component);
		}
	} else {
		return component as ElementType<EnhancedDialogProps>;
	}
}

function createUnknownComponent(component: string) {
	return (props: EnhancedDialogProps) => (
		<AlertDialog
			open={props.open}
			body={`Unknown component id "${component}". The component is not registered or the id is incorrect.`}
			imageUrl={infoImgUrl}
			buttons={
				<PrimaryButton fullWidth onClick={(e) => props.onClose(e, undefined)}>
					<FormattedMessage defaultMessage="Accept" />
				</PrimaryButton>
			}
		/>
	);
}

/* private */ function useCreateCallbackProps(
	props: DialogStackItem<EnhancedDialogProps>,
	isUnknownComponent: boolean
) {
	const { id, allowMinimize = false, allowFullScreen = false } = props;
	const dispatch = useDispatch();
	const propsRef = useUpdateRefs(props.props);
	return useMemo(() => {
		const onClose: EnhancedDialogProps['onClose'] = (e, reason) => {
			if (propsRef.current?.onClose) {
				propsRef.current.onClose(e, reason);
			} else if (propsRef.current?.isMinimized || isUnknownComponent) {
				dispatch(popDialog({ id }));
			} else {
				dispatch(closeDialog({ id }));
			}
		};

		const onMaximize: EnhancedDialogProps['onMaximize'] = allowMinimize
			? () => dispatch(updateDialogState({ id, props: { isMinimized: false } }))
			: undefined;

		const onMinimize: EnhancedDialogProps['onMinimize'] = allowMinimize
			? () => dispatch(updateDialogState({ id, props: { isMinimized: true } }))
			: undefined;

		const onFullScreen: EnhancedDialogProps['onFullScreen'] = allowFullScreen
			? () => dispatch(updateDialogState({ id, props: { isFullScreen: true } }))
			: undefined;

		const onCancelFullScreen: EnhancedDialogProps['onCancelFullScreen'] = allowFullScreen
			? () => dispatch(updateDialogState({ id, props: { isFullScreen: false } }))
			: undefined;

		// TODO: Review type discrepancy
		// @ts-expect-error: Discrepancy in types (EnhancedDialogProps['onTransitionExited'] !== propsRef.current.onTransitionEnd).
		const onTransitionExited: EnhancedDialogProps['onTransitionExited'] = (e) => {
			propsRef.current.onTransitionEnd?.(e);
			if (!propsRef.current.open && !propsRef.current.keepMounted) {
				dispatch(popDialog({ id }));
			}
		};

		const onWithPendingChangesCloseRequest: EnhancedDialogProps['onWithPendingChangesCloseRequest'] = (e, reason) =>
			displayWithPendingChangesConfirm(dispatch, () => onClose(e, reason));

		const updateSubmittingOrHasPendingChanges = (changes: { isSubmitting?: boolean; hasPendingChanges?: boolean }) =>
			dispatch(
				updateDialogState({
					id,
					props: {
						isSubmitting: changes.isSubmitting ?? propsRef.current.isSubmitting,
						hasPendingChanges: changes.hasPendingChanges ?? propsRef.current.hasPendingChanges
					} as Partial<EnhancedDialogProps>
				})
			);

		return {
			onClose,
			onMaximize,
			onMinimize,
			onFullScreen,
			onCancelFullScreen,
			onTransitionExited,
			onWithPendingChangesCloseRequest,
			updateSubmittingOrHasPendingChanges
		};
	}, [id, allowFullScreen, allowMinimize, dispatch, propsRef, isUnknownComponent]);
}

export default DialogStackItemContainer;
