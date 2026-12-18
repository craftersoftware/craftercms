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
 * The build stamp (craftersoftware/craftercms#9655, spec W2): what a plugin was built for. It is written beside each
 * entry file as `<file>.stamp.json` and attached to the descriptor (src/runtime.mjs). It never fails a build: a missing or
 * unreadable input is a warning and an empty field, because the stamp is information for Studio and for people, and
 * a plugin without it still has to be buildable and loadable ("unknown", never "incompatible").
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { load } from 'js-yaml';

/**
 * The CrafterCMS release lines (`major.minor`) a `@craftercms/studio-ui` package belongs to. Packages declare them in
 * their package.json (`craftercms.productVersions`); for older ones that don't, the npm version maps to a line (the npm package was numbered ahead of the product):
 * npm 5.0.x is 4.5, from npm 6 on the product major is one behind, and older npm versions are numbered like the product.
 */
function productVersionsOf({ craftercms, version }) {
	if (craftercms?.productVersions) return craftercms.productVersions;
	const [major, minor] = version.split('.').map(Number);
	if (major === 5) return ['4.5'];
	return [`${major >= 6 ? major - 1 : major}.${minor}`];
}

/** The release line (`major.minor`) of a `crafterCmsVersions` entry; a missing minor counts as 0. */
export const releaseLineOf = ({ major, minor }) => `${major}.${minor ?? 0}`;

// Walks up from `start` to the first directory that has `relativePath` (a YAML in a monorepo sits above the build root).
function findUp(start, relativePath) {
	for (let dir = resolve(start); ; dir = dirname(dir)) {
		const file = join(dir, relativePath);
		if (existsSync(file)) return file;
		if (dirname(dir) === dir) return null;
	}
}

/**
 * The `craftercms-plugin.yaml` the build reads for `root`, or `null`. The preset registers it with the bundler as a
 * watch dependency (it is read here, not imported, so Rollup's module graph doesn't know it), so that editing only the
 * YAML (a new `version`, an added CrafterCMS release) rebuilds the stamp in watch mode.
 * @param {string} root
 */
export const findPluginYaml = (root) => findUp(root, 'craftercms-plugin.yaml');

/**
 * The `package.json` of the installed `@craftercms/studio-ui`, or null: looked up from `root` first and, when that finds
 * none, from `studioUiFrom` (why: see {@link createBuildInfo}). The build info and the contract map (src/contract.mjs)
 * both read the package found here, so they describe the same install. The file is read from `node_modules` directly
 * because the package's `exports` need not expose it.
 * @param {string} root
 * @param {string} [studioUiFrom]
 * @returns {string | null}
 */
export function findStudioUi(root, studioUiFrom = root) {
	const studioUiPath = 'node_modules/@craftercms/studio-ui/package.json';
	return findUp(root, studioUiPath) ?? (studioUiFrom === root ? null : findUp(studioUiFrom, studioUiPath));
}

const formatVersion = (version) => [version.major, version.minor ?? 0, version.patch ?? 0].join('.');

const isOptionalInteger = (value) => value === undefined || Number.isInteger(value);

/**
 * A `{ major, minor, patch }` version as the YAML declares them: an integer `major`, and `minor` / `patch` either
 * omitted or integers. The same shape Studio accepts when it reads the manifest (`toPluginStamp` in
 * services/pluginStamp.ts).
 */
const isVersion = (version) =>
	version !== null &&
	typeof version === 'object' &&
	Number.isInteger(version.major) &&
	isOptionalInteger(version.minor) &&
	isOptionalInteger(version.patch);

/** The shape of `craftercms-plugin.yaml` the build reads, quoted by the warnings that point at a malformed one. */
const EXPECTED_YAML = 'plugin: { id, version: { major, minor, patch }, crafterCmsVersions: [{ major, minor, patch }] }';

/**
 * Build-owned info about what a plugin was built for: `pluginId`, `pluginVersion` and `crafterCmsVersions` come
 * from the `craftercms-plugin.yaml` found above `root`, `studioUi` from the installed `@craftercms/studio-ui`.
 * Never throws: anything missing is reported through `warn` and left empty, and the build goes on.
 *
 * `root` is where the search for `craftercms-plugin.yaml` starts (the `root` option of the preset). The installed
 * `@craftercms/studio-ui` is looked up from `root` first and, when that finds none, from `studioUiFrom`, the directory
 * the build runs in (the Vite root, or the current directory). A `root` that points outside the project, to reach a YAML
 * that lives elsewhere, must not hide the studio-ui the plugin is built against: it once did (`studio({ root: '/tmp' })`
 * reported "@craftercms/studio-ui is not installed" next to an installed one). `root` still wins when it has one, for a
 * Rollup build started outside the plugin folder with `root` set to it.
 * @param {string} root
 * @param {(message: string) => void} warn
 * @param {string} [studioUiFrom]
 */
export function createBuildInfo(root, warn, studioUiFrom = root) {
	const build = { pluginId: null, pluginVersion: null, crafterCmsVersions: [], studioUi: null, productVersions: [] };
	const yamlFile = findPluginYaml(root);
	if (!yamlFile) {
		warn(
			`craftercms-plugin.yaml not found above ${root}; the plugin id, version and supported CrafterCMS versions are unknown.`
		);
	} else {
		try {
			// A YAML without a `plugin:` mapping has nothing to read (an empty one is already refused by the YAML parser):
			// reported with the shape the build expects, rather than as "Cannot read properties of undefined" (#9661 review N3).
			const plugin = load(readFileSync(yamlFile, 'utf8'))?.plugin;
			if (plugin === null || typeof plugin !== 'object' || Array.isArray(plugin)) {
				throw new Error(`it has no plugin: section; expected ${EXPECTED_YAML}`);
			}
			// The id links each bundle to its package and becomes the descriptor `id` of a bundle that has none (D12 as
			// revised), and Studio registers only a string `id`. YAML reads an unquoted `id: 1` as a number: reported, and
			// left out of the stamp (so it fills no descriptor id) rather than stamped as a number. The rest is still read.
			if (plugin.id != null && typeof plugin.id !== 'string') {
				warn(`${yamlFile}: plugin.id must be a string, not ${JSON.stringify(plugin.id)}; quote it in the YAML.`);
			}
			build.pluginId = typeof plugin.id === 'string' ? plugin.id : null;
			// Checked like crafterCmsVersions (#9661 review N3): a quoted `version: "1.0.0"` would otherwise be formatted
			// from a string's properties and stamped as ".0.0". Reported and left out (unknown), like a non-string id; the
			// rest is still read.
			if (plugin.version != null && !isVersion(plugin.version)) {
				warn(
					`${yamlFile}: plugin.version must be { major, minor, patch }, each a whole number, not ${JSON.stringify(plugin.version)}; the plugin version is left unknown.`
				);
			}
			build.pluginVersion = isVersion(plugin.version) ? formatVersion(plugin.version) : null;
			const versions = plugin.crafterCmsVersions ?? [];
			// The list feeds the coverage check below and Studio's compatibility check; a malformed one is reported
			// and left empty rather than stamped as is.
			// Each one an {@link isVersion}. A bad one stamped as is would make Studio report a mismatch with every release,
			// or drop the manifest, for a typo in the YAML.
			if (!Array.isArray(versions) || !versions.every(isVersion)) {
				throw new Error('crafterCmsVersions must be a list of { major, minor, patch } versions, each a whole number');
			}
			build.crafterCmsVersions = versions;
			// What the preset writes reads Studio's libraries from `craftercms.modules`, which Studio has from 5.0 (4.5
			// included: its studio-ui npm package is 5.0.x, but the registry is new in 5.0). A plugin that lists an earlier
			// release claims to run where it cannot; its own build for those releases is the Rollup one with globals.
			const before5 = versions.filter(({ major }) => major < 5);
			if (before5.length) {
				warn(
					`${yamlFile} lists CrafterCMS ${before5.map(formatVersion).join(', ')}, which come before 5.0. A plugin built with @craftercms/vite-plugin-studio reads React, MUI and the other shared libraries from craftercms.modules, which Studio provides from 5.0, so it fails to load on those releases. List only 5.0 and later in crafterCmsVersions, or build the plugin for the earlier releases separately.`
				);
			}
		} catch (error) {
			warn(`Could not read ${yamlFile}: ${error.message}`);
		}
	}
	const studioUiFile = findStudioUi(root, studioUiFrom);
	if (studioUiFile) {
		// Like the YAML, an unreadable package.json (malformed, unreadable, or without a version) is a warning and leaves
		// both fields empty, never a failed build: the plugin still works, only its "built against" is unknown.
		try {
			const studioUiPackage = JSON.parse(readFileSync(studioUiFile, 'utf8'));
			if (typeof studioUiPackage?.version !== 'string') throw new Error('it has no version');
			const productVersions = productVersionsOf(studioUiPackage);
			if (!Array.isArray(productVersions) || !productVersions.every((line) => typeof line === 'string')) {
				throw new Error('craftercms.productVersions must be a list of release lines such as "5.0"');
			}
			build.studioUi = studioUiPackage.version;
			build.productVersions = productVersions;
		} catch (error) {
			warn(`Could not read ${studioUiFile}: ${error.message}; the version the plugin was built against is unknown.`);
		}
	} else warn('@craftercms/studio-ui is not installed; the version the plugin was built against is unknown.');
	// The same rule Studio applies (utils/pluginBuild.ts in @craftercms/studio-ui): a plugin supports a release line
	// (`major.minor`) when one of its `crafterCmsVersions` is on it, whatever the patch. `crafterCmsVersions` stays the
	// single source; the studio-ui lines are only checked against it here, so a YAML that doesn't cover the Studio the
	// plugin is built against is caught at build time.
	const lines = build.productVersions;
	if (
		lines.length &&
		build.crafterCmsVersions.length &&
		!build.crafterCmsVersions.some((version) => lines.includes(releaseLineOf(version)))
	) {
		warn(
			`craftercms-plugin.yaml lists CrafterCMS ${build.crafterCmsVersions.map(formatVersion).join(', ')}, but the installed @craftercms/studio-ui ${build.studioUi} is for CrafterCMS ${lines.join(', ')}.`
		);
	}
	return build;
}
