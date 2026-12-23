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
 * Below the sm breakpoint the global sidebar must not push the page. jsdom does not evaluate media
 * queries, so the desktop push is read from computed style and the narrow override from the CSS.
 * With no matchMedia, useMediaQuery is false, so this render is the desktop (persistent) drawer.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { MemoryRouter, Route, Routes } = await import('react-router');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { GlobalAppInternal } = await import('./GlobalApp.tsx');
const { GLOBAL_APP_REFLOW_QUERY } = await import('./globalAppReflow.ts');

const store = configureStore({
	reducer: {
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

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function renderShell(mode: 'light' | 'dark') {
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
					{ locale: 'en', messages: {}, onError() {} },
					React.createElement(
						ThemeProvider,
						{ theme: createTheme({ palette: { mode } }) },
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
									React.createElement(Route, { path: 'users', element: React.createElement('p', null, 'Projects') })
								)
							)
						)
					)
				)
			) as never
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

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

describe('GlobalApp reflow', () => {
	it('uses the same query as theme.breakpoints.down(sm)', () => {
		assert.equal(GLOBAL_APP_REFLOW_QUERY, createTheme().breakpoints.down('sm'));
	});

	for (const mode of ['light', 'dark'] as const) {
		it(`keeps the desktop sidebar push and drops it below sm (${mode})`, async () => {
			const host = await renderShell(mode);
			const main = host.querySelector('main');
			const paper = host.querySelector<HTMLElement>('.MuiDrawer-paper');
			assert.ok(main && paper);
			// No matchMedia, so this is the desktop drawer: persistent, open, pushing main.
			assert.ok(host.querySelector('.MuiDrawer-docked'));
			assert.equal(document.querySelector('.MuiDrawer-modal'), null);
			assert.equal(getComputedStyle(main).marginLeft, '240px');
			const query = GLOBAL_APP_REFLOW_QUERY.replace(/\s+/g, '');
			const mainNarrow = rulesFor([...main.classList]).filter((text) => text.startsWith(query));
			assert.ok(mainNarrow.length > 0, 'main has no narrow override');
			assert.match(mainNarrow.join(''), /margin-left:0/);
			assert.match(mainNarrow.join(''), /max-width:100%/);
			const paperNarrow = rulesFor([...paper.classList]).filter((text) => text.startsWith(query));
			assert.doesNotMatch(paperNarrow.join(''), /toolbar-height/);
		});
	}
});
