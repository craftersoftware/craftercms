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
 * Preview Search keeps offset in component state. Filtering from a later page used to request that
 * old offset against a smaller total, so the caption read past the end, the dialog said there were
 * no results, and the status region stayed empty. Query, filter and page-size changes start at
 * page one. A refresh that shrinks the total while a later page is open recovers the same way.
 * A late empty response for a page the user already left must not reset a still-valid earlier page,
 * whether that stale response arrives before or after the valid one.
 * Standalone Search already drops offset from the URL; that path stays as it is.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { after, afterEach, describe, it } from 'node:test';

const hostGlobals = globalThis as typeof globalThis & {
	localStorage?: Storage;
	ShadowRoot?: typeof window.ShadowRoot;
	XMLHttpRequest?: typeof XMLHttpRequest;
};
hostGlobals.localStorage ??= window.localStorage;
hostGlobals.ShadowRoot ??= window.ShadowRoot;

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { RawIntlProvider, createIntl } = await import('react-intl');
const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
const { default: CrafterThemeProvider } = await import('../CrafterThemeProvider/CrafterThemeProvider.tsx');
const { Search } = await import('./Search.tsx');
const { URLDrivenSearch } = await import('./URLDrivenSearch.tsx');
const { getHostToHostBus } = await import('../../utils/subjects.ts');
const { contentEvent } = await import('../../state/actions/system.ts');

const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });

type SearchBody = {
	keywords?: string;
	offset?: number;
	limit?: number;
	filters?: Record<string, unknown>;
};

type CatalogItem = {
	path: string;
	name: string;
	type: string;
	mimeType: string;
	previewUrl: string;
	lastModifier: string;
	lastModified: string;
	size: number;
	snippets: Record<string, never>;
};

const TOTAL = 103;
const HOME_COUNT = 9;

function item(index: number, home: boolean): CatalogItem {
	const name = home ? `Home ${index + 1}` : `Page ${index + 1}`;
	return {
		path: `/site/website/p${index}/index.xml`,
		name,
		type: 'Page',
		mimeType: 'text/html',
		previewUrl: `/p${index}`,
		lastModifier: 'ann',
		lastModified: '2026-01-01T00:00:00Z',
		size: 1,
		snippets: {}
	};
}

const catalog: CatalogItem[] = Array.from({ length: TOTAL }, (_, i) => item(i, i < HOME_COUNT));

let shrinkToHome = false;
let catalogLimit = TOTAL;
let holdSearch = false;
const requests: SearchBody[] = [];
const heldSearches: Array<{ offset: number; respond(): void }> = [];

function matches(entry: CatalogItem, keywords: string) {
	if (!keywords) {
		return true;
	}
	return entry.name.toLowerCase().includes(keywords.toLowerCase());
}

function resultFor(body: SearchBody) {
	const keywords = (body.keywords ?? '').trim();
	const available = catalog.slice(0, catalogLimit);
	const source = shrinkToHome ? available.filter((entry) => matches(entry, 'Home')) : available;
	const filtered = source.filter((entry) => matches(entry, keywords));
	const offset = body.offset ?? 0;
	const limit = body.limit ?? 21;
	return {
		total: filtered.length,
		items: filtered.slice(offset, offset + limit),
		facets: []
	};
}

class SearchXhr extends window.EventTarget {
	status = 200;
	statusText = 'OK';
	readyState = 4;
	responseType = '';
	withCredentials = false;
	response: unknown = null;
	responseText = '';
	url = '';
	upload = new window.EventTarget();
	open(_method: string, url: string) {
		this.url = url;
	}
	setRequestHeader() {}
	abort() {}
	getAllResponseHeaders() {
		return 'content-type: application/json';
	}
	getResponseHeader() {
		return 'application/json';
	}
	send(body?: string) {
		if (!this.url.includes('/search.json')) {
			this.status = 404;
			this.dispatchEvent(new window.Event('error'));
			return;
		}
		const parsed = body ? (JSON.parse(typeof body === 'string' ? body : String(body)) as SearchBody) : {};
		requests.push(parsed);
		const result = resultFor(parsed);
		const respond = () => {
			const payload = { response: { code: 0, message: 'OK' }, result };
			this.response = this.responseType === 'json' ? payload : JSON.stringify(payload);
			this.responseText = JSON.stringify(payload);
			this.dispatchEvent(new window.Event('load'));
		};
		if (holdSearch) {
			heldSearches.push({ offset: parsed.offset ?? 0, respond });
			return;
		}
		queueMicrotask(respond);
	}
}

