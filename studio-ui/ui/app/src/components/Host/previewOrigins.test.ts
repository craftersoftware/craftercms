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
 * The guest bus acts on messages as if the preview's guest sent them (it opens forms, changes the previewed item), so
 * `Host` only passes on Studio messages that the preview iframe's window posts from the origins the preview loads from
 * (#9655; decision D-44). Covers the production setup (Studio proxies the preview: one origin), a development setup
 * where the preview runs on another origin than Studio, relative and malformed bases, and the senders that must be
 * ignored: other origins, a sandboxed frame (origin `"null"`), messages without Studio's `meta.craftercms`, and
 * same-origin windows other than the preview iframe's (a popup, a nested frame), including a `null` source when there
 * is no iframe.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isPreviewMessage, previewOriginsOf } from './previewOrigins.ts';

const studio = 'https://studio.example.com/studio/preview#/?page=/';
// Stand-ins for windows: `isPreviewMessage` only compares `event.source` with the preview iframe's window by identity.
const previewWindow = {} as Window;
const otherWindow = {} as Window;
const message = (
	origin: string,
	data: unknown = { type: 'GUEST_CHECK_IN', meta: { craftercms: true } },
	source: Window | null = previewWindow
) => ({ origin, data, source });

describe('previewOriginsOf', () => {
	it('is Studio’s origin with the production bases (the preview is proxied by Studio)', () => {
		const origins = previewOriginsOf(
			['https://studio.example.com', 'https://studio.example.com/studio/preview-landing'],
			studio
		);
		assert.deepEqual([...origins], ['https://studio.example.com']);
	});

	it('has the configured preview origin when it differs from Studio’s (development)', () => {
		const origins = previewOriginsOf(['http://localhost:8080', 'http://localhost:3000/studio/preview-landing'], studio);
		assert.deepEqual([...origins].sort(), ['http://localhost:3000', 'http://localhost:8080']);
	});

	it('resolves a relative base against the page and leaves out one that is not a URL', () => {
		assert.deepEqual(
			[...previewOriginsOf(['/studio/preview-landing', 'http://'], studio)],
			['https://studio.example.com']
		);
	});
});

describe('isPreviewMessage', () => {
	const origins = previewOriginsOf(['http://localhost:8080', 'https://studio.example.com/landing'], studio);

	it('accepts Studio messages from each preview origin', () => {
		assert.equal(isPreviewMessage(message('http://localhost:8080'), origins, previewWindow), true);
		assert.equal(isPreviewMessage(message('https://studio.example.com'), origins, previewWindow), true);
	});

	it('ignores Studio messages from any other origin, including a sandboxed frame', () => {
		for (const origin of ['https://evil.example', 'http://localhost:8081', 'https://studio.example.com:8443', 'null']) {
			assert.equal(isPreviewMessage(message(origin), origins, previewWindow), false, origin);
		}
	});

	it('ignores messages without meta.craftercms, also from the preview', () => {
		for (const data of [{ type: 'GUEST_CHECK_IN' }, null, 'GUEST_CHECK_IN', { meta: { craftercms: false } }]) {
			assert.equal(
				isPreviewMessage(message('http://localhost:8080', data), origins, previewWindow),
				false,
				JSON.stringify(data)
			);
		}
	});

	it('ignores a same-origin message from any window but the preview iframe’s (D-44)', () => {
		const prod = previewOriginsOf(['https://studio.example.com'], studio);
		const fromPopup = message('https://studio.example.com', undefined, otherWindow);
		assert.equal(isPreviewMessage(fromPopup, prod, previewWindow), false);
		assert.equal(isPreviewMessage(message('https://studio.example.com'), prod, previewWindow), true);
	});

	it('accepts nothing when there is no preview iframe, not even a message with a null source', () => {
		const prod = previewOriginsOf(['https://studio.example.com'], studio);
		for (const frame of [null, undefined]) {
			assert.equal(isPreviewMessage(message('https://studio.example.com', undefined, null), prod, frame), false);
			assert.equal(isPreviewMessage(message('https://studio.example.com'), prod, frame), false);
		}
	});
});
