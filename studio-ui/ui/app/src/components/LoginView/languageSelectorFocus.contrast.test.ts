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
 * Sign-in language selector focus ring (WCAG 2.1 SC 1.4.11 applied to 2.4.7).
 *
 * The ring colour, the label colour and the dialog scrim are computed styles of a button using
 * `languageSelectorSx`, rendered with CrafterThemeProvider. The photo extremes are a full scan of
 * `studio-ui/static-assets/images/cogs.jpg` (1920×1281): #FFFFFF at (765, 563) and #010000 at
 * (1344, 689). Cover-scaling cannot pass those luminances. The scrim is the dialog backdrop
 * composited over each extreme, which is the surface the control is actually drawn on.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { focusRingColor, focusRingOffset, focusRingWidth } from '../../styles/focusRing.ts';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useTheme } = await import('@mui/material/styles');
const { default: Button } = await import('@mui/material/Button');
const { default: Dialog } = await import('@mui/material/Dialog');
const { default: CrafterThemeProvider } = await import('../CrafterThemeProvider/CrafterThemeProvider.tsx');
const { languageSelectorSx } = await import('./languageSelectorSx.ts');

const hostGlobals = globalThis as typeof globalThis & {
	localStorage?: Storage;
	ShadowRoot?: typeof window.ShadowRoot;
};
hostGlobals.localStorage ??= window.localStorage;
// MUI's focus trap checks `instanceof ShadowRoot`. jsdom defines it on window, not on globalThis.
hostGlobals.ShadowRoot ??= window.ShadowRoot;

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
const usedColor = (element: HTMLElement, property: 'color' | 'backgroundColor' | 'outlineColor') => {
	const value = getComputedStyle(element)[property];
	const variable = value.match(/var\((--[^,)]+)/)?.[1];
	if (!variable) {
		return value;
	}
	const resolved = getComputedStyle(element).getPropertyValue(variable).trim();
	assert.ok(resolved && !resolved.startsWith('var('), `${property} ${value} did not resolve (${resolved})`);
	return resolved;
};

// Full scan of cogs.jpg. Cover-scaling the photo cannot exceed these luminances.
const PHOTO_LIGHTEST = '#FFFFFF';
const PHOTO_DARKEST = '#010000';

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

function ModeProbe(props: { onMode(mode: string): void }) {
	props.onMode(useTheme().palette.mode);
	return null;
}

