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
 * The dialog renders the status it is given. It reads the active project's live status from redux only
 * when the caller passes none, so a dialog opened for another project stays on that project.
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
const { fetchPublishingStatus, fetchPublishingStatusComplete, fetchPublishingStatusFailed } =
	await import('../../state/actions/publishingStatus.ts');
const { changeSiteComplete } = await import('../../state/actions/sites.ts');
const { PublishingStatusDialogContainer } = await import('./PublishingStatusDialogContainer.tsx');

const ready = { isFetching: false, enabled: true, published: true, currentTask: null };
const stopped = { enabled: false, published: false, currentTask: null, isFetching: false };
const inProgress = {
	enabled: true,
	published: false,
	currentTask: {
		taskId: { siteId: 'editorial', packageId: 42 },
		type: 'publish',
		startTime: '2026-11-30T00:00:00.000Z',
		endTime: null,
		state: 'IN_PROGRESS',
		stages: []
	}
};
const stoppedMessage = 'The publisher was stopped by an administrator.';
const publishingMessage = 'Publishing items. Package id is 42.';

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function createStore(publishingState = ready) {
	return configureStore({
		reducer: {
			publishing,
			user: (state = { rolesBySite: {} }) => state,
			sites: (state = { active: 'editorial' }) => state
		},
		preloadedState: { publishing: publishingState }
	});
}

async function renderContainer(store: ReturnType<typeof createStore>, props: Record<string, unknown> = {}) {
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
					React.createElement(PublishingStatusDialogContainer, props as never)
				)
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

const statusText = (host: HTMLElement) => host.querySelector('.MuiListItemText-primary')?.textContent?.trim() ?? '';

it('shows a status passed in ahead of the active project in redux', async () => {
	const host = await renderContainer(createStore(ready), stopped);
	assert.equal(statusText(host), stoppedMessage);
});

it('keeps another project’s status when the active project’s status updates', async () => {
	const store = createStore(ready);
	const host = await renderContainer(store, stopped);
	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete(inProgress));
	});
	assert.equal(statusText(host), stoppedMessage);
	assert.equal(statusText(host).includes(publishingMessage), false);
});

it('says the details did not load when the status fields are null', async () => {
	const host = await renderContainer(createStore(ready), {
		enabled: null,
		published: null,
		currentTask: null,
		isFetching: false
	});
	assert.equal(statusText(host), 'The publisher status details did not load correctly.');
});

it('shows the active project’s live redux status when none is passed', async () => {
	const store = createStore(ready);
	const host = await renderContainer(store);
	assert.equal(statusText(host), 'Ready');
	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete(inProgress));
	});
	assert.equal(statusText(host), publishingMessage);
});

it('shows a placeholder only while the active project has no status yet', async () => {
	const store = createStore({ isFetching: true, enabled: null, published: null, currentTask: null });
	const host = await renderContainer(store);
	assert.ok(host.querySelector('.MuiSkeleton-root'), 'a first load with no status shows a placeholder');

	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete(ready));
	});
	assert.equal(host.querySelector('.MuiSkeleton-root'), null);
	assert.equal(statusText(host), 'Ready');

	await act(async () => {
		store.dispatch(fetchPublishingStatus());
	});
	assert.equal(
		host.querySelector('.MuiSkeleton-root'),
		null,
		'a refresh that already has a status shows no placeholder'
	);
	assert.equal(statusText(host), 'Ready');
});

// While Refresh is disabled its tooltip is cleared, so it no longer carries the accessible name.
const refreshButton = (host: HTMLElement) =>
	host.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]') ??
	[...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.disabled);

it('disables Refresh only while a refresh the user started is in flight', async () => {
	const store = createStore(ready);
	const host = await renderContainer(store, {
		onRefresh() {
			store.dispatch(fetchPublishingStatus());
		}
	});
	assert.equal(refreshButton(host)?.disabled, false);

	await act(async () => {
		store.dispatch(fetchPublishingStatus());
	});
	assert.equal(refreshButton(host)?.disabled, false, 'a poll leaves Refresh enabled');
	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete(ready));
	});

	await act(async () => void refreshButton(host).click());
	assert.equal(refreshButton(host)?.disabled, true, 'a click disables Refresh');
	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete(ready));
	});
	assert.equal(refreshButton(host)?.disabled, false, 'Refresh enables when the fetch completes');
	assert.equal(host.querySelector('[role="alert"]'), null);

	await act(async () => void refreshButton(host).click());
	assert.equal(refreshButton(host)?.disabled, true);
	await act(async () => {
		store.dispatch(fetchPublishingStatusFailed());
	});
	assert.equal(refreshButton(host)?.disabled, false, 'Refresh enables when the fetch fails');
	assert.equal(statusText(host), 'Ready');
	assert.equal(host.querySelector('[role="alert"]')?.textContent, 'The publisher status could not be refreshed.');

	await act(async () => {
		store.dispatch(fetchPublishingStatus());
	});
	assert.equal(refreshButton(host)?.disabled, false, 'a later poll leaves Refresh enabled');
	await act(async () => {
		store.dispatch(fetchPublishingStatusComplete(ready));
	});
	assert.equal(host.querySelector('[role="alert"]'), null, 'a later successful fetch clears the alert');
});

it('replaces the previous project’s status with a placeholder when the active project changes', async () => {
	const store = createStore(ready);
	const host = await renderContainer(store);
	assert.equal(statusText(host), 'Ready');

	await act(async () => {
		store.dispatch(changeSiteComplete({ nextSite: 'another', nextUrl: '/' }));
	});
	assert.ok(host.querySelector('.MuiSkeleton-root'), 'a project change shows a placeholder');
	assert.equal(statusText(host), '');
});
