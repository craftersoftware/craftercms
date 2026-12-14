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
 * While the code of a SiteManagement dialog is downloading, the loading indicator covers the page. Escape must let the
 * user give up (a stalled chunk would otherwise leave the page covered), closing the dialog through the same path as a
 * failed load, and the dialog must be reachable again afterwards.
 *
 * The lazily imported dialogs are replaced with stubs. The Create Project stub never finishes loading until released.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, it } from 'node:test';

type StubRender = { name: string; props: Record<string, unknown> };
const globals = globalThis as unknown as {
	__stubRenders: StubRender[];
	__releaseCreateSiteDialog: () => void;
	__createSiteDialogChunk: Promise<void>;
};
globals.__stubRenders = [];
globals.__createSiteDialogChunk = new Promise<void>((resolve) => (globals.__releaseCreateSiteDialog = resolve));

const stubbedModules = ['CreateSiteDialog', 'PublishingStatusDialog', 'DuplicateSiteDialog', 'ConfirmDialog'];
const stubSource = (name: string) =>
	`${name === 'CreateSiteDialog' ? 'await globalThis.__createSiteDialogChunk;' : ''}
	export default function Stub(props) { globalThis.__stubRenders.push({ name: '${name}', props }); return null; }`;
const stubUrl = (name: string) => `data:text/javascript,${encodeURIComponent(stubSource(name))}`;
const stubSources = new Map(stubbedModules.map((name) => [stubUrl(name), stubSource(name)]));
registerHooks({
	load(url, context, nextLoad) {
		return stubSources.has(url)
			? { format: 'module', source: stubSources.get(url), shortCircuit: true }
			: nextLoad(url, context);
	},
	resolve(specifier, context, nextResolve) {
		const importedBySiteManagement = context.parentURL?.endsWith('/SiteManagement/SiteManagement.tsx');
		const name = importedBySiteManagement
			? stubbedModules.find((moduleName) => specifier === `../${moduleName}/${moduleName}`)
			: undefined;
		return name ? { url: stubUrl(name), format: 'module', shortCircuit: true } : nextResolve(specifier, context);
	}
});

Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

// Per-site publishing status for the card's fetchStatus call. 'error' fails the request (the card retries once).
const publishingStatusBySite: Record<string, object | 'error'> = {};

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
		return 'content-type: application/json';
	}
	getResponseHeader() {
		return 'application/json';
	}
	abort() {}
	send() {
		const url = String(this.url);
		const statusMatch = url.match(/\/publish\/([^/]+)\/status$/);
		let body: unknown;
		if (statusMatch) {
			const status = publishingStatusBySite[statusMatch[1]];
			if (!status || status === 'error') {
				this.status = 500;
				body = { message: 'failed' };
			} else {
				this.status = 200;
				body = { response: { code: 0 }, publishingStatus: status };
			}
		} else if (url.includes('has_permissions')) {
			this.status = 200;
			body = { permissions: { create_site: true, edit_site: true, delete_site: true, duplicate_site: true } };
		} else {
			this.status = 404;
			body = {};
		}
		this.response = this.responseType === 'json' ? body : JSON.stringify(body);
		this.responseText = JSON.stringify(body);
		setTimeout(() => this.dispatchEvent(new Event('load')), 0);
	}
}
Object.assign(window, { XMLHttpRequest: FakeXhr });
Object.assign(globalThis, { XMLHttpRequest: FakeXhr });

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { IntlProvider } = await import('react-intl');
const { SnackbarProvider } = await import('notistack');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { default: reducer } = await import('../../state/reducers/root.ts');
const { SiteManagement } = await import('./SiteManagement.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const key of Object.keys(publishingStatusBySite)) delete publishingStatusBySite[key];
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));

async function mountPage(state: { sites?: Record<string, unknown>; publishing?: Record<string, unknown> } = {}) {
	const initial = reducer(undefined, { type: '@@test/init' });
	const store = configureStore({
		reducer,
		preloadedState: {
			...initial,
			user: { username: 'admin', rolesBySite: {}, permissionsBySite: {}, preferences: null } as never,
			sites: {
				...initial.sites,
				byId: state.sites ?? {},
				isFetching: false,
				active: state.sites ? 'active-project' : null
			},
			...(state.publishing ? { publishing: state.publishing } : {})
		},
		middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false })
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
						React.createElement(SnackbarProvider, null, React.createElement(SiteManagement))
					)
				)
			)
		);
	});
	await wait(20);
	return host;
}

const createButton = (host: HTMLElement) =>
	[...host.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
		button.textContent?.includes('Create Project')
	);
const click = (button: HTMLElement) => act(async () => void button.click());
const pressEscape = () =>
	act(
		async () => void document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
	);
