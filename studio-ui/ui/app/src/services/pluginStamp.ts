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
 * Studio's reads of plugin build manifests (`<file>.stamp.json`, craftersoftware/craftercms#9655): the plugin loader
 * (`importPlugin`) asks whether a plugin needs the legacy global, and Plugin Management shows what an installed plugin
 * that wasn't loaded was built for.
 *
 * It is a module of its own, like pluginLoaderEnv.ts, because every export of services/plugin.ts is published on the
 * legacy `craftercms.services.plugin` global. These helpers are not plugin API (`forgetPluginStamps` would let plugin
 * code empty Studio's cache), so keeping them out of that module is what keeps them out of plugins' reach, rather than
 * an `@internal` tag alone (#9661 review L3).
 * @internal
 */

import type { PluginBuildInfo } from '../models/PluginDescriptor';
import type PluginFileBuilder from '../models/PluginFileBuilder';
import { toPluginFileUrl, toRequestUrl } from '../utils/pluginFileUrl';
import { pluginLoaderEnv } from './pluginLoaderEnv';

/**
 * What `@craftercms/vite-plugin-studio` writes beside each plugin entry file as `<file>.stamp.json` (#9655): the build
 * info plus the shared libraries the entry reads from Studio.
 *
 * The manifest has one runtime purpose: telling, before the file is imported, whether the plugin is old and needs the
 * legacy `craftercms.libs` global (see {@link ensureLegacyGlobalFor}). It sits beside the bundle, rather than being
 * read out of the bundle's text, because reading the text and then `import()`-ing the same URL would download the
 * bundle twice (plugin files are served with `Cache-Control: no-store`). The build info that registered plugins show
 * comes from the plugin's own code (`descriptor.build`), not from here; Plugin Management only falls back to the
 * manifest for plugins whose code wasn't loaded (craftersoftware/craftercms#9655, spec W2).
 */
export interface PluginStamp extends PluginBuildInfo {
	externals: string[];
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isStringOrNull = (value: unknown): value is string | null => value === null || isString(value);
const isOptionalNumber = (value: unknown) => value === undefined || Number.isInteger(value);

/**
 * The manifest as Studio uses it, or undefined (unstamped, shown as Unknown) when its shape is wrong. The file is
 * plugin content, so it isn't trusted: `{ "crafterCmsVersions": [null] }` would otherwise reach `describePluginBuild`
 * and break Plugin Management. Each field is checked when present; a missing one is filled with its empty value, so a
 * partial stamp (a build without a YAML has no plugin id or versions) is still read.
 */
function toPluginStamp(value: unknown): PluginStamp | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
	const {
		pluginId = null,
		pluginVersion = null,
		crafterCmsVersions = [],
		studioUi = null,
		productVersions = [],
		externals = []
	} = value as Record<string, unknown>;
	const valid =
		isStringOrNull(pluginId) &&
		isStringOrNull(pluginVersion) &&
		isStringOrNull(studioUi) &&
		Array.isArray(crafterCmsVersions) &&
		crafterCmsVersions.every(
			(version) =>
				version !== null &&
				typeof version === 'object' &&
				Number.isInteger(version.major) &&
				isOptionalNumber(version.minor) &&
				isOptionalNumber(version.patch)
		) &&
		Array.isArray(productVersions) &&
		productVersions.every(isString) &&
		Array.isArray(externals) &&
		externals.every(isString);
	return valid
		? { ...value, pluginId, pluginVersion, crafterCmsVersions, studioUi, productVersions, externals }
		: undefined;
}

// One manifest per entry file, kept for the session when the server answered (also when it answered that the manifest
// is missing, 404 or the 500 Studio answers for a missing file), so a plugin without a manifest doesn't cost a failed
// request per import. A read that got no answer (a network error, the timeout below, a body that failed to arrive, or a
// 429, 502, 503 or 504; see TRANSIENT_STATUSES) is not kept: the next read asks again, so one dropped request doesn't
// show a plugin as Unknown in Plugin Management for the rest of the session (#9661 review L2, #9680 review).
// Installing or uninstalling a plugin keeps its entry paths but changes what is served there, so Plugin Management
// empties it then (see forgetPluginStamps).
const stamps = new Map<string, Promise<PluginStamp | undefined>>();

/**
 * How long a manifest request may take before it counts as missing. `importPlugin` waits for the manifest of a plugin
 * that may need the legacy global (#9656, W8), so a request that never settles would otherwise hold the plugin, and
 * the widget, form control or data source waiting on it, forever. Unstamped is the safe answer: the plugin gets the
 * legacy global and loads as plugins always have. The manifest is a small JSON file served by the same endpoint as
 * the bundle, so a healthy request takes a fraction of this.
 */
const PLUGIN_STAMP_TIMEOUT_MS = 10_000;

/**
 * Statuses that say the server could not answer right now (it is overloaded, restarting or behind a gateway that could
 * not reach it), as opposed to 404 or 500, which is how Studio answers for a manifest that does not exist. Only the
 * first kind is worth asking again, so only it is dropped from the cache (see {@link fetchPluginStamp}; #9680, review).
 */
const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);

/**
 * Reads the stamp of a plugin file. Any failure (404 or 500, which is what Studio answers for a file that does not
 * exist; a network error; a body that is not JSON; no answer within {@link PLUGIN_STAMP_TIMEOUT_MS}; a locator whose
 * URL can't be built, such as one `buildFileUrl` refuses) means unstamped, which the callers treat as unknown, never as
 * an error. It never rejects and never throws: `async`, so even an unexpected synchronous error becomes the returned
 * promise's, and that one is caught too (#9661 review N4). Plugin Management's `loadManifestBuilds` handles no
 * rejection and `importPlugin` relies on it to carry on with the legacy global.
 */
export async function fetchPluginStamp(fileBuilder: PluginFileBuilder): Promise<PluginStamp | undefined> {
	let url: string;
	try {
		// The bundle's own normalized URL first (empty segments dropped, invalid ones refused), then the suffix, so
		// `nested/index.js/` and `nested/index.js` ask for the same `nested/index.js.stamp.json` (#9680, review).
		url = toRequestUrl(`${toPluginFileUrl(fileBuilder)}.stamp.json`);
	} catch {
		// A locator the URL builder refuses (InvalidPluginFileError, a `.` or `..` segment; craftersoftware/craftercms#9656
		// review L1) has no manifest Studio could serve, so it is unstamped like any other failure, and no request is made.
		// `importPlugin` builds the bundle URL before it asks for the manifest, so a refused locator still rejects the
		// import with InvalidPluginFileError, as #9656 specifies (craftersoftware/craftercms#9655). Any other error is
		// unstamped too, so the never-an-error contract holds whatever the URL builder throws in future (#9661 review N4).
		return undefined;
	}
	let request = stamps.get(url);
	if (!request) {
		// The timer covers the body too: a response whose body stalls is aborted the same way.
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), PLUGIN_STAMP_TIMEOUT_MS);
		// Drops this read from the cache when it got no answer. Only this read's entry: forgetPluginStamps may have
		// emptied the cache, and another read may have taken its place, while this one was pending.
		const forgetUnanswered = () => {
			if (stamps.get(url) === request) stamps.delete(url);
			return undefined;
		};
		request = fetch(url, { signal: controller.signal })
			.then(async (response) => {
				// A status that says the server couldn't answer right now is no answer about the file (#9680, review).
				if (!response.ok) return TRANSIENT_STATUSES.has(response.status) ? forgetUnanswered() : undefined;
				try {
					return toPluginStamp(await response.json());
				} catch (error) {
					// A body that arrived but is not JSON (a SyntaxError) is the file's own answer: unstamped, kept. A body the
					// timeout cut short, or whose connection failed while it was read (a TypeError), is not (#9680, review).
					return error instanceof SyntaxError && !controller.signal.aborted ? undefined : forgetUnanswered();
				}
			}, forgetUnanswered)
			.finally(() => clearTimeout(timer));
		stamps.set(url, request);
	}
	return request;
}

