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

import type PluginDescriptor from '../models/PluginDescriptor';
import type { PluginBuildInfo } from '../models/PluginDescriptor';

/**
 * Types a plugin descriptor. `build` is the second argument only for `@craftercms/vite-plugin-studio`, which passes the
 * info it collected at build time; authors call `definePlugin(descriptor)`.
 */
export function definePlugin<T extends PluginDescriptor>(descriptor: T, build?: PluginBuildInfo): T {
	return build ? { ...descriptor, build } : descriptor;
}

type ProductVersion = { major: number; minor: number };

function parseVersion(version: string): ProductVersion {
	const [major, minor] = version.split('.').map(Number);
	return { major, minor: minor ?? 0 };
}

/**
 * The CrafterCMS product version an `@craftercms/studio-ui` npm version belongs to: npm 5.0.x is product 4.5.x, from
 * npm 6 on the product major is one behind, and older npm versions are numbered like the product.
 * (`@craftercms/vite-plugin-studio` has the same mapping.)
 */
export function getProductVersionOfStudioUi(npmVersion: string): ProductVersion {
	const { major, minor } = parseVersion(npmVersion);
	if (major === 5) return { major: 4, minor: 5 };
	return { major: major >= 6 ? major - 1 : major, minor };
}

/** A plugin built for a product version runs on the same major, from that minor on. */
const isRunnableOn = (builtFor: ProductVersion, running: ProductVersion) =>
	builtFor.major === running.major && builtFor.minor <= running.minor;

export type PluginBuildStatus = 'unknown' | 'compatible' | 'mismatch';

/**
 * Compares what a plugin was built for with the running Studio's version. Without build info, or without a version
 * to compare against, the answer is `unknown`, never `compatible`.
 */
export function getPluginBuildStatus(
	build: PluginBuildInfo | undefined,
	studioVersion: string | null
): PluginBuildStatus {
	if (!build || !studioVersion) return 'unknown';
	const running = parseVersion(studioVersion);
	const checks: boolean[] = [];
	if (build.crafterCmsVersions?.length) {
		checks.push(
			build.crafterCmsVersions.some(({ major, minor }) => isRunnableOn({ major, minor: minor ?? 0 }, running))
		);
	}
	if (build.studioUi) checks.push(isRunnableOn(getProductVersionOfStudioUi(build.studioUi), running));
	if (!checks.length) return 'unknown';
	return checks.every(Boolean) ? 'compatible' : 'mismatch';
}

/** The versions a build declares, for notices: `CrafterCMS 4.4.0, 5.0.0 / @craftercms/studio-ui 6.0.0`. */
export function describePluginBuild(build: PluginBuildInfo): string {
	return [
		build.crafterCmsVersions?.length &&
			`CrafterCMS ${build.crafterCmsVersions.map(({ major, minor, patch }) => `${major}.${minor ?? 0}.${patch ?? 0}`).join(', ')}`,
		build.studioUi && `@craftercms/studio-ui ${build.studioUi}`
	]
		.filter(Boolean)
		.join(' / ');
}
