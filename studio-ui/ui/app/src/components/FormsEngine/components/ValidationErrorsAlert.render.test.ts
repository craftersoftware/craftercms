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
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act, useCallback } = await import('react');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { default: ValidationErrorsAlert } = await import('./ValidationErrorsAlert.tsx');
const { FormValidationLiveRegion } = await import('./FormValidationLiveRegion.tsx');
const { FormValidationAnnouncerContext } = await import('../lib/fieldA11y.ts');

const intl = createTestIntl();

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

async function render(props: Record<string, unknown>) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	let shown = 0;
	const announcements: string[] = [];
	// The form keeps this callback stable. A new function each render would announce again.
	const announce = (message: string) => announcements.push(message);
	const tree = (next: Record<string, unknown>) =>
		React.createElement(
			RawIntlProvider,
			{ value: intl as never },
			React.createElement(
				FormValidationAnnouncerContext.Provider,
				{ value: announce },
				React.createElement(ValidationErrorsAlert, { onShow: () => shown++, ...next } as never)
			)
		);
	const update = async (next: Record<string, unknown>) => {
		await act(async () => {
			root.render(tree(next));
		});
	};
	await update(props);
	mounted.push({ unmount: () => root.unmount(), host });
	return { host, shown: () => shown, announcements, update };
}

const text = (host: HTMLElement) => host.querySelector('[role="note"]')?.textContent ?? '';
const buttonName = (host: HTMLElement) => {
	const button = host.querySelector('button');
	return { button, label: button?.getAttribute('aria-label'), name: button?.textContent ?? '' };
};

