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
 * Each History dialog loads its own item. A response for the previous item must not land after the path changes.
 * itemReverted refetches that instance. A failed revert opens the error dialog, including a revert
 * request that fails with no response.
 * History opened without an item is covered by HistoryDialogContainer.noItem.render.test.ts.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { IntlProvider } = await import('react-intl');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { EnhancedDialogContext } = await import('../EnhancedDialog/useEnhancedDialogContext.ts');
const { HistoryDialogContainer } = await import('./HistoryDialogContainer.tsx');
const { getHostToHostBus } = await import('../../utils/subjects.ts');
const { itemReverted } = await import('../../state/actions/system.ts');
const { showErrorDialog } = await import('../../state/actions/dialogs.ts');

type HistoryItem = {
	path: string;
	label: string;
	systemType: string;
	mimeType: string;
	stateMap: { locked: boolean };
	availableActionsMap: { revert: boolean };
};

type Release = (status: number, body: unknown) => void;

const held: Array<{ url: string; release: Release }> = [];
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
const theme = createTheme();
let revertWithoutResponse = false;
const previewRequests: FakeXhr[] = [];
let abortedPreviewRequests = 0;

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
	getResponseHeader(name: string) {
		return this.url.includes('get_content_by_commit_id') && name.toLowerCase() === 'content-type' ? 'text/plain' : null;
	}
	abort() {
		if (this.url.includes('get_content_by_commit_id')) {
			abortedPreviewRequests++;
		}
	}
	send() {
		const release: Release = (status, body) => {
			this.status = status;
			this.response = body;
			this.responseText = JSON.stringify(body ?? null);
			this.dispatchEvent(new Event('load'));
		};
		if (this.url.includes('get_content_by_commit_id')) {
			this.readyState = 1;
			previewRequests.push(this);
			return;
		}
		if (this.url.includes('affected_packages')) {
			release(200, { packages: [] });
			return;
		}
		if (this.url.includes('/revert')) {
			if (revertWithoutResponse) {
				this.status = 0;
				this.dispatchEvent(new Event('error'));
				return;
			}
			release(500, { message: 'Revert failed.' });
			return;
		}
		held.push({ url: this.url, release });
	}
}

const previousXhr = globalThis.XMLHttpRequest;

before(() => {
	globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
});

after(() => {
	globalThis.XMLHttpRequest = previousXhr;
});

function requestPath(url: string): string {
	return new URL(url, 'http://studio.local').searchParams.get('path') ?? '';
}

function historyBody(path: string, comment: string) {
	return {
		items: [
			{
				author: null,
				committer: 'admin',
				comment,
				modifiedDate: '2026-01-02T00:00:00.000Z',
				oldPath: null,
				path,
				revertible: true,
				versionNumber: '2'
			},
			{
				author: null,
				committer: 'admin',
				comment: `${comment} older`,
				modifiedDate: '2026-01-01T00:00:00.000Z',
				oldPath: null,
				path,
				revertible: true,
				versionNumber: '1'
			}
		]
	};
}

async function releaseHistory(path: string, comment: string) {
	const index = held.findIndex((entry) => requestPath(entry.url) === path);
	assert.notEqual(index, -1, `no history request for ${path}`);
	const [entry] = held.splice(index, 1);
	await act(async () => {
		entry.release(200, historyBody(path, comment));
	});
}

function page(path: string, label: string): HistoryItem {
	return {
		path,
		label,
		systemType: 'page',
		mimeType: 'application/xml',
		stateMap: { locked: false },
		availableActionsMap: { revert: true }
	};
}

function createStore(
	items: HistoryItem[],
	record?: Array<{
		type: string;
		payload?: { error?: { message?: string }; props?: { onOk?: () => void }; component?: string };
	}>
) {
	const store = configureStore({
		reducer: (state: Record<string, unknown> = {}, action: { type: string; payload?: string }) =>
			action.type === 'TEST_CHANGE_SITE' ? { ...state, sites: { active: action.payload } } : state,
		preloadedState: {
			sites: { active: 'editorial' },
			uiConfig: { locale: { localeCode: 'en-US', dateTimeFormatOptions: { hour12: true } } },
			content: {
				itemsByPath: Object.fromEntries(items.map((item) => [item.path, item])),
				itemsBeingFetchedByPath: {}
			}
		},
		middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false })
	});
	if (record) {
		const next = store.dispatch;
		store.dispatch = (action) => {
			record.push(action);
			return next(action);
		};
	}
	return store;
}

function tree(store: ReturnType<typeof createStore>, props: { item?: HistoryItem }) {
	return React.createElement(
		Provider,
		{ store },
		React.createElement(
			IntlProvider,
			{ locale: 'en', messages: {} },
			React.createElement(
				ThemeProvider,
				{ theme },
				React.createElement(
					EnhancedDialogContext.Provider,
					{ value: { open: true, updateSubmittingOrHasPendingChanges() {} } },
					React.createElement(HistoryDialogContainer, props)
				)
			)
		)
	);
}

