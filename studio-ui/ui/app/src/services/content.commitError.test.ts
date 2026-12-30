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

import '../../test/stringListDomSetup.mjs';
import '../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const { lastValueFrom } = await import('rxjs');
const { AjaxError } = await import('rxjs/ajax');
const { fetchContentByCommitId } = await import('./content.ts');
const { extractErrorPayload } = await import('../utils/ajax.ts');

let status = 500;
let response: unknown = null;
let contentType = 'application/json';
let responseTypes: string[] = [];

class FakeXhr extends EventTarget {
	status = 200;
	statusText = '';
	readyState = 4;
	responseType = '';
	response: unknown = null;
	responseText = '';
	upload = new EventTarget();
	open() {}
	setRequestHeader() {}
	getAllResponseHeaders() {
		return '';
	}
	getResponseHeader(name: string) {
		return name.toLowerCase() === 'content-type' ? contentType : null;
	}
	abort() {}
	send() {
		responseTypes.push(this.responseType);
		this.status = status;
		this.response = response;
		this.dispatchEvent(new Event('load'));
	}
}

const previousXhr = globalThis.XMLHttpRequest;
before(() => {
	globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
});
after(() => {
	globalThis.XMLHttpRequest = previousXhr;
});

const fetch = () => lastValueFrom(fetchContentByCommitId('editorial', '/site/website/index.xml', 'abc'));

describe('fetchContentByCommitId', () => {
	for (const { name, body, expected } of [
		{
			name: 'JSON',
			body: new Blob([
				JSON.stringify({ response: { code: 1003, message: 'Preview failed.', remedialAction: 'Try again.' } })
			]),
			expected: { code: 1003, message: 'Preview failed.', remedialAction: 'Try again.' }
		},
		{
			name: 'text',
			body: new Blob(['Preview failed.']),
			expected: { code: 500, message: 'Preview failed.' }
		},
		{
			name: 'empty',
			body: new Blob([]),
			expected: { code: 500, message: 'An unknown error has occurred.' }
		},
		{
			name: 'ArrayBuffer',
			body: new TextEncoder().encode(JSON.stringify({ message: 'ArrayBuffer failure.' })).buffer,
			expected: { message: 'ArrayBuffer failure.' }
		}
	]) {
		it('decodes a failed response (' + name + ')', async () => {
			status = 500;
			response = body;
			contentType = 'application/json';
			responseTypes = [];
			await assert.rejects(fetch(), (error: InstanceType<typeof AjaxError> & { status: number }) => {
				assert.ok(error instanceof AjaxError);
				assert.equal(error.name, 'AjaxError');
				assert.equal(error.status, 500);
				assert.deepEqual(error.response, { response: expected });
				assert.deepEqual(extractErrorPayload(error), expected);
				return true;
			});
			assert.deepEqual(responseTypes, ['blob']);
		});
	}

	it('preserves errors that do not have a binary response', async () => {
		status = 500;
		response = { response: { code: 1003, message: 'Preview failed.' } };
		await assert.rejects(fetch(), (error: InstanceType<typeof AjaxError>) => {
			assert.equal(error.response, response);
			return true;
		});
	});

	it('returns successful text content', async () => {
		status = 200;
		response = new Blob(['<page/>'], { type: 'application/xml' });
		contentType = 'application/xml';
		assert.equal(await fetch(), '<page/>');
	});
});
