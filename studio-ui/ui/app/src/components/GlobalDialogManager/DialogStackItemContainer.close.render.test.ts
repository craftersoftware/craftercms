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

/**
 * A registered dialog closes through its exit transition: onClose sets open to false and
 * onTransitionExited pops the item. onClosed runs once, after that transition, when the item unmounts.
 * A minimized dialog has no exit transition, so it pops immediately.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { IntlProvider } = await import('react-intl');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { configureStore } = await import('@reduxjs/toolkit');
const { popDialog, updateDialogState } = await import('../../state/actions/dialogStack.ts');
const { DialogStackItemContainer } = await import('./DialogStackItemContainer.tsx');

type EnhancedDialogProps = import('../EnhancedDialog').EnhancedDialogProps;
type DialogStackItem<T = EnhancedDialogProps> = import('../../models/GlobalState').DialogStackItem<T>;
type Dispatch = import('redux').Dispatch;
type Store = import('redux').Store;
type UnknownAction = import('redux').UnknownAction;

const theme = createTheme();
const mounted: Array<{ unmount: () => void; host: HTMLElement }> = [];

beforeEach(() => {
	document.body.innerHTML = '';
});

afterEach(() => {
	while (mounted.length) {
		const { unmount, host } = mounted.pop();
		act(() => unmount());
		host.remove();
	}
	mock.restoreAll();
});

function createFakeStore(onPop?: () => void) {
	const dispatched: UnknownAction[] = [];
	const store: Store = configureStore({
		reducer: (state = {}) => state,
		middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false })
	});
	const next = store.dispatch;
	const dispatch: Dispatch = (action) => {
		dispatched.push(action);
		if (action.type === popDialog.type) onPop?.();
		return next(action);
	};
	store.dispatch = dispatch;
	return { store, dispatched };
}

function renderContainer(store: Store, itemProps: DialogStackItem<EnhancedDialogProps>) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	let unmounted = false;
	const unmount = () => {
		if (unmounted) return;
		unmounted = true;
		root.unmount();
	};
	const render = (props: DialogStackItem<EnhancedDialogProps>) =>
		act(() => {
			root.render(
				React.createElement(
					Provider,
					{ store },
					React.createElement(
						IntlProvider,
						{ locale: 'en', messages: {} },
						React.createElement(ThemeProvider, { theme }, React.createElement(DialogStackItemContainer, props))
					)
				)
			);
		});
	render(itemProps);
	mounted.push({ unmount, host });
	return { rerender: render, unmount };
}

describe('DialogStackItemContainer close lifecycle', () => {
	it('sets open: false on default onClose and pops on onTransitionExited', () => {
		const { store, dispatched } = createFakeStore();
		let capturedProps: EnhancedDialogProps | null = null;
		const TestDialog = (props: EnhancedDialogProps) => {
			capturedProps = props;
			return React.createElement('div', { 'data-testid': 'test-dialog' });
		};

		const baseItem: DialogStackItem = {
			id: 'dlg-close-1',
			component: TestDialog,
			props: { open: true, isMinimized: false }
		};
		const { rerender } = renderContainer(store, baseItem);

		act(() => {
			capturedProps?.onClose?.({}, 'escapeKeyDown');
		});

		assert.deepEqual(dispatched, [updateDialogState({ id: 'dlg-close-1', props: { open: false } })]);

		rerender({
			...baseItem,
			props: { open: false, isMinimized: false }
		});

		act(() => {
			capturedProps?.onTransitionExited?.(document.createElement('div'));
		});

		assert.deepEqual(dispatched, [
			updateDialogState({ id: 'dlg-close-1', props: { open: false } }),
			popDialog({ id: 'dlg-close-1' })
		]);
	});

	it('runs onClosed once after the exit transition unmounts the dialog', async () => {
		const unmountDialog: { current?: () => void } = {};
		const { store } = createFakeStore(() => {
			queueMicrotask(() => unmountDialog.current?.());
		});
		let capturedProps: EnhancedDialogProps | null = null;
		const order: string[] = [];
		const onClosed = () => {
			order.push('onClosed');
		};
		const UnmountDialog = (props: EnhancedDialogProps) => {
			capturedProps = props;
			const onClosedRef = React.useRef(props.onClosed);
			onClosedRef.current = props.onClosed;
			React.useEffect(() => () => onClosedRef.current?.(), []);
			return React.createElement('div', { 'data-testid': 'test-dialog' });
		};

		const { rerender, unmount } = renderContainer(store, {
			id: 'dlg-closed-1',
			component: UnmountDialog,
			props: { open: true, isMinimized: false, onClosed }
		});
		unmountDialog.current = unmount;

		act(() => {
			capturedProps?.onClose?.({}, 'escapeKeyDown');
		});
		rerender({
			id: 'dlg-closed-1',
			component: UnmountDialog,
			props: { open: false, isMinimized: false, onClosed }
		});
		assert.deepEqual(order, []);

		await act(async () => {
			capturedProps?.onTransitionExited?.(document.createElement('div'));
			order.push('exited');
			await Promise.resolve();
		});

		assert.deepEqual(order, ['exited', 'onClosed']);
	});

	it('pops immediately on default onClose when minimized', () => {
		const { store, dispatched } = createFakeStore();
		let capturedProps: EnhancedDialogProps | null = null;
		const TestDialog = (props: EnhancedDialogProps) => {
			capturedProps = props;
			return React.createElement('div', { 'data-testid': 'test-dialog' });
		};

		renderContainer(store, {
			id: 'dlg-min-1',
			component: TestDialog,
			props: { open: true, isMinimized: true }
		});

		act(() => {
			capturedProps?.onClose?.({}, 'escapeKeyDown');
		});

		assert.deepEqual(dispatched, [popDialog({ id: 'dlg-min-1' })]);
	});
});
