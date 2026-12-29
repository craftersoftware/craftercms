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
 * The Action and Scheduling headings are visible text outside each radio group. The group itself has no name
 * unless aria-labelledby points at that heading. Selecting Reject must also leave keyboard focus on that
 * radio so Up can return to Approve. Canned Comments used to take focus as soon as the reject fields
 * mounted. jsdom does not move a native radio group on ArrowDown, so Down and Up focus the next radio
 * and Space selects it, matching the browser outcome. Package details are stubbed: the groups and the
 * review form live here, and the item list is not part of this check.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, it } from 'node:test';

const packageDetailsStub = 'data:text/javascript,package-details-stub';
const packageDetailsSource = `export function PackageDetails(props) {
	return props.reviewActions ?? null;
}
export default PackageDetails;
`;
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (
			specifier === '../PackageDetailsDialog/PackageDetails' &&
			context.parentURL?.endsWith('/PublishingPackageReviewDialogContainer.tsx')
		) {
			return { url: packageDetailsStub, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		return url === packageDetailsStub
			? { format: 'module', source: packageDetailsSource, shortCircuit: true }
			: nextLoad(url, context);
	}
});

// MUI feature-detects ShadowRoot on mount. The shared DOM setup does not expose it.
globalThis.ShadowRoot ??= window.ShadowRoot ?? class ShadowRoot {};

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider, createIntl } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { EnhancedDialogContext } = await import('../EnhancedDialog/useEnhancedDialogContext.ts');
const { accessibleName } = await import('../../../test/accessibleName.ts');

// Approve and reject, so neither action is pre-selected and Scheduling stays hidden until Approve.
const PACKAGE_APPROVE_AND_REJECT = 0b11;
const PACKAGE_REJECT_ONLY = 0b10;

let availableActions = PACKAGE_APPROVE_AND_REJECT;

class FakeXhr extends EventTarget {
	status = 200;
	statusText = 'OK';
	readyState = 4;
	responseType = '';
	response: unknown = null;
	responseText = '';
	upload = new EventTarget();
	open() {}
	setRequestHeader() {}
	getAllResponseHeaders() {
		return 'content-type: application/json';
	}
	getResponseHeader() {
		return 'application/json';
	}
	abort() {}
	send() {
		const body = {
			response: { code: 0 },
			package: {
				id: 7,
				approvalState: 'SUBMITTED',
				schedule: null,
				reviewer: null,
				reviewerComment: null,
				availableActions,
				packageType: 'ITEM'
			}
		};
		this.response = this.responseType === 'json' ? body : JSON.stringify(body);
		this.responseText = JSON.stringify(body);
		setTimeout(() => this.dispatchEvent(new Event('load')), 0);
	}
}
(window as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;
(globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;

// rxjs/ajax reads XMLHttpRequest when the publishing service loads, so the fake is installed first.
const { PublishingPackageReviewDialogContainer } = await import('./PublishingPackageReviewDialogContainer.tsx');

// The real createIntl, so a message without an id fails the test instead of getting one made up.
const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	availableActions = PACKAGE_APPROVE_AND_REJECT;
	await act(async () => {
		for (const { unmount, host } of mounted.splice(0)) {
			unmount();
			host.remove();
		}
	});
});

async function render() {
	const store = configureStore({
		reducer: {
			sites: (state = { active: 'editorial' }) => state,
			// No active environment, so the dialog does not fetch canned rejection comments.
			env: (state = { activeEnvironment: '' }) => state,
			uiConfig: (state = { publishing: { submissionCommentMaxLength: 500 } }) => state
		},
		middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false })
	});
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	await act(async () => {
		root.render(
			React.createElement(
				Provider,
				{ store },
				React.createElement(
					RawIntlProvider,
					{ value: intl },
					React.createElement(
						EnhancedDialogContext.Provider,
						{
							value: {
								updateSubmittingOrHasPendingChanges() {},
								onClose() {}
							}
						},
						React.createElement(PublishingPackageReviewDialogContainer, {
							packageId: 7,
							onClose() {}
						})
					)
				)
			)
		);
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 50));
	});
	return host;
}

