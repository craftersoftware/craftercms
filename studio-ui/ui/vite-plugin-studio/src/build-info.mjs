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

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { load } from 'js-yaml';

/**
 * The product version (major, minor) a `@craftercms/studio-ui` npm version belongs to (D13): npm 5.0.x is product
 * 4.5.x, from npm 6 on the product major is one behind, and older npm versions are numbered like the product.
 * @param {string} npmVersion
 */
export function productVersionOf(npmVersion) {
	const [major, minor] = npmVersion.split('.').map(Number);
	if (major === 5) return { major: 4, minor: 5 };
	return { major: major >= 6 ? major - 1 : major, minor };
}

/** A `crafterCmsVersions` entry names a product release; a missing minor means any minor of that major. */
export const supportsProductVersion = (entries, { major, minor }) =>
	entries.some((entry) => entry.major === major && (entry.minor === undefined || entry.minor === minor));

function findUp(start, relativePath) {
	for (let dir = resolve(start); ; dir = dirname(dir)) {
		const file = join(dir, relativePath);
		if (existsSync(file)) return file;
		if (dirname(dir) === dir) return null;
	}
}

const formatVersion = (version) => [version.major, version.minor ?? 0, version.patch ?? 0].join('.');

/**
 * Build-owned info about what a plugin was built for (D2): `pluginId`, `pluginVersion` and `crafterCmsVersions` come
 * from the `craftercms-plugin.yaml` found above `root`, `studioUi` from the installed `@craftercms/studio-ui`.
 * Never throws: anything missing is reported through `warn` and left empty, and the build goes on.
 * @param {string} root
 * @param {(message: string) => void} warn
 */
export function createBuildInfo(root, warn) {
	const build = { pluginId: null, pluginVersion: null, crafterCmsVersions: [], studioUi: null };
	const yamlFile = findUp(root, 'craftercms-plugin.yaml');
	if (!yamlFile) {
		warn(
			`craftercms-plugin.yaml not found above ${root}; the plugin id, version and supported CrafterCMS versions are unknown.`
		);
	} else {
		try {
			const { plugin } = load(readFileSync(yamlFile, 'utf8'));
			build.pluginId = plugin.id ?? null;
			build.pluginVersion = plugin.version ? formatVersion(plugin.version) : null;
			build.crafterCmsVersions = plugin.crafterCmsVersions ?? [];
		} catch (error) {
			warn(`Could not read ${yamlFile}: ${error.message}`);
		}
	}
	// The package's `exports` need not expose package.json, so read the file from node_modules directly.
	const studioUiFile = findUp(root, 'node_modules/@craftercms/studio-ui/package.json');
	if (studioUiFile) build.studioUi = JSON.parse(readFileSync(studioUiFile, 'utf8')).version;
	else warn('@craftercms/studio-ui is not installed; the version the plugin was built against is unknown.');
	if (
		build.studioUi &&
		build.crafterCmsVersions.length &&
		!supportsProductVersion(build.crafterCmsVersions, productVersionOf(build.studioUi))
	) {
		const { major, minor } = productVersionOf(build.studioUi);
		warn(
			`craftercms-plugin.yaml lists CrafterCMS ${build.crafterCmsVersions.map(formatVersion).join(', ')}, but the installed @craftercms/studio-ui ${build.studioUi} is for CrafterCMS ${major}.${minor}.`
		);
	}
	return build;
}
