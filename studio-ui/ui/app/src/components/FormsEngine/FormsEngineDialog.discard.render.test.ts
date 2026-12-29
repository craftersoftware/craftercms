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
 * Discarding a repeat item form that was opened on selected fields puts the opened item back into the parent.
 * That restore is not an author edit, so the parent repeat must not offer an Undo that brings the discarded edit back.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

globalThis.ShadowRoot ??= window.ShadowRoot ?? class ShadowRoot {};
// jsdom has none of these, and the ready form measures its layout.
window.HTMLElement.prototype.scroll = () => {};
// The scroll reveal after the pop escapes the repeat's id.
globalThis.CSS ??= { escape: (value: string) => value } as never;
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
const itemPath = '/site/components/test/item.xml';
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
			body = `<component><content-type>/component/test</content-type><objectId>1234</objectId><file-name>item.xml</file-name><internal-name>Seeded item</internal-name><rows_o><item><flag_b>false</flag_b></item></rows_o></component>`;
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

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const contentType = {
	id: '/component/test',
	name: 'Test',
	type: 'component',
	fields: {
		rows_o: {
			id: 'rows_o',
			name: 'Rows',
			type: 'repeat',
			validations: {},
			helpText: '',
			fields: { flag_b: { id: 'flag_b', name: 'Flag', type: 'checkbox', validations: {} } }
		}
	},
	sections: [{ title: 'Main', description: '', fields: ['rows_o'], expandByDefault: true }],
	dataSources: []
};

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const click = (element: Element) =>
	act(async () => {
		element.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	});

async function render() {
	const actions: Array<{ type: string; payload?: { props?: { onOk?: () => void } } }> = [];
	const store = configureStore({
		reducer: {
			env: (state = {}) => state,
			sites: (state = { active: 'editorial', byId: { editorial: { id: 'editorial', name: 'Editorial' } } }) => state,
			user: (state = { username: 'ada', rolesBySite: {}, permissionsBySite: {} }) => state,
			contentTypes: (state = { byId: { [contentType.id]: contentType }, isFetching: false, error: null }) => state,
			content: (
				state = { itemsByPath: { [itemPath]: prepareVirtualItemProps(rawItem as never) }, itemsBeingFetchedByPath: {} }
			) => state,
			uiConfig: (state = { controls: {}, references: {}, locale: { localeCode: 'en-US' } }) => state
		},
		middleware: (getDefault) =>
			getDefault({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action) => {
				actions.push(action as never);
				return next(action);
			})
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
					React.createElement(FormsEngineDialog, {
						open: true,
						onClose() {},
						formProps: { update: { path: itemPath }, fieldIds: ['rows_o.flag_b'], repeatIndex: 0 }
					} as never)
				)
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return actions;
}

function buttonByText(text: string) {
	return [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === text);
}

async function finishDrawerTransition() {
	await act(async () => {
		document
			.querySelector('[data-area-id="stackedFormDrawerPaper"]')
			?.dispatchEvent(new window.Event('transitionend', { bubbles: true }));
	});
	await wait(100);
}

async function rowsMenuItems() {
	const button = document.querySelector('[aria-label="Options for Rows"]');
	assert.ok(button, 'the parent repeat has no options button');
	await click(button);
	const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim());
	await act(async () => {
		document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	});
	return items;
}

describe('FormsEngineDialog selected-fields discard', () => {
	it('does not leave the parent repeat offering an Undo of the discarded edit', async () => {
		const actions = await render();
		await wait(300);
		await finishDrawerTransition();
		const drawer = document.querySelector('[data-area-id="stackedFormDrawer"]');
		assert.ok(drawer, 'the item form did not open');
		const toggle = drawer.querySelector<HTMLInputElement>('input[type="checkbox"]');
		assert.ok(toggle, 'the item form has no checkbox');
		await click(toggle);
		assert.equal(toggle.checked, true);
		const openFull = buttonByText('Open full form');
		assert.ok(openFull, 'no Open full form button');
		await click(openFull);
		await wait(100);
		const close = drawer.querySelector('[aria-label="Close"]');
		assert.ok(close, 'the item form has no Close button');
		await click(close);
		const confirm = actions.findLast((action) => typeof action.payload?.props?.onOk === 'function');
		assert.ok(confirm, 'closing with changes did not ask to discard them');
		await act(async () => confirm.payload.props.onOk());
		await wait(100);
		const items = await rowsMenuItems();
		assert.ok(items.includes('Reorder Items'), `the menu did not open: ${JSON.stringify(items)}`);
		assert.ok(!items.includes('Undo last change'), `the parent repeat offers ${JSON.stringify(items)}`);
	});
});
