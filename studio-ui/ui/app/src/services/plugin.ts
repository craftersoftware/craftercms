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

import { isValidElementType } from 'react-is';
import type { ComponentType } from 'react';
import type { SxProps, Theme } from '@mui/material/styles';
import LookupTable from '../models/LookupTable';
import { augmentTranslations } from '../utils/i18n';
import { hasConflictingPluginExports, pluginExportOf } from '../utils/pluginExport';
import { components, DEFAULT_PLUGIN_FILE_NAME as DEFAULT_FILE_NAME, plugins } from '../utils/constants';
import type PluginDescriptor from '../models/PluginDescriptor';
import PluginFileBuilder from '../models/PluginFileBuilder';
import { WidgetRecord } from '../models/WidgetRecord';
import type PluginDescriptorWithSource from '../models/PluginDescriptorWithSource';
import {
	normalizeDataSourceBindings,
	registerControlDataSourceBindings
} from '../components/FormsEngine/dataSources/bindings';
import { dataSourceModuleRegistry, validateDataSourceModule } from '../components/FormsEngine/dataSources/registry';
import type { DataSourceBinding, DataSourceModule } from '../components/FormsEngine/dataSources/types';
import {
	getRegisteredControlContribution,
	registerControlContribution
} from '../components/FormsEngine/controls/registry';
import { describePluginBuild, getPluginBuildStatus } from '../utils/pluginBuild';

import { pluginLoaderEnv } from './pluginLoaderEnv';
import { ensureLegacyGlobalFor } from './pluginStamp';
import { controlMap } from '../components/FormsEngine/lib/controlMap';
import { controlMap as descriptorControlMap } from '../components/ContentTypeManagement/controlMap';
import type { ValueRetriever, ValueSerializer } from '../components/FormsEngine/lib/controlValueTypes';
import { CONTROL_API_VERSION, type AnyValue, type ControlProps } from '../components/FormsEngine/types';
import type { Validator } from '../components/FormsEngine/lib/validators';
import { InvalidPluginDescriptorError } from '../utils/pluginErrors';
import { hasProtocol, toPluginFileUrl, toRequestUrl } from '../utils/pluginFileUrl';

type ControlContributionCommit = {
	typeKey: string;
	Component: ComponentType<ControlProps<AnyValue>>;
	bindings: readonly DataSourceBinding[];
	fieldChrome?: boolean;
	fieldSx?: SxProps<Theme>;
	valueRetriever?: ValueRetriever<AnyValue>;
	valueSerializer?: ValueSerializer<AnyValue>;
	validator?: Validator<AnyValue>;
};

function isPluginFileBuilder(target: unknown): target is PluginFileBuilder {
	return typeof target === 'object';
}

/**
 * Arguments of the plugin file functions (`buildFileUrl`, `importFile`, `importPlugin`), which accept either a
 * {@link PluginFileBuilder} or its parts. The public overloads list the valid combinations; the implementations take
 * this union as rest parameters (instead of reading `arguments`) so that they type check and the lint rules apply.
 */
type PluginFileArgs =
	[builder: PluginFileBuilder] | [site: string, type: string, name: string, file?: string, id?: string];

/** Normalizes {@link PluginFileArgs} to a builder, which is what `registerPlugin` keeps as the plugin's source. */
function toFileBuilder(args: PluginFileArgs): PluginFileBuilder {
	const [siteOrBuilder, type, name, file, id] = args;
	return isPluginFileBuilder(siteOrBuilder) ? siteOrBuilder : createFileBuilder(siteOrBuilder, type, name, file, id);
}

