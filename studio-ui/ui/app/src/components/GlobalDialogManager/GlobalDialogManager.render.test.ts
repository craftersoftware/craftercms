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
 * GlobalDialogManager render tests:
 * - The connection-lost effect: after 5 s without the socket it fetches the help page, then either shows the
 *   persistent warning toast (fetch ok) or blocks the UI (fetch failed). If the effect is cleaned up first (socket
 *   back, sign-out, site switch), the late fetch must do neither. Mounted with the real root reducer, the real
 *   SnackbarProvider and a fake clock and fetch.
 * - The lazy menus it always hosts (ItemMegaMenu, AuthMonitor, UIBlocker) and ItemMegaMenu's onClose/onClosed
 *   wiring: default dispatch of CLOSE_ITEM_MEGA_MENU / ITEM_MEGA_MENU_CLOSED after showItemMegaMenu({ path }), and
 *   honoring an explicit onClosed batch action (the PreviewConcierge override).
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

// GlobalDialogManager lazy-loads the menus it hosts. None take part in the connection handling, and they pull in
// editors that do not load under node:test, so each one resolves to a stub component.
const lazyModules = ['ItemMegaMenu', 'AuthMonitor', 'UIBlocker'];
const stubPrefix = 'data:text/javascript,';
const stubMarker = 'gdm-menu-stub';
// Names and latest props of the lazy menus rendered so far. Each stub records its render and props.
const renderedMenus = new Set<string>();
const menuProps = new Map<string, Record<string, unknown>>();
Object.assign(globalThis, { renderedMenus, menuProps });
const stubUrl = (name: string) =>
	stubPrefix +
	encodeURIComponent(
		`/* ${stubMarker} */ export default function Menu(props) { globalThis.renderedMenus?.add('${name}'); globalThis.menuProps?.set('${name}', props); return null; }`
	);
registerHooks({
	resolve(specifier, context, nextResolve) {
		const importedByManager = context.parentURL?.endsWith('/GlobalDialogManager/GlobalDialogManager.tsx');
		const name = importedByManager ? lazyModules.find((lazyName) => specifier === `../${lazyName}`) : undefined;
		return name ? { url: stubUrl(name), shortCircuit: true } : nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		// Other data: URLs (such as the empty placeholder registerTsLoader gives every .svg import) are not stubs.
		return url.startsWith(stubPrefix) && url.includes(stubMarker)
			? { format: 'module', source: decodeURIComponent(url.slice(stubPrefix.length)), shortCircuit: true }
			: nextLoad(url, context);
	}
});

// The shared DOM setup does not expose ShadowRoot, and MUI feature-detects it on mount.
Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { IntlProvider } = await import('react-intl');
const { SnackbarProvider } = await import('notistack');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');

const { default: reducer } = await import('../../state/reducers/root.ts');
const { closeItemMegaMenu, itemMegaMenuClosed, showItemMegaMenu } = await import('../../state/actions/dialogs.ts');
const { batchActions, dispatchDOMEvent } = await import('../../state/actions/misc.ts');
const { blockUI, unblockUI } = await import('../../state/actions/system.ts');
const { NotistackVariant } = await import('../NotistackVariant/NotistackVariant.tsx');
const { default: GlobalDialogManager } = await import('./GlobalDialogManager.tsx');

const HELP_PATH = '/help/socket-connection-error';
const TITLE = 'Connection with the server interrupted';

interface PendingFetch {
	resolve(): void;
	reject(): void;
}

let helpFetches: PendingFetch[];
let actions: Array<{ type: string }>;
let mounted: Array<{ unmount(): void; host: HTMLElement }>;
const realFetch = globalThis.fetch;

beforeEach(() => {
	helpFetches = [];
	actions = [];
	mounted = [];
	mock.timers.enable({ apis: ['setTimeout'] });
	globalThis.fetch = ((input: string) => {
		if (!String(input).endsWith(HELP_PATH)) return new Promise(() => {});
		return new Promise((resolve, reject) => {
			helpFetches.push({
				resolve: () => resolve({ ok: true, text: async () => '' }),
				reject: () => reject(new Error('network down'))
			});
		});
	}) as typeof fetch;
});

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
	mock.timers.reset();
	globalThis.fetch = realFetch;
});