describe('ValidationErrorsAlert', () => {
	it('explains the draft when there are validation errors', async () => {
		const one = await render({ count: 1 });
		assert.match(
			text(one.host),
			/^The form has a validation error\. This will save as a draft until the error is fixed\./
		);
		assert.equal(one.host.querySelector('svg')?.getAttribute('data-testid'), 'WarningAmberRoundedIcon');
		const many = await render({ count: 3 });
		assert.match(text(many.host), /^The form has 3 validation errors\./);
	});

	it('names the missing fields with whatever the content type calls them, with no article', async () => {
		const both = await render({
			count: 0,
			minimumRequirements: { copy: 'both', fileName: 'Page URL', internalName: 'Apple' }
		});
		assert.match(text(both.host), /^Page URL and Apple are required to save this content\./);
		const fileName = await render({
			count: 0,
			minimumRequirements: { copy: 'fileName', fileName: 'Upload name', internalName: 'Label' }
		});
		assert.match(text(fileName.host), /^Upload name is required to save this content\./);
		const internal = await render({
			count: 0,
			minimumRequirements: { copy: 'internalName', fileName: 'File Name', internalName: 'Item' }
		});
		assert.match(text(internal.host), /^Item is required to save this content\./);
		assert.doesNotMatch(text(internal.host), /\ban? Item\b/i);
	});

	it('replaces the draft wording when the minimum is missing', async () => {
		const { host } = await render({
			count: 2,
			minimumRequirements: { copy: 'internalName', fileName: 'File Name', internalName: 'Internal Name' }
		});
		assert.doesNotMatch(text(host), /draft/i);
	});

	it('labels Show with the field name and calls back when clicked', async () => {
		const { host, shown } = await render({ count: 1, fieldName: 'Page URL' });
		const { button, label, name } = buttonName(host);
		assert.equal(label, null);
		assert.equal(name, 'Show Page URL');
		await act(async () => {
			button?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		assert.equal(shown(), 1);
	});

	it('falls back to a generic Show label without a field name', async () => {
		const { host } = await render({ count: 1 });
		const { label, name } = buttonName(host);
		assert.equal(label, null);
		assert.equal(name, 'Show the field');
	});

	it('points describedby at the sentence only and announces when the wording variant changes', async () => {
		const draft = 'The form has a validation error. This will save as a draft until the error is fixed.';
		const { host, announcements, update } = await render({
			id: 'save-blocker',
			count: 1,
			fieldName: 'Internal Name'
		});
		const note = host.querySelector('[role="note"]');
		const described = host.querySelector('#save-blocker');
		assert.equal(note?.getAttribute('role'), 'note');
		assert.equal(note?.id, '');
		assert.equal(described?.textContent, draft);
		assert.equal(described?.querySelector('button'), null);
		assert.deepEqual(announcements, [draft]);
		await update({ id: 'save-blocker', count: 1, fieldName: 'Page URL' });
		assert.deepEqual(announcements, [draft]);
		const many = 'The form has 3 validation errors. This will save as a draft until the errors are fixed.';
		await update({ id: 'save-blocker', count: 3, fieldName: 'Page URL' });
		await update({ id: 'save-blocker', count: 4, fieldName: 'Page URL' });
		assert.equal(host.querySelector('#save-blocker')?.textContent, many.replace('3', '4'));
		assert.deepEqual(announcements, [draft]);
		const blocked = 'Internal Name is required to save this content.';
		await update({
			id: 'save-blocker',
			count: 4,
			fieldName: 'Internal Name',
			minimumRequirements: { copy: 'internalName', fileName: 'File Name', internalName: 'Internal Name' }
		});
		assert.deepEqual(announcements, [draft, blocked]);
		assert.equal(host.querySelector('#save-blocker')?.textContent, blocked);
		assert.doesNotMatch(host.querySelector('#save-blocker')?.textContent ?? '', /Show/);
		await update({
			id: 'save-blocker',
			count: 9,
			fieldName: 'Internal Name',
			minimumRequirements: { copy: 'internalName', fileName: 'File Name', internalName: 'Internal Name' }
		});
		assert.deepEqual(announcements, [draft, blocked]);
		const fileName = 'Page URL is required to save this content.';
		await update({
			id: 'save-blocker',
			count: 9,
			fieldName: 'Page URL',
			minimumRequirements: { copy: 'fileName', fileName: 'Page URL', internalName: 'Internal Name' }
		});
		const both = 'Page URL and Title are required to save this content.';
		await update({
			id: 'save-blocker',
			count: 9,
			fieldName: 'Page URL',
			minimumRequirements: { copy: 'both', fileName: 'Page URL', internalName: 'Title' }
		});
		const draftAgain = 'The form has 2 validation errors. This will save as a draft until the errors are fixed.';
		await update({ id: 'save-blocker', count: 2, fieldName: 'Page URL' });
		assert.deepEqual(announcements, [draft, blocked, fileName, both, draftAgain]);
	});

	it('speaks a blur announcement, then the blocker sentence after the invalid-field debounce', async () => {
		// The live region drops an announcement made within 40ms of the previous one. The blocker
		// mounts after the form's 300ms invalid-field debounce, so a field blur that already landed
		// is not cancelled by the sentence.
		const host = document.createElement('div');
		document.body.appendChild(host);
		const root = createRoot(host);
		const liveRegionRef: { current: { announce(message: string): void } | null } = { current: null };
		const blurMessage = 'Internal Name: Internal Name is required.';
		function Harness(props: { showAlert: boolean }) {
			const announce = useCallback((message: string) => liveRegionRef.current?.announce(message), []);
			return React.createElement(
				RawIntlProvider,
				{ value: intl as never },
				React.createElement(
					FormValidationAnnouncerContext.Provider,
					{ value: announce },
					props.showAlert
						? React.createElement(ValidationErrorsAlert, {
								id: 'save-blocker',
								count: 0,
								fieldName: 'Internal Name',
								minimumRequirements: {
									copy: 'internalName',
									fileName: 'File Name',
									internalName: 'Internal Name'
								},
								onShow() {}
							})
						: null,
					React.createElement(FormValidationLiveRegion, { ref: liveRegionRef })
				)
			);
		}
		await act(async () => {
			root.render(React.createElement(Harness, { showAlert: false }));
		});
		mounted.push({ unmount: () => root.unmount(), host });
		await act(async () => {
			liveRegionRef.current?.announce(blurMessage);
		});
		await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 50)));
		const region = () => host.querySelector('[role="status"]');
		assert.equal(region()?.textContent, blurMessage);
		await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 250)));
		assert.equal(region()?.textContent, blurMessage);
		await act(async () => {
			root.render(React.createElement(Harness, { showAlert: true }));
		});
		assert.equal(region()?.textContent, '');
		await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 50)));
		assert.equal(region()?.textContent, 'Internal Name is required to save this content.');
		assert.doesNotMatch(region()?.textContent ?? '', /Show/);
	});
});
