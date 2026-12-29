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
 * The origins the preview iframe loads from, which are the only senders the guest bus listens to (#9655, spec W5 and
 * W13; decision D-44). `Host` builds the iframe URL from `guestBase` (site pages) and `previewLandingBase` (the landing
 * page), both from `state.env`. In production both are Studio's own origin, as Studio proxies the preview; in
 * development they come from `VITE_GUEST_BASE` and `VITE_PREVIEW_LANDING` and are usually another origin (Studio on the
 * dev server, the preview on Crafter's port), so the configured bases are compared, not `window.origin`. A relative
 * base resolves against `baseUrl`; one that isn't a URL is left out.
 */
export function previewOriginsOf(bases: string[], baseUrl: string): Set<string> {
	const origins = new Set<string>();
	for (const base of bases) {
		try {
			origins.add(new URL(base, baseUrl).origin);
		} catch {
			// Not a URL: no origin to accept.
		}
	}
	return origins;
}

/**
 * Whether a `message` event is one the guest bus should act on: a Studio message (`meta.craftercms`, which the guest's
 * `communicator.ts` adds) posted by the preview iframe's window from one of the preview origins. Messages that any other
 * window can post (a page that opened Studio, an iframe the previewed site embeds from another origin) are ignored, since
 * the bus acts on them as the guest: opening forms (`SHOW_EDIT_DIALOG`), changing the previewed item, and so on.
 *
 * The origin alone is not enough (D-44, review on #9680): in production the preview origin is Studio's own, so any
 * same-origin window or frame (a popup Studio opened, a frame nested inside the preview) would pass. The guest posts
 * with `window.parent.postMessage` (guest `utils/communicator.ts`), so its messages always come from the iframe Host
 * renders, and `event.source` must be that iframe's `contentWindow`. A missing window (no iframe yet) accepts nothing:
 * without the `previewWindow` check, a `null` source (a `MessageEvent` dispatched on `window` by script) would match it.
 */
export function isPreviewMessage(
	event: Pick<MessageEvent, 'data' | 'origin' | 'source'>,
	previewOrigins: Set<string>,
	previewWindow: MessageEventSource | null | undefined
): boolean {
	return (
		Boolean(event.data?.meta?.craftercms) &&
		previewOrigins.has(event.origin) &&
		Boolean(previewWindow) &&
		event.source === previewWindow
	);
}
