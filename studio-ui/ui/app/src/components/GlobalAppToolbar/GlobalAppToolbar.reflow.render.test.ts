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
 * this reads the CSS that lets it wrap below sm, keeps the title at the start, and drops the empty
 * left section's margin so one-line toolbars stay one line.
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
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { GlobalAppToolbar } = await import('./GlobalAppToolbar.tsx');
const { GLOBAL_APP_REFLOW_QUERY } = await import('../GlobalApp/globalAppReflow.ts');

const store = configureStore({ reducer: (state = {}) => state });
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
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
		it(`wraps below sm and keeps the title at the start (${mode})`, async () => {
			const { toolbar } = await renderToolbar(mode);
			assert.ok(toolbar);
			const query = GLOBAL_APP_REFLOW_QUERY.replace(/\s+/g, '');
			const narrow = rulesFor([...toolbar.classList]).filter((text) => text.startsWith(query));
			assert.ok(narrow.length > 0, 'toolbar has no narrow override');
			const css = narrow.join('');
			assert.match(css, /flex-wrap:wrap/);
			assert.match(css, /max-width:100%/);
			assert.match(css, /height:auto/);
			assert.match(css, /justify-content:flex-start/);
			const sections = [...toolbar.querySelectorAll('section')].map((section) =>
				rulesFor([...section.classList]).join('')
			);
			assert.match(sections.join(''), /:empty\{margin-left:0px;\}/);
		});
	}
});
