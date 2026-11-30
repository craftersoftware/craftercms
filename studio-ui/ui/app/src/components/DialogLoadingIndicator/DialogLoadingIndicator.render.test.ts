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
 * While a lazy dialog's chunk downloads, the Suspense fallback shows a spinner after 200 ms and tells screen readers
 * about it through a polite status region that is mounted empty and given its text on reveal.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { act, lazy, Suspense } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { DialogLoadingIndicator } = await import('./DialogLoadingIndicator.tsx');
const { accessibleName } = await import('../../../test/accessibleName.ts');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));

async function setup() {
	let release: () => void;
	const chunk = new Promise<void>((resolve) => (release = resolve));
	const LazyDialog = lazy(async () => {
		await chunk;
		return { default: () => React.createElement('div', { 'data-testid': 'dialog' }) };
	});
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				IntlProvider,
				{ locale: 'en', messages: {} },
				React.createElement(
					Suspense,
					{ fallback: React.createElement(DialogLoadingIndicator) },
					React.createElement(LazyDialog)
				)
			)
		);
	});
	return { host, releaseChunk: () => act(async () => release()) };
}

// The backdrop stays in the DOM, hidden (so out of the accessibility tree), until it is revealed.
const loadingIndicator = (host: HTMLElement) =>
	[...host.querySelectorAll<HTMLElement>('[role="progressbar"]')].find(
		(node) => node.closest<HTMLElement>('.MuiBackdrop-root')?.style.visibility !== 'hidden'
	);

// Text currently held by the polite status regions.
const announcements = (host: HTMLElement) =>
	[...host.querySelectorAll<HTMLElement>('[role="status"]')].map((node) => node.textContent).filter(Boolean);

describe('DialogLoadingIndicator as a Suspense fallback', () => {
	it('keeps an empty status region mounted and shows nothing before the reveal', async () => {
		const { host, releaseChunk } = await setup();
		await wait(50);
		assert.equal(loadingIndicator(host), undefined);
		assert.equal(host.querySelectorAll('[role="status"]').length, 1, 'the region is mounted from the start');
		assert.deepEqual(announcements(host), [], 'and nothing is announced yet');
		await releaseChunk();
	});

	it('announces "Loading" once, next to a named spinner, after the reveal', async () => {
		const { host, releaseChunk } = await setup();
		await wait(300);
		const indicator = loadingIndicator(host);
		assert.ok(indicator, 'the spinner is visible');
		assert.equal(accessibleName(indicator), 'Loading');
		assert.deepEqual(announcements(host), ['Loading']);
		const status = host.querySelector('[role="status"]');
		assert.equal(
			status.closest('.MuiBackdrop-root'),
			null,
			'the status region sits beside the backdrop, not inside it'
		);
		await releaseChunk();
	});

	it('removes the spinner and the announcement when the dialog renders', async () => {
		const { host, releaseChunk } = await setup();
		await wait(300);
		await releaseChunk();
		assert.ok(host.querySelector('[data-testid="dialog"]'));
		assert.equal(host.querySelector('[role="progressbar"]'), null);
		assert.equal(host.querySelectorAll('[role="status"]').length, 0);
	});

	it('shows nothing, and never announces, when the dialog arrives before the reveal', async () => {
		const { host, releaseChunk } = await setup();
		await wait(50);
		await releaseChunk();
		await wait(300);
		assert.ok(host.querySelector('[data-testid="dialog"]'));
		assert.deepEqual(announcements(host), []);
		assert.equal(host.querySelector('[role="progressbar"]'), null);
	});
});
