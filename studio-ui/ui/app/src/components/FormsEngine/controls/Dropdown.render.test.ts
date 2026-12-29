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
 * A dropdown whose field-level Read Only is on must disable its combobox, and Allow Empty Value (emptyvalue)
 * must prepend a blank option that clears the value back to ''.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { ContentTypeField } from '../../../models/ContentType';
import type { ResolvedDataSources } from '../dataSources/types';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider, createIntl } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { atom, createStore, Provider: JotaiProvider } = await import('jotai');
const { createChangedFieldIdsAtom } = await import('../lib/formUtils.tsx');
const { createFormVisibilityAtoms } = await import('../lib/formVisibility.ts');
const { FormsEngineFormContextApi, ItemMetaContext, StableFormContext, StableGlobalContext } =
	await import('../lib/formsEngineContext.ts');
const { Dropdown } = await import('./Dropdown.tsx');

const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });

const redux = configureStore({
	reducer: {
		sites: (state = { active: 'editorial', byId: {} }) => state,
		content: (state = { itemsByPath: {} }) => state,
		contentTypes: (state = { byId: {}, isFetching: false }) => state,
		uiConfig: (state = { currentSite: 'editorial', isFetching: false, xml: null }) => state
	}
});

const contentType = { id: '/component/thing', type: 'component', fields: {}, sections: [] };
const itemMeta = {
	sourceMap: null,
	path: '/site/components/thing.xml',
	pathInSite: '/site/components',
	contentType
};

const dataSources = {
	status: 'ready',
	context: {},
	instances: [
		{
			record: { id: 'items', title: 'Items', type: 'key-value-list', properties: {} },
			instance: {
				list: async () => [
					{ key: 'a', value: 'Alpha' },
					{ key: 'b', value: 'Beta' }
				]
			}
		}
	]
} as unknown as ResolvedDataSources;

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function renderDropdown(options?: {
	properties?: ContentTypeField['properties'];
	value?: string;
	readonly?: boolean;
	setValue?: (value: string) => void;
}) {
	const field = {
		id: 'section_s',
		name: 'Section',
		type: 'dropdown',
		description: '',
		helpText: '',
		validations: {},
		properties: options?.properties ?? {},
		defaultValue: ''
	} as ContentTypeField;
	const validationAtom = atom({ isValid: true, messages: [] });
	const stable = {
		atoms: {
			valueByFieldId: { section_s: atom(options?.value ?? '') },
			validationByFieldId: { section_s: validationAtom },
			...createFormVisibilityAtoms()
		},
		changedFieldIds: createChangedFieldIdsAtom(),
		fieldUpdates$: null,
		itemMeta,
		originalValues: {},
		props: null,
		state: null,
		affectedPluginControlFields: [],
		formControllerState: null,
		getItem: () => null
	};
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store: redux },
				React.createElement(
					RawIntlProvider,
					{ value: intl },
					React.createElement(
						JotaiProvider,
						{ store: createStore() },
						React.createElement(
							StableGlobalContext.Provider,
							{ value: { formsStackData: [], api: {} } },
							React.createElement(
								StableFormContext.Provider,
								{ value: stable },
								React.createElement(
									ItemMetaContext.Provider,
									{ value: itemMeta },
									React.createElement(
										FormsEngineFormContextApi.Provider,
										{ value: { rollbackField() {} } },
										React.createElement(Dropdown, {
											field,
											value: options?.value ?? '',
											setValue: options?.setValue ?? (() => {}),
											contentType,
											readonly: options?.readonly ?? false,
											autoFocus: false,
											dataSources,
											inputId: 'section_s-input',
											labelId: 'section_s-label'
										})
									)
								)
							)
						)
					)
				)
			)
		);
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 30));
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

async function openListbox(host: HTMLElement) {
	const combobox = host.querySelector<HTMLElement>('[role="combobox"]');
	assert.ok(combobox, 'the dropdown combobox is missing');
	await act(async () => {
		combobox.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
	});
	const listbox = document.querySelector<HTMLElement>('[role="listbox"]');
	assert.ok(listbox, 'the dropdown listbox did not open');
	return listbox;
}

describe('forms engine dropdown', () => {
	it('disables the combobox when field-level readonly is enabled', async () => {
		const host = await renderDropdown({
			readonly: false,
			properties: {
				readonly: { name: 'readonly', value: true, type: 'boolean' }
			}
		});
		const combobox = host.querySelector<HTMLElement>('[role="combobox"]');
		assert.ok(combobox, 'the dropdown combobox is missing');
		assert.equal(combobox.getAttribute('aria-disabled'), 'true');
	});

	it('does not render an empty option when emptyvalue is omitted', async () => {
		const host = await renderDropdown({ properties: {}, value: 'a' });
		const listbox = await openListbox(host);
		const options = Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]'));
		assert.deepEqual(
			options.map((el) => el.getAttribute('data-value')),
			['a', 'b']
		);
	});

	it('does not render an empty option when emptyvalue is false', async () => {
		const host = await renderDropdown({
			properties: { emptyvalue: { name: 'emptyvalue', value: false, type: 'boolean' } },
			value: 'a'
		});
		const listbox = await openListbox(host);
		const options = Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]'));
		assert.deepEqual(
			options.map((el) => el.getAttribute('data-value')),
			['a', 'b']
		);
	});

	it('prepends an empty option when emptyvalue is enabled and sets value to empty string when selected', async () => {
		const calls: string[] = [];
		const host = await renderDropdown({
			properties: {
				emptyvalue: { name: 'emptyvalue', value: true, type: 'boolean' }
			},
			value: 'a',
			setValue: (next) => calls.push(next)
		});
		const listbox = await openListbox(host);
		const options = Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]'));
		assert.deepEqual(
			options.map((el) => el.getAttribute('data-value')),
			['', 'a', 'b']
		);
		assert.equal(options[0].getAttribute('aria-label'), 'Empty');
		await act(async () => {
			options[0].click();
		});
		assert.deepEqual(calls, ['']);
	});
});
