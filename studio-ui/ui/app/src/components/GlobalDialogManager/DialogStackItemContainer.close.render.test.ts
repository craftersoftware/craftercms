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
const { popDialog, updateDialogState } = await import('../../state/actions/dialogStack.ts');
const { DialogStackItemContainer } = await import('./DialogStackItemContainer.tsx');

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

function createFakeStore() {
	const dispatched: any[] = [];
	const store: any = {
		getState: () => ({}),
		dispatch: (action: any) => {
			dispatched.push(action);
			return action;
		},
		subscribe: () => () => {}
	};
	return { store, dispatched };
}

function renderContainer(store: any, itemProps: any) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const render = (props: any) =>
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
	mounted.push({ unmount: () => root.unmount(), host });
	return { rerender: render };
}

describe('DialogStackItemContainer close lifecycle', () => {
	it('sets open: false on default onClose and pops on onTransitionExited', () => {
		const { store, dispatched } = createFakeStore();
		let capturedProps: any = null;
		const TestDialog = (props: any) => {
			capturedProps = props;
			return React.createElement('div', { 'data-testid': 'test-dialog' });
		};

		const baseItem = {
			id: 'dlg-close-1',
			component: TestDialog,
			props: { open: true, isMinimized: false }
		};
		const { rerender } = renderContainer(store, baseItem);

		act(() => {
			capturedProps.onClose({}, 'escapeKeyDown');
		});

		assert.deepEqual(dispatched, [updateDialogState({ id: 'dlg-close-1', props: { open: false } })]);

		rerender({
			...baseItem,
			props: { open: false, isMinimized: false }
		});

		act(() => {
			capturedProps.onTransitionExited();
		});

		assert.deepEqual(dispatched, [
			updateDialogState({ id: 'dlg-close-1', props: { open: false } }),
			popDialog({ id: 'dlg-close-1' })
		]);
	});

	it('pops immediately on default onClose when minimized', () => {
		const { store, dispatched } = createFakeStore();
		let capturedProps: any = null;
		const TestDialog = (props: any) => {
			capturedProps = props;
			return React.createElement('div', { 'data-testid': 'test-dialog' });
		};

		renderContainer(store, {
			id: 'dlg-min-1',
			component: TestDialog,
			props: { open: true, isMinimized: true }
		});

		act(() => {
			capturedProps.onClose({}, 'escapeKeyDown');
		});

		assert.deepEqual(dispatched, [popDialog({ id: 'dlg-min-1' })]);
	});
});
