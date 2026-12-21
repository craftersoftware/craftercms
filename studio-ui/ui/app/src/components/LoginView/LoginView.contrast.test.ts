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
 * - Keyboard focus on a contained button used to start MUI's persistent focus ripple (`currentColor`
 *   at 30% over the fill): 3.12:1 light and 4.35:1 dark on Log In. `MuiButton.defaultProps`
 *   disables that ripple; the theme ring remains the focus indicator.
 *
 * Before, the paper was an 80% wash over cogs.jpg, on top of the Dialog's 50% black backdrop.
 * The darkest photo pixel under that stack is still about #cdcdcc (primary text 3.31:1). The audit
 * sample was #0068DA on #cecece, 3.34:1. In dark mode the wash plus the elevation overlay renders
 * from about #2b2b2b to #3f3f3f. On #3f3f3f the link is 4.15:1 at rest and 3.70:1 on hover.
 *
 * The tint is checked on pure black and pure white. Blur is not part of that, and the Language
 * control is white on the photograph, outside the paper, so the tint cannot change its contrast.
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
const { serializeStyles } = await import('@emotion/serialize');
const { useTheme, createTheme } = await import('@mui/material/styles');
const { IntlProvider } = await import('react-intl');
const { default: CrafterThemeProvider } = await import('../CrafterThemeProvider/CrafterThemeProvider.tsx');
const { LoginViewContainer } = await import('./LoginView.tsx');
const { loginDialogPaperAlpha, loginDialogPaperProps } = await import('./loginDialogPaper.ts');
const palette = (await import('../../styles/palette.ts')).default;
const { focusRingColor, focusRingOffset, focusRingWidth } = await import('../../styles/focusRing.ts');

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
	return { theme, paper };
}

it('keeps the reflow and focus-scroll rules', async () => {
	const { paper } = await renderSignIn('light');
	// MUI 9 marks scroll="body" on the container (`MuiDialog-scrollBody`), not on the paper.
	const scroller = paper.parentElement;
	assert.ok(
		scroller instanceof HTMLElement && scroller.classList.contains('MuiDialog-scrollBody'),
		scroller?.className
	);
	assert.equal(getComputedStyle(scroller).display, 'flex');
	// jsdom keeps the `center` fallback. The safe-center rule is what has to be in the stylesheet:
	// accepting either computed value still passes if that `@supports` block is removed.
	// Emotion inserts with insertRule, so the style tag's text stays empty.
	const css = collectedCss();
	// The unprefixed declaration has to sit inside the @supports block. Matching `-webkit-justify-content`
	// or a plain `center` fallback still passes if that block is deleted.
	assert.match(
		css,
		/@supports\s*\(\s*justify-content:\s*safe center\s*\)\s*\{[^}]*[^-a-zA-Z]justify-content:\s*safe center/,
		'missing @supports (justify-content: safe center)'
	);
	// Focus scrolls a button's border box to the viewport edge. This margin is what keeps the ring
	// inside. A computed style of `0` still passes if the declaration is gone.
	const scrollMargin = focusRingWidth + focusRingOffset;
	assert.match(
		css,
		new RegExp(`\\.MuiButtonBase-root\\s*\\{[^}]*scroll-margin-block:\\s*${scrollMargin}px`),
		'missing dialog scroll-margin-block'
	);
	// A 300px floor at 320 CSS px forces horizontal overflow. The sheet drops the calc() wrapper, so
	// the inserted declaration is `min(300px, 100% - 64px)`. A bare `min-width:300px` does not match.
	assert.match(css, /min-width:\s*min\(\s*300px\s*,\s*100%\s*-\s*64px\s*\)/, 'missing panel min() width');
});

