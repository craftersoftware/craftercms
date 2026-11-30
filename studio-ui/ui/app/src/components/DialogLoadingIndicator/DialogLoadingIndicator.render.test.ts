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
 * The loading announcement of DialogLoadingIndicator must be heard when it appears over an open dialog. An open MUI
 * Dialog sets aria-hidden on its siblings in the document body (View Version and Compare Versions open over History), so
 * the polite status region is rendered in a portal at the body, added after the dialog opened and not hidden by it.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { default: Dialog } = await import('@mui/material/Dialog');
const { default: DialogLoadingIndicator } = await import('./DialogLoadingIndicator.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));
const inAriaHiddenSubtree = (node: Element) => Boolean(node.closest('[aria-hidden="true"]'));
const announcements = () =>
	[...document.body.querySelectorAll<HTMLElement>('[role="status"]')].filter((node) => node.textContent);

async function mountOverOpenDialog() {
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	const render = (withIndicator: boolean) =>
		act(async () => {
			root.render(
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: {} },
					React.createElement(Dialog, { open: true }, React.createElement('div', null, 'History')),
					withIndicator ? React.createElement(DialogLoadingIndicator) : null
				)
			);
		});
	await render(false);
	await render(true);
	return host;
}

describe('DialogLoadingIndicator over an open dialog', () => {
	it('renders its status region at the document body, outside the aria-hidden subtree the dialog creates', async () => {
		const host = await mountOverOpenDialog();
		assert.equal(host.getAttribute('aria-hidden'), 'true', 'the open dialog hides the app root, as in Studio');
		const region = document.body.querySelector('[role="status"]');
		assert.ok(region);
		assert.equal(region.parentElement, document.body);
		assert.equal(inAriaHiddenSubtree(region), false);
	});

	it('announces exactly "Loading" once, after the reveal, in a region that is not aria-hidden', async () => {
		await mountOverOpenDialog();
		await wait(50);
		assert.equal(announcements().length, 0, 'nothing before the reveal');
		await wait(300);
		const [region, ...others] = announcements();
		assert.equal(others.length, 0, 'a single announcement');
		assert.equal(region.textContent, 'Loading');
		assert.equal(inAriaHiddenSubtree(region), false);
		assert.equal(document.body.querySelectorAll('[role="status"]').length, 1);
	});

	it('would be silent without the portal: the spinner itself stays inside the hidden app root', async () => {
		const host = await mountOverOpenDialog();
		await wait(300);
		const spinner = host.querySelector('[role="progressbar"]');
		assert.ok(spinner);
		assert.equal(inAriaHiddenSubtree(spinner), true);
	});
});
