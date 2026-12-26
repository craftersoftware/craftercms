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
 * A dialog chunk that fails to load shows the failure dialog instead of spinning forever.
 * Retry mounts the dialog again. Close pops the stack item and runs onClose and onClosed once,
 * because the dialog never mounted and has no exit transition.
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
const { lazyWithRetry } = await import('../../utils/lazyWithRetry.ts');
const { popDialog } = await import('../../state/actions/dialogStack.ts');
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
	const dispatched: Array<{ type: string; payload?: unknown }> = [];
	const store = {
		getState: () => ({}),
		subscribe: () => () => {},
		dispatch: (action: { type: string; payload?: unknown }) => {
			dispatched.push(action);
			return action;
		}
	};
	return { store, dispatched };
}

async function renderContainer(
	component: React.ElementType,
	id = 'test-dialog-id',
	props: Record<string, unknown> = {}
) {
	const { store, dispatched } = createFakeStore();
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const render = () =>
		act(async () => {
			root.render(
				React.createElement(
					Provider,
					{ store: store as never },
					React.createElement(
						IntlProvider,
						{ locale: 'en', messages: {} },
						React.createElement(
							ThemeProvider,
							{ theme },
							React.createElement(DialogStackItemContainer, {
								id,
								component,
								props: { open: true, ...props }
							})
						)
					)
				)
			);
		});
	await render();
	mounted.push({ unmount: () => root.unmount(), host });
	const settle = () => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));
	return { dispatched, settle, rerender: render };
}

describe('DialogStackItemContainer load failure handling', () => {
	it('shows the failure dialog on chunk error and retries when Retry is clicked', async () => {
		mock.method(console, 'error', () => {});
		let calls = 0;
		const FlakyDialog = lazyWithRetry(async () => {
			calls += 1;
			if (calls === 1) throw new Error('chunk failed');
			return {
				default: () => React.createElement('div', { 'data-testid': 'loaded-dialog' }, 'Loaded!')
			};
		});

		const { settle } = await renderContainer(FlakyDialog);
		await settle();

		assert.equal(calls, 1);
		assert.ok(document.body.textContent.includes('This dialog could not be loaded.'));

		const retryButton = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Retry');
		assert.ok(retryButton, 'Retry button should be rendered');

		await act(async () => {
			retryButton.click();
		});
		await settle();

		assert.equal(calls, 2);
		assert.ok(document.querySelector('[data-testid="loaded-dialog"]'), 'Dialog should render after retry');
	});

	it('dispatches popDialog when Close is clicked on the failure dialog', async () => {
		mock.method(console, 'error', () => {});
		const BrokenDialog = lazyWithRetry(async () => {
			throw new Error('chunk failed');
		});

		const { dispatched, settle } = await renderContainer(BrokenDialog, 'broken-1');
		await settle();

		const closeButton = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close');
		assert.ok(closeButton, 'Close button should be rendered');

		await act(async () => {
			closeButton.click();
		});

		assert.ok(
			dispatched.some((a) => a.type === popDialog.type && (a.payload as { id: string }).id === 'broken-1'),
			'popDialog should be dispatched for the failed dialog id'
		);
	});

	it('runs onClose and onClosed once when Close is clicked after a failed load', async () => {
		mock.method(console, 'error', () => {});
		let closes = 0;
		let closeds = 0;
		const BrokenDialog = lazyWithRetry(async () => {
			throw new Error('chunk failed');
		});

		const { settle } = await renderContainer(BrokenDialog, 'broken-callbacks', {
			onClose: () => {
				closes += 1;
			},
			onClosed: () => {
				closeds += 1;
			}
		});
		await settle();

		const closeButton = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close');
		assert.ok(closeButton, 'Close button should be rendered');

		await act(async () => {
			closeButton.click();
		});

		assert.equal(closes, 1);
		assert.equal(closeds, 1);
	});

	it('shows a render-error dialog, without Retry, when a loaded dialog throws', async () => {
		mock.method(console, 'error', () => {});
		const CrashingDialog = () => {
			throw new Error('render failed');
		};

		const { dispatched, settle } = await renderContainer(CrashingDialog, 'crash-1');
		await settle();

		assert.ok(document.body.textContent.includes('This dialog encountered an error.'));
		assert.equal(document.body.textContent.includes('This dialog could not be loaded.'), false);

		const retryButton = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Retry');
		assert.equal(retryButton, undefined);

		const closeButton = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close');
		assert.ok(closeButton, 'Close button should be rendered');

		await act(async () => {
			closeButton.click();
		});

		assert.ok(
			dispatched.some((a) => a.type === popDialog.type && (a.payload as { id: string }).id === 'crash-1'),
			'popDialog should be dispatched for the crashed dialog id'
		);
	});

	it('runs onClosed once when a mounted dialog throws on a later render', async () => {
		mock.method(console, 'error', () => {});
		let closeds = 0;
		let shouldThrow = false;
		const Dialog = (dialogProps: { onClosed?: () => void }) => {
			const onClosedRef = React.useRef(dialogProps.onClosed);
			onClosedRef.current = dialogProps.onClosed;
			React.useEffect(() => () => onClosedRef.current?.(), []);
			if (shouldThrow) throw new Error('render failed');
			return React.createElement('div', { 'data-testid': 'mounted-dialog' }, 'Mounted');
		};

		const { settle, rerender } = await renderContainer(Dialog, 'crash-later', {
			onClosed: () => {
				closeds += 1;
			}
		});
		await settle();

		assert.ok(document.querySelector('[data-testid="mounted-dialog"]'), 'Dialog should mount before the later throw');
		assert.equal(closeds, 0);

		shouldThrow = true;
		await rerender();
		await settle();

		assert.ok(document.body.textContent.includes('This dialog encountered an error.'));
		assert.equal(closeds, 1, 'unmounting the crashed dialog should run onClosed');

		const closeButton = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close');
		assert.ok(closeButton, 'Close button should be rendered');

		await act(async () => {
			closeButton.click();
		});

		assert.equal(closeds, 1, 'Close should not run onClosed again after the dialog already unmounted');
	});
});
