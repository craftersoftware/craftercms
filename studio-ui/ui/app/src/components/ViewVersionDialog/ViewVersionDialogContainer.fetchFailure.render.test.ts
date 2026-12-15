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
 * A failed get_content_by_commit_id must leave View Version on an error, not LoadingState,
 * and must not surface as an unhandled observable error.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const { registerHooks } = await import('node:module');
const emptyStyleModule = 'data:text/javascript,export default {}';
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.endsWith('.scss') || specifier.endsWith('.css')) {
			return { url: emptyStyleModule, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	}
});

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { IntlProvider } = await import('react-intl');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { VersionsDialogContext, dialogInitialState } =
	await import('../CompareVersionsDialog/VersionsDialogContext.tsx');
const { ViewVersionDialogContainer } = await import('./ViewVersionDialogContainer.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

describe('ViewVersionDialogContainer fetch failure', () => {
	it('shows the error instead of staying on LoadingState', async () => {
		globalThis.localStorage = window.localStorage;
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on('unhandledRejection', onUnhandled);
		class FakeXhr extends EventTarget {
			status = 500;
			statusText = 'Error';
			readyState = 4;
			responseType = '';
			response: unknown = null;
			responseText = '';
			upload = new EventTarget();
			open() {}
			setRequestHeader() {}
			getAllResponseHeaders() {
				return '';
			}
			getResponseHeader() {
				return null;
			}
			abort() {}
			send() {
				this.response = { response: { code: 500, message: 'Unable to load this version.' } };
				this.responseText = JSON.stringify(this.response);
				this.dispatchEvent(new Event('load'));
			}
		}
		const previousXhr = globalThis.XMLHttpRequest;
		globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
		try {
			const store = configureStore({
				reducer: (state = {}) => state,
				preloadedState: {
					sites: { active: 'editorial' },
					user: { username: 'admin' },
					contentTypes: { byId: {}, isFetching: false }
				},
				middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false })
			});
			const host = document.createElement('div');
			document.body.append(host);
			const root = createRoot(host);
			mounted.push({ unmount: () => root.unmount(), host });
			const contextApi = {
				current: {
					setState() {},
					setCompareSlideOutState() {},
					setViewSlideOutState() {},
					setFieldViewState() {},
					setFieldViewEditorOptionsState() {},
					closeSlideOuts() {}
				}
			};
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
									VersionsDialogContext.Provider,
									{ value: [dialogInitialState, contextApi] },
									React.createElement(ViewVersionDialogContainer, {
										showXml: false,
										error: null,
										isFetching: false,
										version: {
											path: '/site/website/index.xml',
											versionNumber: 'abc',
											comment: '',
											modifiedDate: '2026-01-01T00:00:00.000Z',
											oldPath: null,
											revertible: false,
											author: null,
											committer: 'admin'
										}
									})
								)
							)
						)
					)
				);
			});
			assert.equal(host.querySelector('[role="progressbar"]'), null);
			assert.equal(host.textContent?.includes('Unable to load this version.'), true);
			assert.equal(host.textContent?.includes('Error 500'), true);
			assert.deepEqual(unhandled, []);
		} finally {
			process.off('unhandledRejection', onUnhandled);
			globalThis.XMLHttpRequest = previousXhr;
		}
	});
});
