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
 * The loader takes the controller from the module's default export only.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import '../../../../test/registerTsLoader.mjs';

const { loadFormController, clearFormControllerCache } = await import('./loader.ts');

/** Source the fake request answers with. */
let source = '';

/** Minimal XMLHttpRequest for rxjs `ajax`: always answers 200 with `source`. */
class FakeXMLHttpRequest extends EventTarget {
	status = 200;
	readyState = 4;
	responseType = '';
	upload = new EventTarget();
	get response() {
		return source;
	}
	open() {}
	setRequestHeader() {}
	getAllResponseHeaders() {
		return '';
	}
	getResponseHeader() {
		return null;
	}
	abort() {}
	send() {
		queueMicrotask(() => this.dispatchEvent(new Event('load')));
	}
}

describe('loadFormController export resolution', () => {
	const originalXhr = globalThis.XMLHttpRequest;
	let errors: string[];
	let dir: string;

	beforeEach(() => {
		errors = [];
		globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
		mock.method(console, 'error', (message: unknown) => errors.push(String(message)));
		// Node can't import blob: URLs and the test loader stubs data: ones, so serve the source from a temp file.
		dir = mkdtempSync(join(tmpdir(), 'form-controller-'));
		const file = join(dir, 'form-controller.mjs');
		mock.method(URL, 'createObjectURL', () => {
			writeFileSync(file, source);
			return pathToFileURL(file).href;
		});
		mock.method(URL, 'revokeObjectURL', () => undefined);
	});

	afterEach(() => {
		mock.restoreAll();
		globalThis.XMLHttpRequest = originalXhr;
		clearFormControllerCache();
		rmSync(dir, { recursive: true, force: true });
	});

	it('loads the default export', async () => {
		source = 'export default { apiVersion: 1, marker: "default" };';
		const result = await loadFormController('editorial', '/page/default');
		assert.equal(result.status, 'loaded');
		assert.equal((result.controller as unknown as { marker: string }).marker, 'default');
		assert.deepEqual(errors, []);
	});

	it('refuses a module that only has a named formController export', async () => {
		source = 'export const formController = { apiVersion: 1 };';
		const result = await loadFormController('editorial', '/page/named');
		assert.deepEqual(result, { status: 'failed', controller: null });
		assert.equal(errors.length, 1);
		assert.match(errors[0], /"\/page\/named" loaded but its default export is not a FormController object/);
	});

	it('reports an unsupported apiVersion on the default export', async () => {
		source = 'export default { apiVersion: 2 };';
		const result = await loadFormController('editorial', '/page/version');
		assert.deepEqual(result, { status: 'failed', controller: null });
		assert.equal(errors.length, 1);
		assert.match(errors[0], /unsupported apiVersion \(got number "2"/);
	});
});
