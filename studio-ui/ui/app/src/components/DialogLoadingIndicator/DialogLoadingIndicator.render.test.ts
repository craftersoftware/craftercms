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
 * DialogLoadingIndicator is the Suspense fallback of a lazily loaded dialog: a spinner revealed after 400 ms, and a
 * polite status region that is mounted empty and given the text "Loading" on reveal.
 *
 * The announcement must be heard when it appears over an open dialog. An open MUI Dialog sets aria-hidden on its
 * siblings in the document body (View Version and Compare Versions open over History), so the status region is rendered
 * in a portal at the body, added after the dialog opened and not hidden by it.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

const React = await import('react');
const { act, lazy, Suspense } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { default: Dialog } = await import('@mui/material/Dialog');
const { default: DialogLoadingIndicator } = await import('./DialogLoadingIndicator.tsx');
const { accessibleName } = await import('../../../test/accessibleName.ts');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));
const inAriaHiddenSubtree = (node: Element) => Boolean(node.closest('[aria-hidden="true"]'));
const statusRegions = () => [...document.body.querySelectorAll<HTMLElement>('[role="status"]')];
const announcements = () => statusRegions().filter((node) => node.textContent);
// The backdrop stays in the DOM, hidden (so out of the accessibility tree), until it is revealed.
const visibleSpinner = () =>
	[...document.body.querySelectorAll<HTMLElement>('[role="progressbar"]')].find(
		(node) => node.closest<HTMLElement>('.MuiBackdrop-root')?.style.visibility !== 'hidden'
	);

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
		await wait(250);
		assert.equal(announcements().length, 0, 'nothing before the reveal');
		await wait(250);
		const [region, ...others] = announcements();
		assert.equal(others.length, 0, 'a single announcement');
		assert.equal(region.textContent, 'Loading');
		assert.equal(inAriaHiddenSubtree(region), false);
		assert.equal(document.body.querySelectorAll('[role="status"]').length, 1);
	});

	it('would be silent without the portal: the spinner itself stays inside the hidden app root', async () => {
		const host = await mountOverOpenDialog();
		await wait(500);
		const spinner = host.querySelector('[role="progressbar"]');
		assert.ok(spinner);
		assert.equal(inAriaHiddenSubtree(spinner), true);
	});
});

describe('DialogLoadingIndicator as the fallback of a lazy dialog', () => {
	async function mountSuspended() {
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

	it('keeps an empty status region mounted, and shows no spinner, before the reveal', async () => {
		const { releaseChunk } = await mountSuspended();
		await wait(250);
		assert.equal(visibleSpinner(), undefined);
		assert.equal(statusRegions().length, 1, 'the region is mounted from the start');
		assert.equal(announcements().length, 0, 'and nothing is announced yet');
		await releaseChunk();
	});

	it('shows a spinner named "Loading" next to the status region, not inside the backdrop, after the reveal', async () => {
		const { releaseChunk } = await mountSuspended();
		await wait(500);
		const spinner = visibleSpinner();
		assert.ok(spinner, 'the spinner is visible');
		assert.equal(accessibleName(spinner), 'Loading');
		assert.deepEqual(
			announcements().map((node) => node.textContent),
			['Loading']
		);
		assert.equal(statusRegions()[0].closest('.MuiBackdrop-root'), null);
		await releaseChunk();
	});

	it('removes the spinner and the announcement when the dialog renders', async () => {
		const { host, releaseChunk } = await mountSuspended();
		await wait(500);
		await releaseChunk();
		assert.ok(host.querySelector('[data-testid="dialog"]'));
		assert.equal(document.body.querySelector('[role="progressbar"]'), null);
		assert.equal(statusRegions().length, 0);
	});

	it('shows nothing, and never announces, when the dialog arrives before the reveal', async () => {
		const { host, releaseChunk } = await mountSuspended();
		await wait(50);
		await releaseChunk();
		await wait(500);
		assert.ok(host.querySelector('[data-testid="dialog"]'));
		assert.equal(announcements().length, 0);
		assert.equal(document.body.querySelector('[role="progressbar"]'), null);
	});
});

describe('DialogLoadingIndicator onCancel', () => {
	const press = (target: EventTarget, key: string) =>
		act(
			async () =>
				void target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
		);

	async function mountCancellable(onCancel?: () => void) {
		const host = document.createElement('div');
		document.body.append(host);
		const root = createRoot(host);
		mounted.push({ unmount: () => root.unmount(), host });
		await act(async () => {
			root.render(
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: {} },
					React.createElement(DialogLoadingIndicator, { onCancel })
				)
			);
		});
		return { host, root };
	}
	const backdrop = () => document.body.querySelector<HTMLElement>('.MuiBackdrop-root');

	it('calls onCancel on Escape at any time while mounted, including before the reveal', async () => {
		let cancels = 0;
		await mountCancellable(() => void cancels++);
		await press(document.body, 'Escape');
		assert.equal(cancels, 1, 'Escape before the reveal');
		await wait(500);
		await press(document.body, 'Escape');
		assert.equal(cancels, 2, 'Escape after the reveal');
	});

	it('ignores other keys', async () => {
		let cancels = 0;
		await mountCancellable(() => void cancels++);
		await wait(500);
		await press(document.body, 'Enter');
		await press(document.body, 'a');
		assert.equal(cancels, 0);
	});

	it('calls onCancel when the backdrop is clicked once it is visible, and not before', async () => {
		let cancels = 0;
		await mountCancellable(() => void cancels++);
		await act(async () => backdrop().click());
		assert.equal(cancels, 0, 'a click before the reveal does nothing');
		await wait(500);
		assert.ok(visibleSpinner());
		await act(async () => backdrop().click());
		assert.equal(cancels, 1);
	});

	it('stops listening for Escape when it goes away', async () => {
		let cancels = 0;
		const { root } = await mountCancellable(() => void cancels++);
		await act(async () => root.unmount());
		await press(document.body, 'Escape');
		assert.equal(cancels, 0);
	});

	it('does nothing, and does not throw, on Escape or click without onCancel', async () => {
		await mountCancellable();
		await wait(500);
		await press(document.body, 'Escape');
		await act(async () => backdrop().click());
		assert.ok(visibleSpinner(), 'still showing');
	});

	it('handles Escape instead of the dialog it opens over, which stays open', async () => {
		let cancels = 0;
		let dialogCloses = 0;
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
						Dialog,
						{ open: true, onClose: () => void dialogCloses++ },
						React.createElement('div', null, 'History')
					),
					React.createElement(DialogLoadingIndicator, { onCancel: () => void cancels++ })
				)
			);
		});
		const paper = document.body.querySelector('.MuiDialog-paper');
		await press(paper, 'Escape');
		assert.equal(cancels, 1);
		assert.equal(dialogCloses, 0, 'the dialog underneath does not also close');
	});
});
