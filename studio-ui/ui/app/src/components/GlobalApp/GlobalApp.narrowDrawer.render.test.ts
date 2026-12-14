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
 * Below sm the global sidebar is a temporary drawer: closed on load, independent of the stored
 * desktop preference, closed by Escape, and focus goes back to the toggle. jsdom has no matchMedia,
 * so each render installs one that reports the breakpoint the test asks for.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';

if (typeof globalThis.ShadowRoot === 'undefined') {
	Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true });
}
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { MemoryRouter, Route, Routes, useNavigate } = await import('react-router');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { GlobalAppInternal } = await import('./GlobalApp.tsx');
const { GlobalAppContextProvider } = await import('./GlobalAppContext.tsx');
const { GlobalAppToolbar } = await import('../GlobalAppToolbar/GlobalAppToolbar.tsx');
const { GLOBAL_APP_REFLOW_QUERY, GLOBAL_APP_SIDEBAR_ID } = await import('./globalAppReflow.ts');

const STORAGE_KEY = 'craftercms.tester.globalAppOpenSidebar';

const store = configureStore({
	reducer: {
		user: (state = { username: 'tester' }) => state,
		env: (state = { authoringBase: '/studio' }) => state,
		globalNavigation: (
			state = {
				items: [{ id: 'home.globalMenu.users', icon: { id: 'craftercms.icons.Users' } }],
				isFetching: false,
				error: null
			}
		) => state
	}
});

function installMatchMedia(narrow: boolean) {
	const expected = GLOBAL_APP_REFLOW_QUERY.replace(/^@media\s*/i, '').replace(/\s+/g, '');
	const listeners = new Set<() => void>();
	// One list for the reflow query. useMediaQuery subscribes to the object it first receives,
	// so flipping `matches` has to happen on that object and then notify its listeners.
	const queryList = {
		matches: narrow,
		media: expected,
		onchange: null,
		addListener(listener: () => void) {
			listeners.add(listener);
		},
		removeListener(listener: () => void) {
			listeners.delete(listener);
		},
		addEventListener(_type: string, listener: () => void) {
			listeners.add(listener);
		},
		removeEventListener(_type: string, listener: () => void) {
			listeners.delete(listener);
		},
		dispatchEvent() {
			return false;
		}
	};
	window.matchMedia = ((query: string) => {
		if (query.replace(/\s+/g, '') !== expected) {
			return {
				matches: false,
				media: query,
				onchange: null,
				addListener() {},
				removeListener() {},
				addEventListener() {},
				removeEventListener() {},
				dispatchEvent() {
					return false;
				}
			};
		}
		return queryList;
	}) as typeof window.matchMedia;
	return (next: boolean) => {
		queryList.matches = next;
		for (const listener of [...listeners]) {
			listener();
		}
	};
}

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
	window.localStorage.removeItem(STORAGE_KEY);
});

function UsersPage() {
	const navigate = useNavigate();
	return React.createElement(
		React.Fragment,
		null,
		React.createElement(GlobalAppToolbar, { title: 'Users', showAppsButton: false }),
		React.createElement('button', { type: 'button', onClick: () => navigate('/audit') }, 'Go to audit')
	);
}

function AuditPage() {
	return React.createElement(GlobalAppToolbar, { title: 'Audit', showAppsButton: false });
}

async function renderShell(narrow: boolean, messages: Record<string, string> = {}, locale = 'en') {
	const setNarrow = installMatchMedia(narrow);
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store },
				React.createElement(
					IntlProvider,
					{ locale, messages, onError() {} },
					React.createElement(
						ThemeProvider,
						{ theme: createTheme() },
						React.createElement(
							GlobalAppContextProvider,
							null,
							React.createElement(
								MemoryRouter,
								{ initialEntries: ['/users'] },
								React.createElement(
									Routes,
									null,
									React.createElement(
										Route,
										{
											path: '/',
											element: React.createElement(GlobalAppInternal, {
												footerHtml: '',
												passwordRequirementsMinComplexity: 0
											})
										},
										React.createElement(Route, { path: 'users', element: React.createElement(UsersPage) }),
										React.createElement(Route, { path: 'audit', element: React.createElement(AuditPage) })
									)
								)
							)
						)
					)
				)
			) as never
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return { host, setNarrow };
}

