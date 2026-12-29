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
 * Reordering sections from the type properties form replaces that form with one initialised from the reordered type.
 * This drives the real EditTypeView handler through the UI, under StrictMode, and checks it does so exactly once.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { EditTypeView } = await import('./EditTypeView.tsx');
const { controlMap } = await import('../controlMap.ts');
const { typeBasicDetailsDescriptor } = await import('../descriptors/controls/commonDescriptors.ts');
const { createEmptyTypeStructure, createVirtualSection } = await import('../utils.ts');
const { useStableFormContext } = await import('../../FormsEngine/lib/formsEngineContext.ts');

const site = 'test-site';

/** Leaves every request pending. The type, the only data this test needs, comes in through props. */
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
	// MUI's focus trap reads this global when a dialog opens.
	ShadowRoot: window.ShadowRoot
};
const realGlobals = Object.fromEntries(Object.keys(stubbedGlobals).map((name) => [name, globals[name]]));
const realControls = { ...controlMap };
const realScroll = window.HTMLElement.prototype.scroll;

/** Section order each rendered properties form was initialised with, one entry per form context. */
const initialSectionsByForm = new Map<object, string[]>();

/** Stands in for the form's "Name" control and records what the form it renders in was initialised with. */
function FormProbe() {
	const formContext = useStableFormContext();
	const { sections } = formContext.originalValues as { sections: Array<{ id: string }> };
	initialSectionsByForm.set(
		formContext,
		sections.map((section) => section.id)
	);
	return null;
}

let unmount: () => Promise<void>;

beforeEach(() => {
	Object.assign(globals, stubbedGlobals);
	// jsdom does not implement Element.scroll, which the form calls whenever it is initialised.
	window.HTMLElement.prototype.scroll = () => {};
	// The form's own controls (pickers that fetch, rich text) are not what this test is about.
	for (const type of Object.keys(controlMap) as Array<keyof typeof controlMap>) controlMap[type] = () => null;
	controlMap.string = FormProbe;
	initialSectionsByForm.clear();
});

afterEach(async () => {
	await unmount?.();
	Object.assign(controlMap, realControls);
	window.HTMLElement.prototype.scroll = realScroll;
	Object.assign(globals, realGlobals);
});

async function renderEditTypeView() {
	const baseIntl = createTestIntl();
	// `handleEditTypeProperties` translates the properties descriptor once per form it initialises. Counting that, rather
	// than rendered forms, also catches initialisations React batches into a single render.
	const counter = { formInitialisations: 0 };
	const intl = {
		...baseIntl,
		formatMessage: ((descriptor, ...rest) => {
			if (descriptor === (typeBasicDetailsDescriptor.name as unknown)) counter.formInitialisations++;
			return baseIntl.formatMessage(descriptor, ...rest);
		}) as typeof baseIntl.formatMessage
	};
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
	const store = configureStore({ reducer: (current = state) => current });
	const type = createEmptyTypeStructure({
		id: '/page/article',
		name: 'Article',
		type: 'page',
		dataSources: [],
		sections: ['a', 'b', 'c'].map((id) => createVirtualSection({ id, title: `Section ${id}`, fields: [] }))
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
			// StrictMode invokes state updaters twice, so a side effect inside one would run twice.
			React.createElement(
				React.StrictMode,
				null,
				React.createElement(
					Provider,
					{ store } as never,
					React.createElement(
						RawIntlProvider,
						{ value: intl } as never,
						React.createElement(EditTypeView, { type } as never)
					)
				)
			)
		);
	});
	return counter;
}

async function click(selector: string, text?: string) {
	const element = [...document.querySelectorAll<HTMLElement>(selector)].find(
		(candidate) => text === undefined || candidate.textContent === text
	);
	assert.ok(element, `${selector} ${text ?? ''} is rendered`);
	await act(async () => element.click());
}

describe('EditTypeView section reorder', () => {
	it('initialises the type properties form once, with the reordered type', async () => {
		const counter = await renderEditTypeView();
		await click('[data-action-target="properties"]');
		// The form body renders once the drawer finishes opening. jsdom runs no transitions, so end it by hand.
		await act(async () => {
			document
				.querySelector('[data-area-id="EditTypeViewDrawer"]')
				.dispatchEvent(new window.Event('transitionend', { bubbles: true }));
		});
		assert.equal(counter.formInitialisations, 1);
		assert.deepEqual([...initialSectionsByForm.values()], [['a', 'b', 'c']]);

		await click('[aria-label="Reorder sections"]');
		await click('[aria-label="Move up: Section c"]');
		await click('[aria-label="Move up: Section c"]');
		assert.equal(counter.formInitialisations, 1, 'using the dialog does not initialise a form');
		await click('[role="dialog"] button', 'Reorder');

		assert.equal(counter.formInitialisations, 2, 'the reorder initialises exactly one more form');
		assert.deepEqual(
			[...initialSectionsByForm.values()],
			[
				['a', 'b', 'c'],
				['c', 'a', 'b']
			]
		);
	});
});
