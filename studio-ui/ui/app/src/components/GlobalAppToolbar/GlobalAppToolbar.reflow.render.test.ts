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
 * The projects toolbar does not fit on one line at 320px. jsdom does not evaluate the media query, so
 * this reads the CSS that lets it wrap below sm, and checks the measured height is published for the sidebar.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const observers: Array<{ callback: ResizeObserverCallback; target?: Element }> = [];
class ResizeObserverStub {
	callback: ResizeObserverCallback;
	constructor(callback: ResizeObserverCallback) {
		this.callback = callback;
		observers.push(this);
	}
	observe(target: Element) {
		this.target = target;
		this.callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver);
	}
	unobserve() {}
	disconnect() {}
	target?: Element;
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
window.ResizeObserver = globalThis.ResizeObserver;

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { GlobalAppToolbar, GLOBAL_APP_REFLOW_QUERY, GLOBAL_TOOLBAR_HEIGHT_PROPERTY } =
	await import('./GlobalAppToolbar.tsx');

const store = configureStore({ reducer: (state = {}) => state });
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
	observers.length = 0;
});

function rulesFor(classNames: string[]): string[] {
	const names = classNames.filter(Boolean).map((name) => `.${name}`);
	return Array.from(document.styleSheets)
		.flatMap((sheet) => {
			try {
				return Array.from(sheet.cssRules);
			} catch {
				return [];
			}
		})
		.map((rule) => rule.cssText.replace(/\s+/g, ''))
		.filter((text) => names.some((name) => text.includes(name)));
}

async function renderToolbar(mode: 'light' | 'dark') {
	const host = document.createElement('div');
	const shell = document.createElement('div');
	const main = document.createElement('main');
	shell.appendChild(main);
	main.appendChild(host);
	document.body.appendChild(shell);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store },
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: {}, onError() {} },
					React.createElement(
						ThemeProvider,
						{ theme: createTheme({ palette: { mode } }) },
						React.createElement(GlobalAppToolbar, {
							title: 'Projects',
							showAppsButton: false,
							showHamburgerMenuButton: false,
							leftContent: React.createElement(
								'button',
								{ type: 'button', className: 'MuiButton-root' },
								'Create Project'
							),
							rightContent: React.createElement('button', { type: 'button' }, 'Change view')
						})
					)
				)
			)
		);
	});
	mounted.push({
		unmount: () => root.unmount(),
		host: shell
	});
	return {
		shell,
		appBar: host.querySelector<HTMLElement>('.MuiAppBar-root'),
		toolbar: host.querySelector<HTMLElement>('.MuiToolbar-root')
	};
}

describe('GlobalAppToolbar reflow', () => {
	for (const mode of ['light', 'dark'] as const) {
		it(`wraps at 320px and publishes its height (${mode})`, async () => {
			const { shell, appBar, toolbar } = await renderToolbar(mode);
			assert.ok(appBar && toolbar);
			Object.defineProperty(appBar, 'getBoundingClientRect', {
				configurable: true,
				value: () => ({ height: 72.2, width: 320, top: 0, left: 0, right: 320, bottom: 72.2 })
			});
			await act(async () => {
				observers.forEach((observer) => {
					if (observer.target)
						observer.callback([{ target: observer.target } as ResizeObserverEntry], observer as never);
				});
			});
			assert.equal(shell.style.getPropertyValue(GLOBAL_TOOLBAR_HEIGHT_PROPERTY), '73px');
			const query = GLOBAL_APP_REFLOW_QUERY.replace(/\s+/g, '');
			const narrow = rulesFor([...toolbar.classList]).filter((text) => text.startsWith(query));
			assert.ok(narrow.length > 0, 'toolbar has no 320px override');
			const css = narrow.join('');
			assert.match(css, /flex-wrap:wrap/);
			assert.match(css, /max-width:100%/);
			assert.match(css, /height:auto/);
		});
	}
});
