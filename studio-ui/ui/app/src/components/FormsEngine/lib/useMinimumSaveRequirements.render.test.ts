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

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act, useState } = await import('react');
const { atom, createStore, Provider: JotaiProvider } = await import('jotai');
const { useMinimumSaveRequirements } = await import('./useMinimumSaveRequirements.ts');
const { invalidFieldReadDebounceMs } = await import('./useInvalidFieldIds.ts');

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function createFormAtoms(initial: { fileNameValid: boolean; internalName: unknown }, store = createStore()) {
	const fileName = atom(Promise.resolve({ isValid: initial.fileNameValid }));
	const internalName = atom<unknown>(initial.internalName);
	return {
		store,
		fileName,
		internalName,
		atoms: {
			validationByFieldId: { 'file-name': fileName },
			valueByFieldId: { 'internal-name': internalName }
		}
	};
}

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function renderHook(
	form: ReturnType<typeof createFormAtoms> | null,
	flags: { isRepeatMode: boolean; isEmbedded: boolean; hasInternalNameField: boolean }
) {
	const results: string[][] = [];
	function Probe() {
		const missing = useMinimumSaveRequirements((form?.atoms ?? null) as never, flags);
		results.push(missing);
		return null;
	}
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(JotaiProvider, { store: form?.store ?? createStore() }, React.createElement(Probe))
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return { latest: () => results[results.length - 1], renders: () => results.length };
}

const full = { isRepeatMode: false, isEmbedded: false, hasInternalNameField: true };

