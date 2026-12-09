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
 * Import specifiers that Studio provides at runtime through `craftercms.modules` (the D3 shared list plus the
 * `@craftercms/studio-ui` contract and legacy entry points). A plugin never bundles these.
 * `@mui/icons-material` is deliberately absent: Studio holds no icons synchronously, so icons stay bundled.
 */
export const defaultShared = [
	/^react$/,
	/^react\/jsx-(dev-)?runtime$/,
	/^react-dom(\/client)?$/,
	/^@mui\/(material|system|utils)(\/.*)?$/,
	/^@emotion\/(react|styled|css|cache)(\/.*)?$/,
	/^@craftercms\/studio-ui(\/.*)?$/
];

export function toMatcher(entry) {
	return typeof entry === 'string' ? new RegExp(`^${entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : entry;
}

const nodeModulesPackage = /[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)([\\/].*)?$/;

/** Maps a module id inside `node_modules` back to the import specifier that would have resolved to it. */
export function specifierOfInstalledModule(id) {
	const match = nodeModulesPackage.exec(id);
	if (!match) return null;
	return match[1].replace('\\', '/') + (match[2] ?? '').replace(/\\/g, '/');
}
