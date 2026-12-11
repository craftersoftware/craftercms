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
 * The Configuration tool reads and writes the active project. Choosing Configuration on another project switches to
 * it first, and the dialog opens only once that project is active. When the switch fails, the active project does not
 * change and the dialog does not open, so the tool cannot show one project's configuration under another's card.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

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
const { changeSite, changeSiteComplete } = await import('../../state/actions/sites.ts');
const { pushDialog } = await import('../../state/actions/dialogStack.ts');
const { SiteManagement } = await import('./SiteManagement.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));

async function mountPage(active: string) {
	const initial = reducer(undefined, { type: '@@test/init' });
	const siteSwitches: string[] = [];
	const dialogs: unknown[] = [];
	const store = configureStore({
		reducer,
		preloadedState: {
			...initial,
			user: { username: 'admin', rolesBySite: {}, permissionsBySite: {}, preferences: null } as never,
			sites: {
				...initial.sites,
				byId: {
					editorial: { id: 'editorial', name: 'Editorial', description: '', state: 'READY' } as never,
					blog: { id: 'blog', name: 'Blog', description: '', state: 'READY' } as never
				},
				isFetching: false,
				active
			}
		},
		middleware: (getDefault) =>
			getDefault({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action) => {
				if (changeSite.type === (action as { type: string }).type) {
					siteSwitches.push((action as { payload: { nextSite: string } }).payload.nextSite);
				}
				if (pushDialog.match(action)) dialogs.push(action.payload);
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
	return { host, store, siteSwitches, dialogs };
}

/** Chooses Configuration in the Options menu of the nth project card. */
async function clickConfiguration(host: HTMLElement, cardIndex: number) {
	const options = [...host.querySelectorAll<HTMLButtonElement>('button')].filter(
		(button) => button.getAttribute('aria-label') === 'Options'
	);
	assert.ok(options[cardIndex], `card ${cardIndex} has an Options menu`);
	await act(async () => void options[cardIndex].click());
	const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
		(element) => element.textContent === 'Configuration'
	);
	assert.ok(item, 'the Options menu has Configuration');
	await act(async () => void item.click());
}

const isConfigurationDialog = (dialog: unknown) =>
	(dialog as { props?: { title?: string } })?.props?.title === 'Configuration';

describe('SiteManagement Configuration action', () => {
	it('opens the dialog right away for the active project', async () => {
		const { host, siteSwitches, dialogs } = await mountPage('editorial');
		await clickConfiguration(host, 0);
		assert.deepEqual(siteSwitches, []);
		assert.equal(dialogs.filter(isConfigurationDialog).length, 1);
	});

	it('switches to another project and opens the dialog only once that project is active', async () => {
		const { host, store, siteSwitches, dialogs } = await mountPage('editorial');
		await clickConfiguration(host, 1);
		assert.deepEqual(siteSwitches, ['blog']);
		assert.equal(dialogs.filter(isConfigurationDialog).length, 0, 'not while the switch is pending');

		await act(async () => void store.dispatch(changeSiteComplete({ nextSite: 'blog', nextUrl: '/' })));
		assert.equal(store.getState().sites.active, 'blog');
		assert.equal(dialogs.filter(isConfigurationDialog).length, 1, 'once the project is active');
	});

	it('does not open the dialog when the switch fails and the active project stays the same', async () => {
		const { host, store, siteSwitches, dialogs } = await mountPage('editorial');
		await clickConfiguration(host, 1);
		assert.deepEqual(siteSwitches, ['blog']);
		// No changeSiteComplete: the request failed.
		await wait(20);
		assert.equal(store.getState().sites.active, 'editorial');
		assert.equal(dialogs.filter(isConfigurationDialog).length, 0);
	});
});