/** Rules Emotion inserted. `textContent` is empty when the sheet uses insertRule. */
function collectedCss() {
	const parts: string[] = [];
	const visit = (rules: CSSRuleList) => {
		for (const rule of rules) {
			parts.push(rule.cssText);
			const nested = (rule as CSSGroupingRule).cssRules;
			if (nested) {
				visit(nested);
			}
		}
	};
	for (const sheet of document.styleSheets) {
		try {
			visit(sheet.cssRules);
		} catch {
			// A sheet from another document is not readable.
		}
	}
	return parts.join('\n');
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
			const tint = theme.alpha(theme.palette.background.paper, loginDialogPaperAlpha[mode]);
			assert.deepEqual(parse(background), parse(tint));
			// Pure black behind light paper, pure white behind dark paper. Blur is not part of this.
			const worst = paint(background, mode === 'light' ? '#000000' : '#ffffff');
			if (mode === 'light') {
				const css = collectedCss();
				assert.match(css, /backdrop-filter:\s*blur\(16px\)\s*saturate\(1\.2\)/);
				// jsdom drops `-webkit-backdrop-filter` when it parses the sheet. Emotion still emits it.
				const paperSx = loginDialogPaperProps.sx;
				const paperStyle = typeof paperSx === 'function' ? paperSx(theme) : paperSx;
				const frost = serializeStyles([
					{
						backdropFilter: paperStyle.backdropFilter,
						WebkitBackdropFilter: paperStyle.WebkitBackdropFilter
					}
				]);
				assert.match(frost.styles, /-webkit-backdrop-filter:blur\(16px\) saturate\(1\.2\)/);
				assert.match(css, /@supports\s+not\s*\(\s*backdrop-filter:\s*blur\(1px\)\s*\)/);
				assert.match(css, /prefers-reduced-transparency:\s*reduce/);
				assert.match(css, /forced-colors:\s*active/);
			}

			const link = paper.querySelector<HTMLElement>('form .MuiButton-text');
			const submit = paper.querySelector<HTMLElement>('form .MuiButton-contained');
			const helper = paper.querySelector<HTMLElement>('.MuiInputLabel-root.Mui-error');
			const banner = paper.querySelector<HTMLElement>('[role="alert"]');
			const outline = paper.querySelector<HTMLElement>('.MuiOutlinedInput-notchedOutline');
			assert.ok(link && submit && helper && banner && outline);

			const linkColor = usedColor(link, 'color');
			const expectedLink = signInLinkColor(theme);
			assert.deepEqual(parse(linkColor), parse(expectedLink));
			const linkRatio = ratio(linkColor, worst);
			const hoverWash = paint(theme.alpha(linkColor, theme.palette.action.hoverOpacity), worst);
			const hoverRatio = ratio(linkColor, hoverWash);
			assert.equal(signInLinkHover(theme).textDecoration, 'underline');
			// Focus does not change the text colour. The indicator is this outline, drawn on the tint.
			const ring = ratio(String(theme.focusVisible?.outlineColor), worst);
			const helperColor = usedColor(helper, 'color');
			assert.deepEqual(parse(helperColor), parse(signInLabelColor(theme)));
			const helperRatio = ratio(helperColor, worst);
			const primaryText = ratio(theme.palette.text.primary, worst);
			const secondaryText = ratio(theme.palette.text.secondary, worst);
			// ?error=1 paints the error outline. The resting border is the paper rule (light) or the theme (dark).
			assert.deepEqual(parse(getComputedStyle(outline).borderTopColor), parse(theme.palette.error.main));
			const restingBorder = signInFieldBorder(theme);
			assert.equal(restingBorder, mode === 'light' ? theme.palette.text.secondary : theme.palette.border.control);
			const borderRatio = ratio(restingBorder, worst);
			const borderHoverRatio = ratio(theme.palette.text.primary, worst);
			const borderFocusRatio = ratio(theme.palette.primary.main, worst);
			const submitColor = usedColor(submit, 'color');
			const submitFill = usedColor(submit, 'backgroundColor');
			const submitRatio = ratio(submitColor, submitFill);
			// Light hover darkens the fill. Dark hover uses primary.light (CrafterThemeProvider).
			const submitHoverFill = mode === 'dark' ? theme.palette.primary.light : theme.palette.primary.dark;
			const submitHoverRatio = ratio(submitColor, submitHoverFill);
			const bannerColor = usedColor(banner, 'color');
			const bannerFill = usedColor(banner, 'backgroundColor');
			const bannerRatio = ratio(bannerColor, bannerFill);

			assert.ok(linkRatio > 4.5, `${mode} link ${linkColor} on ${worst} is ${linkRatio.toFixed(2)}:1`);
			assert.ok(hoverRatio > 4.5, `${mode} link hover on ${hoverWash} is ${hoverRatio.toFixed(2)}:1`);
			assert.ok(ring >= 3, `${mode} focus ring is ${ring.toFixed(2)}:1`);
			assert.ok(borderRatio >= 3, `${mode} field border on ${worst} is ${borderRatio.toFixed(2)}:1`);
			assert.ok(borderHoverRatio >= 3, `${mode} hovered field border is ${borderHoverRatio.toFixed(2)}:1`);
			assert.ok(borderFocusRatio >= 3, `${mode} focused field border is ${borderFocusRatio.toFixed(2)}:1`);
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

const TEXT = 4.5;
const NON_TEXT = 3;

function paperRules(theme: Theme) {
	const sx = loginDialogPaperProps.sx;
	return (typeof sx === 'function' ? sx(theme) : sx) as Record<string, Record<string, unknown> | string>;
}

/** The resting sign-in outline. Light overrides it on the paper; dark keeps the theme border. */
function signInFieldBorder(theme: Theme) {
	const rule = paperRules(theme)['& .MuiOutlinedInput-notchedOutline'];
	return (typeof rule === 'object' && (rule.borderColor as string)) || theme.palette.border.control;
}

/** Recovery link on the paper. Falls back to primary.main if the paper rule is removed. */
function signInLinkColor(theme: Theme) {
	const rule = paperRules(theme)['& form .MuiButton-text'];
	return (typeof rule === 'object' && (rule.color as string)) || theme.palette.primary.main;
}

function signInLinkHover(theme: Theme) {
	const rule = paperRules(theme)['& form .MuiButton-text'];
	const media = typeof rule === 'object' ? (rule['@media (hover: hover)'] as Record<string, unknown>) : undefined;
	const hover = media?.['&:hover'];
	return (typeof hover === 'object' && hover ? hover : {}) as { textDecoration?: string };
}

/** Error label on the paper. Falls back to error.main if the paper rule is removed. */
function signInLabelColor(theme: Theme) {
	const rule = paperRules(theme)['& .MuiInputLabel-root.Mui-error'];
	return (typeof rule === 'object' && (rule.color as string)) || theme.palette.error.main;
}

/**
 * Focused floating label on the paper. The recover view leaves it on the bare tint.
 * Falls back to primary.main if the paper rule is removed, which fails the floor.
 */
function signInFocusedLabelColor(theme: Theme) {
	const rule = paperRules(theme)['& .MuiInputLabel-root.Mui-focused'];
	return (typeof rule === 'object' && (rule.color as string)) || theme.palette.primary.main;
}

/** Error helper text on the tint. Falls back to error.main if the paper rule is removed. */
function signInErrorHelperColor(theme: Theme) {
	const rule = paperRules(theme)['& .MuiFormHelperText-root.Mui-error'];
	return (typeof rule === 'object' && (rule.color as string)) || theme.palette.error.main;
}

/** Pairs on the tint, over one backdrop. Text must clear 4.5; non-text must clear 3. */
function tintPairs(theme: Theme, alpha: number, backdrop: string) {
	const surface = paint(theme.alpha(theme.palette.background.paper, alpha), backdrop);
	const link = signInLinkColor(theme);
	const label = signInLabelColor(theme);
	const focusedLabel = signInFocusedLabelColor(theme);
	const errorHelper = signInErrorHelperColor(theme);
	const border = signInFieldBorder(theme);
	const hover = paint(theme.alpha(link, theme.palette.action.hoverOpacity), surface);
	const field = theme.palette.background.paper;
	const bannerFill = theme.palette.error.main;
	const bannerText =
		ratio(theme.palette.common.black, bannerFill) >= TEXT ? theme.palette.common.black : theme.palette.common.white;
	const submitHover = theme.palette.mode === 'dark' ? theme.palette.primary.light : theme.palette.primary.dark;
	const text = (name: string, value: number) => ({ name, value, text: true as const });
	const mark = (name: string, value: number) => ({ name, value, text: false as const });
	return [
		text('text.primary', ratio(theme.palette.text.primary, surface)),
		text('text.secondary', ratio(theme.palette.text.secondary, surface)),
		text('link', ratio(link, surface)),
		text('link hover', ratio(link, hover)),
		text('link focus', ratio(link, surface)),
		text('focused label', ratio(focusedLabel, surface)),
		// A focused error label matches both rules. The error rule is listed later, so it keeps labelColor.
		text('focused error label', ratio(label, surface)),
		text('helper', ratio(label, surface)),
		text('error helper', ratio(errorHelper, surface)),
		// Placeholder is text.secondary on the opaque field fill, not on the tint.
		text('placeholder on field', ratio(theme.palette.text.secondary, field)),
		text('label on field', ratio(label, field)),
		text('error banner', ratio(bannerText, bannerFill)),
		text('Log In', ratio(theme.palette.primary.contrastText, theme.palette.primary.main)),
		text('Log In hover', ratio(theme.palette.primary.contrastText, submitHover)),
		mark('border', ratio(border, surface)),
		mark('border hover', ratio(theme.palette.text.primary, surface)),
		mark('border focus', ratio(theme.palette.primary.main, surface)),
		mark('border error', ratio(theme.palette.error.main, surface)),
		mark('border on field', ratio(border, field)),
		mark('focus ring', ratio(String(theme.focusVisible?.outlineColor), surface)),
		mark('icon on field', ratio(theme.palette.action.active, field)),
		mark('banner icon', ratio(bannerText, bannerFill))
	];
}

function pairPasses(pair: { value: number; text: boolean }) {
	return pair.text ? pair.value > TEXT : pair.value >= NON_TEXT;
}

describe('sign-in tint floor', () => {
	it('stays at or above the worst-case alpha, so a lower tint fails', async () => {
		const themes: Theme[] = [];
		for (const mode of ['light', 'dark'] as const) {
			themes.push((await renderSignIn(mode)).theme);
		}
		for (const theme of themes) {
			const mode = theme.palette.mode;
			// Light over pure black, dark over pure white.
			const backdrop = mode === 'light' ? '#000000' : '#ffffff';
			const chosen = loginDialogPaperAlpha[mode];
			let floor = 1;
			let binding = '';
			for (let step = 500; step <= 1000; step++) {
				const alpha = step / 1000;
				const failing = tintPairs(theme, alpha, backdrop)
					.filter((pair) => !pairPasses(pair))
					.map((pair) => `${pair.name} ${pair.value.toFixed(2)}:1`);
				if (failing.length === 0) {
					floor = alpha;
					break;
				}
				binding = failing[0];
			}
			assert.ok(chosen >= floor, `${mode} tint ${chosen} is below ${floor} (${binding})`);
			const below = Math.round((chosen - 0.01) * 100) / 100;
			const stillFailing = tintPairs(theme, below, backdrop).some((pair) => !pairPasses(pair));
			assert.ok(stillFailing, `${mode} still passed at ${below}`);
		}
	});
});

/** Focus the way a keyboard does, so ButtonBase applies its focus-visible class and focus ripple. */
async function keyboardFocus(element: HTMLElement) {
	await act(async () => {
		document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
		element.focus();
		await new Promise((resolve) => setTimeout(resolve, 20));
	});
}

describe('enabled Log In button contrast (WCAG 2.1 SC 1.4.3)', () => {
	for (const mode of ['light', 'dark'] as const) {
		it(`${mode} default, hover, and keyboard focus stay at least 4.5:1`, async () => {
			window.localStorage.setItem('username', 'admin');
			window.localStorage.setItem('craftercms.admin.enableAnimations', 'true');
			const { theme, paper } = await renderSignIn(mode);
			const submit = paper.querySelector<HTMLButtonElement>('form .MuiButton-contained');
			assert.ok(submit, 'Log In button');
			assert.equal(submit.disabled, false);
			assert.equal(submit.textContent, 'Log In');
			assert.equal(theme.components?.MuiButton?.defaultProps?.disableFocusRipple, true);

			const submitColor = usedColor(submit, 'color');
			const submitFill = usedColor(submit, 'backgroundColor');
			const submitRatio = ratio(submitColor, submitFill);
			assert.ok(submitRatio >= 4.5, `${mode} Log In ${submitColor} on ${submitFill} is ${submitRatio.toFixed(2)}:1`);

			// Light hover darkens the fill. Dark hover uses primary.light (CrafterThemeProvider).
			const submitHoverFill = mode === 'dark' ? theme.palette.primary.light : theme.palette.primary.dark;
			const submitHoverRatio = ratio(submitColor, submitHoverFill);
			assert.ok(
				submitHoverRatio >= 4.5,
				`${mode} Log In hover on ${submitHoverFill} is ${submitHoverRatio.toFixed(2)}:1`
			);

			// MUI's focus ripple is `currentColor` (the label) under a 0.3 opacity. jsdom does not
			// composite that overlay into the button fill, so the wash is computed here: light 3.12:1,
			// dark 4.35:1. The live check is that keyboard focus does not mount the pulsating ripple.
			const label = parse(submitColor);
			const rippleWashRgb = over({ ...label, a: label.a * 0.3 }, parse(submitFill));
			const rippleWash = `rgb(${rippleWashRgb.r}, ${rippleWashRgb.g}, ${rippleWashRgb.b})`;
			const washedRatio = ratio(submitColor, rippleWash);
			assert.ok(
				washedRatio < 4.5,
				`${mode} focus-ripple wash ${submitColor} on ${rippleWash} is ${washedRatio.toFixed(2)}:1`
			);

			await keyboardFocus(submit);
			assert.equal(document.activeElement, submit);
			assert.match(submit.className, /Mui-focusVisible/);
			assert.equal(
				submit.querySelectorAll('.MuiTouchRipple-ripplePulsate, .MuiTouchRipple-childPulsate').length,
				0,
				`${mode} Log In still shows a keyboard-focus ripple`
			);

			const focusedColor = usedColor(submit, 'color');
			const focusedFill = usedColor(submit, 'backgroundColor');
			const focusedRatio = ratio(focusedColor, focusedFill);
			assert.ok(
				focusedRatio >= 4.5,
				`${mode} focused Log In ${focusedColor} on ${focusedFill} is ${focusedRatio.toFixed(2)}:1`
			);

			const style = getComputedStyle(submit);
			assert.equal(style.outlineStyle, 'solid');
			assert.equal(style.outlineWidth, `${focusRingWidth}px`);
			assert.deepEqual(parse(style.outlineColor), parse(focusRingColor[mode]));
			assert.equal(theme.focusVisible?.outlineColor, focusRingColor[mode]);
		});
	}
});

describe('credential alert timing', () => {
	it('draws the error on the first paint and inserts one alert afterwards', async () => {
		setColorScheme('light');
		window.history.pushState(null, '', '/studio/login?error=1');
		const host = document.createElement('div');
		document.body.appendChild(host);
		const root = createRoot(host);
		const { createElement } = React;
		const message = 'Incorrect username or password';
		// The reserved banner is attached inside a detached portal, so a MutationObserver on
		// document.body never sees it. Record the moment each banner paragraph enters the document.
		// #9376: a role="alert" that is already in the first paint is often ignored, and changing
		// attributes on that same node is not an insertion.
		const entered: { node: Element; role: string | null; hidden: string | null; username: boolean }[] = [];
		const seen = new Set<Element>();
		const stamp = () => {
			for (const node of document.querySelectorAll('p')) {
				if (seen.has(node) || !(node.textContent ?? '').includes(message)) {
					continue;
				}
				seen.add(node);
				entered.push({
					node,
					role: node.getAttribute('role'),
					hidden: node.getAttribute('aria-hidden'),
					username: document.querySelector('input[name="username"]') != null
				});
			}
		};
		const proto = Node.prototype;
		const appendChild = proto.appendChild;
		const insertBefore = proto.insertBefore;
		const removeChild = proto.removeChild;
		proto.appendChild = function <T extends Node>(node: T) {
			const result = appendChild.call(this, node) as T;
			stamp();
			return result;
		};
		proto.insertBefore = function <T extends Node>(node: T, child: Node | null) {
			const result = insertBefore.call(this, node, child) as T;
			stamp();
			return result;
		};
		proto.removeChild = function <T extends Node>(node: T) {
			const result = removeChild.call(this, node) as T;
			stamp();
			return result;
		};
		try {
			await act(async () => {
				root.render(
					createElement(
						CrafterThemeProvider,
						null,
						createElement(
							IntlProvider,
							{ locale: 'en', messages: {}, onError() {} },
							createElement(LoginViewContainer, {
								xsrfToken: 'token',
								xsrfParamName: '_csrf',
								passwordRequirementsMinComplexity: 4
							})
						)
					) as never
				);
			});
		} finally {
			proto.appendChild = appendChild;
			proto.insertBefore = insertBefore;
			proto.removeChild = removeChild;
		}
		mounted.push({ unmount: () => root.unmount(), host });
		assert.deepEqual(
			entered.map(({ role, hidden, username }) => ({ role, hidden, username })),
			[
				{ role: null, hidden: 'true', username: true },
				{ role: 'alert', hidden: null, username: true }
			]
		);
		assert.notEqual(entered[0].node, entered[1].node);
		assert.equal(entered[0].node.isConnected, false);
		assert.equal(entered[1].node.isConnected, true);
		assert.equal(document.querySelectorAll('[role="alert"]').length, 1);
	});
});
