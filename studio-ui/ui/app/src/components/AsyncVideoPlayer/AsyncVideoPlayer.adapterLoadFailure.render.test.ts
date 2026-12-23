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
 * VideoPlayer loads the adapter for streaming sources (@videojs/react/media/hlsjs-video for .m3u8) in a chunk of its own,
 * through lazyWithRetry. If that chunk fails to load, the failure must reach the LoadFailureBoundary in AsyncVideoPlayer
 * (the role="alert" message), and Retry must request the chunk again (a plain lazy() would keep the rejection forever)
 * and mount the player. Unlike AsyncVideoPlayer.loadFailure.render.test.ts, the real VideoPlayer is used here: only the
 * @videojs/react modules are replaced with stubs, and the hlsjs-video one fails when evaluated the first time it is
 * imported, which is how a failed chunk request surfaces.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, it, mock } from 'node:test';

const globals = globalThis as unknown as {
	__React: typeof import('react');
	__hlsAdapterProps: Array<Record<string, unknown>>;
};
globals.__hlsAdapterProps = [];

// Every import() of the adapter is resolved to a module of its own: the first `failFirst` of them fail when evaluated and
// later ones work. (An evaluated module stays cached, so a retry could not succeed if it were handed the same module.)
const adapter = { failFirst: 1, requests: 0 };
const dataPrefix = 'data:text/javascript,';
const dataUrl = (source: string) => `${dataPrefix}${encodeURIComponent(source)}`;
const failingAdapterSource = (n: number) => `// adapter ${n}
throw new Error('Loading chunk failed');`;
const workingAdapterSource = (n: number) => `// adapter ${n}
export function HlsJsVideo(props) {
	globalThis.__hlsAdapterProps.push(props);
	return globalThis.__React.createElement('video', { 'data-adapter': 'hlsjs', src: props.src });
}`;
const videoModuleSource = `const h = (cls) => (props) => globalThis.__React.createElement('div', { className: cls }, props.children);
export const VideoPlayer = h('stub-player');
export const VideoSkin = h('stub-skin');
export const Video = () => globalThis.__React.createElement('video', { 'data-adapter': 'native' });`;
const videoModuleUrl = dataUrl(videoModuleSource);

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.endsWith('.scss') || specifier.endsWith('.css')) return { url: dataPrefix, shortCircuit: true };
		if (context.parentURL?.endsWith('/VideoPlayer.tsx')) {
			if (specifier === '@videojs/react/video') {
				return { url: videoModuleUrl, format: 'module', shortCircuit: true };
			}
			if (specifier === '@videojs/react/media/hlsjs-video') {
				const n = ++adapter.requests;
				const source = n <= adapter.failFirst ? failingAdapterSource(n) : workingAdapterSource(n);
				return { url: dataUrl(source), format: 'module', shortCircuit: true };
			}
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
globals.__React = React;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { IntlProvider } = await import('react-intl');
const { default: AsyncVideoPlayer } = await import('./AsyncVideoPlayer.tsx');

const realFetch = globalThis.fetch;
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	mock.restoreAll();
	globalThis.fetch = realFetch;
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const settle = () => act(async () => void (await new Promise<void>((resolve) => setTimeout(resolve, 0))));

describe('AsyncVideoPlayer when the adapter chunk of an .m3u8 source fails to load', () => {
	it('shows the message, and Retry requests the adapter chunk again and mounts the player', async () => {
		mock.method(console, 'error', () => {});
		globalThis.fetch = (async () => ({ status: 200 })) as unknown as typeof fetch;
		const host = document.createElement('div');
		document.body.append(host);
		const root = createRoot(host);
		mounted.push({ unmount: () => root.unmount(), host });
		await act(async () => {
			root.render(
				React.createElement(
					IntlProvider,
					{ locale: 'en', messages: {} },
					React.createElement('aside', null, 'sibling'),
					React.createElement(AsyncVideoPlayer, {
						playerOptions: { src: '/static-assets/stream/video.m3u8', controls: true }
					})
				)
			);
		});
		await settle();

		const alert = host.querySelector('[role="alert"]');
		assert.ok(alert, 'the failed adapter chunk shows the message');
		assert.match(alert.textContent, /video player could not be loaded/);
		assert.equal(adapter.requests, 1);
		assert.equal(host.querySelector('video'), null);
		assert.equal(host.querySelector('.async-video-player--loading'), null);
		assert.equal(host.querySelector('aside')?.textContent, 'sibling');

		await settle();
		assert.equal(adapter.requests, 1, 'no new request until the user retries');

		await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button').click());
		await settle();

		assert.equal(adapter.requests, 2, 'Retry requests the adapter chunk again');
		assert.equal(host.querySelector('[role="alert"]'), null);
		const video = host.querySelector('.stub-player .stub-skin video[data-adapter="hlsjs"]');
		assert.ok(video, 'the player is mounted with the HLS adapter');
		assert.equal(video.getAttribute('src'), '/static-assets/stream/video.m3u8');
		assert.deepEqual(globals.__hlsAdapterProps.at(-1)?.source, {
			src: '/static-assets/stream/video.m3u8',
			type: 'application/x-mpegURL'
		});
		assert.equal(host.querySelector('aside')?.textContent, 'sibling');
	});
});