/**
 * Builds the URL of a plugin file: `/studio/1/plugin/{site}/file/{id|_}/{type}/{name}/{file path}`.
 *
 * The file path is part of the URL path (instead of a query string argument) so that the references a file makes to
 * its siblings (ES module imports like `import './chunk.mjs'`, CSS `url()` assets) resolve, relative to the folder of
 * the file's own URL, to other files of the same plugin. Every segment is URL encoded; the `/` separating the folders
 * of the file path are preserved. Plugins without an id use `_` as the id segment.
 *
 * Studio resolves the part after the id relative to the root folder of the plugin, which is where `{type}/{name}/{file}`
 * is, so the URLs that the browser builds for the relative imports of a file (including the ones that go up to files
 * shared by several entries of the plugin) are served by the same route.
 *
 * Throws {@link InvalidPluginFileError} when `site`, `id`, `type` or `name` is exactly `.` or `..`, or when the file
 * path has a `.` or `..` segment (review finding L1 on #9672). `encodeURIComponent` leaves those values unchanged
 * and URL parsing resolves them (and their `%2e` forms) as path navigation, so the browser would collapse them before
 * sending the request, and the URL could leave `/file/{id}/` (or the whole plugin route) without the server-side
 * containment ever seeing it. Any dot-segment in the file path is refused, not only the ones that climb above
 * `{type}/{name}`: the file is a path relative to `{type}/{name}` that comes from configuration, it never needs one (the
 * relative references between plugin files are resolved by the browser from the file's URL, not through this
 * function), the 4.x query-string route already refused `..` in `filename` (`@ValidateSecurePathParam`), and a
 * single spelling per file keeps the URL-keyed plugin caches one entry per file. Refusing instead of normalizing keeps
 * the rule obvious and the check trivial.
 * See https://github.com/craftersoftware/craftercms/issues/9656
 */
export function buildFileUrl(fileBuilder: PluginFileBuilder): string;
export function buildFileUrl(site: string, type: string, name: string): string;
export function buildFileUrl(site: string, type: string, name: string, file: string): string;
export function buildFileUrl(site: string, type: string, name: string, file: string, id: string): string;
export function buildFileUrl(...args: PluginFileArgs): string {
	return toPluginFileUrl(toFileBuilder(args));
}

export function createFileBuilder(
	site: string,
	type: string,
	name: string,
	file: string = DEFAULT_FILE_NAME,
	id?: string
): PluginFileBuilder {
	return {
		site,
		type,
		name,
		file,
		...(id ? { id } : {})
	};
}

/**
 * The namespace of a dynamically imported plugin file. Its members are whatever the plugin author exports, so they are
 * untyped. This stays loose (the return type used to be `any`) so that consumers of the public `importFile` and
 * `useImportFile` keep compiling.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PluginModule = Record<string, any>;

export function importFile(fileBuilder: PluginFileBuilder): Promise<PluginModule>;
export function importFile(site: string, type: string, name: string): Promise<PluginModule>;
export function importFile(site: string, type: string, name: string, file: string): Promise<PluginModule>;
export function importFile(site: string, type: string, name: string, file: string, id: string): Promise<PluginModule>;
// `async` so that a locator `buildFileUrl` refuses (InvalidPluginFileError, #9656 review L1) rejects the returned
// promise like any other failed import, instead of throwing synchronously at callers that only handle rejections.
// The import goes through `pluginLoaderEnv` so that the tests can replace it (craftersoftware/craftercms#9655).
export async function importFile(...args: PluginFileArgs): Promise<PluginModule> {
	return pluginLoaderEnv.importModule(toRequestUrl(buildFileUrl(toFileBuilder(args)))) as Promise<PluginModule>;
}

// Plugins whose mismatch notice was given, so a plugin imported for widgets and again for the forms engine is told once.
const noticedBuilds = new Set<string>();

/**
 * The one place the version mismatch notice is given (#9655, spec W2): only when the build info says the plugin was
 * built for other versions. `unknown` (no build info, or no version to compare with) says nothing, as it is no problem
 * to report. A plain `console.warn` until #9656 (spec W9) gives it the consolidated notice style.
 */
