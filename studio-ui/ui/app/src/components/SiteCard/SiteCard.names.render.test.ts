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
 * The description tooltip repeats the heading's own text. Without describeChild, MUI puts that text in an
 * aria-label, so the heading's name is the label instead of its contents. describeChild leaves the name as
 * the visible text. The title attribute MUI would set while the tip is closed is cleared, so the same text
 * is not also the description.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider, createIntl } = await import('react-intl');
const { SiteCard } = await import('./SiteCard.tsx');

const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });
const description = 'A sample project';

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
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	mounted.push({ unmount: () => root.unmount(), host });
	const site = {
		id: 'editorial',
		uuid: 'u1',
		name: 'Editorial',
		description,
		state: 'INITIALIZING' as const
	};
	await act(async () => {
		root.render(
			React.createElement(
				RawIntlProvider,
				{ value: intl },
				React.createElement(SiteCard, {
					site,
					onSiteClick() {},
					onDeleteSiteClick() {},
					onEditSiteClick() {},
					onDuplicateSiteClick() {},
					onPublishButtonClick() {}
				})
			)
		);
	});
	return host;
}

describe('site card description name', () => {
	it('names the description heading with its text and not a duplicate label', async () => {
		const host = await render();
		const heading = host.querySelector<HTMLElement>('h2.cardSubtitle');
		assert.equal(heading?.textContent, description);
		assert.equal(heading?.getAttribute('aria-label'), null);
		assert.equal(heading?.getAttribute('aria-labelledby'), null);
		assert.equal(heading?.hasAttribute('title'), false);
		await act(async () => {
			heading?.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 200));
		});
		assert.equal(document.querySelectorAll('[role="tooltip"]').length, 1, 'the tooltip did not open');
		assert.equal(heading?.getAttribute('aria-label'), null);
		assert.equal(heading?.getAttribute('aria-labelledby'), null);
		const describedBy = heading?.getAttribute('aria-describedby');
		assert.ok(describedBy, 'the open tooltip does not describe the heading');
		assert.equal(document.getElementById(describedBy)?.textContent, description);
	});
});
