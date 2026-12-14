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
 * A project change must not keep a status response that was already in flight for the previous project.
 * fetchStatus is stubbed so the test can hold that response and deliver it after the change.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { Observable } from 'rxjs';

const stubUrl = 'data:text/javascript,publishing-status-fetch-stub';
registerHooks({
	resolve(specifier, context, next) {
		if (specifier.endsWith('/services/publishing') && context.parentURL?.includes('/state/epics/system.ts')) {
			return { url: stubUrl, shortCircuit: true };
		}
		return next(specifier, context);
	},
	load(url, context, next) {
		if (url === stubUrl) {
			return {
				format: 'module',
				source: 'export function fetchStatus(siteId) { return globalThis.__fetchPublishingStatus(siteId); }\n',
				shortCircuit: true
			};
		}
		return next(url, context);
	}
});

type HeldFetch = {
	siteId: string;
	closed: boolean;
	emit: (status: { enabled: boolean; published: boolean; currentTask: unknown }) => void;
};

const fetches: HeldFetch[] = [];
(globalThis as { __fetchPublishingStatus?: (siteId: string) => Observable<unknown> }).__fetchPublishingStatus = (
	siteId
) =>
	new Observable((subscriber) => {
		const held: HeldFetch = {
			siteId,
			closed: false,
			emit: (status) => {
				subscriber.next(status);
				subscriber.complete();
			}
		};
		fetches.push(held);
		return () => {
			held.closed = true;
		};
	});

const { configureStore } = await import('@reduxjs/toolkit');
const { combineEpics, createEpicMiddleware } = await import('redux-observable');
const { default: systemEpics } = await import('./system.ts');
const { default: publishing } = await import('../reducers/publishing.ts');
const { default: sites } = await import('../reducers/sites.ts');
const { changeSiteComplete } = await import('../actions/sites.ts');
const { sessionTimeout } = await import('../actions/user.ts');
const { fetchPublishingStatus, startPublishingStatusFetcher } = await import('../actions/publishingStatus.ts');

const ready = { enabled: true, published: true, currentTask: null };
const stopped = { enabled: false, published: false, currentTask: null };

let store: ReturnType<typeof configureStore>;

function waitFor(predicate: () => boolean) {
	return new Promise<void>((resolve, reject) => {
		const started = Date.now();
		const check = () => {
			if (predicate()) resolve();
			else if (Date.now() - started > 1000) reject(new Error('timed out'));
			else setTimeout(check, 10);
		};
		check();
	});
}

describe('fetchPublishingStatus on project change', () => {
	afterEach(() => {
		store?.dispatch(sessionTimeout());
		fetches.length = 0;
	});

	it('drops an in-flight response from the previous project and fetches the new one', async () => {
		const epicMiddleware = createEpicMiddleware({
			dependencies: {
				getIntl: () => ({ formatMessage: () => '' }),
				worker: { port: { postMessage() {} } },
				get store() {
					return store;
				}
			}
		});
		store = configureStore({
			reducer: { publishing, sites },
			middleware: (getDefaultMiddleware) =>
				getDefaultMiddleware({ thunk: false, serializableCheck: false, immutableCheck: false }).concat(epicMiddleware),
			preloadedState: {
				sites: { byId: {}, active: 'editorial', isFetching: false, error: null },
				publishing: { isFetching: false, failed: false, enabled: null, published: null, currentTask: null }
			}
		});
		epicMiddleware.run(combineEpics(...systemEpics));

		store.dispatch(startPublishingStatusFetcher());
		await waitFor(() => fetches.some((fetch) => fetch.siteId === 'editorial' && !fetch.closed));
		const editorial = fetches.find((fetch) => fetch.siteId === 'editorial');

		store.dispatch(changeSiteComplete({ nextSite: 'another', nextUrl: '/' }));

		assert.equal(editorial.closed, true);
		editorial.emit(ready);
		assert.deepEqual(store.getState().publishing, {
			isFetching: true,
			failed: false,
			enabled: null,
			published: null,
			currentTask: null
		});

		await waitFor(() => fetches.some((fetch) => fetch.siteId === 'another' && !fetch.closed));
		fetches.find((fetch) => fetch.siteId === 'another' && !fetch.closed).emit(stopped);
		assert.deepEqual(store.getState().publishing, {
			isFetching: false,
			failed: false,
			...stopped
		});
	});

	it('stops the previous project’s 1 s poller on a project change', async () => {
		const dispatched: string[] = [];
		const epicMiddleware = createEpicMiddleware({
			dependencies: {
				getIntl: () => ({ formatMessage: () => '' }),
				worker: { port: { postMessage() {} } },
				get store() {
					return store;
				}
			}
		});
		store = configureStore({
			reducer: { publishing, sites },
			middleware: (getDefaultMiddleware) =>
				getDefaultMiddleware({ thunk: false, serializableCheck: false, immutableCheck: false })
					.concat(() => (next) => (action: unknown) => {
						dispatched.push((action as { type: string }).type);
						return next(action);
					})
					.concat(epicMiddleware),
			preloadedState: {
				sites: { byId: {}, active: 'editorial', isFetching: false, error: null },
				publishing: { isFetching: false, failed: false, enabled: null, published: null, currentTask: null }
			}
		});
		epicMiddleware.run(combineEpics(...systemEpics));

		store.dispatch(startPublishingStatusFetcher());
		await waitFor(() => fetches.some((fetch) => fetch.siteId === 'editorial' && !fetch.closed));
		// A publishing task starts the 1 s poller.
		fetches.find((fetch) => fetch.siteId === 'editorial').emit({ ...ready, currentTask: { id: 1 } });

		store.dispatch(changeSiteComplete({ nextSite: 'another', nextUrl: '/' }));
		await waitFor(() => fetches.some((fetch) => fetch.siteId === 'another' && !fetch.closed));
		const polls = dispatched.filter((type) => type === fetchPublishingStatus.type).length;
		await new Promise((resolve) => setTimeout(resolve, 1100));
		assert.equal(
			dispatched.filter((type) => type === fetchPublishingStatus.type).length,
			polls,
			'no poll after the change'
		);
	});
});