function notifyBuildMismatch(plugin: PluginDescriptor, studioVersion: string | undefined): void {
	if (noticedBuilds.has(plugin.id) || getPluginBuildStatus(plugin.build, studioVersion ?? null) !== 'mismatch') return;
	noticedBuilds.add(plugin.id);
	console.warn(
		`Plugin "${plugin.id}" was built for ${describePluginBuild(plugin.build)}, but this Studio is ${studioVersion}. It was loaded anyway, but it may not work.`
	);
}

// Plugin files already told about their two descriptors, so a file imported again (widgets, then forms) is told once.
const conflictingExports = new Set<string>();

/** A plugin file whose `plugin` and default exports differ: Studio loads `plugin` (see utils/pluginExport.ts). */
function notifyConflictingExports(url: string): void {
	if (conflictingExports.has(url)) return;
	conflictingExports.add(url);
	console.warn(
		`Plugin file at "${url}" exports different descriptors as \`plugin\` and as default. Studio loads \`plugin\` and ignores the default export.`
	);
}

// One modulepreload link per bundle URL. It lets the browser download the bundle while the manifest is fetched, so the
// legacy-global check doesn't add a request in series before the import (#9655).
const preloads = new Map<string, HTMLLinkElement>();

function preloadModule(url: string): void {
	if (preloads.has(url)) return;
	const link = document.createElement('link');
	link.rel = 'modulepreload';
	link.href = url;
	document.head.appendChild(link);
	preloads.set(url, link);
}

// A failed import drops its link, so a retry preloads again instead of leaving a dead link in the page.
function removePreload(url: string): void {
	preloads.get(url)?.remove();
	preloads.delete(url);
}

/**
 * Dynamic-imports a plugin file, requires a {@link PluginDescriptor} with a string `id`, then
 * {@link registerPlugin}. The same URL may be imported for widgets then FE; re-entry still installs
 * new controls / data sources. Not FE-specific — shared Studio plugin loader.
 */
export function importPlugin(fileBuilder: PluginFileBuilder): Promise<PluginDescriptor>;
export function importPlugin(site: string, type: string, name: string): Promise<PluginDescriptor>;
export function importPlugin(site: string, type: string, name: string, file: string): Promise<PluginDescriptor>;
export function importPlugin(
	site: string,
	type: string,
	name: string,
	file: string,
	id: string
): Promise<PluginDescriptor>;
// `async` for the same reason as importFile: an InvalidPluginFileError from buildFileUrl rejects, it doesn't throw. The
// bundle URL is built first, so a refused locator rejects before the manifest is requested or the bundle preloaded.
export async function importPlugin(...args: PluginFileArgs): Promise<PluginDescriptor> {
	// A copy: the caller may change its builder while the manifest is requested, and the preload, the legacy-global
	// decision, the import and the registration must all be about the one file this call started with (#9680, review).
	const source = { ...toFileBuilder(args) };
	const url = buildFileUrl(source);
	const requestUrl = toRequestUrl(url);
	// Only a plugin that may need the legacy global waits for its manifest; the bundle downloads meanwhile.
	const legacyGlobalReady = ensureLegacyGlobalFor(source);
	if (!pluginLoaderEnv.isLegacyGlobalLoaded()) preloadModule(requestUrl);
	return legacyGlobalReady
		.then(() => importFile(source))
		.catch((error) => {
			removePreload(requestUrl);
			throw error;
		})
		.then((module) => {
			const plugin = pluginExportOf<PluginDescriptor>(module);
			if (hasConflictingPluginExports(module)) notifyConflictingExports(url);
			if (!plugin?.id || typeof plugin.id !== 'string') {
				throw new InvalidPluginDescriptorError(url);
			}
			// Always register: when the id is already known (the widget host loaded first, or another entry of the same
			// plugin did), the registration still installs this file's FE controls and data sources, and its assets.
			registerPlugin(plugin, source);
			// The build check never holds up the registration: it runs whenever the version is known, if ever.
			pluginLoaderEnv.getStudioVersion().then(
				(studioVersion) => notifyBuildMismatch(plugin, studioVersion),
				() => undefined
			);
			return plugin;
		});
}