const previousXhr = globalThis.XMLHttpRequest;
hostGlobals.XMLHttpRequest = SearchXhr as unknown as typeof XMLHttpRequest;
window.XMLHttpRequest = SearchXhr as unknown as typeof XMLHttpRequest;
after(() => {
	globalThis.XMLHttpRequest = previousXhr;
	window.XMLHttpRequest = previousXhr;
});

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	await act(async () => {
		for (const { unmount, host } of mounted.splice(0)) {
			unmount();
			host.remove();
		}
	});
	requests.length = 0;
	heldSearches.length = 0;
	shrinkToHome = false;
	catalogLimit = TOTAL;
	holdSearch = false;
});

function setColorScheme(mode: 'light' | 'dark') {
	window.matchMedia = ((query: string) => ({
		matches:
			(mode === 'dark' && query.includes('prefers-color-scheme: dark')) ||
			(query.includes('min-width') && query.includes('900')),
		media: query,
		onchange: null,
		addListener() {},
		removeListener() {},
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent() {
			return false;
		}
	})) as typeof window.matchMedia;
}

function createStore() {
	return configureStore({
		reducer: (state = {}) => state,
		preloadedState: {
			sites: { active: 'editorial', byId: { editorial: { id: 'editorial', uuid: 'u1' } } },
			user: { username: 'ann' },
			env: { authoringBase: '/studio', guestBase: '/studio' },
			uiConfig: { locale: { localeCode: 'en-US' } },
			content: { itemsByPath: {}, itemsBeingFetchedByPath: {} },
			contentTypes: { byId: {}, isFetching: false },
			preview: {},
			search: {}
		},
		middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false })
	});
}

const status = (host: HTMLElement) => host.querySelector('[role="status"]')?.textContent ?? '';
const caption = (host: HTMLElement) =>
	host.querySelector('.MuiTablePagination-displayedRows [aria-hidden="true"]')?.textContent ?? '';
const filterInput = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[aria-label="Filter..."]');
const nextPage = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[aria-label="Next page"]');
const previousPage = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[aria-label="Previous page"]');
const noResults = (host: HTMLElement) => host.textContent?.includes('No Results Were Found.') ?? false;
const cardNames = (host: HTMLElement) =>
	Array.from(host.querySelectorAll('.MuiCardHeader-title')).map((node) => node.textContent ?? '');

async function waitFor(check: () => boolean, label: string, timeout = 2500) {
	const start = Date.now();
	while (Date.now() - start < timeout) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
	}
	assert.fail(`timed out waiting for ${label}`);
}

async function releaseHeld(offset: number) {
	const index = heldSearches.findIndex((entry) => entry.offset === offset);
	assert.notEqual(index, -1, `no held search for offset ${offset}`);
	const [entry] = heldSearches.splice(index, 1);
	await act(async () => {
		entry.respond();
	});
}

async function typeFilter(host: HTMLElement, value: string) {
	const input = filterInput(host);
	assert.ok(input, 'the Filter field is missing');
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
	assert.ok(setter, 'input value setter is missing');
	await act(async () => {
		input.focus();
		setter.call(input, value);
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
	});
}

