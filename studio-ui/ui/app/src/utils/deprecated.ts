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
 * The one way Studio tells a plugin that an API it uses is going away (craftersoftware/craftercms#9655; decided 15 Dec
 * 2026 (#9655), after WordPress's `_deprecated_function()` and VS Code's deprecation notices in the API docs: one
 * uniform message naming what, since when, until when, and the replacement). Plugin authors then see the same sentence
 * for every API scheduled for removal, and new deprecations use this and not another mechanism. It does not replace every
 * existing warning: the version-mismatch and shared-id notices of services/plugin.ts are not deprecations, and the
 * `CrafterCMSNext` proxy of env/codebase-bridge.tsx has no removal date (see there).
 *
 * Versions are PRODUCT versions (`since: '5.0'`, `removedIn: '6.0'`, CrafterCMS releases as users know them), not the
 * npm version of `@craftercms/studio-ui` (whose 6.x ships in CrafterCMS 5.x).
 *
 * Where it is used, and where it is NOT (owner's decision of 8 Dec 2026, D17, reaffirmed 15 Dec 2026): only for plugin-facing
 * APIs that are scheduled for removal in CrafterCMS 6.0, called from the shim itself. The `window.craftercms` global and the legacy
 * `services`, `utils` and `components` paths that `craftercms.modules` serves from it ("provided but not promised", D15)
 * stay through 5.x WITHOUT per-access runtime warnings: the build-time warning of `@craftercms/vite-plugin-studio` is
 * the signal for those. Never call it on a path that Studio's own code runs, or every user's console fills up.
 *
 * Style: a plain `console.warn`, once per name per page session, like the other plugin notices of Studio (the version
 * mismatch, the shared descriptor id and the conflicting exports in services/plugin.ts). There is no grouped or
 * structured log to join: D17 only dropped the legacy chunk, and the consolidated notice style is still open (#9656,
 * spec W9). When W9 settles it, this is the single place to change.
 */

// Names already reported on this page. Module scope, so it lasts for the page session and no longer; a reload warns again.
const warned = new Set<string>();

export interface DeprecationInfo {
	/** The CrafterCMS (product) release that deprecated it, as users know it (`5.0`); not an npm version. */
	since: string;
	/** The release that removes it (`6.0`). */
	removedIn: string;
	/** What to use instead. */
	alternative: string;
	/** Extra advice, appended to the message (how to migrate, where to read more). */
	hint?: string;
}

/**
 * Warns, once per `name` per page session, that `name` is deprecated:
 * `<name> is deprecated since <since> and will be removed in <removedIn>. Use <alternative> instead.` plus the `hint`.
 */
export function deprecated(name: string, { since, removedIn, alternative, hint }: DeprecationInfo): void {
	if (warned.has(name)) return;
	warned.add(name);
	console.warn(
		`${name} is deprecated since ${since} and will be removed in ${removedIn}. Use ${alternative} instead.${hint ? ` ${hint}` : ''}`
	);
}

export default deprecated;
