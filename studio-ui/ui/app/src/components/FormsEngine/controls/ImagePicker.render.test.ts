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
 * Covers the loading, error and empty states, the default value, the preview and metadata, Delete,
 * Download and Read Only, and selecting an image that meets or fails the restrictions.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

// MUI's Menu/Modal focus trap checks `instanceof ShadowRoot`, which the shared DOM setup does not expose.
Object.defineProperty(globalThis, 'ShadowRoot', { value: window.ShadowRoot, configurable: true, writable: true });

const { React, act, FormHost, baseItems, createEntry, fieldFor, mountTree, unmountAll } =
	await import('../lib/formItemTestHarness.ts');
const { configureStore } = await import('@reduxjs/toolkit');
const { ImagePicker } = await import('./ImagePicker.tsx');

let imageBehavior: (src: string) => { width: number; height: number; fail?: boolean } = () => ({
	width: 800,
	height: 600
});

class FakeImage {
	naturalWidth = 0;
	naturalHeight = 0;
	width = 0;
	height = 0;
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onabort: (() => void) | null = null;
	private _src = '';

	get src() {
		return this._src;
	}

	set src(value: string) {
		this._src = value;
		const behavior = imageBehavior(value);
		this.naturalWidth = this.width = behavior.width;
		this.naturalHeight = this.height = behavior.height;
		queueMicrotask(() => (behavior.fail ? this.onerror?.() : this.onload?.()));
	}
}

let fetchBehavior: (url: string) => { contentType?: string; sizeBytes?: number; fail?: boolean } = () => ({
	contentType: 'image/png',
	sizeBytes: 20480
});

const originalImage = globalThis.Image;
const originalWindowImage = window.Image;
const originalFetch = globalThis.fetch;

beforeEach(() => {
	imageBehavior = () => ({ width: 800, height: 600 });
	fetchBehavior = () => ({ contentType: 'image/png', sizeBytes: 20480 });
	(globalThis as unknown as { Image: typeof FakeImage }).Image = FakeImage;
	(window as unknown as { Image: typeof FakeImage }).Image = FakeImage;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const cfg = fetchBehavior(String(input));
		if (cfg.fail) throw new Error('Network error');
		return {
			headers: {
				get: (name: string) => (name.toLowerCase() === 'content-type' ? (cfg.contentType ?? null) : null)
			},
			blob: async () => ({ size: cfg.sizeBytes ?? 0 })
		} as unknown as Response;
	}) as typeof fetch;
});

afterEach(() => {
	unmountAll();
	globalThis.Image = originalImage;
	window.Image = originalWindowImage;
	globalThis.fetch = originalFetch;
});

function createRecordingStore(guestBase = 'http://localhost:8080') {
	const dispatched: Array<{ type: string; payload?: unknown }> = [];
	const store = configureStore({
		reducer: {
			sites: (state = { active: 'editorial' }) => state,
			uiConfig: (state = { locale: { localeCode: 'en-US' } }) => state,
			env: (state = { authoringBase: '/studio', guestBase }) => state,
			user: (state = { username: 'ann' }) => state,
			content: (state = { itemsByPath: baseItems(), itemsBeingFetchedByPath: {} }) => state,
			contentTypes: (state = { byId: {}, isFetching: false }) => state
		},
		middleware: (getDefault) =>
			getDefault({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action: unknown) => {
				dispatched.push(action as { type: string; payload?: unknown });
				return next(action);
			})
	});
	return { store, dispatched };
}

function makeDataSources(
	actions: Array<{ id: string; label: string; run: () => Promise<unknown> }>,
	status: 'ready' | 'loading' | 'error' = 'ready'
) {
	return {
		status,
		context: { siteId: 'editorial', path: '/site/website/about/index.xml' },
		actions: actions.map((a) => ({
			...a,
			dataSourceId: 'images',
			dataSourceTitle: 'Images'
		}))
	};
}

