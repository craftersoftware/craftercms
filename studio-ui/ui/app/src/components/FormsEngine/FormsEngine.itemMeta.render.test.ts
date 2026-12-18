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
 * The mode FormsEngine.tsx writes on each form's item meta (B16): `'create'` for a create form, `'edit'` for an
 * existing item, and a repeat item opened as its own form takes the mode of the form it belongs to. A probe control
 * reads it the way a plugin control does (`useFormItemInfo()`), so this also checks that `pathInSite` is the same
 * folder in the create and the edit form of a component.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

globalThis.ShadowRoot ??= window.ShadowRoot ?? class ShadowRoot {};
// jsdom has none of these, and the ready form measures its layout.
window.HTMLElement.prototype.scroll = () => {};
Object.assign(globalThis, {
	ResizeObserver: class ResizeObserver {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
});
Object.defineProperty(document, 'fonts', {
	value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() },
	configurable: true
});

// Answers the requests an edit-mode form makes: the item, its content, its descriptor, and the lock.
const itemPath = '/site/components/articles/2020/item.xml';
const person = { username: 'ada', firstName: 'Ada', lastName: 'Lovelace' };
const rawItem = {
	path: itemPath,
	label: 'Seeded item',
	contentTypeId: '/component/test',
	systemType: 'component',
	mimeType: 'application/xml',
	state: 'NEW',
	creator: person,
	modifier: person,
	dateCreated: '2026-01-01T00:00:00Z',
	dateModified: '2026-01-02T00:00:00Z'
};
class FakeXhr extends EventTarget {
	status = 200;
	statusText = 'OK';
	readyState = 4;
	responseType = '';
	response: unknown = null;
	responseText = '';
	url = '';
	upload = new EventTarget();
	open(_method: string, url: string) {
		this.url = url;
	}
	setRequestHeader() {}
	getAllResponseHeaders() {
		return 'content-type: application/json';
	}
	getResponseHeader() {
		return this.responseType === 'blob' ? 'text/xml' : 'application/json';
	}
	abort() {}
	send() {
		let body: unknown;
		if (this.url.includes('/get_content_by_commit_id')) {
			body = `<component><content-type>/component/test</content-type><objectId>1234</objectId><file-name>item.xml</file-name><internal-name>Seeded item</internal-name></component>`;
		} else if (this.url.includes('/descriptor')) {
			body = { response: { code: 0 }, xml: '<component></component>' };
		} else if (this.url.includes('/item_by_path')) {
			body = {
				response: { code: 0 },
				item: rawItem
			};
		} else {
			body = { response: { code: 0 }, packages: [] };
		}
		if (this.responseType === 'blob') {
			this.response = new Blob([body as string], { type: 'text/xml' });
		} else {
			this.response = this.responseType === 'json' ? body : JSON.stringify(body);
			this.responseText = JSON.stringify(body);
		}
		setTimeout(() => this.dispatchEvent(new Event('load')), 0);
	}
}
for (const name of ['DOMParser', 'XMLSerializer']) {
	globalThis[name] ??= window[name];
}
Object.assign(window, { XMLHttpRequest: FakeXhr });
Object.assign(globalThis, { XMLHttpRequest: FakeXhr });

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { default: FormsEngineDialog } = await import('./FormsEngineDialog.tsx');
const { prepareVirtualItemProps } = await import('../../utils/content.ts');
const { controlMap } = await import('./lib/controlMap.ts');
const { useFormItemInfo } = await import('./lib/formsEngineContext.ts');

// The probe control: what a plugin control would read, written into the form.
function ProbeControl() {
	const { mode, path, pathInSite } = useFormItemInfo();
	return React.createElement('output', { 'data-probe': '' }, `${mode} ${path ?? '-'} ${pathInSite}`);
}
(controlMap as Record<string, unknown>).probe = ProbeControl;

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const probeField = { id: 'probe_s', name: 'Probe', type: 'probe', validations: {}, helpText: '' };
const contentType = {
	id: '/component/test',
	name: 'Test',
	type: 'component',
	fields: {
		probe_s: probeField,
		rows_o: {
			id: 'rows_o',
			name: 'Rows',
			type: 'repeat',
			validations: {},
			helpText: '',
			fields: { probe_s: probeField }
		}
	},
	sections: [{ title: 'Main', description: '', fields: ['probe_s', 'rows_o'], expandByDefault: true }],
	dataSources: []
};

async function render(formProps: Record<string, unknown>, itemsByPath: Record<string, unknown> = {}) {
	const store = configureStore({
		reducer: {
			env: (state = {}) => state,
			sites: (state = { active: 'editorial', byId: { editorial: { id: 'editorial', name: 'Editorial' } } }) => state,
			user: (state = { username: 'ada', rolesBySite: {}, permissionsBySite: {} }) => state,
			contentTypes: (state = { byId: { [contentType.id]: contentType }, isFetching: false, error: null }) => state,
			content: (state = { itemsByPath, itemsBeingFetchedByPath: {} }) => state,
			uiConfig: (state = { controls: {}, references: {}, locale: { localeCode: 'en-US' } }) => state
		}
	});
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store } as never,
				React.createElement(
					RawIntlProvider,
					{ value: createTestIntl() },
					React.createElement(FormsEngineDialog, { open: true, onClose() {}, formProps } as never)
				)
			)
		);
	});
	// The requests answer on timers.
	await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
	mounted.push({ unmount: () => root.unmount(), host });
}

const probes = () => [...document.querySelectorAll('[data-probe]')].map((probe) => probe.textContent);

/** Opens a new repeat item in its own (stacked) form and returns what its probe reads. */
async function openRepeatItem() {
	const add = document.querySelector<HTMLElement>('[aria-label="Add items to Rows"]');
	assert.ok(add, 'the repeat control did not render');
	await act(async () => {
		add.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	});
	const drawer = document.querySelector('[data-area-id="stackedFormDrawer"]');
	assert.ok(drawer, 'the stacked form did not open');
	// jsdom runs no CSS transitions, so the drawer never reports that it finished opening.
	await act(async () => {
		document
			.querySelector('[data-area-id="stackedFormDrawerPaper"]')
			?.dispatchEvent(new window.Event('transitionend', { bubbles: true }));
	});
	await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
	return [...drawer.querySelectorAll('[data-probe]')].map((probe) => probe.textContent);
}

describe('FormsEngine item meta mode', () => {
	it("is 'create' in a create form, and in a repeat item opened from it", async () => {
		await render({ create: { path: '/site/components/articles/2020', contentTypeId: contentType.id } });
		assert.deepEqual(probes(), ['create - /articles/2020/']);
		assert.deepEqual(await openRepeatItem(), ['create - /articles/2020/']);
	});

	it("is 'edit' for an existing item, and in a repeat item opened from it, with the create form's folder", async () => {
		await render({ update: { path: itemPath } }, { [itemPath]: prepareVirtualItemProps(rawItem as never) });
		assert.deepEqual(probes(), [`edit ${itemPath} /articles/2020/`]);
		assert.deepEqual(await openRepeatItem(), [`edit ${itemPath} /articles/2020/`]);
	});
});
