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
 * unless aria-labelledby points at that heading. Package details are stubbed: the groups live in the review
 * form, and the item list is not part of this check.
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
				availableActions: PACKAGE_APPROVE_AND_REJECT,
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

const radiogroup = (host: HTMLElement, name: string) =>
	Array.from(host.querySelectorAll<HTMLElement>('[role="radiogroup"]')).find((group) => accessibleName(group) === name);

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
