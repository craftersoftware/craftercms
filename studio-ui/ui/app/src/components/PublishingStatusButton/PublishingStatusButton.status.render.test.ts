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
 * The toolbar publishing status button keeps its avatar while a known status refreshes. The spinner
 * is only for the first load, before a status exists.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';

globalThis.ShadowRoot ??= window.ShadowRoot ?? class ShadowRoot {};

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { default: publishing } = await import('../../state/reducers/publishing.ts');
const { fetchPublishingStatus } = await import('../../state/actions/publishingStatus.ts');
const { PublishingStatusButton } = await import('./PublishingStatusButton.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

it('shows no placeholder while a known status refreshes', async () => {
	const store = configureStore({
		reducer: {
			publishing,
			user: (state = { rolesBySite: {}, permissionsBySite: {} }) => state,
			sites: (state = { active: 'editorial' }) => state
		},
		preloadedState: {
			publishing: { isFetching: false, enabled: true, published: true, currentTask: null }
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
				React.createElement(RawIntlProvider, { value: createTestIntl() }, React.createElement(PublishingStatusButton))
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });

	assert.ok(host.querySelector('.MuiAvatar-root.ready'), 'the avatar shows the ready status');
	assert.equal(host.querySelector('.MuiCircularProgress-root'), null);

	await act(async () => {
		store.dispatch(fetchPublishingStatus());
	});
	assert.ok(host.querySelector('.MuiAvatar-root.ready'), 'a refresh keeps the avatar status');
	assert.equal(
		host.querySelector('.MuiCircularProgress-root'),
		null,
		'a refresh that already has a status shows no placeholder'
	);
});