/**
 * Forgets every manifest read so far, so the next {@link fetchPluginStamp} asks the server again. A reinstall serves a
 * new build at the same entry path, and Plugin Management, which can install and uninstall without a page reload,
 * would otherwise show the previous build's version and compatibility. Plugin code already imported keeps running as
 * it is (the browser keeps an imported module for the page), so only manifests are affected (#9655, spec W2; D-42).
 * Plugin Management calls it after an install or uninstall.
 */
export function forgetPluginStamps(): void {
	stamps.clear();
}

/**
 * Makes sure a plugin that needs the legacy global finds it. A plugin built with the preset has a manifest and reads
 * what it needs through `craftercms.modules`; one without (old, or the manifest is missing: unknown) is assumed to need
 * the global and gets it before it evaluates, which is how every plugin has worked so far. Once the global is loaded
 * nobody needs to ask, so the manifest isn't fetched at all (#9655, spec W2 and W8).
 * Used by `importPlugin` (services/plugin.ts).
 */
export async function ensureLegacyGlobalFor(fileBuilder: PluginFileBuilder): Promise<void> {
	if (pluginLoaderEnv.isLegacyGlobalLoaded()) return;
	if (!(await fetchPluginStamp(fileBuilder))) await pluginLoaderEnv.loadLegacyGlobal();
}
