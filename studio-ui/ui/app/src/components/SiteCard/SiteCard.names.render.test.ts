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
 * is not also the description. The tip opens only when the subtitle is clipped, so a hover on text that
 * already fits does not describe the heading with itself.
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

function headingOf(host: HTMLElement) {
	const heading = host.querySelector<HTMLElement>('h2.cardSubtitle');
	assert.ok(heading, 'description heading');
	return heading;
}

// jsdom has no layout. These stand in for a clipped or fitting subtitle.
function setBox(el: HTMLElement, scroll: number, client: number, axis: 'width' | 'height') {
	const scrollName = axis === 'width' ? 'scrollWidth' : 'scrollHeight';
	const clientName = axis === 'width' ? 'clientWidth' : 'clientHeight';
	Object.defineProperty(el, scrollName, { configurable: true, value: scroll });
	Object.defineProperty(el, clientName, { configurable: true, value: client });
}

function assertNameIsTheText(heading: HTMLElement) {
	assert.equal(heading.textContent, description);
	assert.equal(heading.getAttribute('aria-label'), null);
	assert.equal(heading.getAttribute('aria-labelledby'), null);
	assert.equal(heading.hasAttribute('title'), false);
}

async function hover(heading: HTMLElement) {
	await act(async () => {
		heading.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
	});
	// MUI waits enterDelay (100ms) before opening.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 200));
	});
}

describe('site card description name', () => {
	it('names the description heading with its text and describes it only when the line is clipped', async () => {
		const host = await render();
		const heading = headingOf(host);
		assertNameIsTheText(heading);
		// Line-clamp clips vertically. Widths match, so a scrollWidth-only check would miss this.
		setBox(heading, 40, 20, 'height');
		setBox(heading, 100, 100, 'width');
		await hover(heading);
		assert.equal(document.querySelectorAll('[role="tooltip"]').length, 1, 'the tooltip did not open');
		assert.equal(heading.getAttribute('aria-label'), null);
		assert.equal(heading.getAttribute('aria-labelledby'), null);
		assert.equal(heading.hasAttribute('title'), false);
		const describedBy = heading.getAttribute('aria-describedby');
		assert.ok(describedBy, 'the open tooltip does not describe the heading');
		assert.equal(document.getElementById(describedBy)?.textContent, description);
	});

	it('opens for a subtitle that overflows sideways', async () => {
		const host = await render();
		const heading = headingOf(host);
		setBox(heading, 200, 100, 'width');
		setBox(heading, 20, 20, 'height');
		await hover(heading);
		assert.equal(document.querySelectorAll('[role="tooltip"]').length, 1, 'the tooltip did not open');
		assert.equal(heading.getAttribute('aria-label'), null);
		assert.equal(heading.textContent, description);
	});

	it('does not describe a subtitle that already fits', async () => {
		const host = await render();
		const heading = headingOf(host);
		setBox(heading, 100, 100, 'width');
		setBox(heading, 20, 20, 'height');
		await hover(heading);
		assert.equal(document.querySelector('[role="tooltip"]'), null, 'hover opened the tooltip');
		assert.equal(heading.getAttribute('aria-describedby'), null);
		assertNameIsTheText(heading);
	});
});