async function mountManager() {
	const recorder = () => (next: (action: unknown) => unknown) => (action: { type: string }) => {
		actions.push(action);
		return next(action);
	};
	const initial = reducer(undefined, { type: '@@test/init' });
	const store = configureStore({
		reducer,
		preloadedState: {
			...initial,
			auth: { ...initial.auth, active: true },
			user: { username: 'admin', rolesBySite: {}, permissionsBySite: {}, preferences: null } as never,
			sites: { ...initial.sites, active: 'editorial' },
			env: { ...initial.env, socketConnected: false }
		},
		middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }).concat(recorder)
	});
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	const render = (withManager: boolean) =>
		act(async () => {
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
							React.createElement(
								SnackbarProvider,
								{ Components: { warning: NotistackVariant } },
								withManager ? React.createElement(GlobalDialogManager) : null
							)
						)
					)
				)
			);
		});
	await render(true);
	mounted.push({ unmount: () => root.unmount(), host });
	return { unmountManager: () => render(false), store };
}

const advancePastTimeout = () => act(async () => mock.timers.tick(5000));
const settle = () => act(async () => void (await new Promise<void>((resolve) => process.nextTick(resolve))));
const blockedActions = () => actions.filter((action) => action.type === blockUI.type);
const toast = () => document.body.textContent?.includes(TITLE) ?? false;

describe('connection lost handling in GlobalDialogManager', () => {
	it('fetches the help page only after the 5 s delay', async () => {
		await mountManager();
		assert.equal(helpFetches.length, 0);
		await advancePastTimeout();
		assert.equal(helpFetches.length, 1);
	});

	it('shows the warning toast when the help page loads', async () => {
		await mountManager();
		await advancePastTimeout();
		helpFetches[0].resolve();
		await settle();
		assert.equal(toast(), true);
		assert.ok(document.querySelector('[role="alert"]'), 'a warning is an alert');
		assert.equal(blockedActions().length, 0);
	});

	it('blocks the UI when the help page fails to load', async () => {
		await mountManager();
		await advancePastTimeout();
		helpFetches[0].reject();
		await settle();
		assert.equal(blockedActions().length, 1);
		assert.equal(toast(), false);
	});

	it('neither shows the toast nor blocks the UI when the effect was cleaned up before the fetch resolved', async () => {
		const { unmountManager } = await mountManager();
		await advancePastTimeout();
		assert.equal(helpFetches.length, 1);
		await unmountManager();
		helpFetches[0].resolve();
		await settle();
		assert.equal(toast(), false, 'no toast after cleanup');
		assert.equal(blockedActions().length, 0, 'the UI is not blocked');
	});

	it('does not block the UI when the effect was cleaned up before the fetch failed', async () => {
		const { unmountManager } = await mountManager();
		await advancePastTimeout();
		await unmountManager();
		const unblocks = actions.filter((action) => action.type === unblockUI.type).length;
		helpFetches[0].reject();
		await settle();
		assert.equal(blockedActions().length, 0, 'the UI is not blocked');
		assert.equal(toast(), false);
		assert.equal(unblocks, 1, 'cleanup unblocks the UI when no toast was shown');
	});
});

describe('menus GlobalDialogManager always hosts', () => {
	it('still renders the lazy menus (ItemMegaMenu, AuthMonitor, UIBlocker) when it mounts', async () => {
		renderedMenus.clear();
		await mountManager();
		assert.deepEqual([...renderedMenus].sort(), [...lazyModules].sort());
	});

	it('dispatches CLOSE_ITEM_MEGA_MENU and ITEM_MEGA_MENU_CLOSED by default from ItemMegaMenu onClose/onClosed', async () => {
		menuProps.clear();
		const { store } = await mountManager();

		await act(async () => {
			store.dispatch(showItemMegaMenu({ path: '/site/website/index.xml' }));
		});

		const props = menuProps.get('ItemMegaMenu') as { onClose?: () => void; onClosed?: () => void };
		assert.equal(typeof props?.onClose, 'function');
		assert.equal(typeof props?.onClosed, 'function');

		actions.length = 0;
		await act(async () => {
			props.onClose!();
		});
		assert.deepEqual(
			actions.map((a) => a.type),
			[closeItemMegaMenu.type]
		);

		actions.length = 0;
		await act(async () => {
			props.onClosed!();
		});
		assert.deepEqual(
			actions.map((a) => a.type),
			[itemMegaMenuClosed.type]
		);
	});

	it('dispatches an explicit onClosed batch action override from ItemMegaMenu', async () => {
		menuProps.clear();
		const { store } = await mountManager();
		const customOnClosed = batchActions([itemMegaMenuClosed(), dispatchDOMEvent({ id: 'xbItemMegaMenuClosed' })]);

		await act(async () => {
			store.dispatch(
				showItemMegaMenu({
					path: '/site/website/index.xml',
					onClosed: customOnClosed
				})
			);
		});

		const props = menuProps.get('ItemMegaMenu') as { onClosed?: () => void };
		assert.equal(typeof props?.onClosed, 'function');

		actions.length = 0;
		await act(async () => {
			props.onClosed!();
		});
		assert.deepEqual(actions, [customOnClosed]);
	});
});