export function isPluginRegistered(plugin: PluginDescriptor): boolean {
	return plugins.has(plugin?.id);
}

/**
 * The plugin install a file belongs to: the normalised plugin id of its source (`source.id`), or `null` when the source
 * has none (served from the site's legacy `plugin-folder-pattern`, or no source at all: the UMD path, programmatic
 * calls). Studio installs a plugin under `/config/studio/static-assets/plugins/${id as folders}/`
 * (`studio.configuration.plugin.base.pattern`) and each of its entries under a `{type}/{name}/` folder there: the
 * widget library, form control and data source of craftercms/authoring-ui-plugin-examples#7 are `library`,
 * `control/apod` and `datasource/apod-image` of one plugin. So type, name and file tell entries apart, not plugins.
 * The descriptor id doesn't name the install either: a preset build keeps the id its author wrote (D-55), so one
 * install may register several ids, and two installs may register the same one. Nor does the site: the `plugins` registry lives as long as the
 * page, and switching sites (`changeSite`) doesn't reload it, so the same plugin installed in two sites is one
 * registration (craftersoftware/craftercms#9655, decision D-24).
 *
 * The loaders fill the id from different places: `Widget` passes the ui.xml `<plugin>` record (its `id` attribute),
 * the FE2 control and data-source loaders pass the form definition's `plugin.pluginId`. Both name the same install, so
 * the id is trimmed and `/` read as `.`: Studio turns every `.` of the id into a folder (`pluginId.replace('.', '/')` in
 * `ConfigurationServiceInternalImpl.getPluginFile`), which makes `org/example/x` and `org.example.x` one install.
 */
