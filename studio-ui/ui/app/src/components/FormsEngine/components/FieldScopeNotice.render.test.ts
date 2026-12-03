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
 * The scope notice is a note, not a live region. It speaks only after the author uses its toggle.
 * Mount, a parent re-render, a drawer remount and a Save reveal stay silent, so none of them can
 * replace "Cannot save yet" in the form announcer's single 40 ms slot.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act, useCallback } = await import('react');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { atom, createStore, Provider: JotaiProvider } = await import('jotai');
const { FieldScopeNotice } = await import('./TableOfContents.tsx');
const { FormValidationLiveRegion } = await import('./FormValidationLiveRegion.tsx');
const { FormValidationAnnouncerContext } = await import('../lib/fieldA11y.ts');
const { StableFormContext } = await import('../lib/formsEngineContext.ts');
const { createFormVisibilityAtoms, openFullForm } = await import('../lib/formVisibility.ts');

const intl = createTestIntl();
const fieldIds = ['title_s', 'body_s', 'summary_s'];
const scoped = {
	active: { fieldIds: ['title_s'], repeatItem: null },
	launch: { fieldIds: ['title_s'], repeatItem: null }
};
const showing = 'Showing 1 of 3 fields';
const showingAll = 'Showing all 3 fields';

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function form(initial = scoped) {
	const store = createStore();
	const atoms = {
		...createFormVisibilityAtoms(initial),
		relevanceVersion: atom(0)
	};
	const stable = {
		atoms,
		props: null,
		formControllerState: null,
		itemFormMode: null
	};
	return { store, atoms, stable };
}

async function renderNotice() {
	const { store, atoms, stable } = form();
	const announcements: string[] = [];
	const announce = (message: string) => announcements.push(message);
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const tree = (props: { notice: boolean; tick: number }) =>
		React.createElement(
			RawIntlProvider,
			{ value: intl as never },
			React.createElement(
				JotaiProvider,
				{ store },
				React.createElement(
					StableFormContext.Provider,
					{ value: stable as never },
					React.createElement(
						FormValidationAnnouncerContext.Provider,
						{ value: announce },
						React.createElement('span', { 'data-tick': props.tick }),
						props.notice ? React.createElement(FieldScopeNotice, { countFieldIds: fieldIds }) : null
					)
				)
			)
		);
	const update = async (props: { notice: boolean; tick: number }) => {
		await act(async () => {
			root.render(tree(props));
		});
	};
	await update({ notice: true, tick: 0 });
	mounted.push({ unmount: () => root.unmount(), host });
	return { host, announcements, update, store, atoms };
}

describe('FieldScopeNotice', () => {
	it('is a note and speaks only after the author uses its toggle', async () => {
		const { host, announcements, update } = await renderNotice();
		const note = host.querySelector('[role="note"]');
		assert.equal(note?.getAttribute('role'), 'note');
		assert.equal(note?.querySelector('p, .MuiTypography-root')?.textContent, showing);
		assert.equal(host.querySelector('button')?.textContent, 'Open full form');
		assert.deepEqual(announcements, []);

		await update({ notice: true, tick: 1 });
		assert.deepEqual(announcements, []);

		await update({ notice: false, tick: 1 });
		await update({ notice: true, tick: 2 });
		assert.equal(host.querySelector('[role="note"]')?.textContent?.includes(showing), true);
		assert.deepEqual(announcements, []);

		const open = host.querySelector('button');
		assert.equal(open?.textContent, 'Open full form');
		await act(async () => {
			open?.click();
		});
		assert.deepEqual(announcements, [showingAll]);
		assert.equal(host.querySelector('button')?.textContent, 'Back to selected fields');

		await act(async () => {
			host.querySelector('button')?.click();
		});
		assert.deepEqual(announcements, [showingAll, showing]);
	});

	it('leaves a Save count in the live region when the reveal opens the full form', async () => {
		const { store, atoms, stable } = form();
		const host = document.createElement('div');
		document.body.appendChild(host);
		const root = createRoot(host);
		const liveRegionRef: { current: { announce(message: string): void } | null } = { current: null };
		const saveCount = 'Cannot save yet. 1 field needs attention';
		function Harness() {
			const announce = useCallback((message: string) => liveRegionRef.current?.announce(message), []);
			return React.createElement(
				RawIntlProvider,
				{ value: intl as never },
				React.createElement(
					JotaiProvider,
					{ store },
					React.createElement(
						StableFormContext.Provider,
						{ value: stable as never },
						React.createElement(
							FormValidationAnnouncerContext.Provider,
							{ value: announce },
							React.createElement(FieldScopeNotice, { countFieldIds: fieldIds }),
							React.createElement(FormValidationLiveRegion, { ref: liveRegionRef })
						)
					)
				)
			);
		}
		await act(async () => {
			root.render(React.createElement(Harness));
		});
		mounted.push({ unmount: () => root.unmount(), host });
		const region = () => host.querySelector('[role="status"]');
		assert.equal(region()?.textContent, '');
		await act(async () => {
			liveRegionRef.current?.announce(saveCount);
			store.set(atoms.formVisibility, openFullForm(store.get(atoms.formVisibility)));
		});
		assert.equal(host.querySelector('[role="note"]')?.textContent?.includes(showingAll), true);
		await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 50)));
		assert.equal(region()?.textContent, saveCount);
	});
});
