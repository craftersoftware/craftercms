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
 * Sign-in contrast (WCAG 2.1 SC 1.4.3 and 1.4.11), measured two ways:
 *
 * - Computed style of the dialog paper, the recovery link, the Log In button and the error
 *   banner, rendered with CrafterThemeProvider. Channels are the integers the browser paints.
 * - Hover has no computed style here, so the button's hover wash
 *   (`alpha(primary.main, action.hoverOpacity)`) is composited on that paper.
 *
 * Before, the paper was an 80% wash over cogs.jpg, on top of the Dialog's 50% black backdrop.
 * The darkest photo pixel under that stack is still about #cdcdcc (primary text 3.31:1). The audit
 * sample was #0068DA on #cecece, 3.34:1. In dark mode the wash plus the elevation overlay renders
 * from about #2b2b2b to #3f3f3f. On #3f3f3f the link is 4.15:1 at rest and 3.70:1 on hover.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { Theme } from '@mui/material/styles';

const hostGlobals = globalThis as typeof globalThis & {
	localStorage?: Storage;
	ShadowRoot?: typeof window.ShadowRoot;
	CustomEvent?: typeof window.CustomEvent;
	XMLHttpRequest?: typeof XMLHttpRequest;
};
hostGlobals.localStorage ??= window.localStorage;
// MUI's focus trap checks `instanceof ShadowRoot`. jsdom defines it on window, not on globalThis.
hostGlobals.ShadowRoot ??= window.ShadowRoot;
// Node already defines CustomEvent. jsdom's document rejects that copy, so replace it.
hostGlobals.CustomEvent = window.CustomEvent;

/** The languages request fires on mount. A failed XHR would surface as an unhandled observable error. */
class LanguagesXhr extends window.EventTarget {
	status = 200;
	readyState = 4;
	responseType = '';
	withCredentials = false;
	response: unknown = null;
	responseText = '';
	upload = new window.EventTarget();
	open() {}
	setRequestHeader() {}
	abort() {}
	getAllResponseHeaders() {
		return 'content-type: application/json';
	}
	send() {
		const body = { response: { languages: [] } };
		this.response = this.responseType === 'json' ? body : JSON.stringify(body);
		this.responseText = JSON.stringify(body);
		queueMicrotask(() => this.dispatchEvent(new window.Event('load')));
	}
}
hostGlobals.XMLHttpRequest = LanguagesXhr as unknown as typeof XMLHttpRequest;
window.XMLHttpRequest = LanguagesXhr as unknown as typeof XMLHttpRequest;

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useTheme, createTheme } = await import('@mui/material/styles');
const { IntlProvider } = await import('react-intl');
const { default: CrafterThemeProvider } = await import('../CrafterThemeProvider/CrafterThemeProvider.tsx');
const { LoginViewContainer } = await import('./LoginView.tsx');
const palette = (await import('../../styles/palette.ts')).default;

interface Rgb {
	r: number;
	g: number;
	b: number;
	a: number;
}

const parse = (colour: string): Rgb => {
	const m = colour.match(/rgba?\(([^)]+)\)/);
	if (m) {
		const p = m[1]
			.split(/[ ,/]+/)
			.filter(Boolean)
			.map(Number);
		return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
	}
	const h = colour.replace('#', '');
	const s = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
	return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16), a: 1 };
};

/** Source-over, then the integer channels the browser flattens to. */
const over = (top: Rgb, bottom: Rgb): Rgb => ({
	r: Math.round(top.r * top.a + bottom.r * (1 - top.a)),
	g: Math.round(top.g * top.a + bottom.g * (1 - top.a)),
	b: Math.round(top.b * top.a + bottom.b * (1 - top.a)),
	a: 1
});

