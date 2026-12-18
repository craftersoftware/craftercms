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
 * How Widget picks between the component registry and a widget's plugin for `@mui/icons-material/...` ids, which the
 * registry resolves from a lazily loaded icon table (craftersoftware/craftercms#9658, W11). A widget with a `plugin`
 * descriptor must load its plugin for an icon-shaped id that is not in the table, as it did when icons were registered
 * eagerly, instead of rendering the missing-icon fallback. An id that is in the table still renders the icon without
 * loading the plugin, and a widget without a plugin still gets the missing-icon fallback for an unknown icon id.
 *
 * Each test renders with the real registry of utils/constants and the real icon table. The plugin file can't load
 * here (its URL is a Studio path), so a widget that took the plugin path renders the "Plugin load failed" state; that
 * is what tells the two paths apart.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { default: Widget } = await import('./Widget.tsx');

// importFile prefixes plugin URLs with the page origin in development builds, which the test loader is
globalThis.origin ??= 'http://localhost';

const intl = createTestIntl();
const plugin = { site: 'test', type: 'widget', name: 'icons', file: 'index.js' };
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
	mock.restoreAll();
});

/** Renders the widget and waits until nothing is suspended any more (the icon table, the icon, the plugin). */
async function render(props: Record<string, unknown>) {
	mock.method(console, 'error', () => {});
	mock.method(console, 'warn', () => {});
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				RawIntlProvider,
				{ value: intl },
				React.createElement(React.Suspense, { fallback: 'loading' }, React.createElement(Widget, props as never))
			)
		);
	});
	for (let attempt = 0; attempt < 100 && host.textContent === 'loading'; attempt++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
	}
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

describe('Widget with an @mui/icons-material id', () => {
	it('loads the plugin when the id is not in the icon table', async () => {
		const host = await render({ id: '@mui/icons-material/NotARealIconRounded', plugin });
		assert.match(host.textContent, /Plugin load failed/);
	});

	it('renders the icon without loading the plugin when the id is in the icon table', async () => {
		const host = await render({ id: '@mui/icons-material/AbcRounded', plugin });
		assert.ok(host.querySelector('[data-testid="AbcRoundedIcon"]'), host.innerHTML);
		assert.doesNotMatch(host.textContent, /Plugin load failed/);
	});

	it('renders the missing-icon fallback for an unknown id when there is no plugin', async () => {
		const host = await render({ id: '@mui/icons-material/NotARealIconOutlined' });
		assert.ok(host.querySelector('[data-testid="ErrorRoundedIcon"]'), host.innerHTML);
		assert.doesNotMatch(host.textContent, /Plugin load failed/);
	});
});
