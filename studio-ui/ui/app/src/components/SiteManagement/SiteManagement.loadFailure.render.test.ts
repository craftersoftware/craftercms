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
 * When the code of a SiteManagement dialog fails to download, the dialog closes and a notification asks the user to try
 * again. Opening the dialog again must request the code again, however many times it keeps failing, and show the dialog
 * once the code arrives (a rejected `lazy()` re-throws its failure forever, so a plain `lazy()` would never recover
 * until the page is reloaded).
 *
 * The lazily imported dialogs are replaced with stubs. While `chunks.online` is `false`, importing one of them fails.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, it, mock } from 'node:test';

type StubRender = { name: string; props: Record<string, unknown> };
const globals = globalThis as unknown as {
	__stubRenders: StubRender[];
	__chunks: { online: boolean; requests: Record<string, number> };
};
globals.__stubRenders = [];
globals.__chunks = { online: false, requests: {} };

const stubbedModules = ['CreateSiteDialog', 'PublishingStatusDialog', 'DuplicateSiteDialog', 'ConfirmDialog'];
const stubSource = (name: string) =>
	`export default function Stub(props) { globalThis.__stubRenders.push({ name: '${name}', props }); return null; }`;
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
		if (!name) return nextResolve(specifier, context);
		globals.__chunks.requests[name] = (globals.__chunks.requests[name] ?? 0) + 1;
		if (!globals.__chunks.online) throw new Error(`Loading chunk ${name} failed`);
		return { url: stubUrl(name), format: 'module', shortCircuit: true };
	}
});

Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

class FakeXhr extends EventTarget {
	status = 200;
	statusText = 'OK';
	readyState = 4;
	responseType = '';
	response: unknown = null;
	responseText = '';
	upload = new EventTarget();
	open() {}
	setRequestHeader() {}
	getAllResponseHeaders() {
		return 'content-type: application/json';
	}
	getResponseHeader() {
		return 'application/json';
	}
	abort() {}
	send() {
		const permissions = { create_site: true, edit_site: true, delete_site: true, duplicate_site: true };
		const body = { permissions };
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
const { showSystemNotification } = await import('../../state/actions/system.ts');
const { SiteManagement } = await import('./SiteManagement.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	mock.restoreAll();
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));

async function mountPage() {
	const initial = reducer(undefined, { type: '@@test/init' });
	const notifications: string[] = [];
	const store = configureStore({
		reducer,
		preloadedState: {
			...initial,
			user: { username: 'admin', rolesBySite: {}, permissionsBySite: {}, preferences: null } as never,
			sites: {
				...initial.sites,
				byId: { editorial: { id: 'editorial', name: 'Editorial', description: '', state: 'READY' } as never },
				isFetching: false,
				active: null
			}
		},
		middleware: (getDefault) =>
			getDefault({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action) => {
				if (showSystemNotification.match(action)) notifications.push(action.payload.message);
				return next(action);
			})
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
	return { host, notifications };
}

const buttonByLabel = (host: HTMLElement, label: RegExp) =>
	[...host.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
		label.test(button.getAttribute('aria-label') ?? button.textContent ?? '')
	);
const click = (button: HTMLElement | undefined) => {
	assert.ok(button, 'the button is on the page');
	return act(async () => void button.click());
};
// The project's actions are icon buttons on its card, or items of its Options menu when the card groups them there.
const clickAction = async (host: HTMLElement, label: RegExp) => {
	const button = buttonByLabel(host, label);
	if (button) return click(button);
	await click(buttonByLabel(host, /^Options$/));
	await click(
		[...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => label.test(i.textContent))
	);
};
const lastRender = (name: string) => globals.__stubRenders.filter((render) => render.name === name).at(-1);
const unavailable = /could not be loaded/;

/**
 * Opens the dialog, which fails because the code is unavailable, then opens it again twice: the first time the code is
 * still unavailable, so the failure repeats, and the second time it is available. Each dialog's code is only ever
 * loaded successfully once per run (a loaded `lazy()` stays loaded), so every dialog gets its own test.
 */
async function assertReopeningRetries(chunk: string, open: (host: HTMLElement) => Promise<void>) {
	mock.method(console, 'error', () => {});
	globals.__chunks.online = false;
	const { host, notifications } = await mountPage();

	await open(host);
	await wait(20);
	assert.equal(globals.__chunks.requests[chunk], 1, 'the first open requests the code');
	assert.equal(notifications.length, 1, 'the failure is reported');
	assert.match(notifications[0], unavailable);
	assert.equal(lastRender(chunk), undefined, 'the dialog never rendered');

	await open(host);
	await wait(20);
	assert.equal(globals.__chunks.requests[chunk], 2, 'opening again requests the code again');
	assert.equal(notifications.length, 2, 'and, since it fails again, reports it again');
	assert.equal(lastRender(chunk), undefined);

	globals.__chunks.online = true;
	await open(host);
	await wait(20);
	assert.equal(globals.__chunks.requests[chunk], 3, 'opening once more requests the code a third time');
	assert.equal(notifications.length, 2, 'this time it loads, so nothing is reported');
	assert.equal(lastRender(chunk)?.props.open, true, 'the dialog renders open');
}

describe('SiteManagement dialogs whose code fails to download', () => {
	it('retries the Create Project dialog the next time it is opened', async () => {
		await assertReopeningRetries('CreateSiteDialog', (host) => click(buttonByLabel(host, /Create Project/)));
	});

	it('retries the Duplicate Project dialog the next time it is opened', async () => {
		await assertReopeningRetries('DuplicateSiteDialog', (host) => clickAction(host, /^Duplicate$/));
	});

	it('retries the delete confirmation the next time it is opened', async () => {
		await assertReopeningRetries('ConfirmDialog', (host) => clickAction(host, /^Delete$/));
	});

	it('retries the Publishing Status dialog the next time it is opened', async () => {
		await assertReopeningRetries('PublishingStatusDialog', (host) => click(buttonByLabel(host, /^Publishing status/i)));
	});
});