const luminance = ({ r, g, b }: Rgb) => {
	const f = (v: number) => {
		v /= 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

const ratio = (fg: string, bg: string) => {
	const background = parse(bg);
	const foreground = over(parse(fg), background);
	const a = luminance(foreground);
	const b = luminance(background);
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

const paint = (top: string, bottom: string) => {
	const mixed = over(parse(top), parse(bottom));
	return `rgb(${mixed.r}, ${mixed.g}, ${mixed.b})`;
};

/** jsdom leaves `var(--token)` in place. MUI puts the used colour in that custom property. */
const usedColor = (element: HTMLElement, property: 'color' | 'backgroundColor') => {
	const value = getComputedStyle(element)[property];
	const variable = value.match(/var\((--[^,)]+)/)?.[1];
	if (!variable) {
		return value;
	}
	const resolved = getComputedStyle(element).getPropertyValue(variable).trim();
	assert.ok(resolved && !resolved.startsWith('var('), `${property} ${value} did not resolve (${resolved})`);
	return resolved;
};

const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function setColorScheme(mode: 'light' | 'dark') {
	window.matchMedia = ((query: string) => ({
		matches: mode === 'dark' && query.includes('prefers-color-scheme: dark'),
		media: query,
		onchange: null,
		addListener() {},
		removeListener() {},
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent() {
			return false;
		}
	})) as typeof window.matchMedia;
}

function Capture(props: { onTheme(theme: Theme): void }) {
	props.onTheme(useTheme());
	return null;
}

async function renderSignIn(mode: 'light' | 'dark') {
	setColorScheme(mode);
	window.history.pushState(null, '', '/studio/login?error=1');
	let theme: Theme;
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const { createElement } = React;
	await act(async () => {
		root.render(
			createElement(
				CrafterThemeProvider,
				null,
				createElement(
					IntlProvider,
					{ locale: 'en', messages: {}, onError() {} },
					createElement(Capture, {
						onTheme: (value) => {
							theme = value;
						}
					}),
					createElement(LoginViewContainer, {
						xsrfToken: 'token',
						xsrfParamName: '_csrf',
						passwordRequirementsMinComplexity: 4
					})
				)
			) as never
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	const paper = document.querySelector<HTMLElement>('.MuiDialog-paper');
	assert.ok(paper, 'sign-in paper');
	assert.ok(theme, 'theme');
	// MUI 9 marks scroll="body" on the container (`MuiDialog-scrollBody`), not on the paper.
	const scroller = paper.parentElement;
	assert.ok(
		scroller instanceof HTMLElement && scroller.classList.contains('MuiDialog-scrollBody'),
		scroller?.className
	);
	const scrollerStyle = getComputedStyle(scroller);
	assert.equal(scrollerStyle.display, 'flex');
	assert.ok(
		scrollerStyle.justifyContent === 'safe center' || scrollerStyle.justifyContent === 'center',
		scrollerStyle.justifyContent
	);
	return { theme, paper };
}

describe('sign-in paper before the opaque surface', () => {
	it('primary text on the measured light panel is under 4.5:1', () => {
		const audit = ratio(palette.blue.main, '#cecece');
		const photo = ratio(palette.blue.main, '#cdcdcc');
		assert.ok(audit < 4.5, `audit sample ${audit.toFixed(2)}:1`);
		assert.ok(photo < 4.5, `darkest photo pixel ${photo.toFixed(2)}:1`);
		assert.ok(Math.abs(audit - 3.34) < 0.02, `audit ratio was ${audit.toFixed(2)}:1`);
		assert.ok(ratio(palette.red.main, '#cdcdcc') < 4.5, 'error text on the wash');
	});

	it('dark link on the old wash over a white photo pixel is under 4.5:1', () => {
		// Photo, then the Dialog's 50% black backdrop, then the 80% black paper and its elevation overlay.
		// That stack is about #2b2b2b on a black pixel and #3f3f3f on a white one.
		const theme = createTheme({ palette: { mode: 'dark', primary: { main: palette.blue.tint } } });
		const panel = '#3f3f3f';
		const rest = ratio(theme.palette.primary.main, panel);
		const hovered = paint(theme.alpha(theme.palette.primary.main, theme.palette.action.hoverOpacity), panel);
		const hover = ratio(theme.palette.primary.main, hovered);
		assert.ok(Math.abs(rest - 4.15) < 0.02, `rest ${rest.toFixed(2)}:1`);
		assert.ok(rest < 4.5, `rest ${rest.toFixed(2)}:1`);
		assert.ok(Math.abs(hover - 3.7) < 0.02, `hover ${hover.toFixed(2)}:1 on ${hovered}`);
		assert.ok(hover < 4.5, `hover ${hover.toFixed(2)}:1 on ${hovered}`);
	});
});

describe('sign-in paper contrast (WCAG 2.1 AA)', () => {
	for (const mode of ['light', 'dark'] as const) {
		it(`${mode} text clears 4.5:1 on the rendered paper, including hover and the Log In button`, async () => {
			const { theme, paper } = await renderSignIn(mode);
			const surface = getComputedStyle(paper);
			const background = surface.backgroundColor;
			assert.equal(paper.style.getPropertyValue('--Paper-overlay'), 'none');
			assert.equal(surface.backgroundImage, 'none', surface.backgroundImage);
			assert.deepEqual(parse(background), parse(theme.palette.background.paper));

			const link = paper.querySelector<HTMLElement>('form .MuiButton-text');
			const submit = paper.querySelector<HTMLElement>('form .MuiButton-contained');
			const helper = paper.querySelector<HTMLElement>('.MuiInputLabel-root.Mui-error');
			const banner = paper.querySelector<HTMLElement>('[role="alert"]');
			assert.ok(link && submit && helper && banner);

			const linkColor = usedColor(link, 'color');
			const linkRatio = ratio(linkColor, background);
			const hoverWash = paint(theme.alpha(theme.palette.primary.main, theme.palette.action.hoverOpacity), background);
			const hoverRatio = ratio(linkColor, hoverWash);
			// Focus does not change the text colour. The indicator is this outline, drawn on the paper.
			const ring = ratio(String(theme.focusVisible?.outlineColor), background);
			const helperRatio = ratio(usedColor(helper, 'color'), background);
			const primaryText = ratio(theme.palette.text.primary, background);
			const secondaryText = ratio(theme.palette.text.secondary, background);
			const submitColor = usedColor(submit, 'color');
			const submitFill = usedColor(submit, 'backgroundColor');
			const submitRatio = ratio(submitColor, submitFill);
			// Light hover darkens the fill. Dark hover uses primary.light (CrafterThemeProvider).
			const submitHoverFill = mode === 'dark' ? theme.palette.primary.light : theme.palette.primary.dark;
			const submitHoverRatio = ratio(submitColor, submitHoverFill);
			const bannerColor = usedColor(banner, 'color');
			const bannerFill = usedColor(banner, 'backgroundColor');
			const bannerRatio = ratio(bannerColor, bannerFill);

			assert.ok(linkRatio > 4.5, `${mode} link ${linkColor} on ${background} is ${linkRatio.toFixed(2)}:1`);
			assert.ok(hoverRatio > 4.5, `${mode} link hover on ${hoverWash} is ${hoverRatio.toFixed(2)}:1`);
			assert.ok(ring >= 3, `${mode} focus ring is ${ring.toFixed(2)}:1`);
			assert.ok(helperRatio > 4.5, `${mode} error helper is ${helperRatio.toFixed(2)}:1`);
			assert.ok(primaryText > 4.5, `${mode} text.primary is ${primaryText.toFixed(2)}:1`);
			assert.ok(secondaryText > 4.5, `${mode} text.secondary is ${secondaryText.toFixed(2)}:1`);
			assert.ok(submitRatio > 4.5, `${mode} Log In ${submitColor} on ${submitFill} is ${submitRatio.toFixed(2)}:1`);
			assert.ok(
				submitHoverRatio > 4.5,
				`${mode} Log In hover on ${submitHoverFill} is ${submitHoverRatio.toFixed(2)}:1`
			);
			assert.ok(
				bannerRatio > 4.5,
				`${mode} error banner ${bannerColor} on ${bannerFill} is ${bannerRatio.toFixed(2)}:1`
			);
		});
	}
});
