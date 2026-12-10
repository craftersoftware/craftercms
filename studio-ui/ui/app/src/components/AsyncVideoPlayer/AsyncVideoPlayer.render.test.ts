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
 * AsyncVideoPlayer checks that the video exists before showing it. VideoPlayer (built on @videojs/react) is large, so it must only
 * be requested once the video is known to be playable. VideoPlayer is replaced with a stub that records its evaluation
 * (the chunk download). This file must run in its own process (node:test does that per file) because evaluated modules
 * stay cached.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

const globals = globalThis as unknown as {
	__videoPlayerLoads: number;
	__videoPlayerProps: unknown[];
	__videoPlayerGate: Promise<void>;
};
globals.__videoPlayerLoads = 0;
globals.__videoPlayerProps = [];
// The stub module doesn't finish evaluating until the gate opens, which keeps the chunk "downloading" for the tests that
// need to see the Suspense fallback.
let openGate: () => void;
globals.__videoPlayerGate = new Promise<void>((resolve) => (openGate = resolve));

const emptyModule = 'data:text/javascript,';
const stubSource = `globalThis.__videoPlayerLoads++;
await globalThis.__videoPlayerGate;
export default function VideoPlayerStub(props) { globalThis.__videoPlayerProps.push(props); return null; }`;
const stubUrl = `data:text/javascript,${encodeURIComponent(stubSource)}`;
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.endsWith('.scss')) return { url: emptyModule, shortCircuit: true };
		if (specifier === '../VideoPlayer/VideoPlayer' && context.parentURL?.endsWith('/AsyncVideoPlayer.tsx')) {
			return { url: stubUrl, format: 'module', shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		return url === stubUrl ? { format: 'module', source: stubSource, shortCircuit: true } : nextLoad(url, context);
	}
});

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { default: AsyncVideoPlayer } = await import('./AsyncVideoPlayer.tsx');

const realFetch = globalThis.fetch;
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

beforeEach(() => {
	globals.__videoPlayerProps = [];
});

afterEach(async () => {
	globalThis.fetch = realFetch;
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function render(status: number | 'network-error', messages: Record<string, string> = {}) {
	globalThis.fetch = (async () => {
		if (status === 'network-error') throw new Error('offline');
		return { status };
	}) as unknown as typeof fetch;
	const host = document.createElement('div');
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				IntlProvider,
				{ locale: 'en', messages },
				React.createElement(AsyncVideoPlayer, { playerOptions: { src: '/static-assets/video.mp4', controls: true } })
			)
		);
	});
	await act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));
	return host;
}

