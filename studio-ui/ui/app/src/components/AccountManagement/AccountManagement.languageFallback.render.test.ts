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
 * A non-English catalog can load without accountManagement.languageUpdated. The confirmation then
 * uses the English defaultMessage, so its lang must be en even though `<html lang>` is the destination.
 * This lives in its own file because i18n caches a locale after the first successful import.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';

globalThis.CustomEvent = window.CustomEvent;
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, it } from 'node:test';
import { fileURLToPath } from 'node:url';

registerHooks({
	load(url, context, nextLoad) {
		if (url.match(/\/translations\/es\.json$/)) {
			const catalog = JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as Record<string, string>;
			delete catalog['accountManagement.languageUpdated'];
			return {
				format: 'module',
				source: `export default ${JSON.stringify(catalog)}`,
				shortCircuit: true
			};
		}
		return nextLoad(url, context);
	}
});

class LanguagesXHR extends EventTarget {
	status = 200;
	readyState = 0;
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
		const body = {
			languages: [
				{ id: 'en', label: 'English' },
				{ id: 'es', label: 'Español' }
			]
		};
		this.status = 200;
		this.readyState = 4;
		this.responseText = JSON.stringify(body);
		this.response = this.responseType === 'json' ? body : this.responseText;
		queueMicrotask(() => this.dispatchEvent(new Event('load')));
	}
}
Object.defineProperty(globalThis, 'XMLHttpRequest', { value: LanguagesXHR, configurable: true, writable: true });
window.XMLHttpRequest = LanguagesXHR as unknown as typeof XMLHttpRequest;

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { SnackbarProvider, useSnackbar } = await import('notistack');
const { showSystemNotification } = await import('../../state/actions/system.ts');
const { getCurrentIntl } = await import('../../utils/i18n.ts');
const { I18nProvider } = await import('../I18nProvider/I18nProvider.tsx');
const { AccountManagement } = await import('./AccountManagement.tsx');
const { TOAST_HOST_CLASS } = await import('../../utils/a11y/toastHostClass.ts');
const { NotistackDefaultVariant } = await import('../NotistackVariant/NotistackVariant.tsx');
const { SnackbarCloseButton } = await import('../SnackbarCloseButton/SnackbarCloseButton.tsx');

const theme = createTheme();
const user = {
	username: 'ada',
	firstName: 'Ada',
	lastName: 'Lovelace',
	email: 'ada@example.com',
	enabled: true,
	externallyManaged: false,
	rolesBySite: {},
	permissionsBySite: {},
	preferences: {}
};
const englishConfirmation = 'Language preference changed';

function NotificationBridge() {
	const { enqueueSnackbar } = useSnackbar();
	React.useEffect(() => {
		const onAction = (event: Event) => {
			const action = (event as CustomEvent).detail as {
				message: string;
				options?: { SnackbarProps?: { lang?: string } };
			};
			enqueueSnackbar(action.message, action.options);
		};
		window.addEventListener('crafter-test-notification', onAction);
		return () => window.removeEventListener('crafter-test-notification', onAction);
	}, [enqueueSnackbar]);
	return null;
}

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	await act(async () => {
		for (const { unmount, host } of mounted.splice(0)) {
			unmount();
			host.remove();
		}
	});
	window.localStorage.clear();
});

it('tags an English fallback confirmation as en when the destination catalog lacks the message', async () => {
	window.localStorage.setItem('crafterStudioLanguage', 'en');
	document.documentElement.setAttribute('lang', 'en');
	const notifications: string[] = [];
	const store = configureStore({
		reducer: {
			user: (state = user) => state,
			sites: (state = { active: '', isFetching: false, byId: {}, error: null }) => state
		},
		middleware: (getDefault) =>
			getDefault({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action) => {
				if (showSystemNotification.match(action)) {
					notifications.push(action.payload.message);
					window.dispatchEvent(new CustomEvent('crafter-test-notification', { detail: action.payload }));
				}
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
					ThemeProvider,
					{ theme },
					React.createElement(
						I18nProvider,
						null,
						React.createElement(
							SnackbarProvider,
							{
								maxSnack: 5,
								transitionDuration: 0,
								action: (id) => React.createElement(SnackbarCloseButton, { id }),
								Components: { default: NotistackDefaultVariant }
							},
							React.createElement(
								React.Fragment,
								null,
								React.createElement(NotificationBridge),
								React.createElement(AccountManagement)
							)
						)
					)
				)
			)
		);
	});

	assert.equal(getCurrentIntl().locale, 'en');
	const input = host.querySelector<HTMLInputElement>('input.MuiSelect-nativeInput');
	assert.ok(input, 'the language field is on the page');
	const value = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
	assert.ok(value?.set, 'input value can be set');
	await act(async () => {
		value.set.call(input, 'es');
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	});

	assert.deepEqual(notifications, [englishConfirmation]);
	assert.equal(getCurrentIntl().locale, 'es');
	assert.equal(document.documentElement.getAttribute('lang'), 'es');
	assert.equal(getCurrentIntl().messages['accountManagement.languageUpdated'], undefined);

	const toast = [...document.querySelectorAll<HTMLElement>(`.${TOAST_HOST_CLASS}`)].find((node) =>
		(node.textContent ?? '').includes(englishConfirmation)
	);
	assert.ok(toast, 'the fallback confirmation is visible');
	const snackbar = toast.closest('.notistack-Snackbar');
	assert.ok(snackbar, 'the toast is inside a notistack snackbar');
	assert.equal(snackbar.getAttribute('lang'), 'en');
	const close = snackbar.querySelector('button');
	assert.ok(close, 'the fallback confirmation has a close button');
	assert.equal(close.getAttribute('aria-label'), 'Cerrar');
	assert.equal(close.getAttribute('lang'), 'es');
});
