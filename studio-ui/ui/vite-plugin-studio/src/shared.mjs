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
 * Which imports a plugin reads from Studio instead of bundling (craftersoftware/craftercms#9655, spec D3), and how to
 * recognise a module of one of them inside `node_modules` (used to catch a shared library that got bundled anyway).
 */

/**
 * `@craftercms/studio-ui` paths. With a contract map (the installed studio-ui's `contract.json`, see src/contract.mjs)
 * the contract ones are read from Studio and the others are bundled; without one, all of them are read from Studio.
 */
export const studioUiSpecifier = /^@craftercms\/studio-ui(\/.*)?$/;

/**
 * The libraries Studio provides to plugins through `craftercms.modules`, and so the ones a plugin never bundles: this is
 * the one list the preset's rules are built from (craftersoftware/craftercms#9655, spec D3 and the shared-library
 * policy). The set is what 4.x plugins already got from `craftercms.libs` (React, React DOM, MUI, emotion, react-redux,
 * react-intl, rxjs), plus the `@mui` and `@emotion` entry points the spec's vendor list adds.
 *
 * - `specifier`: the import specifier the registry is read with.
 * - `subpaths`: also every deeper path of the package (`@mui/material/Button`, `@emotion/css/create-instance`,
 *   `rxjs/ajax`, `rxjs/webSocket`). Left out for packages whose deep paths are private (`react-intl/src/...`).
 *   `rxjs` has it because the check for a shared library that was bundled anyway works per package: a bundled
 *   `rxjs/ajax` would be reported as a mistake, and would also carry a second `Observable`.
 *
 * Why react-intl, react-redux and rxjs are here: they carry React context or singleton state (`IntlProvider`,
 * the redux `Provider`'s store context, `Observable`/`Subject` identity). A plugin bundling its own copy reads an empty
 * context under Studio's providers ("[React Intl] Could not find required `intl` object") and its observables don't
 * mix with Studio's. They were externalised in the examples' Rollup config before the preset.
 *
 * Not here on purpose: `@mui/icons-material` (Studio holds no icons synchronously, so icons stay bundled) and
 * `@reduxjs/toolkit` (Studio's legacy global only has `createAction` of it, so sharing it would break `createSlice`).
 *
 * Studio's side: the registry that implements these specifiers is `app/src/env/modules.ts` (craftersoftware/craftercms#9655,
 * W4); `app/src/utils/pluginSharedLibraries.test.ts` fails when this list and what Studio provides drift apart.
 */
export const sharedLibraries = [
	{ specifier: 'react' },
	{ specifier: 'react/jsx-runtime' },
	{ specifier: 'react/jsx-dev-runtime' },
	{ specifier: 'react-dom' },
	{ specifier: 'react-dom/client' },
	{ specifier: 'react-intl' },
	{ specifier: 'react-redux' },
	{ specifier: 'rxjs', subpaths: true },
	{ specifier: '@mui/material', subpaths: true },
	{ specifier: '@mui/system', subpaths: true },
	{ specifier: '@mui/utils', subpaths: true },
	{ specifier: '@emotion/react', subpaths: true },
	{ specifier: '@emotion/styled', subpaths: true },
	{ specifier: '@emotion/css', subpaths: true },
	{ specifier: '@emotion/cache', subpaths: true }
];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Matchers for the import specifiers that Studio provides at runtime: {@link sharedLibraries} and every
 * `@craftercms/studio-ui` path. A plugin never bundles these, so the page runs one copy of each.
 */
export const defaultShared = [
	...sharedLibraries.map(
		({ specifier, subpaths }) => new RegExp(`^${escapeRegExp(specifier)}${subpaths ? '(/.*)?' : ''}$`)
	),
	studioUiSpecifier
];

// The package is the one after the last `node_modules` of the path (the greedy `.*`): in
// `node_modules/widget/node_modules/react/index.js` (a nested install) and in
// `node_modules/.pnpm/react@19.0.0/node_modules/react/index.js` (pnpm) the module is React's, not `widget`'s or `.pnpm`'s.
// Reading the first one would let a bundled React through the "bundled anyway" check of index.mjs.
const nodeModulesPackage = /^.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)([\\/].*)?$/;

/** Maps a module id inside `node_modules` back to the import specifier that would have resolved to it. */
export function specifierOfInstalledModule(id) {
	const match = nodeModulesPackage.exec(id);
	if (!match) return null;
	return match[1].replace('\\', '/') + (match[2] ?? '').replace(/\\/g, '/');
}
