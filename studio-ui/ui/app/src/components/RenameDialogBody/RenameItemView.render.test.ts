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
 * RenameItemView renders TextFieldWithMax (with maxlength and character counter) only when
 * maxLength is passed, and falls back to plain TextField when omitted so callers without a
 * limit (e.g. RenameAssetDialog) do not inherit submissionCommentMaxLength.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { RenameItemViewProps } from './RenameItemView';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider, createIntl } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { RenameItemView } = await import('./RenameItemView.tsx');

const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });

const redux = configureStore({
	reducer: {
		env: (state = { authoringBase: '/studio' }) => state,
		sites: (state = { active: 'editorial', byId: {} }) => state,
		uiConfig: (
			state = {
				currentSite: 'editorial',
				isFetching: false,
				xml: null,
				publishing: { submissionCommentMaxLength: 250 }
			}
		) => state
	}
});

const baseProps: RenameItemViewProps = {
	name: 'hello',
	disabled: false,
	dependantItems: [],
	isSubmitting: false,
	confirmBrokenReferences: false,
	setConfirmBrokenReferences: () => undefined,
	fetchingDependantItems: false,
	error: null,
	onRename: () => undefined,
	onInputChanges: () => undefined,
	nameInvalid: false,
	fetchDependant: () => undefined
};

let container: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

async function renderView(overrides: Partial<RenameItemViewProps> = {}) {
	container = document.createElement('div');
	document.body.appendChild(container);
	root = createRoot(container);
	await act(async () => {
		root!.render(
			React.createElement(
				Provider,
				{ store: redux },
				React.createElement(
					RawIntlProvider,
					{ value: intl },
					React.createElement(RenameItemView, { ...baseProps, ...overrides })
				)
			)
		);
	});
	return container;
}

afterEach(async () => {
	if (root) {
		await act(async () => {
			root!.unmount();
		});
		root = null;
	}
	if (container) {
		container.remove();
		container = null;
	}
});

describe('RenameItemView maxLength behavior', () => {
	it('renders TextFieldWithMax with maxlength attribute and character counter when maxLength is set', async () => {
		const el = await renderView({ maxLength: 12 });
		const input = el.querySelector('input');
		assert.ok(input, 'expected a text input to render');
		assert.equal(input.getAttribute('maxlength'), '12');
		assert.equal(el.querySelector('.MuiFormControl-root')?.getAttribute('maxlength'), null);
		assert.match(el.textContent ?? '', /Max 12 characters/);
		assert.match(el.textContent ?? '', /5\/12/);
	});

	it('renders plain TextField without maxlength attribute or character counter when maxLength is omitted', async () => {
		const el = await renderView();
		const input = el.querySelector('input');
		assert.ok(input, 'expected a text input to render');
		assert.equal(input.getAttribute('maxlength'), null);
		assert.doesNotMatch(el.textContent ?? '', /Max \d+ characters/);
		assert.doesNotMatch(el.textContent ?? '', /5\/250/);
	});
});
