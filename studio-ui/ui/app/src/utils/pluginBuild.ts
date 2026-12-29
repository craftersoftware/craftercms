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
 * Studio-internal (authors import only `definePlugin`): reads a plugin's build info against the running Studio's
 * version, for the console notice in `registerPlugin` and the warning in Plugin Management
 * (craftersoftware/craftercms#9655, spec W2).
 *
 * The rule, the same one `@craftercms/vite-plugin-studio` applies at build time (src/build-info.mjs there): a plugin
 * supports a release line (`major.minor`) when one of its `crafterCmsVersions` is on it, and it is compatible when the
 * running Studio's line is among them. Patch releases never cause a mismatch: `crafterCmsVersions` lists exact
 * releases for the Marketplace (`Version.java` `equals` compares all three numbers), and an exact match here would
 * warn about every plugin on each patch release unless its YAML listed it. `craftercms-plugin.yaml` is the single
 * source; the `productVersions` of the studio-ui a plugin was built with are neither compared nor shown here.
 */
import type { PluginBuildInfo } from '../models/PluginDescriptor';

/** `unknown` is what a plugin without build info (or a Studio without a known version) is: never "compatible". */
export type PluginBuildStatus = 'unknown' | 'compatible' | 'mismatch';

/** The release line (`major.minor`) of a `crafterCmsVersions` entry; a missing minor counts as 0. */
export const releaseLineOf = ({ major, minor }: { major: number; minor?: number }): string => `${major}.${minor ?? 0}`;

/** The versions a build declares, or none when it has no list of them (a hand-edited or foreign stamp, #9680, review). */
const declaredVersionsOf = (build: PluginBuildInfo | undefined): PluginBuildInfo['crafterCmsVersions'] =>
	Array.isArray(build?.crafterCmsVersions) ? build.crafterCmsVersions : [];

/**
 * Compares what a plugin was built for with the running Studio's version (`x.y.z`, a qualifier such as `-SNAPSHOT`
 * ignored), by release line: see the module comment. Without build info, without declared versions, or without a
 * version to compare against, the answer is `unknown`, never `compatible`.
 */
export function getPluginBuildStatus(
	build: PluginBuildInfo | undefined,
	studioVersion: string | null
): PluginBuildStatus {
	const running = /^(\d+)\.(\d+)/.exec(studioVersion ?? '');
	const versions = declaredVersionsOf(build);
	if (!versions.length || !running) return 'unknown';
	const runningLine = `${Number(running[1])}.${Number(running[2])}`;
	return versions.some((version) => releaseLineOf(version) === runningLine) ? 'compatible' : 'mismatch';
}

/** The versions a build declares, for notices: `CrafterCMS 4.4.0, 5.0.0 / @craftercms/studio-ui 6.0.0`. */
export function describePluginBuild(build: PluginBuildInfo): string {
	const versions = declaredVersionsOf(build);
	return [
		versions.length &&
			`CrafterCMS ${versions.map(({ major, minor, patch }) => `${major}.${minor ?? 0}.${patch ?? 0}`).join(', ')}`,
		build.studioUi && `@craftercms/studio-ui ${build.studioUi}`
	]
		.filter(Boolean)
		.join(' / ');
}