function pluginInstallOf(source: PluginFileBuilder | undefined): string | null {
	return source?.id == null ? null : String(source.id).trim().replace(/\//g, '.') || null;
}

/** Where a source's file lives, for notices: `site "editorial", plugins/org/example/x/control/apod`. */
function describeSource(source: PluginFileBuilder, install: string): string {
	return `site "${source.site}", plugins/${install.replace(/\./g, '/')}/${source.type}/${source.name}`;
}

// The first plugin install that registered each descriptor id, with the source it came from (for the notice). Kept
// apart from the stored descriptor's `source`, which stays the first one whatever it is: a file registered first
// without a plugin id (the legacy site folder) would otherwise hide the difference between the two installs that
// register the same id after it (#9655, D-24).
const firstInstalls = new Map<string, { install: string; source: PluginFileBuilder }>();

// Descriptor ids already reported as arriving from two plugin installs, so each id is reported once.
const sharedAcrossInstalls = new Set<string>();

/**
 * Records the plugin install a registration of `id` comes from, and gives the notice when it is not the install that
 * registered the id first. A source without a plugin install (see {@link pluginInstallOf}) says nothing either way.
 */
function trackInstall(id: string, source: PluginFileBuilder | undefined): void {
	const install = pluginInstallOf(source);
	if (!source || !install) return;
	const first = firstInstalls.get(id);
	if (!first) firstInstalls.set(id, { install, source });
	else if (first.install !== install) {
		notifySharedId(id, describeSource(first.source, first.install), describeSource(source, install));
	}
}

/**
 * Two plugin installs that give their descriptors the same id (#9655, D-24). Studio merges them, as it always has:
 * refusing a repeated id is out of scope for #9655, and a skipped plugin would be a harder failure than a mixed record.
 * The warning names both folders so the author can tell why a widget, control or data source seems to belong to
 * another plugin. Preset builds can get here too: `@craftercms/vite-plugin-studio` keeps the descriptor id the author
 * wrote (D-55), so two packages that pick the same id are merged and warned about like any other plugins. Several
 * plugins of one package share an install, so they never trigger it.
 */
function notifySharedId(id: string, first: string, second: string): void {
	if (sharedAcrossInstalls.has(id)) return;
	sharedAcrossInstalls.add(id);
	console.warn(
		`Plugin id "${id}" is used by two plugins: ${first} and ${second}. Their widgets, controls, data sources and ` +
			`locales were merged into one plugin record. Give each plugin its own id.`
	);
}

// Assets added to the page, by key (see `assetKey`): present while loading and once loaded. A file imported again
// (widgets, then the forms engine) registers again, and two files of a plugin may list the same stylesheet; either way
// the page gets each one once. A load that fails is removed (see `appendPluginAssets`), so a later registration of the
// same asset tries again instead of trusting a request that never produced the file.
const appendedAssets = new Set<string>();

/**
 * Adds a plugin file's `stylesheets` and `scripts` to the page, resolving relative names against that file's own
 * folder. Absolute (http/https) URLs and attribute objects are used as written.
 *
 * Registration never waits for assets, so the append promises are not returned. A rejected one (the request failed,
 * e.g. a server that was briefly down) drops its key from `appendedAssets`: plugin B declaring the asset that plugin A's
 * failed load left behind would otherwise never request it. Successful loads stay deduplicated. The failed element
 * stays in the document (it is inert), and the browser has already reported the failed request in the console.
 */
function appendPluginAssets(plugin: PluginDescriptor, source: PluginFileBuilder | undefined): void {
	if (!plugin.stylesheets?.length && !plugin.scripts?.length) return;
	if (!source) {
		// A descriptor registered without a source (the UMD path, or programmatic registerPlugin) has no folder to
		// resolve relative names against.
		console.error(`Plugin "${plugin.id}": scripts and stylesheets are not allowed for UMD bundles.`);
		return;
	}
	// A string entry `buildFileUrl` refuses is logged and skipped (undefined), see resolveAssetUrl (#9656 review L1).
	const resolve = <T>(asset: string | T): string | T | undefined =>
		typeof asset === 'string' ? resolveAssetUrl(source, asset) : asset;
	const addOnce = (type: AssetElement, asset: string | object): void => {
		const attributes = assetAttributes(type, asset);
		const key = assetKey(type, attributes);
		if (appendedAssets.has(key)) return;
		appendedAssets.add(key);
		appendLoadable(type, attributes).catch(() => appendedAssets.delete(key));
	};
	plugin.stylesheets?.map(resolve).forEach((href) => {
		if (href) addOnce('link', href);
	});
	plugin.scripts?.map(resolve).forEach((src) => {
		if (src) addOnce('script', src);
	});
}

type AssetElement = 'link' | 'script';

/**
 * The attributes an asset declaration gives its element: a string is the URL (`href` of a stylesheet's `link`, `src` of
 * a `script`), an object is the attributes as written, and a stylesheet's `rel` defaults to `stylesheet`. Shared by the
 * element that is appended ({@link appendStylesheet}, {@link appendScript}) and by the key that deduplicates it, so two
 * declarations that produce the same element are one asset.
 *
 * Each attribute is read once, as the string `setAttribute` will store: the result is a snapshot, so the key and the
 * element are made from the same values even when the declaration is an object with getters (one that answers `a.js`
 * the first time and `b.js` the next would otherwise be keyed as `a.js` and loaded as `b.js`, and a later declaration of
 * `a.js` would be skipped for a file that was never added). It has no prototype, so an attribute named `__proto__`
 * stays an own attribute.
 */
function assetAttributes(type: AssetElement, asset: string | object): Record<string, string> {
	const declared =
		type === 'link'
			? { rel: 'stylesheet', ...(typeof asset === 'string' ? { href: asset } : asset) }
			: typeof asset === 'string'
				? { src: asset }
				: asset;
	const attributes: Record<string, string> = Object.create(null);
	for (const [name, value] of Object.entries(declared)) attributes[name] = String(value);
	return attributes;
}

/**
 * Identifies an asset by the element it makes: its type and its attributes, with names lower-cased (HTML attribute names
 * are case-insensitive, and `setAttribute` lower-cases ASCII letters only), values as the strings `setAttribute` stores, and the
 * attributes in a fixed order. `'a.js'` and `{ src: 'a.js' }` are one asset; `{ src, async: true }` is another, because
 * an attribute that differs changes what the element does.
 */
function assetKey(type: AssetElement, attributes: object): string {
	// No prototype: an attribute named `__proto__` (an own key, as JSON.parse makes it) must be stored like any other
	// rather than call Object.prototype's setter, which would drop it and make two different elements one asset.
	const normalized: Record<string, string> = Object.create(null);
	// ASCII-only folding, like `setAttribute`: `toLowerCase()` would also fold `É` and `é` together, and they name two
	// different attributes in the DOM (#9680, review).
	for (const [name, value] of Object.entries(attributes)) {
		normalized[name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())] = String(value);
	}
	const entries = Object.entries(normalized).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return `${type}:${JSON.stringify(entries)}`;
}