async function mount(store: ReturnType<typeof createStore>, props: { item?: HistoryItem }) {
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	const render = (next: { item?: HistoryItem }) =>
		act(async () => {
			root.render(tree(store, next));
		});
	await render(props);
	return { host, render };
}

afterEach(async () => {
	revertWithoutResponse = false;
	held.splice(0);
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function mountPreview() {
	const script: HistoryItem = {
		path: '/scripts/rest/example.groovy',
		label: 'Script',
		systemType: 'script',
		mimeType: 'text/plain',
		stateMap: { locked: false },
		availableActionsMap: { revert: true }
	};
	const actions: Array<{
		type: string;
		payload?: { error?: { message?: string }; props?: { content?: string; onOk?: () => void }; component?: string };
	}> = [];
	const store = createStore([script], actions);
	const view = await mount(store, { item: script });
	await releaseHistory(script.path, 'script-current');
	const rows = [...view.host.querySelectorAll<HTMLElement>('[role="button"], li')];
	const row = rows.reverse().find((entry) => entry.textContent?.includes('script-current'));
	assert.ok(row, 'version row was not shown');
	await act(async () => {
		row.click();
	});
	assert.equal(previewRequests.length, 1);
	return { actions, request: previewRequests[0], view, store, script };
}

async function completePreview(request: FakeXhr, status: number, body: unknown) {
	request.readyState = 4;
	request.status = status;
	request.response = body;
	request.responseText = typeof body === 'string' ? body : '';
	await act(async () => {
		request.dispatchEvent(new Event('load'));
		await new Promise((resolve) => setTimeout(resolve, 10));
	});
}

describe('HistoryDialogContainer preview', () => {
	afterEach(() => {
		previewRequests.splice(0);
		abortedPreviewRequests = 0;
	});

	it('opens the preview dialog when the content loads', async () => {
		const { actions, request } = await mountPreview();
		await completePreview(request, 200, new Blob(['preview content'], { type: 'text/plain' }));
		const previews = actions.filter(
			(action) => action.type === 'PUSH_DIALOG' && action.payload?.component === 'craftercms.components.PreviewDialog'
		);
		assert.equal(previews.length, 1);
		assert.equal(previews[0].payload?.props?.content, 'preview content');
	});

	it('aborts a pending preview request on unmount', async () => {
		const { actions, request } = await mountPreview();
		const view = mounted.pop();
		assert.ok(view);
		await act(async () => view.unmount());
		view.host.remove();
		assert.equal(abortedPreviewRequests, 1);
		actions.splice(0);
		await completePreview(request, 200, new Blob(['late content'], { type: 'text/plain' }));
		assert.equal(actions.length, 0);
	});

	it('shows the error when loading the preview fails', async () => {
		const { actions, request } = await mountPreview();
		assert.equal(request.responseType, 'blob');
		const error = { code: 1003, message: 'Preview failed.' };
		await completePreview(request, 500, new Blob([JSON.stringify({ response: error })], { type: 'application/json' }));
		const shown = actions.filter((action) => action.type === showErrorDialog.type);
		assert.equal(shown.length, 1);
		assert.deepEqual(shown[0].payload?.error, error);
	});
});

describe('HistoryDialogContainer preview cancellation', () => {
	afterEach(() => {
		previewRequests.splice(0);
		abortedPreviewRequests = 0;
	});

	for (const change of ['item', 'site'] as const) {
		it('aborts a pending preview request when the ' + change + ' changes', async () => {
			const { actions, request, view, store, script } = await mountPreview();
			await view.render({ item: script });
			assert.equal(abortedPreviewRequests, 0);
			if (change === 'item') {
				const other: HistoryItem = { ...script, path: '/scripts/rest/other.groovy', label: 'Other' };
				await view.render({ item: other });
			} else {
				await act(async () => {
					store.dispatch({ type: 'TEST_CHANGE_SITE', payload: 'another-site' });
				});
				await view.render({ item: script });
			}
			assert.equal(abortedPreviewRequests, 1);
			actions.splice(0);
			await completePreview(request, 200, new Blob(['late content'], { type: 'text/plain' }));
			assert.equal(actions.length, 0);
		});
	}

	it('opens a new preview after the selected item changes', async () => {
		const { actions, view, script } = await mountPreview();
		const other: HistoryItem = { ...script, path: '/scripts/rest/other.groovy', label: 'Other' };
		await view.render({ item: other });
		await releaseHistory(other.path, 'other-current');
		const rows = [...view.host.querySelectorAll<HTMLElement>('[role="button"], li')];
		const row = rows.reverse().find((entry) => entry.textContent?.includes('other-current'));
		assert.ok(row, 'other version row was not shown');
		await act(async () => {
			row.click();
		});
		assert.equal(previewRequests.length, 2);
		await completePreview(previewRequests[1], 200, new Blob(['other content'], { type: 'text/plain' }));
		const previews = actions.filter(
			(action) => action.type === 'PUSH_DIALOG' && action.payload?.component === 'craftercms.components.PreviewDialog'
		);
		assert.equal(previews.length, 1);
		assert.equal(previews[0].payload?.props?.content, 'other content');
	});
});

describe('HistoryDialogContainer error decoding cancellation', () => {
	afterEach(() => {
		previewRequests.splice(0);
		abortedPreviewRequests = 0;
	});

	for (const change of ['unmount', 'item'] as const) {
		it('does not show a preview error after ' + change + ' while the error Blob is being read', async () => {
			const { actions, request, view, script } = await mountPreview();
			const content = JSON.stringify({ response: { code: 1003, message: 'Preview failed.' } });
			const blob = new Blob([content], { type: 'application/json' });
			let release: (text: string) => void;
			blob.text = () =>
				new Promise<string>((resolve) => {
					release = resolve;
				});
			await completePreview(request, 500, blob);
			assert.equal(typeof release, 'function');
			actions.splice(0);
			if (change === 'unmount') {
				const mountedView = mounted.pop();
				assert.ok(mountedView);
				await act(async () => mountedView.unmount());
				mountedView.host.remove();
			} else {
				await view.render({ item: { ...script, path: '/scripts/rest/other.groovy', label: 'Other' } });
			}
			await act(async () => {
				release(content);
				await new Promise((resolve) => setTimeout(resolve, 10));
			});
			assert.equal(actions.filter((action) => action.type === showErrorDialog.type).length, 0);
		});
	}
});

describe('HistoryDialogContainer per instance', () => {
	it('loads two instances independently', async () => {
		const home = page('/site/website/index.xml', 'Home');
		const about = page('/site/website/about/index.xml', 'About');
		const store = createStore([home, about]);
		const first = await mount(store, { item: home });
		const second = await mount(store, { item: about });
		await releaseHistory(home.path, 'home-current');
		await releaseHistory(about.path, 'about-current');
		assert.equal(first.host.textContent?.includes('home-current'), true);
		assert.equal(first.host.textContent?.includes('about-current'), false);
		assert.equal(second.host.textContent?.includes('about-current'), true);
		assert.equal(second.host.textContent?.includes('home-current'), false);
	});

	it('ignores a late response from the item that was replaced', async () => {
		const home = page('/site/website/index.xml', 'Home');
		const about = page('/site/website/about/index.xml', 'About');
		const store = createStore([home, about]);
		const view = await mount(store, { item: home });
		await view.render({ item: about });
		await releaseHistory(home.path, 'home-current');
		assert.equal(view.host.textContent?.includes('home-current'), false);
		await releaseHistory(about.path, 'about-current');
		assert.equal(view.host.textContent?.includes('about-current'), true);
		assert.equal(view.host.textContent?.includes('home-current'), false);
	});

	it('refetches when itemReverted arrives for its path', async () => {
		const home = page('/site/website/index.xml', 'Home');
		const store = createStore([home]);
		const view = await mount(store, { item: home });
		await releaseHistory(home.path, 'before-revert');
		assert.equal(view.host.textContent?.includes('before-revert'), true);
		await act(async () => {
			getHostToHostBus().next(itemReverted({ target: home.path }));
		});
		await releaseHistory(home.path, 'after-revert');
		assert.equal(view.host.textContent?.includes('after-revert'), true);
		assert.equal(view.host.textContent?.includes('before-revert'), false);
	});

	for (const { name, withoutResponse, message } of [
		{ name: 'shows the error when revert fails', withoutResponse: false, message: 'Revert failed.' },
		{
			name: 'shows an unknown error when revert fails with no response',
			withoutResponse: true,
			message: 'An unknown error has occurred.'
		}
	]) {
		it(name, async () => {
			revertWithoutResponse = withoutResponse;
			const home = page('/site/website/index.xml', 'Home');
			const actions: Array<{
				type: string;
				payload?: { error?: { message?: string }; props?: { onOk?: () => void }; component?: string };
			}> = [];
			const store = createStore([home], actions);
			const view = await mount(store, { item: home });
			await releaseHistory(home.path, 'home-current');
			const options = [...view.host.querySelectorAll('button')].filter(
				(button) => button.getAttribute('aria-label') === 'Options'
			);
			assert.equal(options.length, 2);
			await act(async () => {
				options[1].click();
			});
			const revertItem = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
				item.textContent?.includes('this version')
			);
			assert.ok(revertItem, 'revert menu item was not shown');
			await act(async () => {
				revertItem.click();
			});
			const confirm = actions.find(
				(action) => action.type === 'PUSH_DIALOG' && String(action.payload?.component).includes('ConfirmDialog')
			);
			assert.ok(confirm?.payload?.props?.onOk, 'revert confirmation was not opened');
			await act(async () => {
				confirm.payload?.props?.onOk?.();
			});
			const shown = actions.filter((action) => action.type === showErrorDialog.type);
			assert.equal(shown.length, 1);
			assert.equal(shown[0].payload?.error?.message, message);
			assert.equal(view.host.querySelector('[role="progressbar"]'), null);
		});
	}
});
