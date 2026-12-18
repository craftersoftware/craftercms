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
 * without build info, a placeholder (not "Unknown", and read as "Loading" by assistive technology) while the build info is still being read, and a warning (the
 * plugin is still listed and loaded) when the versions do not fit the Studio, named for assistive technology whether or
 * not its tooltip is open.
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

// The focusable warning. The icon inside it is aria-hidden, so the wrapper carries the name.
const WARNING = '[role="img"][tabindex="0"]';

const tooltips = () => Array.from(document.querySelectorAll('[role="tooltip"]'));

/** Hovers the warning, as a user would, and waits out the tooltip's enter delay (jsdom reports no focus-visible). */
async function hoverWarning(host: HTMLElement) {
	const warning = host.querySelector(WARNING);
	assert.ok(warning, 'there is no warning to hover');
	await act(async () => {
		warning.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 200));
	});
}

describe('PluginBuild', () => {
	it('shows the versions a stamped plugin was built for, with no warning when they fit', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: '5.0.0' }));
		assert.equal(host.textContent, 'CrafterCMS 5.0.0 / @craftercms/studio-ui 6.0.0');
		assert.equal(host.querySelector(WARNING), null, 'nothing to hover for an explanation');
		assert.equal(tooltips().length, 0);
	});

	it('warns when the versions do not fit the running Studio', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: '4.5.0' }));
		assert.match(host.textContent, /CrafterCMS 5\.0\.0/);
		const explanation =
			"This plugin doesn't list CrafterCMS 4.5 among the versions it supports, and this Studio runs 4.5.0. Studio doesn't block it from loading, but it may not work.";
		// Named before any tooltip opens, so keyboard and screen reader users hear the explanation on focus.
		assert.equal(host.querySelector(WARNING)?.getAttribute('aria-label'), explanation);
		await hoverWarning(host);
		const [tooltip] = tooltips();
		assert.ok(tooltip, 'hovering the warning shows its explanation');
		assert.equal(tooltip.textContent, explanation);
	});

	it('shows a plugin without build info as unknown', async () => {
		const host = await render(React.createElement(PluginBuild, { studioVersion: '5.0.0' }));
		assert.equal(host.textContent, 'Unknown');
		assert.equal(host.querySelector(WARNING), null, 'nothing to hover for an explanation');
	});

	it('shows a placeholder, not unknown, while the build info is being read', async () => {
		const host = await render(React.createElement(PluginBuild, { studioVersion: '5.0.0', loading: true }));
		// "Loading" is visually hidden: sighted users see the placeholder, and a screen reader reads "Loading" rather
		// than an empty cell (#9661 review N2). Never "Unknown", which would say the plugin was built without the preset.
		assert.equal(host.textContent, 'Loading');
		assert.equal(host.querySelector('.MuiSkeleton-root')?.getAttribute('aria-hidden'), 'true');
	});

	it('shows the build once it is known, even if the read is still reported as loading', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: '5.0.0', loading: true }));
		assert.equal(host.textContent, 'CrafterCMS 5.0.0 / @craftercms/studio-ui 6.0.0');
	});

	it('does not warn while the Studio version is not known yet', async () => {
		const host = await render(React.createElement(PluginBuild, { build, studioVersion: null }));
		assert.equal(host.textContent, 'CrafterCMS 5.0.0 / @craftercms/studio-ui 6.0.0');
		assert.equal(host.querySelector(WARNING), null, 'nothing to hover for an explanation');
	});
});
