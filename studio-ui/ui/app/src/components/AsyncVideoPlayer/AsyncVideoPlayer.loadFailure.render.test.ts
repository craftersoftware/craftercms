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
 * If the video player code (VideoPlayer, built on @videojs/react) fails to load once the video is known to be playable, the failure must stay inside
 * AsyncVideoPlayer: the siblings keep rendering, a message replaces the player, and a later player requests the code
 * again. VideoPlayer is replaced with a stub whose evaluation fails, which is how a failed chunk request surfaces.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, it, mock } from 'node:test';

const globals = globalThis as unknown as {
	__videoPlayerLoadAttempts: number;
	__videoPlayerLoads: number;
	__videoPlayerProps: unknown[];
};
globals.__videoPlayerLoadAttempts = 0;
globals.__videoPlayerLoads = 0;
globals.__videoPlayerProps = [];

// Every import() of VideoPlayer is resolved to a module of its own: the first `failFirst` of them fail when evaluated, which
// is how a failed chunk request surfaces, and later ones work. (An evaluated module stays cached, so a retry could not
// succeed if it were handed the same module again.)
const failures = { failFirst: Infinity, resolved: 0 };
const dataPrefix = 'data:text/javascript,';
const failingSource = (n: number) => `// stub ${n}
globalThis.__videoPlayerLoadAttempts++;
throw new Error('Loading chunk failed');`;
const workingSource = (n: number) => `// stub ${n}
globalThis.__videoPlayerLoadAttempts++;
globalThis.__videoPlayerLoads++;
export default function VideoPlayerStub(props) { globalThis.__videoPlayerProps.push(props); return null; }`;
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.endsWith('.scss')) return { url: dataPrefix, shortCircuit: true };
		if (specifier === '../VideoPlayer/VideoPlayer' && context.parentURL?.endsWith('/AsyncVideoPlayer.tsx')) {
			const n = ++failures.resolved;
			const source = n <= failures.failFirst ? failingSource(n) : workingSource(n);
			return { url: `${dataPrefix}${encodeURIComponent(source)}`, format: 'module', shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		return url.startsWith(dataPrefix) && url.length > dataPrefix.length
			? { format: 'module', source: decodeURIComponent(url.slice(dataPrefix.length)), shortCircuit: true }
			: nextLoad(url, context);
	}
});

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { default: AsyncVideoPlayer } = await import('./AsyncVideoPlayer.tsx');

const realFetch = globalThis.fetch;
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	mock.restoreAll();
	globalThis.fetch = realFetch;
	failures.failFirst = Infinity;
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function render(messages: Record<string, string> = {}) {
	globalThis.fetch = (async () => ({ status: 200 })) as unknown as typeof fetch;
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				IntlProvider,
				{ locale: 'en', messages },
				React.createElement('aside', null, 'sibling'),
				React.createElement(AsyncVideoPlayer, { playerOptions: { src: '/static-assets/video.mp4', controls: true } })
			)
		);
	});
	await act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));
	return host;
}

describe('AsyncVideoPlayer when the video player code fails to load', () => {
	const settle = () => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));
	const retryButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[role="alert"] button');
	const failNext = (times: number) => void (failures.failFirst = failures.resolved + times);

	it('contains the failure, shows a message and leaves its siblings rendered', async () => {
		mock.method(console, 'error', () => {});
		const host = await render();
		assert.equal(host.querySelector('aside')?.textContent, 'sibling');
		assert.match(host.querySelector('[role="alert"]')?.textContent ?? '', /video player could not be loaded/);
		assert.equal(host.querySelector('.async-video-player--loading'), null);
		assert.ok(globals.__videoPlayerLoadAttempts >= 1);
	});

	it('offers a translated Retry button in the message, and does not retry by itself', async () => {
		mock.method(console, 'error', () => {});
		failNext(1);
		const host = await render({ 'words.retry': 'Reintentar' });
		assert.equal(retryButton(host)?.textContent, 'Reintentar');
		const requests = failures.resolved;
		await settle();
		assert.equal(failures.resolved, requests, 'no new request until the user retries');
	});

	it('moves focus to the player section when Retry is pressed', async () => {
		mock.method(console, 'error', () => {});
		failNext(2);
		const host = await render();
		const button = retryButton(host);
		assert.ok(button);
		button.focus();
		assert.equal(document.activeElement, button);

		await act(async () => button.click());
		await settle();
		const section = host.querySelector('section.async-video-player');
		assert.ok(section);
		assert.equal(section.getAttribute('tabindex'), '-1');
		assert.equal(document.activeElement, section, 'focus stays in the player instead of dropping to body');
		assert.ok(host.querySelector('[role="alert"]'), 'this retry still fails, so the message remains');
	});

	// Once a load succeeds the player code stays loaded for the rest of the process, so this is the last test to load it.
	it('requests the player code again on each Retry click, keeps the message while it fails, and shows the player once it loads', async () => {
		mock.method(console, 'error', () => {});
		failNext(2);
		const loadsBefore = globals.__videoPlayerLoads;
		const requestsBefore = failures.resolved;
		const host = await render();
		assert.ok(host.querySelector('[role="alert"]'));
		assert.equal(failures.resolved, requestsBefore + 1);

		await act(async () => retryButton(host).click());
		await settle();
		assert.equal(failures.resolved, requestsBefore + 2, 'the first retry requests the code again');
		assert.ok(host.querySelector('[role="alert"]'), 'still the message after a retry that fails too');
		assert.equal(globals.__videoPlayerLoads, loadsBefore);

		await act(async () => retryButton(host).click());
		await settle();
		assert.equal(failures.resolved, requestsBefore + 3, 'the second retry requests it once more');
		assert.equal(globals.__videoPlayerLoads, loadsBefore + 1);
		assert.equal(host.querySelector('[role="alert"]'), null);
		assert.deepEqual(globals.__videoPlayerProps.at(-1), { src: '/static-assets/video.mp4', controls: true });
		assert.equal(host.querySelector('aside')?.textContent, 'sibling');
	});
});