// The backdrop stays in the DOM, hidden (out of the accessibility tree), until it is revealed.
const visibleSpinner = () =>
	[...document.body.querySelectorAll<HTMLElement>('[role="progressbar"]')].find(
		(node) => node.closest<HTMLElement>('.MuiBackdrop-root')?.style.visibility !== 'hidden'
	);
const loadingIndicatorMounted = () => document.body.querySelector('.MuiBackdrop-root') !== null;
const lastCreateSiteDialogRender = () =>
	globals.__stubRenders.filter((render) => render.name === 'CreateSiteDialog').at(-1);

describe('SiteManagement dialogs while their code is downloading', () => {
	it('lets Escape close the Create Project dialog once the loading indicator is showing', async () => {
		const host = await mountPage();
		const button = createButton(host);
		assert.ok(button, 'the Create Project button is shown for a user with create_site');
		await click(button);
		await wait(500);
		assert.ok(visibleSpinner(), 'the loading indicator covers the page while the chunk is pending');

		await pressEscape();
		assert.equal(loadingIndicatorMounted(), false, 'the indicator is gone after Escape');
		assert.equal(visibleSpinner(), undefined);
	});

	it('reopens it, and shows the loading indicator again, on the next click', async () => {
		const host = await mountPage();
		await click(createButton(host));
		await wait(500);
		await pressEscape();
		assert.equal(loadingIndicatorMounted(), false);

		await click(createButton(host));
		await wait(500);
		assert.ok(visibleSpinner(), 'the dialog is still loading, so the indicator is back');
		await pressEscape();
		assert.equal(loadingIndicatorMounted(), false);
	});

	it('also lets Escape cancel before the indicator is revealed', async () => {
		const host = await mountPage();
		await click(createButton(host));
		await wait(100);
		assert.equal(visibleSpinner(), undefined, 'not revealed yet');
		await pressEscape();
		assert.equal(loadingIndicatorMounted(), false);
		await wait(500);
		assert.equal(visibleSpinner(), undefined, 'a cancelled load never reveals the indicator');
	});

	it('renders the dialog closed, not open, if its code arrives after the user gave up', async () => {
		const host = await mountPage();
		await click(createButton(host));
		await wait(500);
		await pressEscape();
		await act(async () => globals.__releaseCreateSiteDialog());
		await wait(20);
		assert.equal(lastCreateSiteDialogRender()?.props.open, false);
		assert.equal(loadingIndicatorMounted(), false);
	});
});

const editorial = {
	id: 'editorial',
	uuid: 'editorial-uuid',
	name: 'Editorial',
	description: '',
	state: 'READY'
};
// The active project's live status. A clicked card must not hand this to the dialog.
const activeProjectStatus = { isFetching: false, enabled: true, published: true, currentTask: null };
const editorialStatus = {
	enabled: false,
	published: false,
	currentTask: {
		taskId: { siteId: 'editorial', packageId: 7 },
		type: 'publish',
		startTime: '2026-12-02T00:00:00.000Z',
		endTime: null,
		state: 'IN_PROGRESS',
		stages: []
	}
};

const statusButton = (host: HTMLElement) =>
	[...host.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
		button.getAttribute('aria-label')?.startsWith('Publishing Status')
	);

async function enabledStatusButton(host: HTMLElement) {
	for (let attempt = 0; attempt < 40; attempt++) {
		const button = statusButton(host);
		if (button && !button.disabled) return button;
		await wait(50);
	}
	assert.fail('the status button stayed disabled');
}

const lastPublishingStatusDialog = () =>
	globals.__stubRenders.filter((render) => render.name === 'PublishingStatusDialog').at(-1);

describe('SiteManagement publishing status dialog', () => {
	it('passes the clicked card’s status when it differs from the active project', async () => {
		publishingStatusBySite.editorial = editorialStatus;
		const host = await mountPage({ sites: { editorial }, publishing: activeProjectStatus });
		await click(await enabledStatusButton(host));
		await wait(20);
		const props = lastPublishingStatusDialog()?.props;
		assert.ok(props, 'the publishing status dialog rendered');
		assert.equal(props.open, true);
		assert.equal(props.enabled, editorialStatus.enabled);
		assert.equal(props.published, editorialStatus.published);
		assert.deepEqual(props.currentTask, editorialStatus.currentTask);
		assert.notEqual(props.enabled, activeProjectStatus.enabled);
	});

	it('passes null fields when the card’s status failed to load', async () => {
		publishingStatusBySite.editorial = 'error';
		const host = await mountPage({ sites: { editorial }, publishing: activeProjectStatus });
		await click(await enabledStatusButton(host));
		await wait(20);
		const props = lastPublishingStatusDialog()?.props;
		assert.ok(props, 'the publishing status dialog rendered');
		assert.equal(props.open, true);
		assert.equal(props.enabled, null);
		assert.equal(props.published, null);
		assert.equal(props.currentTask, null);
	});
});
