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
 * Project cards used to be a fixed 340px, which plus the global sidebar made the Projects page 600px wide
 * at the 320px reflow viewport. jsdom does not apply media queries or layout, so this checks the CSS the
 * card and the grid emit: fluid up to 340px, in both grid and list (compact) views, light and dark.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

class FakeXhr extends EventTarget {
	status = 404;
	readyState = 4;
	responseType = '';
	response: unknown = null;
	responseText = '';
	upload = new EventTarget();
	open() {}
	setRequestHeader() {}
	getAllResponseHeaders() {
		return '';
	}
	getResponseHeader() {
		return null;
	}
	abort() {}
	send() {
		setTimeout(() => this.dispatchEvent(new Event('error')), 0);
	}
}
Object.assign(window, { XMLHttpRequest: FakeXhr });
Object.assign(globalThis, { XMLHttpRequest: FakeXhr });

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RawIntlProvider } = await import('react-intl');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { SiteCard } = await import('./SiteCard.tsx');
const { SiteCardSkeleton } = await import('./SiteCardSkeleton/SiteCardSkeleton.tsx');
const { SitesGrid } = await import('../SitesGrid/SitesGrid.tsx');
const { SitesGridSkeleton } = await import('../SitesGrid/SitesGridSkeleton/SitesGridSkeleton.tsx');

const intl = createTestIntl();
const site = {
	id: 'editorial',
	uuid: 'u1',
	name: 'Editorial',
	description: 'A sample project with a long description that must stay on the card',
	state: 'INITIALIZING' as const
};

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function cssText(classNames: string[]): string {
	const names = classNames.filter(Boolean).map((name) => `.${name}`);
	return Array.from(document.styleSheets)
		.flatMap((sheet) => {
			try {
				return Array.from(sheet.cssRules);
			} catch {
				return [];
			}
		})
		.map((rule) => rule.cssText.replace(/\s+/g, ''))
		.filter((text) => names.some((name) => text.includes(name)))
		.join('\n');
}

async function render(node: React.ReactElement, mode: 'light' | 'dark' = 'light') {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				ThemeProvider,
				{ theme: createTheme({ palette: { mode } }) },
				React.createElement(RawIntlProvider, { value: intl as never }, node)
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

function assertFluidCard(card: HTMLElement) {
	const css = cssText([...card.classList]);
	assert.match(css, /(?:^|[{;])width:100%/);
	assert.match(css, /max-width:340px/);
	assert.match(css, /min-width:0/);
	assert.doesNotMatch(css, /(?:^|[{;])width:340px/);
	assert.equal(getComputedStyle(card).maxWidth, '340px');
}

describe('project card reflow', () => {
	for (const mode of ['light', 'dark'] as const) {
		for (const compact of [false, true]) {
			it(`keeps a ${compact ? 'list' : 'grid'} card within 340px (${mode})`, async () => {
				const host = await render(
					React.createElement(SiteCard, {
						site,
						compact,
						onSiteClick() {},
						onDeleteSiteClick() {},
						onEditSiteClick() {},
						onDuplicateSiteClick() {},
						onPublishButtonClick() {}
					}),
					mode
				);
				const card = host.querySelector<HTMLElement>('.MuiCard-root');
				assert.ok(card);
				assertFluidCard(card);
				assert.equal(getComputedStyle(card).display, compact ? 'flex' : 'block');
			});

			it(`keeps a ${compact ? 'list' : 'grid'} skeleton within 340px (${mode})`, async () => {
				const host = await render(React.createElement(SiteCardSkeleton, { compact }), mode);
				const card = host.querySelector<HTMLElement>('.MuiCard-root');
				assert.ok(card);
				assertFluidCard(card);
			});
		}
	}

	it('lets grid cells shrink inside the row and keeps the 340px basis', async () => {
		const host = await render(
			React.createElement(SitesGrid, {
				sites: [site, { ...site, id: 'another', uuid: 'u2', name: 'Another' }],
				currentView: 'grid',
				disabledSitesLookup: {},
				onSiteClick() {},
				onDeleteSiteClick() {},
				onEditSiteClick() {},
				onDuplicateSiteClick() {},
				onPublishButtonClick() {}
			})
		);
		const items = host.querySelectorAll<HTMLElement>('.MuiGrid-container > .MuiGrid-root');
		assert.equal(items.length, 2);
		for (const item of items) {
			const css = cssText([...item.classList]);
			// Whitespace is stripped, so `flex: 0 1 340px` is `flex:01340px`.
			assert.match(css, /flex:01340px/);
			assert.match(css, /max-width:100%/);
		}
		const section = host.querySelector('section');
		assert.ok(section);
		const sectionCss = cssText([...section.classList]);
		assert.match(sectionCss, /min-width:0/);
		assert.match(sectionCss, /max-width:100%/);
	});

	it('sizes loading cells the same way in the list view', async () => {
		const host = await render(React.createElement(SitesGridSkeleton, { numOfItems: 2, currentView: 'list' }));
		const items = host.querySelectorAll<HTMLElement>('.MuiGrid-container > .MuiGrid-root');
		assert.equal(items.length, 2);
		const css = cssText([...items[0].classList]);
		assert.match(css, /flex:01340px/);
		assert.match(css, /max-width:100%/);
		const card = items[0].querySelector<HTMLElement>('.MuiCard-root');
		assert.ok(card);
		assertFluidCard(card);
		assert.equal(getComputedStyle(card).display, 'flex');
	});
});
