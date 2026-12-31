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
 * Each confirmation carries the language of its own text, so a later `<html lang>` cannot re-voice it.
 * The close button keeps the current UI language, because its label follows that language.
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
// Node 22.18.0 caches a module whose load threw, so a later import of the same catalog URL fails
// even after failingLocales is cleared (Node 22.23.4 does not). Resolve a failing catalog to a
// missing catalog file instead, so the import still rejects but the real catalog URL is never
// loaded as a failure and loads normally once the locale is no longer failing. A data: URL would
// not work here: the test loader serves every data: URL as an empty module.
let failedCatalogLoads = 0;
registerHooks({
	resolve(specifier, context, nextResolve) {
		const locale = specifier.match(/\/translations\/(es|de|ko)\.json$/)?.[1];
		if (locale && failingLocales.has(locale)) {
			failedCatalogLoads++;
			const missing = new URL(
				`../../translations/${locale}.failed-to-load-${failedCatalogLoads}.json`,
				import.meta.url
			);
			return { url: missing.href, shortCircuit: true };
		}
		return nextResolve(specifier, context);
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
				{ id: 'ko', label: '한국어' },
				{ id: 'fr', label: 'Français' }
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
const { NotistackDefaultVariant, NotistackVariant } = await import('../NotistackVariant/NotistackVariant.tsx');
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
const messageId = 'accountManagement.languageUpdated';
const englishConfirmation = 'Language preference changed';

function catalogMessage(locale: 'es' | 'de' | 'ko'): string {
	const catalog = JSON.parse(
		readFileSync(new URL(`../../translations/${locale}.json`, import.meta.url), 'utf8')
	) as Record<string, string>;
	return catalog[messageId];
}

const confirmationLangByText: Record<string, string> = {
	[englishConfirmation]: 'en',
	[catalogMessage('es')]: 'es',
	[catalogMessage('de')]: 'de',
	[catalogMessage('ko')]: 'ko'
};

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

const closeLabels: Record<string, string> = {
	en: 'Close',
	es: 'Cerrar',
	de: 'Schließen',
	ko: '닫기'
};

/** Turns SHOW_SYSTEM_NOTIFICATION into a real toast, matching GlobalDialogManager. */
function NotificationBridge() {
	const { enqueueSnackbar } = useSnackbar();
	React.useEffect(() => {
		const onAction = (event: Event) => {
			const action = (event as CustomEvent).detail as {
				message: string;
				options?: { SnackbarProps?: { lang?: string } };
			};
			// Same hand-off as GlobalDialogManager: message plus the original options object.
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
						I18nProvider,
						null,
						React.createElement(
							SnackbarProvider,
							{
								maxSnack: 5,
								transitionDuration: 0,
								action: (id) => React.createElement(SnackbarCloseButton, { id }),
								Components: {
									default: NotistackDefaultVariant,
									error: NotistackVariant,
									success: NotistackVariant,
									warning: NotistackVariant,
									info: NotistackVariant
								}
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
	return { host, root, notifications, store };
}

function visibleToasts(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>(`.${TOAST_HOST_CLASS}`)].filter((toast) => {
		const style = window.getComputedStyle(toast);
		return style.visibility !== 'hidden' && style.display !== 'none';
	});
}

function toastMessageText(toast: HTMLElement): string {
	const copy = toast.cloneNode(true) as HTMLElement;
	copy.querySelectorAll('button').forEach((button) => button.remove());
	return copy.textContent?.trim() ?? '';
}

function visibleToastTexts(): string[] {
	return visibleToasts().map(toastMessageText).filter(Boolean);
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

/** notistack spreads SnackbarProps onto `.notistack-Snackbar`, which wraps both toast variants. */
function renderedSnackbarLang(toast: HTMLElement): string | null {
	const snackbar = toast.closest('.notistack-Snackbar');
	assert.ok(snackbar, 'the toast is inside a notistack snackbar');
	return snackbar.getAttribute('lang');
}

function visibleLanguageConfirmations(): HTMLElement[] {
	const known = Object.keys(confirmationLangByText);
	return visibleToasts().filter((toast) => known.some((message) => (toast.textContent ?? '').includes(message)));
}

function assertEveryVisibleConfirmationHasItsOwnLanguage(host: HTMLElement, locale: string) {
	assert.equal(document.documentElement.getAttribute('lang'), locale);
	assert.equal(getCurrentIntl().locale, locale);
	assert.equal(languageLabel(host), languageLabels[locale]);
	const confirmations = visibleLanguageConfirmations();
	assert.ok(confirmations.length > 0, 'the latest confirmation is visible');
	assert.ok(
		confirmations.some((toast) => (toast.textContent ?? '').includes(confirmationFor(locale))),
		`the latest ${locale} confirmation is visible`
	);
	for (const toast of confirmations) {
		const text = Object.keys(confirmationLangByText).find((message) => (toast.textContent ?? '').includes(message));
		assert.ok(text, `unexpected confirmation text: ${toast.textContent}`);
		const expectedLang = confirmationLangByText[text];
		assert.equal(
			renderedSnackbarLang(toast),
			expectedLang,
			`visible confirmation "${text}" has lang=${renderedSnackbarLang(toast)}, expected ${expectedLang}`
		);
		const snackbar = toast.closest('.notistack-Snackbar');
		assert.ok(snackbar, 'the toast is inside a notistack snackbar');
		const close = snackbar.querySelector('button');
		assert.ok(close, `confirmation "${text}" has a close button`);
		assert.equal(
			close.getAttribute('aria-label'),
			closeLabels[locale],
			`close button on "${text}" should use the current UI label`
		);
		assert.equal(
			close.getAttribute('lang'),
			locale,
			`close button on "${text}" has lang=${close.getAttribute('lang')}, expected current UI language ${locale}`
		);
		assert.equal(
			close.closest('[lang]')?.getAttribute('lang'),
			locale,
			`close button on "${text}" resolves to lang=${close.closest('[lang]')?.getAttribute('lang')}`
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
		assertEveryVisibleConfirmationHasItsOwnLanguage(host, 'es');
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

	it('keeps every visible confirmation in the language of its own text after each successful switch', async () => {
		const { host, notifications } = await render();
		if (getCurrentIntl().locale !== 'en') {
			act(() => {
				selectLocale(host, 'en');
			});
			await flush();
			await waitForToasts(() => getCurrentIntl().locale === 'en');
		}

		// Same path as the ticket: let each catalog load, then switch again before the notice expires.
		const sequence = ['es', 'de', 'ko', 'en'] as const;
		const seen: string[] = [];
		for (const locale of sequence) {
			act(() => {
				selectLocale(host, locale);
			});
			await flush();
			seen.push(confirmationFor(locale));
			await waitForToasts(
				() =>
					getCurrentIntl().locale === locale &&
					languageLabel(host) === languageLabels[locale] &&
					seen.every((message) => languageConfirmationsOnScreen().includes(message))
			);
			assertEveryVisibleConfirmationHasItsOwnLanguage(host, locale);
			assert.deepEqual(
				languageConfirmationsOnScreen()
					.filter((text) => seen.includes(text))
					.sort(),
				[...seen].sort(),
				'every confirmation from a completed switch stays tagged with its own language'
			);
			assert.equal(notifications.at(-1), confirmationFor(locale));
		}
	});

	it('puts SnackbarProps.lang on the notistack snackbar for both toast variants', async () => {
		const { store } = await render();
		await act(async () => {
			store.dispatch(
				showSystemNotification({
					message: catalogMessage('es'),
					options: { SnackbarProps: { lang: 'es' } }
				})
			);
			store.dispatch(
				showSystemNotification({
					message: catalogMessage('de'),
					options: { variant: 'success', SnackbarProps: { lang: 'de' } }
				})
			);
		});
		await waitForToasts(
			() =>
				visibleToastTexts().some((text) => text.includes(catalogMessage('es'))) &&
				visibleToastTexts().some((text) => text.includes(catalogMessage('de')))
		);
		const spanish = visibleToasts().find((toast) => (toast.textContent ?? '').includes(catalogMessage('es')));
		const german = visibleToasts().find((toast) => (toast.textContent ?? '').includes(catalogMessage('de')));
		assert.ok(spanish, 'the default-variant confirmation rendered');
		assert.ok(german, 'the NotistackVariant confirmation rendered');
		assert.equal(renderedSnackbarLang(spanish), 'es');
		assert.equal(renderedSnackbarLang(german), 'de');
		assert.equal(spanish.closest('.notistack-Snackbar')?.getAttribute('lang'), 'es');
		assert.equal(german.closest('.notistack-Snackbar')?.getAttribute('lang'), 'de');
	});

	it('tags an English fallback confirmation as en when the destination catalog lacks the message', async () => {
		// i18n caches a locale after the first import. No other test in this file loads French, and
		// Studio has no bundled fr catalog, so formatMessage falls back to the English default.
		mock.method(console, 'error', () => {});
		const { host, notifications } = await render();
		if (getCurrentIntl().locale !== 'en') {
			act(() => {
				selectLocale(host, 'en');
			});
			await flush();
			await waitForToasts(() => getCurrentIntl().locale === 'en');
		}
		act(() => {
			selectLocale(host, 'fr');
		});
		await flush();
		await waitForToasts(() => getCurrentIntl().locale === 'fr' && visibleToastTexts().includes(englishConfirmation));
		assert.deepEqual(notifications, [englishConfirmation]);
		assert.equal(getCurrentIntl().locale, 'fr');
		assert.equal(document.documentElement.getAttribute('lang'), 'fr');
		assert.equal(getCurrentIntl().messages['accountManagement.languageUpdated'], undefined);
		const toast = visibleToasts().find((node) => toastMessageText(node) === englishConfirmation);
		assert.ok(toast, 'the fallback confirmation is visible');
		assert.equal(renderedSnackbarLang(toast), 'en');
		const close = toast.closest('.notistack-Snackbar')?.querySelector('button');
		assert.ok(close, 'the fallback confirmation has a close button');
		assert.equal(close.getAttribute('lang'), 'en');
	});
});