function toggleButton() {
	const button = document.querySelector<HTMLButtonElement>('button[aria-label="Toggle Sidebar"]');
	assert.ok(button, 'sidebar toggle is rendered');
	return button;
}

function sidebar() {
	return document.getElementById(GLOBAL_APP_SIDEBAR_ID);
}

describe('GlobalApp temporary drawer below sm', () => {
	it('stays closed when the desktop preference is open, and does not overwrite it', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		const { host } = await renderShell(true);
		const toggle = toggleButton();
		const main = host.querySelector('main');
		assert.ok(main);
		assert.equal(toggle.getAttribute('aria-expanded'), 'false');
		assert.equal(toggle.hasAttribute('aria-controls'), false);
		assert.equal(sidebar(), null);
		assert.equal(document.querySelector('.MuiDrawer-docked'), null);
		assert.equal(document.querySelector('.MuiDrawer-modal'), null);
		assert.equal(getComputedStyle(main).marginLeft, '0px');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');
	});

	it('sets aria-expanded, traps focus, and Escape returns focus to the toggle', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		const { host } = await renderShell(true);
		const toggle = toggleButton();
		await act(async () => {
			toggle.focus();
			toggle.click();
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'true');
		assert.equal(toggle.getAttribute('aria-controls'), GLOBAL_APP_SIDEBAR_ID);
		const dialog = sidebar();
		assert.ok(dialog, 'the sidebar paper is mounted');
		assert.equal(dialog.getAttribute('role'), 'dialog');
		assert.equal(dialog.getAttribute('aria-modal'), 'true');
		assert.equal(dialog.getAttribute('aria-label'), 'Global navigation');
		assert.equal(dialog.querySelector('nav')?.getAttribute('aria-label'), 'Global');
		assert.equal(getComputedStyle(dialog).position, 'fixed');
		assert.equal(getComputedStyle(dialog).top, '0px');
		assert.equal(host.getAttribute('aria-hidden'), 'true');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');

		const pageButton = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Go to audit');
		assert.ok(pageButton);
		await act(async () => {
			pageButton.focus();
		});
		assert.ok(
			dialog === document.activeElement || dialog.contains(document.activeElement),
			'focus left the drawer for the page behind it'
		);

		await act(async () => {
			dialog.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'false');
		assert.equal(toggle.hasAttribute('aria-controls'), false);
		assert.equal(document.activeElement, toggle);
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');
	});

	it('closes on a backdrop click and on navigation', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		await renderShell(true);
		const toggle = toggleButton();
		await act(async () => {
			toggle.click();
		});
		const backdrop = document.querySelector<HTMLElement>('.MuiBackdrop-root');
		assert.ok(backdrop, 'temporary drawer renders a backdrop');
		await act(async () => {
			backdrop.click();
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'false');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');

		await act(async () => {
			toggle.click();
		});
		const link = sidebar()?.querySelector('a');
		assert.ok(link, 'the drawer has a nav link');
		await act(async () => {
			link.focus();
		});
		assert.equal(sidebar()?.contains(document.activeElement), true);
		const go = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Go to audit');
		assert.ok(go);
		await act(async () => {
			go.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
		});
		assert.equal(document.querySelector('h1')?.textContent, 'Audit');
		assert.equal(toggleButton().getAttribute('aria-expanded'), 'false');
		assert.notEqual(document.activeElement, document.body);
		assert.equal(document.activeElement?.id, 'studioMainContent');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');
	});

	it('closes when the current page is chosen again and moves focus to main', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		await renderShell(true);
		const toggle = toggleButton();
		await act(async () => {
			toggle.click();
		});
		const link = sidebar()?.querySelector('a');
		assert.ok(link);
		await act(async () => {
			link.addEventListener('click', (event) => event.preventDefault(), { once: true });
			link.click();
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'false');
		assert.equal(document.querySelector('h1')?.textContent, 'Users');
		assert.notEqual(document.activeElement, document.body);
		assert.equal(document.activeElement?.id, 'studioMainContent');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');
	});

	it('names the dialog from the es, de and ko catalogs', async () => {
		const catalogs = [
			['es', 'Navegación global'],
			['de', 'Globale Navigation'],
			['ko', '글로벌 탐색']
		] as const;
		for (const [locale, label] of catalogs) {
			const messages = JSON.parse(readFileSync(new URL(`../../translations/${locale}.json`, import.meta.url), 'utf8'));
			window.localStorage.setItem(STORAGE_KEY, 'true');
			await renderShell(true, messages, locale);
			const toggle = document.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
			assert.ok(toggle, 'sidebar toggle is rendered');
			await act(async () => {
				toggle.click();
			});
			assert.equal(sidebar()?.getAttribute('aria-label'), label);
			const rendered = mounted.pop();
			assert.ok(rendered);
			await act(async () => rendered.unmount());
			rendered.host.remove();
		}
	});

	it('leaves the drawer open when a nav link is Ctrl-clicked', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		await renderShell(true);
		const toggle = toggleButton();
		await act(async () => {
			toggle.click();
		});
		const link = sidebar()?.querySelector('a');
		assert.ok(link);
		await act(async () => {
			link.focus();
			link.addEventListener('click', (event) => event.preventDefault(), { once: true });
			link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, button: 0 }));
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'true');
		assert.notEqual(document.activeElement?.id, 'studioMainContent');
		assert.equal(sidebar()?.contains(document.activeElement), true);
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');
	});

	it('returns to the persistent drawer across sm, then starts closed again', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		const { host, setNarrow } = await renderShell(true);
		const toggle = toggleButton();
		const main = host.querySelector('main');
		assert.ok(main);
		await act(async () => {
			toggle.click();
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'true');
		assert.equal(sidebar()?.getAttribute('role'), 'dialog');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');

		await act(async () => {
			setNarrow(false);
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'true');
		assert.equal(toggle.getAttribute('aria-controls'), GLOBAL_APP_SIDEBAR_ID);
		assert.equal(sidebar()?.getAttribute('role'), null);
		assert.ok(host.querySelector('.MuiDrawer-docked'));
		assert.equal(document.querySelector('.MuiDrawer-modal'), null);
		assert.equal(getComputedStyle(main).marginLeft, '240px');
		assert.equal(host.getAttribute('aria-hidden'), null);
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');

		await act(async () => {
			setNarrow(true);
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'false');
		assert.equal(toggle.hasAttribute('aria-controls'), false);
		assert.equal(document.querySelector('.MuiDrawer-modal'), null);
		assert.equal(getComputedStyle(main).marginLeft, '0px');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'true');
	});
});

