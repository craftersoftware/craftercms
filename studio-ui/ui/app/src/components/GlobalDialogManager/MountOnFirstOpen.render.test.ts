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
 * MountOnFirstOpen must not render its children (and so must not trigger the download of a lazy chunk) until `open` is
 * true for the first time, and must keep them mounted afterwards so the exit transition and `onClosed` can still run.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { act, lazy } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { MountOnFirstOpen } = await import('./MountOnFirstOpen.tsx');
const { accessibleName } = await import('../../../test/accessibleName.ts');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function setup() {
	const events = { chunkRequests: 0, renders: [] as boolean[], unmounts: 0 };
	// Holds the chunk back (still "downloading") until released.
	let release: () => void;
	const chunk = new Promise<void>((resolve) => (release = resolve));
	let gated = false;
	// Same shape as a `lazy(() => import('...'))` dialog: the factory runs when React first renders the component.
	const LazyDialog = lazy(async () => {
		events.chunkRequests++;
		if (gated) await chunk;
		return {
			default: function Dialog(props: { open: boolean }) {
				React.useEffect(() => () => void events.unmounts++, []);
				events.renders.push(props.open);
				return React.createElement('div', { 'data-testid': 'dialog', 'data-open': String(props.open) });
			}
		};
	});
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	const render = (open: boolean) =>
		act(async () => {
			root.render(
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: {} },
					React.createElement(MountOnFirstOpen, { open }, React.createElement(LazyDialog, { open }))
				)
			);
		});
	const dialog = () => host.querySelector('[data-testid="dialog"]');
	const holdChunk = () => void (gated = true);
	const releaseChunk = () => act(async () => release());
	return { events, render, dialog, holdChunk, releaseChunk, host };
}

describe('MountOnFirstOpen', () => {
	it('does not render the children, nor request the lazy chunk, while it has never been open', async () => {
		const { events, render, dialog } = setup();
		await render(false);
		await render(false);
		assert.equal(dialog(), null);
		assert.equal(events.chunkRequests, 0);
		assert.deepEqual(events.renders, []);
	});

	it('renders the children, requesting the chunk once, as soon as it opens', async () => {
		const { events, render, dialog } = setup();
		await render(false);
		await render(true);
		assert.equal(dialog()?.getAttribute('data-open'), 'true');
		assert.equal(events.chunkRequests, 1);
	});

	it('renders the children right away when it is open on first render', async () => {
		const { events, render, dialog } = setup();
		await render(true);
		assert.equal(dialog()?.getAttribute('data-open'), 'true');
		assert.equal(events.chunkRequests, 1);
	});

	it('keeps the children mounted, receiving open=false, after it closes so exit transitions and onClosed can run', async () => {
		const { events, render, dialog } = setup();
		await render(true);
		await render(false);
		assert.equal(dialog()?.getAttribute('data-open'), 'false');
		assert.equal(events.unmounts, 0);
	});

	it('does not request the chunk again, nor remount the children, when opened a second time', async () => {
		const { events, render, dialog } = setup();
		await render(true);
		await render(false);
		await render(true);
		assert.equal(dialog()?.getAttribute('data-open'), 'true');
		assert.equal(events.chunkRequests, 1);
		assert.equal(events.unmounts, 0);
	});

	describe('while the chunk of a dialog that was never open is downloading', () => {
		const wait = (ms: number) => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, ms))));
		// The indicator's backdrop stays in the DOM, but hidden (`visibility: hidden`, so out of the accessibility tree), until revealed.
		const loadingIndicator = (host: HTMLElement) =>
			[...host.querySelectorAll<HTMLElement>('[role="progressbar"]')].find(
				(node) => node.closest<HTMLElement>('.MuiBackdrop-root')?.style.visibility !== 'hidden'
			);

		// Text currently held by the polite status regions. The region is mounted empty and is only given text on reveal.
		// It lives in a portal at the document body, outside the host.
		const announcements = () =>
			[...document.body.querySelectorAll<HTMLElement>('[role="status"]')]
				.map((node) => node.textContent)
				.filter(Boolean);

		it('does not show a loading indicator before 200 ms, so fast loads do not flash one', async () => {
			const { render, host, holdChunk, releaseChunk } = setup();
			holdChunk();
			await render(true);
			await wait(50);
			assert.equal(loadingIndicator(host), undefined);
			assert.equal(announcements().length, 0, 'nothing is announced before the reveal');
			assert.equal(document.body.querySelectorAll('[role="status"]').length, 1, 'the region is already mounted, empty');
			await releaseChunk();
		});

		it('shows a progressbar named Loading after 200 ms, and removes it once the dialog renders', async () => {
			const { render, host, dialog, holdChunk, releaseChunk } = setup();
			holdChunk();
			await render(true);
			assert.equal(dialog(), null);
			await wait(300);
			const indicator = loadingIndicator(host);
			assert.ok(indicator, 'a progressbar is visible while the chunk is pending');
			assert.equal(accessibleName(indicator), 'Loading');
			assert.deepEqual(announcements(), ['Loading'], 'announced once, in a polite status region, after the reveal');
			assert.equal(dialog(), null);

			await releaseChunk();
			assert.equal(dialog()?.getAttribute('data-open'), 'true');
			assert.equal(host.querySelector('[role="progressbar"]'), null);
			assert.equal(announcements().length, 0, 'the announcement goes away with the indicator');
		});

		it('shows no indicator, and requests no chunk, while the dialog has never been open', async () => {
			const { render, host, events } = setup();
			await render(false);
			await wait(300);
			assert.equal(host.querySelector('[role="progressbar"]'), null);
			assert.equal(events.chunkRequests, 0);
		});

		it('does not show the indicator when the dialog opens again after it has loaded', async () => {
			const { render, host } = setup();
			await render(true);
			await render(false);
			await render(true);
			await wait(300);
			assert.equal(host.querySelector('[role="progressbar"]'), null);
		});
	});
});
