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

export * from './components';

export * from './models';

// The type of the `window.craftercms` global, and with it the `declare global { interface Window { craftercms } }` of
// env/craftercmsGlobal.ts, which reaches a plugin's TypeScript program through this entry of the published typings
// (decided 15 Dec 2026 (#9655)). Plugins no longer need `@ts-ignore` to read `craftercms`. Derived, not copied: it is
// the type the global is built from (`export const craftercms: CrafterCMSGlobal`), so it cannot drift. A plugin that
// imports only deep paths adds `/// <reference types="@craftercms/studio-ui" />` (see scripts/README.md).
export type { CrafterCMSGlobal } from './env/craftercmsGlobal';
