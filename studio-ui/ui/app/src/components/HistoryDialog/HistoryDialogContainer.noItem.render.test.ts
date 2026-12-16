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
 * UPDATE_HISTORY_DIALOG with a new item must replace the instance's path, versions, page, and compare selection.
 * The same update for the item the selector already shows must keep that history.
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

function visibleComments(host: HTMLElement): string[] {
	return [...host.querySelectorAll('span')].map((node) => node.textContent ?? '');
}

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

	it('follows a new item prop and clears the previous page and compare selection', async () => {
		const requestedPaths: string[] = [];
		class FakeXhr extends EventTarget {
			status = 200;
			statusText = 'OK';
			readyState = 4;
			responseType = '';
			response: unknown = null;
			responseText = '';
			upload = new EventTarget();
			url = '';
			open(_method: string, url: string) {
				this.url = url;
			}
			setRequestHeader() {}
			getAllResponseHeaders() {
				return '';
			}
			getResponseHeader() {
				return null;
			}
			abort() {}
			send() {
				const path = new URL(this.url, 'http://studio.local').searchParams.get('path') ?? '';
				requestedPaths.push(path);
				const items = Array.from({ length: 11 }, (_, index) => ({
					author: null,
					committer: 'admin',
					comment: `${path} entry-${String(11 - index).padStart(2, '0')}`,
					modifiedDate: '2026-01-01T00:00:00.000Z',
					oldPath: null,
					path,
					revertible: false,
					versionNumber: String(11 - index)
				}));
				this.response = { items };
				this.responseText = JSON.stringify(this.response);
				this.dispatchEvent(new Event('load'));
			}
		}
		const previousXhr = globalThis.XMLHttpRequest;
		globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
		try {
			const item = (path: string, label: string) => ({
				path,
				label,
				systemType: 'page',
				mimeType: 'application/xml',
				stateMap: {},
				availableActionsMap: {}
			});
			const first = item('/site/website/index.xml', 'Page A');
			const second = item('/site/website/about/index.xml', 'Page B');
			const store = configureStore({
				reducer: (state = {}) => state,
				preloadedState: {
					sites: { active: 'editorial' },
					uiConfig: { locale: { localeCode: 'en-US', dateTimeFormatOptions: { hour12: true } } },
					content: {
						itemsByPath: { [first.path]: first, [second.path]: second },
						itemsBeingFetchedByPath: {}
					}
				},
				middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false })
			});
			const host = document.createElement('div');
			document.body.append(host);
			const root = createRoot(host);
			mounted.push({ unmount: () => root.unmount(), host });
			const tree = (historyItem: { path: string; label: string }) =>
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
								React.createElement(HistoryDialogContainer, { item: historyItem })
							)
						)
					)
				);
			await act(async () => {
				root.render(tree(first));
			});
			assert.equal(host.textContent?.includes('Page A'), true);
			assert.equal(visibleComments(host).includes('/site/website/index.xml entry-11'), true);
			await act(async () => {
				const compare = [...host.querySelectorAll('label')].find((label) => label.textContent?.includes('Compare'));
				compare?.querySelector('input')?.click();
			});
			await act(async () => {
				const comment = [...host.querySelectorAll('span')].find(
					(node) => node.textContent === '/site/website/index.xml entry-11'
				);
				comment?.click();
			});
			assert.notEqual(host.querySelector('.selected'), null);
			await act(async () => {
				host.querySelector<HTMLButtonElement>('[aria-label="Next page"]')?.click();
			});
			assert.equal(visibleComments(host).includes('/site/website/index.xml entry-01'), true);
			await act(async () => {
				root.render(tree(second));
			});
			assert.equal(requestedPaths.at(-1), second.path);
			assert.equal(host.textContent?.includes('Page B'), true);
			const comments = visibleComments(host);
			assert.equal(comments.includes('/site/website/about/index.xml entry-11'), true);
			assert.equal(comments.includes('/site/website/index.xml entry-01'), false);
			assert.equal(comments.includes('/site/website/about/index.xml entry-01'), false);
			assert.equal(host.querySelector('.MuiTablePagination-displayedRows')?.textContent?.includes('1–10'), true);
			assert.equal(host.querySelector('.selected'), null);
		} finally {
			globalThis.XMLHttpRequest = previousXhr;
		}
	});

	it('keeps the selector history when the dialog item updates to that same path', async () => {
		Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });
		const historyRequests: string[] = [];
		const pageB = {
			path: '/site/website/about/index.xml',
			label: 'Page B',
			systemType: 'page',
			mimeType: 'application/xml',
			state: 0,
			availableActions: 0,
			stateMap: {},
			availableActionsMap: {}
		};
		class FakeXhr extends EventTarget {
			status = 200;
			statusText = 'OK';
			readyState = 4;
			responseType = '';
			response: unknown = null;
			responseText = '';
			upload = new EventTarget();
			url = '';
			open(_method: string, url: string) {
				this.url = url;
			}
			setRequestHeader() {}
			getAllResponseHeaders() {
				return '';
			}
			getResponseHeader() {
				return null;
			}
			abort() {}
			send() {
				if (this.url.includes('item_history')) {
					const path = new URL(this.url, 'http://studio.local').searchParams.get('path') ?? '';
					historyRequests.push(path);
					this.response = {
						items: [
							{
								author: null,
								committer: 'admin',
								comment: `${path} current`,
								modifiedDate: '2026-01-02T00:00:00.000Z',
								oldPath: null,
								path,
								revertible: false,
								versionNumber: '2'
							},
							{
								author: null,
								committer: 'admin',
								comment: `${path} older`,
								modifiedDate: '2026-01-01T00:00:00.000Z',
								oldPath: null,
								path,
								revertible: false,
								versionNumber: '1'
							}
						]
					};
				} else if (this.url.includes('/children')) {
					this.response = {
						items: [
							{
								path: '/site/website/index.xml',
								children: [pageB],
								levelDescriptor: null,
								total: 1,
								offset: 0,
								limit: 10
							}
						]
					};
				} else if (this.url.includes('sandbox_items_by_path')) {
					this.response = {
						items: [
							{
								path: '/site/website/index.xml',
								label: 'Page A',
								systemType: 'page',
								mimeType: 'application/xml',
								state: 0,
								availableActions: 0
							}
						],
						missingItems: []
					};
				} else {
					this.response = {};
				}
				this.responseText = JSON.stringify(this.response);
				this.dispatchEvent(new Event('load'));
			}
		}
		const previousXhr = globalThis.XMLHttpRequest;
		globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
		try {
			const pageA = {
				path: '/site/website/index.xml',
				label: 'Page A',
				systemType: 'page',
				mimeType: 'application/xml',
				stateMap: {},
				availableActionsMap: {}
			};
			const store = configureStore({
				reducer: (state = {}) => state,
				preloadedState: {
					sites: { active: 'editorial' },
					uiConfig: { locale: { localeCode: 'en-US', dateTimeFormatOptions: { hour12: true } } },
					content: {
						itemsByPath: { [pageA.path]: pageA, [pageB.path]: pageB },
						itemsBeingFetchedByPath: {}
					}
				},
				middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false })
			});
			const host = document.createElement('div');
			document.body.append(host);
			const root = createRoot(host);
			mounted.push({ unmount: () => root.unmount(), host });
			const tree = (historyItem: { path: string; label: string }) =>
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
								React.createElement(HistoryDialogContainer, { item: historyItem })
							)
						)
					)
				);
			await act(async () => {
				root.render(tree(pageA));
			});
			assert.equal(visibleComments(host).includes('/site/website/index.xml current'), true);
			await act(async () => {
				[...host.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === '')?.click();
			});
			const picked = [...document.body.querySelectorAll<HTMLElement>('[role="button"]')].find((node) =>
				node.textContent?.includes('Page B')
			);
			assert.ok(picked, 'the selector did not list Page B');
			await act(async () => {
				picked.click();
			});
			assert.equal(visibleComments(host).includes('/site/website/about/index.xml current'), true);
			const requestsBeforeUpdate = historyRequests.length;
			await act(async () => {
				root.render(tree(pageB));
			});
			assert.equal(historyRequests.length, requestsBeforeUpdate);
			assert.equal(host.querySelector('[role="progressbar"]'), null);
			assert.equal(visibleComments(host).includes('/site/website/about/index.xml current'), true);
			assert.equal(visibleComments(host).includes('/site/website/index.xml current'), false);
		} finally {
			globalThis.XMLHttpRequest = previousXhr;
		}
	});
});