describe('useMinimumSaveRequirements', () => {
	it('reports nothing when both the file name and the internal name are fine', async () => {
		const form = createFormAtoms({ fileNameValid: true, internalName: 'About us' });
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), []);
	});

	it('blocks on an invalid file name', async () => {
		const form = createFormAtoms({ fileNameValid: false, internalName: 'About us' });
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), ['fileName']);
	});

	it('blocks on a blank or whitespace-only internal name', async () => {
		for (const internalName of ['', '   ', undefined, null]) {
			const form = createFormAtoms({ fileNameValid: true, internalName });
			const { latest } = await renderHook(form, full);
			assert.deepEqual(latest(), ['internalName'], `internal name: ${JSON.stringify(internalName)}`);
		}
	});

	it('lists both, file name first', async () => {
		const form = createFormAtoms({ fileNameValid: false, internalName: '' });
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), ['fileName', 'internalName']);
	});

	it('does not require anything of a repeat item', async () => {
		const form = createFormAtoms({ fileNameValid: false, internalName: '' });
		const { latest } = await renderHook(form, { isRepeatMode: true, isEmbedded: false, hasInternalNameField: true });
		assert.deepEqual(latest(), []);
	});

	it('does not require an internal name when the type has no such field', async () => {
		const fileName = atom(Promise.resolve({ isValid: true }));
		const store = createStore();
		const form = {
			store,
			fileName,
			internalName: atom<unknown>(''),
			atoms: { validationByFieldId: { 'file-name': fileName }, valueByFieldId: {} }
		};
		const { latest } = await renderHook(form, { ...full, hasInternalNameField: false });
		assert.deepEqual(latest(), []);
	});

	it('requires internal-name when the type defines the field and valueByFieldId is empty', async () => {
		const fileName = atom(Promise.resolve({ isValid: true }));
		const store = createStore();
		const form = {
			store,
			fileName,
			internalName: atom<unknown>(''),
			atoms: { validationByFieldId: { 'file-name': fileName }, valueByFieldId: {} }
		};
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), ['internalName']);
	});

	it('still blocks an invalid file name when there is no internal-name field', async () => {
		const fileName = atom(Promise.resolve({ isValid: false }));
		const store = createStore();
		const form = {
			store,
			fileName,
			internalName: atom<unknown>(''),
			atoms: { validationByFieldId: { 'file-name': fileName }, valueByFieldId: {} }
		};
		const { latest } = await renderHook(form, { ...full, hasInternalNameField: false });
		assert.deepEqual(latest(), ['fileName']);
	});

	it('does not require an internal name of an embedded form that has no such field', async () => {
		const fileName = atom(Promise.resolve({ isValid: false }));
		const store = createStore();
		const form = {
			store,
			fileName,
			internalName: atom<unknown>(''),
			atoms: { validationByFieldId: { 'file-name': fileName }, valueByFieldId: {} }
		};
		const { latest } = await renderHook(form, { isRepeatMode: false, isEmbedded: true, hasInternalNameField: false });
		assert.deepEqual(latest(), []);
	});

	it('does not require a file name of an embedded form, only the internal name', async () => {
		const form = createFormAtoms({ fileNameValid: false, internalName: '' });
		const { latest } = await renderHook(form, { isRepeatMode: false, isEmbedded: true, hasInternalNameField: true });
		assert.deepEqual(latest(), ['internalName']);
	});

	it('reports nothing while the form atoms are not there yet', async () => {
		const { latest } = await renderHook(null, full);
		assert.deepEqual(latest(), []);
	});

	it('re-reads when the internal name atom changes', async () => {
		const form = createFormAtoms({ fileNameValid: true, internalName: '' });
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), ['internalName']);

		await act(async () => {
			form.store.set(form.internalName, 'Home');
		});
		await act(async () => pause(20));
		assert.deepEqual(latest(), ['internalName'], 'still the first list before the pause ends');
		await act(async () => pause(invalidFieldReadDebounceMs + 50));
		assert.deepEqual(latest(), []);

		await act(async () => {
			form.store.set(form.internalName, '  ');
		});
		await act(async () => pause(invalidFieldReadDebounceMs + 50));
		assert.deepEqual(latest(), ['internalName']);
	});

	it('follows a file name that becomes valid', async () => {
		const form = createFormAtoms({ fileNameValid: false, internalName: 'Home' });
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), ['fileName']);

		await act(async () => {
			form.store.set(form.fileName, Promise.resolve({ isValid: true }));
		});
		await act(async () => pause(invalidFieldReadDebounceMs + 50));
		assert.deepEqual(latest(), []);
	});

	it('keeps the same list when a re-read finds nothing new', async () => {
		const form = createFormAtoms({ fileNameValid: true, internalName: '' });
		const { latest } = await renderHook(form, full);
		const before = latest();
		await act(async () => {
			// Still blank after trim; the missing list must not be replaced.
			form.store.set(form.internalName, '   ');
		});
		await act(async () => pause(invalidFieldReadDebounceMs + 50));
		assert.equal(latest(), before);
	});

	it('does not re-render when typing in a non-blank internal name', async () => {
		const form = createFormAtoms({ fileNameValid: true, internalName: 'About us' });
		const { latest, renders } = await renderHook(form, full);
		await act(async () => pause(20));
		assert.deepEqual(latest(), []);
		const settled = renders();
		await act(async () => pause(20));
		assert.equal(renders(), settled, 'quiet before typing');

		await act(async () => {
			form.store.set(form.internalName, 'About us!');
		});
		await act(async () => {
			// New validity result, still valid. The missing list does not change.
			form.store.set(form.fileName, Promise.resolve({ isValid: true }));
		});
		await act(async () => pause(invalidFieldReadDebounceMs + 50));
		assert.equal(renders(), settled);
		assert.deepEqual(latest(), []);
	});

	it('keeps the last file-name verdict when its validator rejects, without logging each keystroke', async () => {
		const fail = atom(false);
		const fileName = atom(async (get) => {
			if (get(fail)) throw new Error('boom');
			return { isValid: false };
		});
		const internalName = atom<unknown>('About us');
		const store = createStore();
		const form = {
			store,
			fileName,
			internalName,
			atoms: {
				validationByFieldId: { 'file-name': fileName },
				valueByFieldId: { 'internal-name': internalName }
			}
		};
		const error = mock.method(console, 'error', () => undefined);
		try {
			const { latest, renders } = await renderHook(form, full);
			assert.deepEqual(latest(), ['fileName']);

			await act(async () => {
				store.set(fail, true);
			});
			await act(async () => pause(invalidFieldReadDebounceMs + 50));
			assert.deepEqual(latest(), ['fileName']);
			const logged = error.mock.callCount();
			assert.equal(logged, 1, 'the failed run is logged once');
			const settled = renders();

			await act(async () => {
				store.set(internalName, 'About us!');
			});
			await act(async () => pause(invalidFieldReadDebounceMs + 50));
			assert.equal(renders(), settled);
			assert.equal(error.mock.callCount(), logged);
			assert.deepEqual(latest(), ['fileName']);
		} finally {
			error.mock.restore();
		}
	});

	it('shows a cleared internal name while the file-name check never settles', async () => {
		const fileName = atom(new Promise(() => {}));
		const internalName = atom<unknown>('Home');
		const store = createStore();
		const form = {
			store,
			fileName,
			internalName,
			atoms: {
				validationByFieldId: { 'file-name': fileName },
				valueByFieldId: { 'internal-name': internalName }
			}
		};
		const { latest } = await renderHook(form, full);
		assert.deepEqual(latest(), []);

		await act(async () => {
			store.set(internalName, '');
		});
		await act(async () => pause(20));
		assert.deepEqual(latest(), [], 'the banner still waits out the pause');
		await act(async () => pause(invalidFieldReadDebounceMs));
		assert.deepEqual(latest(), ['internalName']);
	});

	it('does not show the previous form list when a new atoms object arrives after null', async () => {
		const store = createStore();
		const first = createFormAtoms({ fileNameValid: true, internalName: '' }, store);
		const second = createFormAtoms({ fileNameValid: true, internalName: 'Home' }, store);
		const results: string[][] = [];
		let setForm!: (form: typeof first | null) => void;
		function Probe() {
			const [form, update] = useState<typeof first | null>(first);
			setForm = update;
			results.push(useMinimumSaveRequirements((form?.atoms ?? null) as never, full));
			return null;
		}
		const host = document.createElement('div');
		document.body.appendChild(host);
		const root = createRoot(host);
		await act(async () => {
			root.render(React.createElement(JotaiProvider, { store }, React.createElement(Probe)));
		});
		mounted.push({ unmount: () => root.unmount(), host });
		assert.deepEqual(results[results.length - 1], ['internalName']);

		const mark = results.length;
		await act(async () => setForm(null));
		await act(async () => setForm(second));
		await act(async () => pause(invalidFieldReadDebounceMs + 50));
		assert.equal(
			results.slice(mark).some((list) => list.length === 1 && list[0] === 'internalName'),
			false
		);
		assert.deepEqual(results[results.length - 1], []);
	});
});
