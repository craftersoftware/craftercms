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
 * Unit tests for invalidFieldIdsAtom and watchInvalidFieldIds: only invalid, relevant fields are listed, one field edit
 * re-runs only that field's validation however many fields the form has, a superseded validation can't put a field
 * back, and callers on the same atoms share one watcher (#9340).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';

const { atom, createStore } = await import('jotai');
const { EMPTY_INVALID_FIELD_IDS, createFormStackData, invalidFieldIdsAtom, watchInvalidFieldIds } =
	await import('./formUtils.tsx');

describe('invalidFieldIdsAtom', () => {
	function entryWith(validations: Record<string, { isValid: boolean }>, irrelevantFieldPaths?: ReadonlySet<string>) {
		const entry = createFormStackData({
			itemMeta: {} as never,
			originalValues: {}
		});
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: Object.fromEntries(
				Object.entries(validations).map(([id, state]) => [id, atom(Promise.resolve(state))])
			)
		} as never;
		if (irrelevantFieldPaths) {
			entry.formControllerState = { irrelevantFieldPaths } as never;
		}
		return entry;
	}

	async function synced(entry: ReturnType<typeof entryWith>, store = createStore()) {
		const { unsubscribe, ready } = watchInvalidFieldIds(store, entry.atoms!);
		await ready;
		return { store, unsubscribe };
	}

	async function until(predicate: () => boolean): Promise<void> {
		for (let i = 0; i < 50; i++) {
			if (predicate()) return;
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
		assert.fail('timed out waiting for invalid-field ids');
	}

	it('returns the same atom for the same entry and parentPath', () => {
		const entry = entryWith({ title_s: { isValid: true } });
		assert.equal(invalidFieldIdsAtom(entry), invalidFieldIdsAtom(entry));
		assert.equal(invalidFieldIdsAtom(entry, 'rows_o'), invalidFieldIdsAtom(entry, 'rows_o'));
		assert.notEqual(invalidFieldIdsAtom(entry), invalidFieldIdsAtom(entry, 'rows_o'));
	});

	it('lists only invalid fields and excludes controller-irrelevant paths', async () => {
		const entry = entryWith(
			{
				title_s: { isValid: false },
				body_html: { isValid: true },
				sidebar_s: { isValid: false }
			},
			new Set(['sidebar_s'])
		);
		const { store, unsubscribe } = await synced(entry);
		try {
			assert.deepEqual(store.get(invalidFieldIdsAtom(entry)), ['title_s']);
		} finally {
			unsubscribe();
		}
	});

	it('recomputes after a validation atom changes', async () => {
		const title = atom('bad');
		const validation = atom(async (get) => ({ isValid: get(title) !== 'bad' }));
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: { title_s: validation }
		} as never;
		const { store, unsubscribe } = await synced(entry);
		try {
			const idsAtom = invalidFieldIdsAtom(entry);
			assert.deepEqual(store.get(idsAtom), ['title_s']);
			store.set(title, 'ok');
			await until(() => store.get(idsAtom).length === 0);
		} finally {
			unsubscribe();
		}
	});

	it('keeps the same array when a recompute leaves membership unchanged', async () => {
		const title = atom('bad');
		const tick = atom(0);
		const validation = atom(async (get) => {
			get(tick);
			return { isValid: get(title) !== 'bad' };
		});
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: { title_s: validation }
		} as never;
		const { store, unsubscribe } = await synced(entry);
		try {
			const idsAtom = invalidFieldIdsAtom(entry);
			const first = store.get(idsAtom);
			assert.deepEqual(first, ['title_s']);
			store.set(tick, 1);
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(store.get(idsAtom), first);
			store.set(title, 'ok');
			await until(() => store.get(idsAtom).length === 0);
			const empty = store.get(idsAtom);
			store.set(tick, 2);
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(store.get(idsAtom), empty);
		} finally {
			unsubscribe();
		}
	});

	// #9340: one edit re-evaluates only that field's validation; the invalid set updates that field only.
	it('re-runs only the edited field validation when the form has N fields', async () => {
		const fieldCount = 40;
		const runs: Record<string, number> = {};
		const values: Record<string, ReturnType<typeof atom<string>>> = {};
		const validationByFieldId: Record<string, ReturnType<typeof atom>> = {};
		for (let i = 0; i < fieldCount; i++) {
			const id = `f${i}_s`;
			runs[id] = 0;
			values[id] = atom(i === 0 ? 'bad' : 'ok');
			validationByFieldId[id] = atom(async (get) => {
				runs[id]++;
				return { isValid: get(values[id]) !== 'bad' };
			});
		}
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId
		} as never;
		const store = createStore();
		const { unsubscribe, ready } = watchInvalidFieldIds(store, entry.atoms);
		await ready;
		try {
			const idsAtom = invalidFieldIdsAtom(entry);
			assert.deepEqual(store.get(idsAtom), ['f0_s']);
			assert.equal(runs.f0_s, 1);
			assert.equal(runs.f39_s, 1);
			assert.equal(
				Object.values(runs).reduce((sum, n) => sum + n, 0),
				fieldCount
			);

			store.set(values.f0_s, 'ok');
			await until(() => store.get(idsAtom).length === 0);
			assert.equal(runs.f0_s, 2);
			assert.equal(runs.f1_s, 1);
			assert.equal(runs.f39_s, 1);
			assert.equal(
				Object.values(runs).reduce((sum, n) => sum + n, 0),
				fieldCount + 1,
				'only the edited field validation ran again'
			);
		} finally {
			unsubscribe();
		}
	});

	it('updates another field while one validator never settles', async () => {
		const title = atom('bad');
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: {
				slow_s: atom(new Promise<never>(() => {})),
				title_s: atom(async (get) => ({ isValid: get(title) !== 'bad' }))
			}
		} as never;
		const store = createStore();
		const { unsubscribe } = watchInvalidFieldIds(store, entry.atoms!);
		try {
			const idsAtom = invalidFieldIdsAtom(entry);
			await until(() => store.get(idsAtom).includes('title_s'));
			assert.deepEqual([...store.get(idsAtom)], ['title_s']);

			store.set(title, 'ok');
			await until(() => store.get(idsAtom).length === 0);
			assert.deepEqual([...store.get(idsAtom)], []);
		} finally {
			unsubscribe();
		}
	});

	it('does not let a superseded validation put a field back', async () => {
		let releaseStale: ((value: { isValid: boolean }) => void) | undefined;
		const generation = atom(0);
		const validation = atom(async (get) => {
			const current = get(generation);
			if (current === 1) {
				return await new Promise<{ isValid: boolean }>((resolve) => {
					releaseStale = resolve;
				});
			}
			return { isValid: current === 2 };
		});
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: { title_s: validation }
		} as never;
		const store = createStore();
		const { unsubscribe } = watchInvalidFieldIds(store, entry.atoms!);
		try {
			const idsAtom = invalidFieldIdsAtom(entry);
			await until(() => store.get(idsAtom).includes('title_s'));

			store.set(generation, 1);
			store.set(generation, 2);
			await until(() => store.get(idsAtom).length === 0);
			assert.deepEqual([...store.get(idsAtom)], []);

			releaseStale?.({ isValid: false });
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.deepEqual([...store.get(idsAtom)], []);
		} finally {
			unsubscribe();
		}
	});

	// #9340: local + parent readers of the same atoms share one watcher.
	it('shares one watcher across multiple callers for the same atoms', async () => {
		const fieldCount = 12;
		const runs: Record<string, number> = {};
		const values: Record<string, ReturnType<typeof atom<string>>> = {};
		const validationByFieldId: Record<string, ReturnType<typeof atom>> = {};
		for (let i = 0; i < fieldCount; i++) {
			const id = `f${i}_s`;
			runs[id] = 0;
			values[id] = atom(i === 0 ? 'bad' : 'ok');
			validationByFieldId[id] = atom(async (get) => {
				runs[id]++;
				return { isValid: get(values[id]) !== 'bad' };
			});
		}
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId
		} as never;
		const store = createStore();
		const originalSub = store.sub.bind(store);
		let subCalls = 0;
		store.sub = ((...args: Parameters<typeof store.sub>) => {
			subCalls += 1;
			return originalSub(...args);
		}) as typeof store.sub;

		const first = watchInvalidFieldIds(store, entry.atoms);
		const second = watchInvalidFieldIds(store, entry.atoms);
		await Promise.all([first.ready, second.ready]);
		assert.equal(subCalls, fieldCount, 'store.sub runs once per field, not once per reader');
		assert.equal(
			Object.values(runs).reduce((sum, n) => sum + n, 0),
			fieldCount,
			'seed validations run once even with two readers'
		);
		assert.equal(first.ready, second.ready);

		const idsAtom = invalidFieldIdsAtom(entry);
		assert.deepEqual(store.get(idsAtom), ['f0_s']);

		first.unsubscribe();
		first.unsubscribe();
		store.set(values.f0_s, 'ok');
		await until(() => store.get(idsAtom).length === 0);
		assert.equal(runs.f0_s, 2, 'the remaining reader still receives validity updates');

		second.unsubscribe();
		store.set(values.f0_s, 'bad');
		assert.deepEqual(store.get(idsAtom), [], 'with no watcher left, membership is not refreshed');
	});
	it('includes a field superseded during the seed once ready settles', async () => {
		let releaseSeed: ((value: { isValid: boolean }) => void) | undefined;
		const generation = atom(0);
		const validation = atom(async (get) => {
			if (get(generation) === 0) {
				return await new Promise<{ isValid: boolean }>((resolve) => {
					releaseSeed = resolve;
				});
			}
			await new Promise((resolve) => setTimeout(resolve, 10));
			return { isValid: false };
		});
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: { title_s: validation }
		} as never;
		const store = createStore();
		const { unsubscribe, ready } = watchInvalidFieldIds(store, entry.atoms!);
		try {
			store.set(generation, 1);
			releaseSeed?.({ isValid: true });
			await ready;
			assert.deepEqual([...store.get(invalidFieldIdsAtom(entry))], ['title_s']);
		} finally {
			unsubscribe();
		}
	});
	it('includes a field whose superseded seed rejects once ready settles', async () => {
		let releaseSeed: ((reason?: unknown) => void) | undefined;
		const generation = atom(0);
		const validation = atom(async (get) => {
			if (get(generation) === 0) {
				return await new Promise<{ isValid: boolean }>((_, reject) => {
					releaseSeed = reject;
				});
			}
			await new Promise((resolve) => setTimeout(resolve, 10));
			return { isValid: false };
		});
		const entry = createFormStackData({ itemMeta: {} as never, originalValues: {} });
		entry.atoms = {
			relevanceVersion: atom(0),
			invalidFieldIds: atom(EMPTY_INVALID_FIELD_IDS),
			validationByFieldId: { title_s: validation }
		} as never;
		const store = createStore();
		const { unsubscribe, ready } = watchInvalidFieldIds(store, entry.atoms!);
		try {
			store.set(generation, 1);
			releaseSeed?.(new Error('superseded seed'));
			await ready;
			assert.deepEqual([...store.get(invalidFieldIdsAtom(entry))], ['title_s']);
		} finally {
			unsubscribe();
		}
	});
});