const radio = (host: HTMLElement, value: string) =>
	host.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`);

const radiogroup = (host: HTMLElement, name: string) =>
	Array.from(host.querySelectorAll<HTMLElement>('[role="radiogroup"]')).find((group) => accessibleName(group) === name);

const cannedComments = (host: HTMLElement) =>
	Array.from(host.querySelectorAll<HTMLElement>('[role="combobox"]')).find(
		(control) => accessibleName(control) === 'Canned Comments'
	);

const rejectComment = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>('textarea[name="rejectComment"]');

const focused = (element: Element | null | undefined) => document.activeElement === element;

async function press(element: HTMLElement, key: string) {
	await act(async () => {
		element.focus();
		element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
		if (key === ' ') {
			element.dispatchEvent(new window.KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
			element.click();
		}
	});
}

async function selectRadio(from: HTMLInputElement, to: HTMLInputElement, arrow: 'ArrowDown' | 'ArrowUp') {
	await press(from, arrow);
	await press(to, ' ');
}

function tabbableAfter(host: HTMLElement, current: HTMLElement) {
	const nodes = Array.from(
		host.querySelectorAll<HTMLElement>(
			'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
		)
	).filter((element) => element.tabIndex >= 0 && !element.hasAttribute('disabled'));
	const index = nodes.indexOf(current);
	return index >= 0 ? nodes[index + 1] : undefined;
}

describe('review publishing package radio groups', () => {
	it('names the Action and Scheduling radio groups from their headings', async () => {
		const host = await render();
		const approve = host.querySelector<HTMLInputElement>('input[type="radio"][value="approve"]');
		assert.ok(approve, 'the Approve option did not render');
		await act(async () => {
			approve.click();
		});
		assert.ok(radiogroup(host, 'Action'), 'expected a radiogroup named Action');
		assert.ok(radiogroup(host, 'Scheduling'), 'expected a radiogroup named Scheduling');
		assert.equal(host.querySelectorAll('[role="radiogroup"]').length, 2);
	});
});

describe('review publishing package keyboard focus', () => {
	it('keeps focus on Reject after Approve → Reject → Approve', async () => {
		const host = await render();
		const approve = radio(host, 'approve');
		const reject = radio(host, 'reject');
		assert.ok(approve, 'the Approve option did not render');
		assert.ok(reject, 'the Reject option did not render');

		await press(approve, ' ');
		assert.equal(approve.checked, true);
		assert.equal(focused(approve), true);
		assert.ok(radiogroup(host, 'Action'), 'expected a radiogroup named Action');
		assert.ok(radiogroup(host, 'Scheduling'), 'expected a radiogroup named Scheduling');

		await selectRadio(approve, reject, 'ArrowDown');
		assert.equal(reject.checked, true);
		assert.equal(approve.checked, false);
		assert.equal(focused(reject), true, 'selecting Reject moved focus off the radio');
		assert.ok(cannedComments(host), 'Canned Comments did not appear after Reject');
		assert.equal(focused(cannedComments(host)), false);
		const reason = rejectComment(host);
		assert.ok(reason, 'the rejection reason field did not appear');
		assert.equal(reason.required, true);
		assert.equal(radiogroup(host, 'Scheduling'), undefined);

		await selectRadio(reject, approve, 'ArrowUp');
		assert.equal(approve.checked, true);
		assert.equal(reject.checked, false);
		assert.equal(focused(approve), true, 'selecting Approve moved focus off the radio');
		assert.ok(radiogroup(host, 'Action'), 'expected a radiogroup named Action');
		assert.ok(radiogroup(host, 'Scheduling'), 'Scheduling should be named when it returns');
	});

	it('places Canned Comments next in tab order after Reject', async () => {
		const host = await render();
		const approve = radio(host, 'approve');
		const reject = radio(host, 'reject');
		assert.ok(approve && reject);
		await press(approve, ' ');
		await selectRadio(approve, reject, 'ArrowDown');
		assert.equal(focused(reject), true);
		assert.equal(
			tabbableAfter(host, reject) === cannedComments(host),
			true,
			'Canned Comments should be the next tab stop after Reject'
		);
	});

	it('does not move initial focus to Canned Comments when only Reject is available', async () => {
		availableActions = PACKAGE_REJECT_ONLY;
		const host = await render();
		const reject = radio(host, 'reject');
		assert.ok(reject, 'the Reject option did not render');
		assert.equal(radio(host, 'approve'), null);
		assert.equal(reject.checked, true);
		const comments = cannedComments(host);
		assert.ok(comments, 'Canned Comments did not appear for a reject-only package');
		assert.equal(
			focused(comments),
			false,
			'opening a reject-only package should leave initial focus with the dialog, not Canned Comments'
		);
		assert.equal(rejectComment(host)?.required, true);
		assert.ok(radiogroup(host, 'Action'), 'expected a radiogroup named Action');
	});
});
