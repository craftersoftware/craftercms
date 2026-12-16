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
 * A form with a control that was built for the previous forms engine (its module rejects when imported) next to a
 * regular field: only the failing field shows the in-place "must be migrated" error, the sibling renders (#9656,
 * W10). The real ControlWrapper, loader and error placeholder run; the plugin module is a virtual one.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import type { ContentTypeField } from '../../../models/ContentType';

// importFile prefixes the origin to the URL in dev builds, and Node has no `origin` global.
(globalThis as { origin?: string }).origin ??= 'http://localhost';

// The test loader stubs every `data:` URL, so the module gets a scheme of its own.
registerHooks({
	resolve(specifier, context, nextResolve) {
		return specifier.endsWith('/control/legacy/index.js')
			? { url: 'plugin-test:legacy', shortCircuit: true }
			: nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		return url === 'plugin-test:legacy'
			? { format: 'module', source: 'throw new ReferenceError("CStudioForms is not defined");', shortCircuit: true }
			: nextLoad(url, context);
	}
});

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { atom } = await import('jotai');
const { createChangedFieldIdsAtom } = await import('./formUtils.tsx');
const { ControlWrapper } = await import('./renderControl.tsx');
const { FormsEngineFormContextApi, ItemMetaContext, StableFormContext, StableGlobalContext } =
	await import('./formsEngineContext.ts');
const { createFormVisibilityAtoms } = await import('./formVisibility.ts');

const store = configureStore({
	reducer: {
		sites: (state = { active: 'editorial' }) => state,
		content: (state = { itemsByPath: {} }) => state,
		contentTypes: (state = { byId: {}, isFetching: false }) => state
	}
});

function Sibling() {
	return React.createElement('input', { 'data-testid': 'sibling' });
}

function fieldWith(id: string, extra: Partial<ContentTypeField> = {}): ContentTypeField {
	return { id, name: `Label of ${id}`, type: `${id}-type`, validations: {}, helpText: '', ...extra } as never;
}

describe('a control built for the previous forms engine', () => {
	it('shows the migration error in place while the rest of the form renders', async () => {
		const legacy = fieldWith('legacy_s', {
			properties: { plugin: { type: 'control', name: 'legacy', filename: 'index.js' } }
		} as never);
		const sibling = fieldWith('sibling_s');
		const fields = [legacy, sibling];
		const valueAtom = atom('x');
		const stable = {
			atoms: {
				valueByFieldId: Object.fromEntries(fields.map(({ id }) => [id, valueAtom])),
				validationByFieldId: Object.fromEntries(fields.map(({ id }) => [id, atom({ isValid: true })])),
				...createFormVisibilityAtoms()
			},
			changedFieldIds: createChangedFieldIdsAtom(),
			fieldUpdates$: null,
			itemMeta: { sourceMap: null },
			originalValues: {},
			props: null,
			state: null,
			affectedPluginControlFields: [],
			formControllerState: null
		};
		const originalError = console.error;
		console.error = () => undefined;
		const host = document.createElement('div');
		document.body.appendChild(host);
		try {
			await act(async () => {
				createRoot(host).render(
					React.createElement(
						Provider,
						{ store },
						React.createElement(
							RawIntlProvider,
							{ value: createTestIntl() },
							React.createElement(
								StableGlobalContext.Provider,
								{ value: { formsStackData: [], api: {} } },
								React.createElement(
									StableFormContext.Provider,
									{ value: stable },
									React.createElement(
										ItemMetaContext.Provider,
										{ value: { sourceMap: null } },
										React.createElement(
											FormsEngineFormContextApi.Provider,
											{ value: { rollbackField() {} } },
											fields.map((field) =>
												React.createElement(ControlWrapper, {
													key: field.id,
													field,
													atom: valueAtom,
													autoFocus: false,
													readonly: false,
													contentType: { id: '/component/thing', fields: {} } as never,
													customControlMap: { [sibling.type]: Sibling }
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
				await new Promise((resolve) => setTimeout(resolve, 50));
			});
		} finally {
			console.error = originalError;
		}
		const legacyField = host.querySelector('[data-field-id="legacy_s"]') as HTMLElement;
		assert.match(legacyField.textContent ?? '', /previous forms engine and must be migrated/);
		assert.ok(host.querySelector('[data-testid="sibling"]'));
		assert.doesNotMatch(host.querySelector('[data-field-id="sibling_s"]')?.textContent ?? '', /migrated/);
	});
});
