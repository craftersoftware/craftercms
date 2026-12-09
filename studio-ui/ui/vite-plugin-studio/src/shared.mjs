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
 * Which imports a plugin reads from Studio instead of bundling (D3), and how to recognise a module of one of them
 * inside `node_modules` (used to catch a shared library that got bundled anyway).
 */

/**
 * Import specifiers that Studio provides at runtime through `craftercms.modules` (the D3 shared list plus the
 * `@craftercms/studio-ui` contract and legacy entry points). A plugin never bundles these.
 * `@mui/icons-material` is deliberately absent: Studio holds no icons synchronously, so icons stay bundled.
 */
/** `@craftercms/studio-ui` paths: the contract and the legacy ones (W4) are read from Studio, the rest is bundled. */
export const studioUiSpecifier = /^@craftercms\/studio-ui(\/.*)?$/;

export const defaultShared = [
	/^react$/,
	/^react\/jsx-(dev-)?runtime$/,
	/^react-dom(\/client)?$/,
	/^@mui\/(material|system|utils)(\/.*)?$/,
	/^@emotion\/(react|styled|css|cache)(\/.*)?$/,
	studioUiSpecifier
];

const nodeModulesPackage = /[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)([\\/].*)?$/;

/** Maps a module id inside `node_modules` back to the import specifier that would have resolved to it. */
export function specifierOfInstalledModule(id) {
	const match = nodeModulesPackage.exec(id);
	if (!match) return null;
	return match[1].replace('\\', '/') + (match[2] ?? '').replace(/\\/g, '/');
}