describe('AsyncVideoPlayer', () => {
	it('does not request the video player code while the video is being checked, nor when it is not playable', async () => {
		const missing = await render(404);
		assert.match(missing.textContent, /Video is being processed/);
		const failed = await render('network-error');
		assert.match(failed.textContent, /Video is being processed/);
		assert.equal(globals.__videoPlayerLoads, 0);
	});

	it('shows a translated loading status in the player area while the player code downloads, then the player', async () => {
		const host = await render(200, { 'words.loading': 'Cargando' });
		assert.equal(globals.__videoPlayerLoads, 1);
		const loading = host.querySelector('section.async-video-player .async-video-player--loading');
		assert.ok(loading, 'the Suspense fallback is rendered inside the player section');
		assert.equal(loading.textContent, 'Cargando');
		assert.equal(loading.getAttribute('role'), 'status');
		openGate();
		await act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));
		assert.equal(host.querySelector('.async-video-player--loading'), null);
		assert.deepEqual(globals.__videoPlayerProps[0], { src: '/static-assets/video.mp4', controls: true });
	});

	it('requests the video player code and renders it once the video is playable', async () => {
		const host = await render(200);
		assert.equal(globals.__videoPlayerLoads, 1);
		assert.ok(host.querySelector('section.async-video-player'));
		assert.deepEqual(globals.__videoPlayerProps[0], { src: '/static-assets/video.mp4', controls: true });
	});

	it('shows the same translated loading status while the video is being checked', async () => {
		let resolveFetch: (value: { status: number }) => void;
		globalThis.fetch = (() => new Promise((resolve) => (resolveFetch = resolve))) as unknown as typeof fetch;
		const host = document.createElement('div');
		document.body.append(host);
		const root = createRoot(host);
		mounted.push({ unmount: () => root.unmount(), host });
		await act(async () => {
			root.render(
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: { 'words.loading': 'Cargando' } },
					React.createElement(AsyncVideoPlayer, { playerOptions: { src: '/static-assets/video.mp4' } })
				)
			);
		});
		const loading = host.querySelector('.async-video-player--loading');
		assert.equal(loading?.textContent, 'Cargando');
		assert.equal(loading?.getAttribute('role'), 'status');
		resolveFetch({ status: 404 });
	});

	describe('when src changes', () => {
		// Each fetch is held until the test answers it, and records the signal it was given.
		function controlFetch() {
			const requests = new Map<
				string,
				{ answer(status: number): void; signal?: AbortSignal; bodyCancel: ReturnType<typeof mock.fn> }
			>();
			globalThis.fetch = ((url: string, init?: RequestInit) =>
				new Promise((resolve, reject) => {
					const bodyCancel = mock.fn(() => Promise.resolve());
					const request = {
						answer: (status: number) => resolve({ status, body: { cancel: bodyCancel } }),
						signal: init?.signal,
						bodyCancel
					};
					init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
					requests.set(url, request);
				})) as unknown as typeof fetch;
			return requests;
		}
		async function mountPlayer() {
			const host = document.createElement('div');
			document.body.append(host);
			const root = createRoot(host);
			mounted.push({ unmount: () => root.unmount(), host });
			const render = (src: string) =>
				act(async () => {
					root.render(
						React.createElement(
							IntlProvider,
							{ locale: 'en', messages: { 'words.loading': 'Cargando' } },
							React.createElement(AsyncVideoPlayer, { playerOptions: { src, controls: true } })
						)
					);
				});
			return { host, render, root };
		}
		const settle = () => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));

		it('goes back to loading, instead of keeping the previous result, until the new src is checked', async () => {
			const requests = controlFetch();
			const { host, render } = await mountPlayer();
			await render('/a.mp4');
			await act(async () => requests.get('/a.mp4').answer(404));
			assert.equal(
				requests.get('/a.mp4').bodyCancel.mock.callCount(),
				1,
				'the body is cancelled once the status is known'
			);
			assert.match(host.textContent, /Video is being processed/);

			await render('/b.mp4');
			assert.equal(host.querySelector('.async-video-player--loading')?.textContent, 'Cargando');
			assert.doesNotMatch(host.textContent, /Video is being processed/);

			await act(async () => requests.get('/b.mp4').answer(200));
			await settle();
			assert.equal(requests.get('/b.mp4').bodyCancel.mock.callCount(), 1);
			assert.ok(host.querySelector('section.async-video-player'));
			assert.equal((globals.__videoPlayerProps.at(-1) as { src: string }).src, '/b.mp4');
		});

		it('ignores the answer for a previous src that arrives late, and aborts that request', async () => {
			const requests = controlFetch();
			const { host, render } = await mountPlayer();
			await render('/slow.mp4');
			const slow = requests.get('/slow.mp4');
			await render('/fast.mp4');
			assert.equal(slow.signal.aborted, true, 'the request for the previous src is aborted');
			await act(async () => requests.get('/fast.mp4').answer(200));
			await settle();
			assert.ok(host.querySelector('section.async-video-player'));

			await act(async () => slow.answer(404));
			await settle();
			assert.ok(host.querySelector('section.async-video-player'), 'the late 404 does not replace the player');
			assert.doesNotMatch(host.textContent, /Video is being processed/);
		});

		it('ignores an answer that arrives after it was unmounted, and aborts the request', async () => {
			const requests = controlFetch();
			const { render, root } = await mountPlayer();
			await render('/gone.mp4');
			const request = requests.get('/gone.mp4');
			await act(async () => root.unmount());
			assert.equal(request.signal.aborted, true);
			await act(async () => request.answer(200));
		});
	});
});
