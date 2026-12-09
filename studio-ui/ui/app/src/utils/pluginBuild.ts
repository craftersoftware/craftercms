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
 * Studio-internal (authors import only `definePlugin`): reads a plugin's build info (D2, W2) against the running
 * Studio's version, for the console notice in `registerPlugin` and the warning in Plugin Management.
 * D13 (npm 5.0.x is product 4.5.x, v5 is npm 6.x) is applied by the build, which records the release lines in
 * `productVersions`, so there is no version mapping here.
 */
import type { PluginBuildInfo } from '../models/PluginDescriptor';

/** `unknown` is what a plugin without build info (or a Studio without a known version) is: never "compatible". */
export type PluginBuildStatus = 'unknown' | 'compatible' | 'mismatch';

/**
 * Compares what a plugin was built for with the running Studio's version, the way `crafterCmsVersions` is read
 * everywhere else: a list of exact releases, so the running `major.minor.patch` (a qualifier such as `-SNAPSHOT` is
 * ignored, a missing minor or patch counts as 0) must be one of them. The stamp also carries the CrafterCMS release
 * lines (`major.minor`) of the `@craftercms/studio-ui` the plugin was built with; the running one must be among them.
 * Without build info, or without a version to compare against, the answer is `unknown`, never `compatible`.
 */
export function getPluginBuildStatus(
	build: PluginBuildInfo | undefined,
	studioVersion: string | null
): PluginBuildStatus {
	const running = /^(\d+)\.(\d+)\.(\d+)/.exec(studioVersion ?? '');
	if (!build || !running) return 'unknown';
	const [, major, minor, patch] = running.map(Number);
	const checks: boolean[] = [];
	if (build.crafterCmsVersions?.length) {
		checks.push(
			build.crafterCmsVersions.some(
				(version) => version.major === major && (version.minor ?? 0) === minor && (version.patch ?? 0) === patch
			)
		);
	}
	if (build.productVersions?.length) checks.push(build.productVersions.includes(`${major}.${minor}`));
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