async function flushMicrotasks() {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

async function mountPicker(
	options: {
		value?: string | null;
		readonly?: boolean;
		field?: Record<string, unknown>;
		dataSources?: unknown;
		guestBase?: string;
	} = {}
) {
	const { store, dispatched } = createRecordingStore(options.guestBase);
	const entry = createEntry(['heroImage_s']);
	const calls: Array<string | null> = [];
	const host = await mountTree(
		store as never,
		React.createElement(
			FormHost,
			{ entry },
			React.createElement(ImagePicker as never, {
				field: { ...fieldFor('heroImage_s', 'image-picker'), ...options.field },
				value: options.value ?? null,
				setValue: (next: string | null) => calls.push(next),
				autoFocus: false,
				readonly: options.readonly ?? false,
				labelId: 'hero-label',
				dataSources: options.dataSources
			})
		)
	);
	await flushMicrotasks();
	return { host, calls, dispatched };
}

async function clickMenuItem(host: HTMLElement, label: string) {
	const menuItem = Array.from(host.querySelectorAll('[role="menuitem"]')).find((el) =>
		el.textContent?.includes(label)
	) as HTMLElement | undefined;
	assert.ok(menuItem, `Expected menu item "${label}"`);
	await act(async () => {
		menuItem.click();
	});
	await flushMicrotasks();
}

describe('ImagePicker', () => {
	it('renders loading, error, and empty states when no image is selected', async () => {
		const { host: loadingHost } = await mountPicker({ dataSources: { status: 'loading', actions: [] } });
		assert.ok(loadingHost.querySelector('.MuiSkeleton-root'), 'Expected loading skeleton');
		unmountAll();

		const { host: errorHost } = await mountPicker({ dataSources: { status: 'error', actions: [] } });
		assert.match(errorHost.textContent ?? '', /Error loading image sources/);
		unmountAll();

		const { host: emptyHost } = await mountPicker({ dataSources: { status: 'ready', actions: [] } });
		assert.match(emptyHost.textContent ?? '', /No options are available for this control/);
	});

	it('applies field.defaultValue when value is unset', async () => {
		const { host, calls } = await mountPicker({
			field: { defaultValue: '/static-assets/images/default.png' }
		});
		assert.deepEqual(calls, ['/static-assets/images/default.png']);
		assert.match(host.textContent ?? '', /\/static-assets\/images\/default\.png/);
	});

	it('displays image preview, metadata, dimensions, and restrictions when a value is set', async () => {
		imageBehavior = () => ({ width: 1200, height: 630 });
		fetchBehavior = () => ({ contentType: 'image/webp', sizeBytes: 40960 });

		const { host } = await mountPicker({
			value: '/static-assets/images/hero.webp',
			field: {
				validations: {
					minWidth: { id: 'minWidth', value: 800, level: 'required' },
					maxHeight: { id: 'maxHeight', value: 1000, level: 'required' }
				}
			}
		});

		const img = host.querySelector('img');
		assert.ok(img, 'Expected preview img element');
		assert.equal(img.getAttribute('src'), 'http://localhost:8080/static-assets/images/hero.webp');
		assert.match(host.textContent ?? '', /\/static-assets\/images\/hero\.webp/);
		assert.match(host.textContent ?? '', /image\/webp/);
		assert.match(host.textContent ?? '', /40 Kb/);
		assert.match(host.textContent ?? '', /1200 x 630/);
		assert.match(host.textContent ?? '', /Image Requirements:/);
	});

	it('renders error messages when image metadata or dimensions fail to load', async () => {
		imageBehavior = () => ({ width: 0, height: 0, fail: true });
		fetchBehavior = () => ({ fail: true });

		const { host } = await mountPicker({ value: '/static-assets/images/broken.png' });
		assert.match(host.textContent ?? '', /Error loading image metadata/);
		assert.match(host.textContent ?? '', /Error loading image dimensions/);
	});

	it('supports Delete, Download, and readonly disabled states', async () => {
		const dataSources = makeDataSources([
			{
				id: 'browse',
				label: 'Browse Images',
				run: async () => ({ kind: 'asset', relativeUrl: '/static-assets/images/next.png' })
			}
		]);
		const { host, calls } = await mountPicker({ value: '/static-assets/images/banner.png', dataSources });

		const deleteBtn = host.querySelector('button[aria-label="Delete"]') as HTMLButtonElement | null;
		const downloadBtn = host.querySelector('button[aria-label="Download"]') as HTMLButtonElement | null;
		const replaceBtn = host.querySelector('button[aria-label="Replace"]') as HTMLButtonElement | null;
		assert.ok(deleteBtn && !deleteBtn.disabled);
		assert.ok(downloadBtn && !downloadBtn.disabled);
		assert.ok(replaceBtn && !replaceBtn.disabled);

		let downloaded: { href: string; download: string } | null = null;
		const origClick = window.HTMLAnchorElement.prototype.click;
		window.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
			downloaded = { href: this.href, download: this.download };
		};
		try {
			await act(async () => {
				downloadBtn.click();
			});
		} finally {
			window.HTMLAnchorElement.prototype.click = origClick;
		}
		assert.deepEqual(downloaded, {
			href: 'http://localhost:8080/static-assets/images/banner.png',
			download: 'banner.png'
		});

		await act(async () => {
			deleteBtn.click();
		});
		assert.deepEqual(calls, [null]);
		unmountAll();

		const { host: readonlyHost } = await mountPicker({
			value: '/static-assets/images/banner.png',
			readonly: true,
			dataSources
		});
		assert.equal(
			(readonlyHost.querySelector('button[aria-label="Delete"]') as HTMLButtonElement | null)?.disabled,
			true
		);
		assert.equal(
			(readonlyHost.querySelector('button[aria-label="Replace"]') as HTMLButtonElement | null)?.disabled,
			true
		);
	});

	it('applies a selected image when it meets restrictions', async () => {
		imageBehavior = () => ({ width: 500, height: 500 });
		const { host, calls } = await mountPicker({
			field: { validations: { minWidth: { id: 'minWidth', value: 400, level: 'required' } } },
			dataSources: makeDataSources([
				{
					id: 'browse',
					label: 'Browse Images',
					run: async () => ({
						kind: 'asset',
						relativeUrl: '/static-assets/images/valid.png',
						mimeType: 'image/png'
					})
				}
			])
		});

		await clickMenuItem(host, 'Browse Images');
		assert.deepEqual(calls, ['/static-assets/images/valid.png']);
	});

	it('rejects an external image that fails restrictions and shows a dismissible alert', async () => {
		imageBehavior = () => ({ width: 100, height: 100 });
		const { host, calls } = await mountPicker({
			field: { validations: { minWidth: { id: 'minWidth', value: 800, level: 'required' } } },
			dataSources: makeDataSources([
				{
					id: 'external',
					label: 'External Image',
					run: async () => ({
						kind: 'asset',
						relativeUrl: 'https://cdn.example.com/small.png',
						mimeType: 'image/png'
					})
				}
			])
		});

		await clickMenuItem(host, 'External Image');
		assert.deepEqual(calls, []);
		assert.match(host.textContent ?? '', /The image at https:\/\/cdn\.example\.com\/small\.png was not applied\./);
		assert.match(host.textContent ?? '', /External images can't be cropped\./);

		const closeBtn = host.querySelector('.MuiAlert-action button') as HTMLButtonElement | null;
		assert.ok(closeBtn, 'Expected alert close button');
		await act(async () => {
			closeBtn.click();
		});
		assert.doesNotMatch(host.textContent ?? '', /was not applied/);
	});

	it('opens the crop dialog for a local image that fails restrictions and applies the cropped path', async () => {
		imageBehavior = () => ({ width: 100, height: 100 });
		const { host, calls, dispatched } = await mountPicker({
			field: { validations: { minWidth: { id: 'minWidth', value: 800, level: 'required' } } },
			dataSources: makeDataSources([
				{
					id: 'browse',
					label: 'Browse Local',
					run: async () => ({
						kind: 'asset',
						relativeUrl: '/static-assets/images/too-small.png',
						mimeType: 'image/png'
					})
				}
			])
		});

		await clickMenuItem(host, 'Browse Local');
		assert.deepEqual(calls, []);
		const pushDialogAction = dispatched.find((a) => a.type === 'PUSH_DIALOG') as
			{ type: string; payload?: { props?: { onCrop?: (blob: Blob, newPath: string) => void } } } | undefined;
		assert.ok(pushDialogAction, 'Expected PUSH_DIALOG action for image crop dialog');

		pushDialogAction.payload?.props?.onCrop?.({} as Blob, '/static-assets/images/cropped.png');
		assert.deepEqual(calls, ['/static-assets/images/cropped.png']);
	});
});