async function renderSelector(mode: 'light' | 'dark') {
	setColorScheme(mode);
	let renderedMode = '';
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const { createElement } = React;
	await act(async () => {
		root.render(
			createElement(
				CrafterThemeProvider,
				null,
				createElement(ModeProbe, { onMode: (value: string) => (renderedMode = value) }),
				createElement(
					Dialog,
					{ open: true, transitionDuration: 0 },
					createElement(Button, { className: 'Mui-focusVisible', sx: languageSelectorSx }, 'Language')
				)
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	const button = document.body.querySelector<HTMLElement>('button.Mui-focusVisible');
	const backdrop = document.body.querySelector<HTMLElement>('.MuiBackdrop-root');
	assert.ok(button, 'language button');
	assert.ok(backdrop, 'dialog scrim');
	assert.equal(renderedMode, mode);
	return { button, backdrop };
}

// Quoted white and #fff/#ffffff, rgb(255,255,255), and theme refs such as palette.common.white.
const hardCodedWhite =
	/color:\s*(?:['"](?:white|#fff(?:fff)?|rgba?\(\s*255\s*,\s*255\s*,\s*255\b[^'"]*)['"]|rgba?\(\s*255\s*,\s*255\s*,\s*255\b|['"]?[\w?.]*common\.white)/i;

/** Index of the `>` that ends the opening tag at `open`. Skips `>` inside strings and `{...}`. */
function openingTagEnd(source: string, open: number): number {
	let brace = 0;
	let quote = '';
	for (let i = open + 1; i < source.length; i++) {
		const char = source[i];
		if (quote) {
			if (char === '\\') {
				i++;
			} else if (char === quote) {
				quote = '';
			}
			continue;
		}
		if (char === '"' || char === "'" || char === '`') {
			quote = char;
			continue;
		}
		if (char === '{') {
			brace++;
			continue;
		}
		if (char === '}') {
			brace = Math.max(0, brace - 1);
			continue;
		}
		if (char === '>' && brace === 0) {
			return i;
		}
	}
	return -1;
}

/** `<Button>` elements. `<ButtonGroup>` and `<ButtonBase>` are not included; `<Button />` ends at `/>`. */
function buttonElements(source: string): string[] {
	const elements: string[] = [];
	const openTag = /<Button\b/g;
	const closeTag = '</Button>';
	let match: RegExpExecArray | null;
	while ((match = openTag.exec(source))) {
		const open = match.index;
		const tagEnd = openingTagEnd(source, open);
		assert.ok(tagEnd > open, 'Button opening tag');
		if (source[tagEnd - 1] === '/') {
			elements.push(source.slice(open, tagEnd + 1));
			openTag.lastIndex = tagEnd + 1;
			continue;
		}
		const close = source.indexOf(closeTag, tagEnd);
		assert.ok(close > tagEnd, 'Button closing tag');
		const end = close + closeTag.length;
		elements.push(source.slice(open, end));
		openTag.lastIndex = end;
	}
	return elements;
}

describe('sign-in language selector on cogs.jpg (WCAG 2.1 SC 1.4.11)', () => {
	for (const mode of ['light', 'dark'] as const) {
		it(`${mode}: the focus ring is at least 3:1 on the lightest and darkest scrimmed pixels`, async () => {
			const { button, backdrop } = await renderSelector(mode);
			const style = getComputedStyle(button);
			const ring = usedColor(button, 'outlineColor');
			const label = usedColor(button, 'color');
			const scrim = usedColor(backdrop, 'backgroundColor');
			const lightest = paint(scrim, PHOTO_LIGHTEST);
			const darkest = paint(scrim, PHOTO_DARKEST);
			const onLight = ratio(ring, lightest);
			const onDark = ratio(ring, darkest);

			assert.equal(style.outlineStyle, 'solid');
			assert.equal(parseFloat(style.outlineWidth), focusRingWidth);
			assert.equal(parseFloat(style.outlineOffset), focusRingOffset);
			// Theme white over the 50% black scrim. Recorded: 3.95:1 and 20.97:1.
			assert.equal(onLight.toFixed(2), '3.95');
			assert.equal(onDark.toFixed(2), '20.97');
			assert.ok(onLight >= 3, `${ring} on ${lightest} is ${onLight.toFixed(2)}:1`);
			assert.ok(onDark >= 3, `${ring} on ${darkest} is ${onDark.toFixed(2)}:1`);

			// The label is the same white as the ring. The darkest pixel is 20.97:1, so a 4.5:1 check
			// there cannot fail and is not asserted. Measured at the sizes checked, the lightest pixel
			// under the label is 4.44:1 at 1366×768 and 4.48:1 at 600×800, with medians of about 5:1 or more.
			assert.equal(label, ring);
			// Resting background is the unset `--variant-textBg`, which the browser paints as transparent,
			// so the white label stays on the photo. jsdom leaves the var() in place.
			const textBg = style.getPropertyValue('--variant-textBg').trim();
			assert.equal(textBg, '');
			assert.ok(
				style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.backgroundColor === 'var(--variant-textBg)',
				style.backgroundColor
			);

			// The shared brand-blue ring does not clear 3:1 on both extremes, so this control cannot use it.
			for (const color of [focusRingColor.light, focusRingColor.dark]) {
				const worst = Math.min(ratio(color, lightest), ratio(color, darkest));
				assert.ok(worst < 3, `${mode} ${color} worst is ${worst.toFixed(2)}:1`);
			}
			assert.equal(ratio(focusRingColor.light, lightest).toFixed(2), '1.33');
			assert.equal(ratio(focusRingColor.dark, lightest).toFixed(2), '1.56');
		});
	}

	it('the language button uses this ring and has no inline style', () => {
		const source = readFileSync(new URL('./LoginView.tsx', import.meta.url), 'utf8');
		// These sit ahead of the Language Button. A prefix match or a self-closing tag that runs to the
		// next `</Button>` would pull them into its slice.
		const ahead =
			"<ButtonGroup><ButtonBase style={{ color: 'white' }} /></ButtonGroup>\n<Button style={{ color: 'white' }} />\n";
		const buttons = buttonElements(ahead + source);
		const language = buttons.filter((element) => element.includes('sx={languageSelectorSx}'));
		assert.equal(language.length, 1, 'Language Button using languageSelectorSx');
		const [element] = language;
		assert.ok(element.endsWith('</Button>'));
		assert.equal(element.includes('ButtonGroup'), false);
		assert.equal(element.includes('ButtonBase'), false);
		assert.deepEqual(
			buttons.filter((item) => item.endsWith('/>')),
			["<Button style={{ color: 'white' }} />"]
		);
		assert.match(element, /sx=\{languageSelectorSx\}/);
		assert.doesNotMatch(element, /\bstyle\s*=/);
		assert.doesNotMatch(element, hardCodedWhite);

		// Each of these, injected into this element, is what the guard above rejects.
		for (const variant of [
			"color: 'white'",
			'color: "white"',
			"color: '#fff'",
			"color: '#ffffff'",
			"color: '#FFF'",
			"color: '#FFFFFF'",
			'color: rgb(255,255,255)',
			'color: rgb(255, 255, 255)',
			"color: 'rgb(255, 255, 255)'",
			'color: rgba(255, 255, 255, 1)',
			'color: theme.palette.common.white',
			'color: palette.common.white',
			'color: common.white',
			"color: 'common.white'",
			'color: "common.white"'
		]) {
			const injected = element.replace('sx={languageSelectorSx}', `sx={languageSelectorSx} style={{ ${variant} }}`);
			assert.match(injected, hardCodedWhite, variant);
		}
	});
});
