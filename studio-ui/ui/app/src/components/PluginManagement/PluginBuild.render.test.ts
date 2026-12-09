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
 * Plugin Management shows what a plugin was built for: the declared versions for a stamped plugin, "Unknown" for one
 * without build info, and a warning (the plugin is still listed and loaded) when the versions do not fit the Studio.
 */
import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { PluginBuild } = await import('./PluginBuild.tsx');

const intl = createTestIntl();
const build = {
	pluginId: 'org.example.plugin',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [{ major: 5, minor: 0, patch: 0 }],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function render(element: React.ReactElement): Promise<HTMLElement> {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				RawIntlProvider,
				{ value: intl },
				React.createElement(ThemeProvider, { theme: createTheme() }, element)
			)
		);
	});
	return host;
}

describe('PluginBuild', () => {
	it('shows the versions a stamped plugin was built for, with no warning when they fit', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: '5.0.0' }));
		assert.equal(host.textContent, 'CrafterCMS 5.0.0 / @craftercms/studio-ui 6.0.0');
		assert.equal(host.querySelector('[data-testid="WarningAmberRoundedIcon"]'), null);
	});

	it('warns when the versions do not fit the running Studio', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: '4.5.0' }));
		assert.match(host.textContent, /CrafterCMS 5\.0\.0/);
		assert.ok(host.querySelector('[data-testid="WarningAmberRoundedIcon"]'));
	});

	it('shows a plugin without build info as unknown', async () => {
		const host = await render(React.createElement(PluginBuild, { studioVersion: '5.0.0' }));
		assert.equal(host.textContent, 'Unknown');
		assert.equal(host.querySelector('[data-testid="WarningAmberRoundedIcon"]'), null);
	});

	it('does not warn while the Studio version is not known yet', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: null }));
		assert.equal(host.querySelector('[data-testid="WarningAmberRoundedIcon"]'), null);
	});
});
