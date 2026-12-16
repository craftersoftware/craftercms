/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import type { CrafterCMSGlobal } from './craftercms';

// Types only, no runtime code: the global `craftercms` and `window.craftercms` that a plugin reads, typed from the type
// the global is built from (`export const craftercms: CrafterCMSGlobal` in ./craftercms.ts), not a copy of it. Decided
// 15 Dec 2026 (#9655): plugins need no `@ts-ignore`. The `var` is what makes the bare `craftercms` identifier resolve (an
// `interface Window` member alone types only `window.craftercms`).
//
// Why a module of its own (W21): it used to be in ./craftercms.ts, next to `export const craftercms`. tsc accepts that
// (`var` in `declare global` is a different declaration space from the module's), but Babel, which Vite 8 / Rolldown
// runs on `src` (`@rolldown/plugin-babel`, ui/app/vite.config.mts), reports "Identifier 'craftercms' has already been
// declared" and fails `yarn build`. Here nothing else declares the name. tsc emits this file to `build_tsc` as
// `craftercmsGlobal.d.ts`, which `index.d.ts` re-exports the type from (src/index.tsx): importing the package root, or a
// deep path whose typings lead to it (`utils/dialogs` does), brings the global in. Checked with a consumer program.
declare global {
	interface Window {
		craftercms: CrafterCMSGlobal;
	}
	// eslint-disable-next-line no-var
	var craftercms: CrafterCMSGlobal;
}

export type { CrafterCMSGlobal };