/**
 * Registers a plugin descriptor. One id may arrive several times: another entry of the same plugin (entries that share
 * a descriptor id, or that have none and get the YAML id from `@craftercms/vite-plugin-studio`), the same file
 * imported again by another loader (widgets, then the forms engine), or the same plugin from another site after a site
 * switch.
 *
 * - **First time:** stores the descriptor with its `source`, registers its widgets, locales, FE `dataSources` and
 *   `controls`, adds its stylesheets and scripts, and runs the version check. Returns `true`.
 * - **Again:** merges widgets, locales, utils, dataSources and controls onto the stored descriptor, adds this file's
 *   stylesheets and scripts resolved against its own source (each element once: the same URL as a string or as an
 *   attributes object is one), and runs the version check. Returns
 *   `false`. The stored `source` stays the first one, so a record never moves. When two registrations of the id name
 *   different plugin installs, two plugins share the id: they are merged anyway, with one warning per id naming both
 *   folders. The first install is the first one that names an install at all, so a file registered before it from the
 *   legacy site folder doesn't hide the clash (see {@link pluginInstallOf}, {@link trackInstall}).
 *
 * FE contributions are fully preflighted before any registry write so a mid-flight failure leaves no partial DS/control
 * state. A control or data-source `apiVersion` other than the current contract (a missing value counts as that version)
 * throws here, same as any other invalid contribution. Prefer this over calling FE registries directly from plugin code.
 *
 * When `runningStudioVersion` is given, a plugin whose build info says it was built for other versions gets one
 * console notice. A mismatch never blocks the registration. `importPlugin` doesn't pass it: it runs the same check
 * once the version is known, so registration never waits for it.
 */
