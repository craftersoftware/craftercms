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

/*
 * Constants the shared worker (`src/shared-worker.ts`) and the modules it imports (`services/auth`, `utils/ajax`) need.
 * They live here, in a module with no imports, because `utils/constants` also creates the component registry, which
 * imports UI code (the missing-icon component, so React and MUI) and loads the MUI icon table with a dynamic import.
 * Importing `utils/constants` from the worker made its rollup build emit more than one chunk, which fails because the
 * worker is a single file, and would put UI code in a worker that has no DOM. `utils/constants` re-exports everything
 * here, so the rest of the app and plugins (`craftercms.utils.constants`) keep using it as before.
 *
 * Modules in the worker's import graph must import from this module, not `utils/constants`. `rollup.config.mjs` fails
 * the worker build if the graph reaches a dynamic import or an MUI icon again. See craftersoftware/craftercms#9658.
 */

export const UNDEFINED: undefined = void 0;

export const SHARED_WORKER_NAME = 'CrafterCMS-Worker';
// Time before the session expires at which the user is warned (WCAG 2.1 SC 2.2.1 requires at least 20 seconds).
// The expiry compared with the client clock is client-local, derived from the server's seconds remaining, so clock
// skew does not eat into those 20 seconds.
export const SESSION_TIMEOUT_WARNING_MS = 60 * 1000;
export const XSRF_TOKEN_HEADER_NAME = 'X-XSRF-TOKEN';
