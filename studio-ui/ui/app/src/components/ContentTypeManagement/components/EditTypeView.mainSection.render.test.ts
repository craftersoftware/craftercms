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
 * Main-section deletion protection is determined by section id (`section-0` for legacy types, `defaultSection` for
 * TB2 types) rather than section position. Putting another section first verifies that the first section can be
 * deleted while the protected main section cannot.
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
const { createEmptyTypeStructure, createVirtualSection } = await import('../utils.ts');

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

let unmount: () => Promise<void>;

beforeEach(() => {
	Object.assign(globals, stubbedGlobals);
	// jsdom does not implement Element.scroll, which the form calls whenever it is initialised.
	window.HTMLElement.prototype.scroll = () => {};
	// The form's own controls (pickers that fetch, rich text) are not what this test is about.
	for (const type of Object.keys(controlMap) as Array<keyof typeof controlMap>) controlMap[type] = () => null;
});

afterEach(async () => {
	await unmount?.();
	Object.assign(controlMap, realControls);
	window.HTMLElement.prototype.scroll = realScroll;
	Object.assign(globals, realGlobals);
});

async function renderEditTypeView(mainSectionId: string) {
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
	const store = configureStore({ reducer: (current = state) => current });
	const type = createEmptyTypeStructure({
		id: '/page/article',
		name: 'Article',
		type: 'page',
		dataSources: [],
		sections: [
			createVirtualSection({ id: 'extra-section', title: 'Extra Section', fields: [] }),
			createVirtualSection({ id: mainSectionId, title: 'Main Section', fields: [] })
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
}

async function openSection(index: number) {
	const editButtons = [...document.querySelectorAll<HTMLElement>('button')].filter(
		(candidate) => candidate.textContent === 'Edit'
	);
	assert.ok(editButtons[index], `Edit button at index ${index} is rendered`);
	await act(async () => editButtons[index].click());
	// The form body renders once the drawer finishes opening. jsdom runs no transitions, so end it by hand.
	await act(async () => {
		document
			.querySelector('[data-area-id="EditTypeViewDrawer"]')
			?.dispatchEvent(new window.Event('transitionend', { bubbles: true }));
	});
}

describe('EditTypeView main section deletion protection', () => {
	for (const { label, mainSectionId } of [
		{ label: 'legacy section (section-0)', mainSectionId: 'section-0' },
		{ label: 'TB2 section (defaultSection)', mainSectionId: 'defaultSection' }
	]) {
		it(`protects ${label} even when another section is first`, async () => {
			await renderEditTypeView(mainSectionId);

			await openSection(0);
			assert.ok(document.querySelector('[aria-label="Add field to Extra Section"]'), 'first section form is open');
			assert.ok(
				document.querySelector('[aria-label="Delete Extra Section"]'),
				'Delete button is shown for the first (non-main) section'
			);

			await openSection(1);
			assert.ok(document.querySelector('[aria-label="Add field to Main Section"]'), 'main section form is open');
			assert.equal(
				document.querySelector('[aria-label="Delete Main Section"]') !== null,
				false,
				`Delete button is absent for ${mainSectionId}`
			);
		});
	}
});