export function registerPlugin(
	plugin: PluginDescriptor,
	source?: PluginFileBuilder,
	runningStudioVersion?: string
): boolean {
	const existing = plugins.get(plugin.id);
	const alreadyRegistered = plugins.has(plugin.id);

	const dataSources = plugin.dataSources;
	const controls = plugin.controls;
	// --- Preflight (no registry writes) ---
	const dsToCommit: DataSourceModule[] = [];
	if (dataSources) {
		for (const [typeKey, module] of Object.entries(dataSources)) {
			validateDataSourceModule(module, { pluginId: plugin.id, type: typeKey });
			if (module.type !== typeKey) {
				throw new TypeError(
					`Plugin "${plugin.id}" dataSources key "${typeKey}" does not match module.type "${module.type}".`
				);
			}
			const existing = dataSourceModuleRegistry.get(module.type);
			if (existing && !dataSourceModuleRegistry.isRegisteredFrom(module)) {
				throw new Error(
					`Plugin "${plugin.id}" cannot register data-source type "${module.type}": a different module is already registered.`
				);
			}
			if (!existing) {
				dsToCommit.push(module);
			}
		}
	}

	const controlsToCommit: ControlContributionCommit[] = [];
	if (controls) {
		for (const [typeKey, entry] of Object.entries(controls)) {
			if (!typeKey) {
				throw new TypeError(`Plugin "${plugin.id}" controls map contains an empty type key.`);
			}
			// Both maps hold types a form can carry in `field.type`, and both own their retriever, serializer and
			// validator, so a plugin claiming one of them would render but never have its hooks used.
			if (typeKey in controlMap || typeKey in descriptorControlMap) {
				throw new Error(
					`Plugin "${plugin.id}" cannot register control type "${typeKey}": it collides with a built-in control.`
				);
			}
			if (!entry || typeof entry !== 'object') {
				throw new TypeError(`Plugin "${plugin.id}" control "${typeKey}" must be a ControlPluginContribution object.`);
			}
			// Omitted apiVersion is the current contract. Anything else is refused before registry writes,
			// the same as a missing Component or any other invalid control contribution.
			const reportedVersion = (entry as { apiVersion?: unknown }).apiVersion;
			if ((reportedVersion ?? CONTROL_API_VERSION) !== CONTROL_API_VERSION) {
				throw new TypeError(
					`Plugin "${plugin.id}" control "${typeKey}" reports unsupported apiVersion (got ${typeof reportedVersion} "${String(reportedVersion)}"; expected the number ${CONTROL_API_VERSION}).`
				);
			}
			if (!isValidElementType(entry.Component)) {
				throw new TypeError(
					`Plugin "${plugin.id}" control "${typeKey}" must declare a valid React Component on ControlPluginContribution.Component.`
				);
			}
			if (entry.fieldChrome != null && typeof entry.fieldChrome !== 'boolean') {
				throw new TypeError(`Plugin "${plugin.id}" control "${typeKey}" fieldChrome must be a boolean when provided.`);
			}
			if (entry.fieldSx != null && typeof entry.fieldSx !== 'object' && typeof entry.fieldSx !== 'function') {
				throw new TypeError(
					`Plugin "${plugin.id}" control "${typeKey}" fieldSx must be an sx object, array or function when provided.`
				);
			}
			if (entry.valueRetriever != null && typeof entry.valueRetriever !== 'function') {
				throw new TypeError(
					`Plugin "${plugin.id}" control "${typeKey}" valueRetriever must be a function when provided.`
				);
			}
			if (entry.valueSerializer != null && typeof entry.valueSerializer !== 'function') {
				throw new TypeError(
					`Plugin "${plugin.id}" control "${typeKey}" valueSerializer must be a function when provided.`
				);
			}
			if (entry.validator != null && typeof entry.validator !== 'function') {
				throw new TypeError(`Plugin "${plugin.id}" control "${typeKey}" validator must be a function when provided.`);
			}
			const bindings = normalizeDataSourceBindings(entry.dataSourceBindings ?? []);
			const existing = getRegisteredControlContribution(typeKey);
			if (existing) {
				if (existing.pluginId !== plugin.id) {
					throw new Error(
						`Plugin "${plugin.id}" cannot register control type "${typeKey}": already registered by plugin "${existing.pluginId}".`
					);
				}
				if (existing.Component !== entry.Component) {
					throw new Error(
						`Plugin "${plugin.id}" cannot register control type "${typeKey}": a different component is already registered.`
					);
				}
			}
			controlsToCommit.push({
				typeKey,
				Component: entry.Component,
				bindings,
				fieldChrome: entry.fieldChrome,
				fieldSx: entry.fieldSx,
				valueRetriever: entry.valueRetriever,
				valueSerializer: entry.valueSerializer,
				validator: entry.validator
			});
		}
	}

	// --- Commit (only after both preflights succeed) ---
	dsToCommit.forEach((module) => {
		dataSourceModuleRegistry.register(module);
	});
	controlsToCommit.forEach(
		({ typeKey, Component, bindings, fieldChrome, fieldSx, valueRetriever, valueSerializer, validator }) => {
			registerControlContribution(typeKey, {
				Component,
				bindings,
				fieldChrome,
				fieldSx,
				pluginId: plugin.id,
				valueRetriever,
				valueSerializer,
				validator
			});
			// A control that declares no bindings keeps whatever `registerDataSourceBindings` registered for the type.
			if (bindings.length) registerControlDataSourceBindings(typeKey, bindings);
		}
	);

	if (alreadyRegistered) {
		// Merge newly contributed fields onto the stored descriptor so later lookups see them.
		plugins.set(plugin.id, {
			...existing,
			...plugin,
			widgets: { ...existing?.widgets, ...plugin.widgets },
			locales: { ...existing?.locales, ...plugin.locales },
			utils: { ...existing?.utils, ...plugin.utils },
			dataSources: { ...existing?.dataSources, ...plugin.dataSources },
			controls: { ...existing?.controls, ...plugin.controls },
			source: existing?.source ?? source
		} as PluginDescriptorWithSource);
		registerComponents(plugin.widgets);
		augmentTranslations(plugin.locales);
		appendPluginAssets(plugin, source);
		// Told after the merge, so the warning never claims a merge that an invalid contribution stopped.
		trackInstall(plugin.id, source);
		if (runningStudioVersion) notifyBuildMismatch(plugin, runningStudioVersion);
		return false;
	}

	plugins.set(plugin.id, { ...plugin, source } as PluginDescriptorWithSource);
	trackInstall(plugin.id, source);
	if (runningStudioVersion) notifyBuildMismatch(plugin, runningStudioVersion);
	registerComponents(plugin.widgets);
	augmentTranslations(plugin.locales);
	appendPluginAssets(plugin, source);
	return true;
}

