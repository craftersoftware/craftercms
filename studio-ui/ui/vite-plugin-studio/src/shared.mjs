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
 * `@craftercms/studio-ui` paths. The contract and legacy ones are read from Studio; once the contract map exists (see
 * src/contract.mjs) the others are bundled.
 */
export const studioUiSpecifier = /^@craftercms\/studio-ui(\/.*)?$/;

/**
 * Import specifiers that Studio provides at runtime through `craftercms.modules`: React, React DOM, MUI, emotion and
 * `@craftercms/studio-ui`. A plugin never bundles these, so the page runs one copy of each.
 * `@mui/icons-material` is deliberately absent: Studio holds no icons synchronously, so icons stay bundled.
 */
export const defaultShared = [
	/^react$/,
	/^react\/jsx-(dev-)?runtime$/,
	/^react-dom(\/client)?$/,
	/^@mui\/(material|system|utils)(\/.*)?$/,
	/^@emotion\/(react|styled|css|cache)(\/.*)?$/,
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
