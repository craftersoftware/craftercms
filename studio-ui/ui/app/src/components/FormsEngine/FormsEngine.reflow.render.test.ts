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
 * At 320 CSS px the edit form body used to keep 8.3/12 of the row, which squeezed Save, Close and
 * "Release lock when closing" into a few pixels. jsdom does not apply media queries or layout, so this
 * reads the Grid CSS: below sm the actions column is full width under the form; from sm up the desktop
 * sizes stay. The lock switch and Save/Close stay in that column and can take focus, in both themes.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

globalThis.ShadowRoot ??= window.ShadowRoot ?? class ShadowRoot {};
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
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { default: FormsEngineDialog } = await import('./FormsEngineDialog.tsx');
const { prepareVirtualItemProps } = await import('../../utils/content.ts');

const contentType = {
	id: '/component/test',
	name: 'Test',
	type: 'component',
	fields: {
		title_s: { id: 'title_s', name: 'Title', type: 'input', validations: {}, helpText: '' }
	},
	sections: [{ title: 'Main', description: '', fields: ['title_s'], expandByDefault: true }],
	dataSources: []
};

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function cssText(classNames: string[]): string {
	const names = classNames.filter(Boolean).map((name) => `.${name}`);
	return Array.from(document.styleSheets)
		.flatMap((sheet) => {
			try {
				return Array.from(sheet.cssRules);
			} catch {
				return [];
			}
		})
		.map((rule) => rule.cssText.replace(/\s+/g, ''))
		.filter((text) => names.some((name) => text.includes(name)))
		.join('\n');
}

async function renderEditForm(mode: 'light' | 'dark') {
	const store = configureStore({
		reducer: {
			env: (state = {}) => state,
			sites: (state = { active: 'editorial', byId: { editorial: { id: 'editorial', name: 'Editorial' } } }) => state,
			user: (state = { username: 'ada', rolesBySite: {}, permissionsBySite: {} }) => state,
			contentTypes: (state = { byId: { [contentType.id]: contentType }, isFetching: false, error: null }) => state,
			content: (
				state = {
					itemsByPath: { [itemPath]: prepareVirtualItemProps(rawItem as never) },
					itemsBeingFetchedByPath: {}
				}
			) => state,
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
					ThemeProvider,
					{ theme: createTheme({ palette: { mode } }) },
					React.createElement(
						RawIntlProvider,
						{ value: createTestIntl() },
						React.createElement(FormsEngineDialog, {
							open: true,
							onClose() {},
							formProps: { update: { path: itemPath } }
						} as never)
					)
				)
			)
		);
	});
	await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

function formColumns() {
	const formBody = document.querySelector<HTMLElement>('[data-area-id="formBody"]');
	const formActions = document.querySelector<HTMLElement>('[data-area-id="formActions"]');
	assert.ok(formBody, 'the form body column did not render');
	assert.ok(formActions, 'the form actions column did not render');
	assert.equal(formBody.nextElementSibling, formActions, 'actions should follow the form body');
	return { formBody, formActions };
}

function closeButton(formActions: HTMLElement) {
	return [...formActions.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Close');
}

function saveButton(formActions: HTMLElement) {
	return formActions.querySelector<HTMLButtonElement>('[aria-label="split button"] button');
}

describe('FormsEngine edit form reflow', () => {
	for (const mode of ['light', 'dark'] as const) {
		it(`stacks Save, Close and the lock switch under the form below sm (${mode})`, async () => {
			await renderEditForm(mode);
			const { formBody, formActions } = formColumns();
			const bodyCss = cssText([...formBody.classList]);
			const actionsCss = cssText([...formActions.classList]);

			// Narrow: body grows beside the collapsed ToC; actions take the next full-width row.
			assert.match(bodyCss, /flex-grow:1/);
			assert.match(bodyCss, /flex-basis:0/);
			assert.doesNotMatch(bodyCss.split('@media')[0] ?? '', /8\.3/);
			assert.match(actionsCss, /width:calc\(100%\*12\//);
			assert.doesNotMatch(actionsCss.split('@media')[0] ?? '', /flex-grow:1/);

			// Desktop (sm and up): body keeps 8.3/12 and the actions column grows beside it.
			assert.match(bodyCss, /@media\(min-width:600px\)/);
			assert.match(bodyCss, /100%\*8\.3/);
			assert.match(actionsCss, /@media\(min-width:600px\)/);
			assert.match(actionsCss.split('@media')[1] ?? '', /flex-grow:1/);

			assert.match(formActions.textContent ?? '', /Release lock when closing/);
			const lockSwitch = formActions.querySelector<HTMLInputElement>('input[type="checkbox"]');
			const save = saveButton(formActions);
			const close = closeButton(formActions);
			assert.ok(lockSwitch, 'the lock switch is missing from the actions column');
			assert.ok(save, 'Save is missing from the actions column');
			assert.ok(close, 'Close is missing from the actions column');
			assert.equal(lockSwitch.disabled, false);
			assert.equal(close.disabled, false);
			assert.equal(save.hidden, false);
			assert.equal(close.hidden, false);

			const comment = formActions.querySelector<HTMLTextAreaElement>('textarea');
			assert.ok(comment, 'the version comment field is missing');
			const setTextareaValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
			assert.ok(setTextareaValue, 'textarea value setter is missing');
			await act(async () => {
				comment.focus();
				setTextareaValue.call(comment, 'Updated for reflow');
				comment.dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			assert.equal(save.disabled, false, 'Save should enable once the version comment is filled');

			await act(async () => {
				lockSwitch.focus();
			});
			assert.equal(document.activeElement, lockSwitch);

			await act(async () => {
				save.focus();
			});
			assert.equal(document.activeElement, save);
			await act(async () => {
				close.focus();
			});
			assert.equal(document.activeElement, close);
		});
	}
});
