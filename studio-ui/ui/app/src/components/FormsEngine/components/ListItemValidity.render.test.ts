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
 * An invalid list row keeps its colour change, shows an error icon, and exposes a visually hidden cue that names the
 * failing fields and messages.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { atom, createStore, Provider: JotaiProvider } = await import('jotai');
const { StableFormContext } = await import('../lib/formsEngineContext.ts');
const { ListItemValidity } = await import('./ListItemValidity.tsx');
import type { FieldValidityState } from '../lib/validators.ts';

const intl = createTestIntl();

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function hiddenInvalidCue(host: HTMLElement) {
	return [...host.querySelectorAll('span')].find((span) => (span.textContent ?? '').startsWith('Invalid item')) ?? null;
}

async function render(invalid: boolean) {
	const initial: FieldValidityState = invalid
		? {
				isValid: false,
				messages: [],
				invalidItems: [
					{
						key: 'row-1',
						fields: [{ fieldId: 'internal-name', fieldName: 'Internal Name', messages: ['exceeds max length'] }]
					}
				]
			}
		: { isValid: true, messages: [] };
	const baseAtom = atom(initial);
	const validationAtom = atom(async (get) => get(baseAtom));
	const store = createStore();
	await store.get(validationAtom);
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				RawIntlProvider,
				{ value: intl as never },
				React.createElement(
					JotaiProvider,
					{ store },
					React.createElement(
						StableFormContext.Provider,
						{
							value: {
								atoms: { validationByFieldId: { features_o: validationAtom } }
							} as never
						},
						React.createElement(ListItemValidity, {
							fieldId: 'features_o',
							itemKey: 'row-1',
							primary: 'Row label'
						})
					)
				)
			)
		);
	});
	// Derived validity unwraps asynchronously; wait for the invalid cue when expected.
	if (invalid) {
		await act(async () => {
			await new Promise<void>((resolve) => {
				const deadline = Date.now() + 2000;
				const tick = () => {
					if (hiddenInvalidCue(host) || Date.now() > deadline) resolve();
					else setTimeout(tick, 10);
				};
				tick();
			});
		});
	}
	mounted.push({ unmount: () => root.unmount(), host });
	return { host, store, baseAtom, validationAtom };
}

describe('ListItemValidity accessible cue', () => {
	it('omits the icon and hidden invalid cue when the row is valid', async () => {
		const { host } = await render(false);
		assert.equal(host.textContent?.includes('Invalid item'), false);
		assert.equal(hiddenInvalidCue(host), null);
		assert.equal(host.querySelector('svg'), null);
		assert.equal(host.querySelector('[aria-label*="Invalid item"]'), null);
		assert.match(host.textContent ?? '', /Row label/);
	});

	it('renders an error icon and a hidden cue that names the failing field and message', async () => {
		const { host } = await render(true);
		const cue = hiddenInvalidCue(host);
		assert.ok(cue);
		assert.equal(cue.getAttribute('aria-hidden'), null);
		assert.equal(cue.textContent, 'Invalid item\nInternal Name: exceeds max length');
		const icon = host.querySelector('svg');
		assert.ok(icon);
		assert.equal(icon.getAttribute('aria-hidden'), 'true');
		// Cue is visually hidden text in the name, not an aria-label (Tooltip must not reintroduce that).
		assert.equal(host.querySelector('[aria-label*="Invalid item"]'), null);
		assert.match(host.textContent ?? '', /Row label/);
	});

	it('never opens a tooltip or sets a title attribute on a valid row', async () => {
		const { host } = await render(false);
		const row = host.querySelector<HTMLElement>('[role="button"]');
		assert.ok(row);
		await act(async () => {
			row.focus();
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 50));
		});
		assert.equal(document.body.querySelector('[role="tooltip"]'), null);
		assert.equal(row.hasAttribute('title'), false);
		assert.equal(row.hasAttribute('aria-describedby'), false);
	});

	it('anchors the tooltip on the focusable row so keyboard focus shows the failing-field detail', async () => {
		const { host } = await render(true);
		const row = host.querySelector<HTMLElement>('[role="button"]');
		assert.ok(row);
		assert.equal(row.tabIndex, 0);
		await act(async () => {
			row.focus();
		});
		await act(async () => {
			// MUI Tooltip defaults to a 100 ms enterDelay on focus.
			await new Promise((resolve) => setTimeout(resolve, 150));
		});
		const tooltip = document.body.querySelector('[role="tooltip"]');
		assert.ok(tooltip);
		assert.match(tooltip.textContent ?? '', /Invalid item\nInternal Name: exceeds max length/);
		// The visually hidden cue is already in the row's accessible name, so the tooltip must not duplicate it via aria-describedby.
		assert.equal(row.hasAttribute('aria-describedby'), false);
	});

	it('clears the error icon, hidden cue, and tooltip when a row transitions from invalid back to valid', async () => {
		const { host, store, baseAtom, validationAtom } = await render(true);
		assert.ok(hiddenInvalidCue(host));
		assert.ok(host.querySelector('svg'));

		await act(async () => {
			store.set(baseAtom, { isValid: true, messages: [] });
			await store.get(validationAtom);
		});
		await act(async () => {
			await new Promise<void>((resolve) => {
				const deadline = Date.now() + 2000;
				const tick = () => {
					if (!hiddenInvalidCue(host) || Date.now() > deadline) resolve();
					else setTimeout(tick, 10);
				};
				tick();
			});
		});

		assert.equal(hiddenInvalidCue(host), null);
		assert.equal(host.querySelector('svg'), null);
		const row = host.querySelector<HTMLElement>('[role="button"]');
		assert.ok(row);
		await act(async () => {
			row.focus();
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 150));
		});
		assert.equal(document.body.querySelector('[role="tooltip"]'), null);
	});
});
