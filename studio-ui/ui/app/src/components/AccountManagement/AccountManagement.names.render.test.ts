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
 * The Accessibility stepper's − and + buttons take their names from the locale.
 * Base UI hard-codes "Decrease" and "Increase". A release that stops honouring our
 * aria-label would put that English back on an es, de or ko page.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';

// The page asks for the language list on mount. Leave that request pending so it neither
// fails the test nor is required for the stepper.
class QuietXHR {
	open() {}
	setRequestHeader() {}
	send() {}
	abort() {}
	addEventListener() {}
	removeEventListener() {}
	getAllResponseHeaders() {
		return '';
	}
	getResponseHeader() {
		return null;
	}
}
Object.defineProperty(globalThis, 'XMLHttpRequest', { value: QuietXHR, configurable: true, writable: true });
window.XMLHttpRequest = QuietXHR as unknown as typeof XMLHttpRequest;

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider, createIntl } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { SnackbarProvider } = await import('notistack');
const { AccountManagement } = await import('./AccountManagement.tsx');
const { accessibleName } = await import('../../../test/accessibleName.ts');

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

function messagesFor(locale: string): Record<string, string> {
	if (locale === 'en') return {};
	return JSON.parse(readFileSync(new URL(`../../translations/${locale}.json`, import.meta.url), 'utf8'));
}

/** Decrease, then Increase. English is the defaultMessage; the others are the catalog strings. */
const stepNames: Record<string, [string, string]> = {
	en: ['Decrease', 'Increase'],
	es: ['Disminuir', 'Aumentar'],
	de: ['Verringern', 'Erhöhen'],
	ko: ['감소', '증가']
};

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

async function render(locale: string) {
	const store = configureStore({
		reducer: {
			user: (state = user) => state,
			sites: (state = { active: '', isFetching: false, byId: {}, error: null }) => state
		},
		middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false })
	});
	const intl = createIntl({ locale, messages: messagesFor(locale), onError: () => undefined });
	const host = document.createElement('div');
	document.body.appendChild(host);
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
						SnackbarProvider,
						null,
						React.createElement(RawIntlProvider, { value: intl }, React.createElement(AccountManagement))
					)
				)
			)
		);
	});
	return host;
}

describe('Account Accessibility stepper names', () => {
	for (const locale of ['en', 'es', 'de', 'ko']) {
		it(`names the − and + buttons in ${locale}`, async () => {
			const host = await render(locale);
			const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-controls="snackDuration"]'));
			assert.equal(buttons.length, 2, 'the stepper should render a decrease button and an increase button');
			assert.deepEqual(
				buttons.map((button) => accessibleName(button)),
				stepNames[locale]
			);
		});
	}
});
