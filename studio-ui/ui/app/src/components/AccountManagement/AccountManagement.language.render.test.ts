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
 * The language confirmation is formatted with the intl that published `<html lang>`.
 * A catalog that loses the race, fails to load, or resolves after the page is gone must not notify.
 * A later successful switch dismisses the previous confirmation so leftover notices are not spoken
 * under the new document language.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';

// i18n dispatches a CustomEvent on the jsdom document. Node's CustomEvent is not a jsdom Event.
globalThis.CustomEvent = window.CustomEvent;
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, describe, it, mock } from 'node:test';

const failingLocales = new Set<string>();
registerHooks({
	load(url, context, nextLoad) {
		const locale = url.match(/\/translations\/(es|de|ko)\.json$/)?.[1];
		if (locale && failingLocales.has(locale)) {
			throw new Error(`failed to load locale ${locale}`);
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
				{ id: 'es', label: 'Español' },
				{ id: 'de', label: 'Deutsch' },
				{ id: 'ko', label: '한국어' }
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
const messageId = 'accountManagement.languageUpdated';
const englishConfirmation = 'Language preference changed';
const unrelatedNotice = 'Preferences cleared';

function catalogMessage(locale: 'es' | 'de' | 'ko'): string {
	const catalog = JSON.parse(
		readFileSync(new URL(`../../translations/${locale}.json`, import.meta.url), 'utf8')
	) as Record<string, string>;
	return catalog[messageId];
}

function confirmationFor(locale: string): string {
	if (locale === 'en') return englishConfirmation;
	return catalogMessage(locale as 'es' | 'de' | 'ko');
}

const languageLabels: Record<string, string> = {
	en: 'Language',
	es: 'Idioma',
	de: 'Sprache',
	ko: '언어'
};

/** Turns SHOW_SYSTEM_NOTIFICATION into a real toast, matching GlobalDialogManager. */
function NotificationBridge() {
	const { enqueueSnackbar } = useSnackbar();
	React.useEffect(() => {
		const onAction = (event: Event) => {
			const action = (event as CustomEvent).detail as {
				message: string;
				options?: { key?: string | number };
			};
			enqueueSnackbar(action.message, action.options);
		};
		window.addEventListener('crafter-test-notification', onAction);
		return () => window.removeEventListener('crafter-test-notification', onAction);
	}, [enqueueSnackbar]);
	return null;
}

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

function alignDocumentToIntl() {
	const locale = getCurrentIntl().locale;
	window.localStorage.setItem('crafterStudioLanguage', locale);
	window.localStorage.removeItem(`${user.username}_crafterStudioLanguage`);
	document.documentElement.setAttribute('lang', locale);
}

afterEach(async () => {
	failingLocales.clear();
	mock.restoreAll();
	await act(async () => {
		for (const { unmount, host } of mounted.splice(0)) {
			unmount();
			host.remove();
		}
	});
	window.localStorage.clear();
});

async function render() {
	alignDocumentToIntl();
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
						SnackbarProvider,
						{
							maxSnack: 5,
							transitionDuration: 0,
							Components: { default: NotistackDefaultVariant }
						},
						React.createElement(
							I18nProvider,
							null,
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
	return { host, root, notifications, store };
}

function visibleToasts(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>(`.${TOAST_HOST_CLASS}`)].filter((toast) => {
		const style = window.getComputedStyle(toast);
		return style.visibility !== 'hidden' && style.display !== 'none';
	});
}

function visibleToastTexts(): string[] {
	return visibleToasts()
		.map((toast) => toast.textContent?.replace(/Close$/, '').trim() ?? '')
		.filter(Boolean);
}

function languageConfirmationsOnScreen(): string[] {
	const known = new Set(['en', 'es', 'de', 'ko'].map(confirmationFor));
	return visibleToastTexts().filter((text) => known.has(text));
}

async function waitForToasts(predicate: () => boolean) {
	for (let attempt = 0; attempt < 30; attempt++) {
		if (predicate()) return;
		await flush();
		await act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 20))));
	}
	assert.fail(`toasts did not settle: ${JSON.stringify(visibleToastTexts())}`);
}

function confirmationLang(toast: HTMLElement): string | null {
	let node: HTMLElement | null = toast;
	while (node && node !== document.documentElement) {
		const lang = node.getAttribute('lang');
		if (lang) return lang;
		node = node.parentElement;
	}
	return null;
}

function assertVisibleNoticesMatchDocument(host: HTMLElement, locale: string) {
	assert.equal(document.documentElement.getAttribute('lang'), locale);
	assert.equal(getCurrentIntl().locale, locale);
	assert.equal(languageLabel(host), languageLabels[locale]);
	const known = new Set(['en', 'es', 'de', 'ko'].map(confirmationFor));
	const visibleConfirmations = visibleToasts().filter((toast) =>
		[...known].some((message) => (toast.textContent ?? '').includes(message))
	);
	assert.equal(
		visibleConfirmations.length,
		1,
		`expected one language confirmation, saw ${JSON.stringify(visibleToastTexts())}`
	);
	for (const toast of visibleConfirmations) {
		const text = [...known].find((message) => (toast.textContent ?? '').includes(message));
		assert.equal(text, confirmationFor(locale), `visible confirmation "${text}" is not the ${locale} text`);
		assert.equal(
			confirmationLang(toast),
			locale,
			`visible confirmation "${text}" has lang=${confirmationLang(toast)}, expected ${locale}`
		);
	}
}