/**
 * URL of a string `scripts` / `stylesheets` entry of a descriptor: absolute URLs as they are, others as a file of the
 * plugin. An entry `buildFileUrl` refuses (a `.` or `..` segment, InvalidPluginFileError, #9656 review L1) is logged
 * and skipped: by then the plugin is already registered, so throwing would reject the import of a plugin whose widgets
 * and controls are in place, over one asset.
 */
function resolveAssetUrl(source: PluginFileBuilder, href: string): string | undefined {
	if (hasProtocol(href)) return href;
	try {
		return buildFileUrl({ ...source, file: href });
	} catch (error) {
		console.error(error);
		return undefined;
	}
}

export function registerComponents(widgets?: LookupTable<WidgetRecord>): void {
	if (!widgets) return;
	Object.entries(widgets).forEach(([id, widget]) => {
		// Skip registration if component with same id already exists. `isRegistered`, not `has`: `has` also answers
		// for the lazy icon table, so a plugin could not register a component under an `@mui/icons-material/...` id.
		if (!components.isRegistered(id)) {
			components.set(id, widget);
		} else {
			console.error(`Attempt to register a duplicate component id "${id}" skipped.`);
		}
	});
}

export function appendStylesheet(href: string): Promise<Event>;
export function appendStylesheet(attributes: object): Promise<Event>;
export function appendStylesheet(href: string | object): Promise<Event>;
export function appendStylesheet(href: string | object): Promise<Event> {
	return appendLoadable('link', assetAttributes('link', href));
}

export function appendScript(src: string): Promise<Event>;
export function appendScript(attributes: object): Promise<Event>;
export function appendScript(src: string | object): Promise<Event>;
export function appendScript(src: string | object): Promise<Event> {
	return appendLoadable('script', assetAttributes('script', src));
}

function appendLoadable(type: AssetElement, attributes: object): Promise<Event> {
	return new Promise((resolve, reject) => {
		const element = document.createElement(type);
		for (const attr in attributes) {
			if (Object.prototype.hasOwnProperty.call(attributes, attr)) {
				element.setAttribute(attr, attributes[attr]);
			}
		}
		element.onload = resolve;
		element.onerror = reject;
		document.head.appendChild(element);
	});
}
