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
 * The publishing dashboard widget follows the active project's status. The placeholder shows only
 * while that status has not loaded; a later refresh keeps the current text.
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
const { fetchPublishingStatus, fetchPublishingStatusComplete } =
	await import('../../state/actions/publishingStatus.ts');
const { PublishingStatusWidget } = await import('./PublishingStatusWidget.tsx');

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

const statusText = (host: HTMLElement) => host.querySelector('.MuiListItemText-primary')?.textContent?.trim() ?? '';

const stoppedMessage = 'The publisher was stopped by an administrator.';

it('shows a placeholder only while the status has not loaded', async () => {
	const store = configureStore({
		reducer: {
			publishing,
			user: (state = { rolesBySite: {} }) => state,
			sites: (state = { active: 'editorial' }) => state
		},
		preloadedState: {
			publishing: { isFetching: true, enabled: null, published: null, currentTask: null }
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
					React.createElement(PublishingStatusWidget, { siteId: 'editorial' })
				)
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });

	assert.ok(host.querySelector('.MuiSkeleton-root'), 'a first load with no status shows a placeholder');

	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete({ enabled: false, published: false, currentTask: null } as never));
	});
	assert.equal(host.querySelector('.MuiSkeleton-root'), null);
	assert.equal(statusText(host), stoppedMessage);

	await act(async () => {
		store.dispatch(fetchPublishingStatus());
	});
	assert.equal(
		host.querySelector('.MuiSkeleton-root'),
		null,
		'a refresh that already has a status shows no placeholder'
	);
	assert.equal(statusText(host), stoppedMessage);
});