function languageInput(host: HTMLElement): HTMLInputElement {
	// The language select is the first select on the page. Its label follows the active locale.
	const input = host.querySelector<HTMLInputElement>('input.MuiSelect-nativeInput');
	assert.ok(input, 'the language field is on the page');
	return input;
}

function languageLabel(host: HTMLElement): string {
	const field = languageInput(host).closest('.MuiFormControl-root');
	return field?.querySelector('.MuiInputLabel-root')?.textContent ?? '';
}

/** Fires the select's change without yielding, so an in-flight catalog import stays unresolved. */
function selectLocale(host: HTMLElement, locale: string) {
	const input = languageInput(host);
	const value = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
	assert.ok(value?.set, 'input value can be set');
	value.set.call(input, locale);
	input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

const flush = () => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));

describe('Account language change confirmation', { concurrency: false }, () => {
	it('does not confirm a locale whose catalog failed to load', async () => {
		mock.method(console, 'error', () => {});
		failingLocales.add('de');
		const { host, notifications } = await render();
		assert.equal(getCurrentIntl().locale, 'en');
		act(() => {
			selectLocale(host, 'de');
		});
		await flush();
		assert.deepEqual(notifications, []);
		assert.equal(getCurrentIntl().locale, 'en');
		assert.equal(document.documentElement.getAttribute('lang'), 'en');
	});

	it('formats the confirmation with the locale that published lang, not the one that was active at the click', async () => {
		const { host, notifications } = await render();
		assert.equal(getCurrentIntl().locale, 'en');
		act(() => {
			selectLocale(host, 'es');
			assert.deepEqual(notifications, [], 'the confirmation waits until the Spanish catalog is active');
		});
		await flush();
		assert.deepEqual(notifications, [catalogMessage('es')]);
		assert.equal(document.documentElement.getAttribute('lang'), 'es');
		assert.equal(getCurrentIntl().locale, 'es');
		await waitForToasts(
			() => languageLabel(host) === 'Idioma' && languageConfirmationsOnScreen().includes(catalogMessage('es'))
		);
		assertVisibleNoticesMatchDocument(host, 'es');
	});

	it('drops a stale catalog when the user returns to the locale that is still active', async () => {
		const { host, notifications } = await render();
		assert.equal(getCurrentIntl().locale, 'es');
		act(() => {
			selectLocale(host, 'de');
			selectLocale(host, 'es');
			assert.deepEqual(notifications, [catalogMessage('es')], 'the active locale confirms immediately');
		});
		await flush();
		assert.deepEqual(notifications, [catalogMessage('es')], 'the superseded German load does not notify');
		assert.equal(getCurrentIntl().locale, 'es');
		assert.equal(document.documentElement.getAttribute('lang'), 'es');
	});

	it('notifies once, in the latest locale, when two catalogs are in flight', async () => {
		const { host, notifications } = await render();
		// de is requested again after ko. Without unsubscribe() at the start of the change, the first de
		// subscription is still listening when de is published and confirms a second time.
		act(() => {
			selectLocale(host, 'de');
			selectLocale(host, 'ko');
			selectLocale(host, 'de');
			assert.deepEqual(notifications, []);
		});
		await flush();
		assert.deepEqual(notifications, [catalogMessage('de')]);
		assert.equal(document.documentElement.getAttribute('lang'), 'de');
		assert.equal(getCurrentIntl().locale, 'de');
	});

	it('does not notify if the page is gone before the catalog loads', async () => {
		const { host, root, notifications } = await render();
		act(() => {
			selectLocale(host, 'en');
			root.unmount();
			host.remove();
			mounted.splice(0);
		});
		await flush();
		assert.deepEqual(notifications, []);
		assert.equal(getCurrentIntl().locale, 'en');
		assert.equal(document.documentElement.getAttribute('lang'), 'en');
	});

	it('keeps every visible confirmation in the language of the successful switch', async () => {
		const { host, store, notifications } = await render();
		if (getCurrentIntl().locale !== 'en') {
			act(() => {
				selectLocale(host, 'en');
			});
			await flush();
			await waitForToasts(() => getCurrentIntl().locale === 'en');
		}
		await act(async () => {
			store.dispatch(showSystemNotification({ message: unrelatedNotice }));
		});
		await waitForToasts(() => visibleToastTexts().some((text) => text.includes(unrelatedNotice)));

		// Same path as the ticket: let each catalog load, then switch again before the notice expires.
		const sequence = ['es', 'de', 'ko', 'en'] as const;
		for (const locale of sequence) {
			act(() => {
				selectLocale(host, locale);
			});
			await flush();
			await waitForToasts(
				() =>
					getCurrentIntl().locale === locale &&
					languageLabel(host) === languageLabels[locale] &&
					languageConfirmationsOnScreen().length === 1 &&
					languageConfirmationsOnScreen()[0] === confirmationFor(locale)
			);
			assertVisibleNoticesMatchDocument(host, locale);
			assert.ok(
				visibleToastTexts().some((text) => text.includes(unrelatedNotice)),
				'an unrelated notice stays on screen'
			);
			assert.equal(notifications.at(-1), confirmationFor(locale));
		}
	});
});