async function renderSearch(mode: 'light' | 'dark') {
	setColorScheme(mode);
	window.localStorage.clear();
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store: createStore() },
				React.createElement(
					CrafterThemeProvider,
					null,
					React.createElement(
						RawIntlProvider,
						{ value: intl },
						React.createElement(Search, { embedded: true, mode: 'default' })
					)
				)
			) as never
		);
	});
	await waitFor(() => status(host) === 'Showing 1 to 21 of 103 results', `${mode} first page`);
	return host;
}

function LocationSearch() {
	const location = useLocation();
	return React.createElement('output', { 'data-search': location.search }, location.search);
}

async function renderStandalone(mode: 'light' | 'dark', initialEntry: string) {
	setColorScheme(mode);
	window.localStorage.clear();
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store: createStore() },
				React.createElement(
					CrafterThemeProvider,
					null,
					React.createElement(
						RawIntlProvider,
						{ value: intl },
						React.createElement(
							MemoryRouter,
							{ initialEntries: [initialEntry] },
							React.createElement(
								Routes,
								null,
								React.createElement(Route, {
									path: '/',
									element: React.createElement(
										React.Fragment,
										null,
										React.createElement(URLDrivenSearch, { embedded: false, mode: 'default' }),
										React.createElement(LocationSearch)
									)
								})
							)
						)
					)
				)
			) as never
		);
	});
	return host;
}

