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
 * SHOW_HISTORY_DIALOG can arrive without an item. The dialog must not stay on LoadingState.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { IntlProvider } = await import('react-intl');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { EnhancedDialogContext } = await import('../EnhancedDialog/useEnhancedDialogContext.ts');
const { HistoryDialogContainer } = await import('./HistoryDialogContainer.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

describe('HistoryDialogContainer without an item', () => {
	it('does not stay on LoadingState and asks for an item', async () => {
		const store = configureStore({
			reducer: (state = {}) => state,
			preloadedState: {
				sites: { active: 'editorial' },
				content: { itemsByPath: {}, itemsBeingFetchedByPath: {} }
			},
			middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false })
		});
		const host = document.createElement('div');
		document.body.append(host);
		const root = createRoot(host);
		mounted.push({ unmount: () => root.unmount(), host });
		await act(async () => {
			root.render(
				React.createElement(
					Provider,
					{ store },
					React.createElement(
						IntlProvider,
						{ locale: 'en', messages: {} },
						React.createElement(
							ThemeProvider,
							{ theme: createTheme() },
							React.createElement(
								EnhancedDialogContext.Provider,
								{
									value: {
										open: true,
										updateSubmittingOrHasPendingChanges() {}
									}
								},
								React.createElement(HistoryDialogContainer, {})
							)
						)
					)
				)
			);
		});
		assert.equal(host.querySelector('[role="progressbar"]'), null);
		assert.equal(host.textContent?.includes('Select an item to view its history.'), true);
	});
});
