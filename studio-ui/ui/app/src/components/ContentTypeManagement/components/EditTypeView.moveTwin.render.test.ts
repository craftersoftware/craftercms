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
 * The move dialog filters destinations with the pre-commit field id. Renaming a nested field to a
 * parser-renamed name and moving it before that edit is committed still lists a root that holds the
 * twin; the move handler recomputes the committed id and rejects that pair.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

// Help is an RTE. Checking whether it is empty reads DOMParser, which node --test does not provide.
globalThis.DOMParser = window.DOMParser;

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { EditTypeView } = await import('./EditTypeView.tsx');
const { controlMap } = await import('../controlMap.ts');
const { createEmptyTypeStructure } = await import('../utils.ts');

const site = 'test-site';

class PendingXhr {
	upload = { addEventListener() {} };
	addEventListener() {}
	open() {}
	setRequestHeader() {}
	send() {}
	abort() {}
}

class NoopResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

const globals = globalThis as unknown as Record<string, unknown>;
const stubbedGlobals = {
	XMLHttpRequest: PendingXhr,
	ResizeObserver: NoopResizeObserver,
	ShadowRoot: window.ShadowRoot
};
const realGlobals = Object.fromEntries(Object.keys(stubbedGlobals).map((name) => [name, globals[name]]));
const realControls = { ...controlMap };
const realScroll = window.HTMLElement.prototype.scroll;

let unmount: () => Promise<void>;
const dispatched: Array<{ type?: string; payload?: { props?: { body?: string } } }> = [];

beforeEach(() => {
	Object.assign(globals, stubbedGlobals);
	window.HTMLElement.prototype.scroll = () => {};
	for (const type of Object.keys(controlMap) as Array<keyof typeof controlMap>) {
		if (type !== 'variable' && type !== 'string') controlMap[type] = () => null;
	}
	dispatched.length = 0;
});

afterEach(async () => {
	await unmount?.();
	Object.assign(controlMap, realControls);
	window.HTMLElement.prototype.scroll = realScroll;
	Object.assign(globals, realGlobals);
});

function inputField(id: string, name: string) {
	return { id, name, type: 'input', fields: {}, properties: {}, validations: {} };
}

async function renderEditTypeView() {
	const intl = createTestIntl();
	const state = {
		env: { authoringBase: '/studio', activeEnvironment: 'dev' },
		sites: { active: site, byId: {} },
		user: { username: 'tester' },
		contentTypes: { byId: {}, isFetching: false },
		uiConfig: {
			formEngine: { fieldNamePostfix: false, ignorePostfixFields: [] },
			locale: { localeCode: 'en-US', dateTimeFormatOptions: {} }
		}
	};
	const store = configureStore({
		reducer: (current = state, action: { type?: string; payload?: { props?: { body?: string } } }) => {
			dispatched.push(action);
			return current;
		},
		middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false })
	});
	const type = createEmptyTypeStructure({
		id: '/page/article',
		name: 'Article',
		type: 'page',
		dataSources: [],
		fields: {
			__toString: inputField('__toString', 'Twin'),
			group_o: {
				id: 'group_o',
				name: 'Items',
				type: 'repeat',
				fields: { foo: inputField('foo', 'Foo') },
				properties: {},
				validations: {}
			}
		},
		sections: [
			{
				id: 'main',
				title: 'Main',
				fields: ['__toString', 'group_o'],
				description: '',
				expandByDefault: true
			}
		]
	});
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	unmount = async () => {
		await act(async () => root.unmount());
		host.remove();
	};
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store } as never,
				React.createElement(
					RawIntlProvider,
					{ value: intl } as never,
					React.createElement(EditTypeView, { type } as never)
				)
			)
		);
	});
}

async function waitFor(predicate: () => boolean, message: string) {
	const deadline = Date.now() + 3000;
	while (Date.now() < deadline) {
		if (predicate()) return;
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
	}
	assert.fail(message);
}

async function click(selector: string, text?: string) {
	const element = [...document.querySelectorAll<HTMLElement>(selector)].find(
		(candidate) => text === undefined || candidate.textContent === text || candidate.textContent?.includes(text)
	);
	assert.ok(element, `${selector} ${text ?? ''} is rendered`);
	await act(async () => element.click());
}

async function setInputValue(input: HTMLInputElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
	assert.ok(setter, 'input value can be set');
	await act(async () => {
		setter.call(input, value);
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
	});
}

function fieldChip(text: string): HTMLElement | undefined {
	return [...document.querySelectorAll<HTMLElement>('button')].find((button) => button.textContent?.includes(text));
}

describe('EditTypeView move after an uncommitted parser-renamed rename', () => {
	it('rejects moving the renamed field into a root that holds the twin', async () => {
		await renderEditTypeView();
		await click('button', '(foo)');
		await act(async () => {
			document
				.querySelector('[data-area-id="EditTypeViewDrawer"]')
				.dispatchEvent(new window.Event('transitionend', { bubbles: true }));
		});
		await waitFor(
			() => [...document.querySelectorAll('label')].some((label) => label.textContent?.startsWith('Variable Name')),
			'the field form variable name is rendered'
		);
		const variableLabel = [...document.querySelectorAll('label')].find((label) =>
			label.textContent?.startsWith('Variable Name')
		);
		assert.ok(variableLabel?.htmlFor, 'Variable Name labels its input');
		const variableInput = document.getElementById(variableLabel.htmlFor) as HTMLInputElement;
		assert.equal(variableInput.value, 'foo');
		await setInputValue(variableInput, 'toString');
		await waitFor(() => variableInput.value === 'toString', 'the variable name stays renamed');

		await click('[aria-label="Move Foo to another section"]');
		await waitFor(
			() => [...document.querySelectorAll('label')].some((label) => label.textContent === 'Move to "Main"'),
			'the dialog still lists the root while the rename is uncommitted'
		);
		const destination = [...document.querySelectorAll('label')].find((label) => label.textContent === 'Move to "Main"');
		assert.ok(destination);
		await act(async () => destination.click());
		await click('[role="dialog"] button', 'Select');
		const accept = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(
			(button) => button.textContent === 'Accept'
		);
		assert.ok(accept, 'Accept is rendered');
		await act(async () => accept.click());
		await waitFor(
			() =>
				dispatched.some(
					(action) =>
						action.type === 'PUSH_DIALOG' &&
						action.payload?.props?.body === 'The variable name "toString" conflicts with the existing name "__toString"'
				),
			'the move is rejected with the twin conflict message'
		);
		await waitFor(() => Boolean(fieldChip('Foo(toString)')), 'the nested field keeps the committed rename');
		const renamedChip = fieldChip('Foo(toString)');
		assert.ok(renamedChip);
		assert.equal(
			renamedChip.parentElement?.textContent?.includes('Twin(__toString)'),
			false,
			'the renamed field stays in the repeat group'
		);
	});
});