describe('GlobalApp sidebar from sm up', () => {
	it('stays a persistent drawer and still stores the desktop preference', async () => {
		window.localStorage.setItem(STORAGE_KEY, 'true');
		const { host } = await renderShell(false);
		const toggle = toggleButton();
		const main = host.querySelector('main');
		assert.ok(main);
		assert.equal(toggle.getAttribute('aria-expanded'), 'true');
		assert.equal(toggle.getAttribute('aria-controls'), GLOBAL_APP_SIDEBAR_ID);
		assert.equal(sidebar()?.id, GLOBAL_APP_SIDEBAR_ID);
		assert.equal(sidebar()?.getAttribute('role'), null);
		assert.ok(host.querySelector('.MuiDrawer-docked'));
		assert.equal(document.querySelector('.MuiDrawer-modal'), null);
		assert.equal(getComputedStyle(main).marginLeft, '240px');

		await act(async () => {
			toggle.click();
		});
		assert.equal(toggle.getAttribute('aria-expanded'), 'false');
		assert.equal(window.localStorage.getItem(STORAGE_KEY), 'false');
		assert.equal(getComputedStyle(main).marginLeft, '0px');
		assert.equal(host.querySelector('.MuiDrawer-docked')?.hasAttribute('inert'), true);
	});
});