describe('Preview Search paging and status', () => {
	for (const mode of ['light', 'dark'] as const) {
		it(`resets to page one and announces the filtered count (${mode})`, async () => {
			const host = await renderSearch(mode);
			const input = filterInput(host);
			assert.ok(input);
			await act(async () => {
				nextPage(host)?.click();
			});
			await waitFor(() => status(host) === 'Showing 22 to 42 of 103 results', `${mode} second page`);
			assert.match(caption(host), /22-42 of 103 results/);

			const requestsBeforeFilter = requests.length;
			await typeFilter(host, 'Home');
			await waitFor(() => status(host) === 'Showing 1 to 9 of 9 results for Home', `${mode} filtered first page`);
			assert.equal(document.activeElement, input, 'focus stayed in Filter');
			assert.match(caption(host), /1-9 of 9 results/);
			assert.doesNotMatch(caption(host), /22-9/);
			assert.equal(noResults(host), false);
			assert.equal(host.querySelectorAll('[role="status"]').length, 1);
			assert.ok(
				cardNames(host).some((name) => name.includes('Home')),
				'Home is among the matches'
			);
			assert.equal(cardNames(host).length, 9);
			const filteredRequests = requests.slice(requestsBeforeFilter);
			assert.ok(filteredRequests.length > 0, 'filtering did not start a search');
			assert.equal(
				filteredRequests.some((request) => (request.offset ?? 0) === 21),
				false,
				'filtering from page two still requested the old offset'
			);
			assert.ok(filteredRequests.every((request) => request.keywords === 'Home' && (request.offset ?? 0) === 0));
		});

		it(`announces a real empty query from a later page (${mode})`, async () => {
			const host = await renderSearch(mode);
			await act(async () => {
				nextPage(host)?.click();
			});
			await waitFor(() => status(host) === 'Showing 22 to 42 of 103 results', `${mode} second page`);
			await typeFilter(host, 'zzz-no-match');
			await waitFor(() => status(host) === 'No Results Were Found.', `${mode} empty query`);
			assert.equal(noResults(host), true);
			assert.equal(cardNames(host).length, 0);
			assert.equal(requests.at(-1)?.offset ?? 0, 0);
		});

		it(`starts at page one after the page size changes (${mode})`, async () => {
			const host = await renderSearch(mode);
			await act(async () => {
				nextPage(host)?.click();
			});
			await waitFor(() => status(host) === 'Showing 22 to 42 of 103 results', `${mode} second page`);
			const select = host.querySelector<HTMLElement>('[aria-label="Items per page"]');
			assert.ok(select, 'the page-size control is missing');
			await act(async () => {
				select.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
			});
			const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
				(node) => node.textContent === '9'
			);
			assert.ok(option, 'the 9-per-page option is missing');
			await act(async () => {
				option.click();
			});
			await waitFor(() => status(host) === 'Showing 1 to 9 of 103 results', `${mode} page size 9`);
			assert.match(caption(host), /1-9 of 103 results/);
			assert.equal(requests.at(-1)?.limit, 9);
			assert.equal(requests.at(-1)?.offset ?? 0, 0);
		});

		it(`recovers when a refresh shrinks the total on a later page (${mode})`, async () => {
			const host = await renderSearch(mode);
			await act(async () => {
				nextPage(host)?.click();
			});
			await waitFor(() => status(host) === 'Showing 22 to 42 of 103 results', `${mode} second page`);
			shrinkToHome = true;
			await act(async () => {
				getHostToHostBus().next(contentEvent({} as never));
			});
			await waitFor(() => status(host) === 'Showing 1 to 9 of 9 results', `${mode} recovered after shrink`);
			assert.match(caption(host), /1-9 of 9 results/);
			assert.equal(noResults(host), false);
			assert.equal(cardNames(host).length, 9);
		});

		for (const staleFirst of [true, false]) {
			it(`keeps a valid earlier page when a stale later-page refresh returns empty (${mode}, ${
				staleFirst ? 'stale response first' : 'valid response first'
			})`, async () => {
				const host = await renderSearch(mode);
				await act(async () => {
					nextPage(host)?.click();
				});
				await waitFor(() => status(host) === 'Showing 22 to 42 of 103 results', `${mode} second page`);
				await act(async () => {
					nextPage(host)?.click();
				});
				await waitFor(() => status(host) === 'Showing 43 to 63 of 103 results', `${mode} third page`);

				holdSearch = true;
				catalogLimit = 30;
				await act(async () => {
					getHostToHostBus().next(contentEvent({} as never));
				});
				await waitFor(() => heldSearches.some((entry) => entry.offset === 42), `${mode} held page-three refresh`);
				await act(async () => {
					previousPage(host)?.click();
				});
				await waitFor(() => heldSearches.some((entry) => entry.offset === 21), `${mode} held page-two request`);

				const requestsBeforeRelease = requests.length;
				if (staleFirst) {
					await releaseHeld(42);
					await act(async () => {
						await new Promise((resolve) => setTimeout(resolve, 40));
					});
					assert.equal(
						requests.slice(requestsBeforeRelease).some((request) => (request.offset ?? 0) === 0),
						false,
						'a stale empty page-three response reset to page one'
					);
					await releaseHeld(21);
				} else {
					await releaseHeld(21);
				}
				holdSearch = false;
				await waitFor(() => status(host) === 'Showing 22 to 30 of 30 results', `${mode} stayed on valid page two`);
				if (!staleFirst) {
					await releaseHeld(42);
					await act(async () => {
						await new Promise((resolve) => setTimeout(resolve, 40));
					});
				}
				assert.equal(status(host), 'Showing 22 to 30 of 30 results');
				assert.match(caption(host), /22-30 of 30 results/);
				assert.equal(noResults(host), false);
				assert.equal(cardNames(host).length, 9);
				assert.equal(
					requests.slice(requestsBeforeRelease).some((request) => (request.offset ?? 0) === 0),
					false
				);
			});
		}
	}
});

describe('standalone Search paging', () => {
	it('still drops offset from the URL when the query changes', async () => {
		const host = await renderStandalone('light', '/?offset=21');
		await waitFor(() => status(host) === 'Showing 22 to 42 of 103 results', 'standalone second page');
		await typeFilter(host, 'Home');
		await waitFor(() => status(host) === 'Showing 1 to 9 of 9 results for Home', 'standalone filtered first page');
		const search = host.querySelector('output')?.getAttribute('data-search') ?? '';
		assert.match(search, /keywords=Home/);
		assert.doesNotMatch(search, /offset=/);
		assert.equal(requests.at(-1)?.offset ?? 0, 0);
	});
});
