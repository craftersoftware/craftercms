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
import { components, plugins } from '../utils/constants';
import type PluginDescriptor from '../models/PluginDescriptor';
import type { PluginBuildInfo } from '../models/PluginDescriptor';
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
import { controlMap } from '../components/FormsEngine/lib/controlMap';
import { controlMap as descriptorControlMap } from '../components/ContentTypeManagement/controlMap';
import type { ValueRetriever, ValueSerializer } from '../components/FormsEngine/lib/controlValueTypes';
import { CONTROL_API_VERSION, type AnyValue, type ControlProps } from '../components/FormsEngine/types';
import type { Validator } from '../components/FormsEngine/lib/validators';

const DEFAULT_FILE_NAME = 'index.js';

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

function isPluginFileBuilder(target: any): target is PluginFileBuilder {
	return typeof target === 'object';
}

/**
 * The URL Studio serves a plugin file from. A plugin build can split code into chunks (code shared by several entries,
 * or a lazy `import()`) that the entry file imports by relative path; those resolve only when the files are served from
 * the plugin's folder. Until path-style plugin file URLs (#9656), each plugin file is built alone, with no chunks.
 */
export function buildFileUrl(fileBuilder: PluginFileBuilder): string;
export function buildFileUrl(site: string, type: string, name: string): string;
export function buildFileUrl(site: string, type: string, name: string, file: string): string;
export function buildFileUrl(site: string, type: string, name: string, file: string, id: string): string;
export function buildFileUrl(
	siteOrBuilder: PluginFileBuilder | string,
	type?: string,
	name?: string,
	file?: string,
	id?: string
): string {
	let site = siteOrBuilder;
	if (isPluginFileBuilder(siteOrBuilder)) {
		const builder = siteOrBuilder;
		site = builder.site;
		type = builder.type;
		name = builder.name;
		file = builder.file;
		id = builder.id;
	}
	let url = `/studio/1/plugin/${site}/file?type=${type}&name=${name}&filename=${file ?? DEFAULT_FILE_NAME}`;

	if (id) {
		url += `&pluginId=${id}`;
	}

	return url;
}

export function createFileBuilder(site: string, type: string, name: string): PluginFileBuilder;
export function createFileBuilder(site: string, type: string, name: string, file: string): PluginFileBuilder;
export function createFileBuilder(
	site: string,
	type: string,
	name: string,
	file: string,
	id: string
): PluginFileBuilder;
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

export function importFile(fileBuilder: PluginFileBuilder): Promise<any>;
export function importFile(site: string, type: string, name: string): Promise<any>;
export function importFile(site: string, type: string, name: string, file: string): Promise<any>;
export function importFile(site: string, type: string, name: string, file: string, id: string): Promise<any>;
export function importFile(
	siteOrBuilder: PluginFileBuilder | string,
	type?: string,
	name?: string,
	file?: string,
	id?: string
): Promise<any> {
	// @ts-expect-error — methods share same signature, this is fine.
	return pluginLoaderEnv.importModule(toRequestUrl(buildFileUrl(...arguments)));
}

function toRequestUrl(url: string): string {
	return import.meta.env.DEV && !hasProtocol(url) ? `${origin}${url}` : url;
}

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

// One manifest per entry file, kept for the session (also when it is missing): a plugin does not change under a
// running Studio, and a plugin without a manifest would otherwise cost a failed request per import.
const stamps = new Map<string, Promise<PluginStamp | undefined>>();

/**
 * Reads the stamp of a plugin file. Any failure (404 or 500, which is what Studio answers for a file that does not
 * exist; a network error; a body that is not JSON) means unstamped, which the callers treat as unknown, never as an
 * error.
 */
export function fetchPluginStamp(fileBuilder: PluginFileBuilder): Promise<PluginStamp | undefined> {
	const url = toRequestUrl(
		buildFileUrl({ ...fileBuilder, file: `${fileBuilder.file ?? DEFAULT_FILE_NAME}.stamp.json` })
	);
	if (!stamps.has(url)) {
		stamps.set(
			url,
			fetch(url).then(
				async (response) => {
					if (!response.ok) return undefined;
					return toPluginStamp(await response.json().catch(() => undefined));
				},
				() => undefined
			)
		);
	}
	return stamps.get(url);
}

/**
 * Makes sure a plugin that needs the legacy global finds it. A plugin built with the preset has a manifest and reads
 * what it needs through `craftercms.modules`; one without (old, or the manifest is missing: unknown) is assumed to need
 * the global and gets it before it evaluates, which is how every plugin has worked so far. Once the global is loaded
 * nobody needs to ask, so the manifest isn't fetched at all (#9655, spec W2 and W8).
 */
export async function ensureLegacyGlobalFor(fileBuilder: PluginFileBuilder): Promise<void> {
	if (pluginLoaderEnv.isLegacyGlobalLoaded()) return;
	if (!(await fetchPluginStamp(fileBuilder))) await pluginLoaderEnv.loadLegacyGlobal();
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
export function importPlugin(
	siteOrBuilder: PluginFileBuilder | string,
	type?: string,
	name?: string,
	file?: string,
	id?: string
): Promise<PluginDescriptor> {
	// @ts-ignore — methods share the same signature(s)
	const args: [string, string, string, string, string] = arguments;
	// @ts-expect-error — methods share same signature, this is fine.
	const url = buildFileUrl(...arguments);
	const source = isPluginFileBuilder(siteOrBuilder) ? siteOrBuilder : createFileBuilder(...args);
	const requestUrl = toRequestUrl(url);
	// Only a plugin that may need the legacy global waits for its manifest; the bundle downloads meanwhile.
	const legacyGlobalReady = ensureLegacyGlobalFor(source);
	if (!pluginLoaderEnv.isLegacyGlobalLoaded()) preloadModule(requestUrl);
	return legacyGlobalReady
		.then(() => importFile(...args))
		.catch((error) => {
			removePreload(requestUrl);
			throw error;
		})
		.then((module) => {
			const plugin = pluginExportOf<PluginDescriptor>(module);
			if (hasConflictingPluginExports(module)) notifyConflictingExports(url);
			if (!plugin?.id || typeof plugin.id !== 'string') {
				throw new Error(`Plugin file at "${url}" must export a PluginDescriptor with a string id.`);
			}
			// Always register: when the id is already known (e.g. widget host loaded first), the registration still
			// installs any new FE controls/dataSources contributions. A plugin skipped because another plugin's folder
			// already uses its id rejects here, so the loader that asked shows its own error state instead of carrying on
			// as if this file's widgets, controls or data sources existed (the id is the other plugin's).
			const registration = register(plugin, source);
			if (registration.outcome === 'skipped') throw new Error(registration.message);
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
 * Where a plugin's files live, as the identity that tells "another file of the same plugin" from "another plugin with
 * the same id". Studio serves plugin files from `/config/studio/static-assets/plugins/${id}/${type}/${name}/<file>`
 * (`studio.configuration.plugin.base.pattern`), so one folder is site + plugin id + type + name; the file name is not
 * part of it. A source without a plugin id is served from the site's legacy `plugin-folder-pattern` and has no folder
 * identity here.
 */
interface PluginFolder {
	key: string;
	description: string;
}

/**
 * The three loaders fill the id from different places: `Widget` passes the ui.xml `<plugin>` record (its `id`
 * attribute; `site` set by the uiConfig reducer), the FE2 control and data-source loaders pass the form definition's
 * `plugin.pluginId`. Both name the same folder, so they are normalised the way Studio resolves them: trimmed, and with
 * `/` read as `.`, because Studio turns every `.` of the id into a folder (`pluginId.replace('.', '/')` in
 * `ConfigurationServiceInternalImpl.getPluginFile`), which makes `org/example/x` and `org.example.x` one folder.
 */
function normalizePluginId(id: unknown): string {
	return id == null ? '' : String(id).trim().replace(/\//g, '.');
}

function pluginFolderOf(source: PluginFileBuilder | undefined): PluginFolder | null {
	const id = normalizePluginId(source?.id);
	if (!source || !id) return null;
	const [site, type, name] = [source.site, source.type, source.name].map((part) => String(part ?? '').trim());
	return {
		key: [site, id, type, name].join('\n'),
		description: `site "${site}", plugins/${id.replace(/\./g, '/')}/${type}/${name}`
	};
}

// Ids already warned about being registered again without a folder to compare, so each is told once.
const unidentifiedRepeats = new Set<string>();

// Assets already added to the page. A file imported again (widgets, then the forms engine) registers again, and two
// files of a plugin may list the same stylesheet; either way the page gets each one once.
const appendedAssets = new Set<string>();

/**
 * Adds a plugin file's `stylesheets` and `scripts` to the page, resolving relative names against that file's own
 * folder. Absolute (http/https) URLs and attribute objects are used as written.
 */
function appendPluginAssets(plugin: PluginDescriptor, source: PluginFileBuilder | undefined): void {
	if (!plugin.stylesheets?.length && !plugin.scripts?.length) return;
	if (!source) {
		// A descriptor registered without a source (the UMD path, or programmatic registerPlugin) has no folder to
		// resolve relative names against.
		console.error(`Plugin "${plugin.id}": scripts and stylesheets are not allowed for UMD bundles.`);
		return;
	}
	const resolve = <T>(asset: string | T): string | T =>
		typeof asset === 'string' && !hasProtocol(asset) ? buildFileUrl({ ...source, file: asset }) : asset;
	const once = (asset: unknown): boolean => {
		const key = typeof asset === 'string' ? asset : JSON.stringify(asset);
		if (appendedAssets.has(key)) return false;
		appendedAssets.add(key);
		return true;
	};
	plugin.stylesheets
		?.map(resolve)
		.filter(once)
		.forEach((href) => appendStylesheet(href));
	plugin.scripts
		?.map(resolve)
		.filter(once)
		.forEach((src) => appendScript(src));
}

type Registration = { outcome: 'registered' } | { outcome: 'merged' } | { outcome: 'skipped'; message: string };

/**
 * Registers a plugin descriptor. One id may arrive several times:
 *
 * - **First time:** stores the descriptor with its `source`, registers its widgets, locales, FE `dataSources` and
 *   `controls`, adds its stylesheets and scripts, and runs the version check. Returns `true`.
 * - **Same id from the same folder** (another file of the same plugin, or the same file imported again by another
 *   loader; see {@link pluginFolderOf}): merges widgets, locales, utils, dataSources and controls onto the stored
 *   descriptor, adds this file's stylesheets and scripts resolved against its own source, and runs the version check.
 *   Returns `false`. The stored `source` stays the first file's: every file of a folder shares site, id, type and name,
 *   which is what `source` is used for (resolving asset names, the folder identity), so the first one is as good as any
 *   and keeping it means a record never changes folder.
 * - **Same id from a different folder** (two plugins share an id): logs an error naming the id and both folders, and
 *   skips this registration entirely: no FE contributions, widgets, locales or assets. Returns `false`. The folder is
 *   compared before the FE preflight, so nothing was written. In 4.x the two merged silently, and the second plugin's
 *   contributions mixed into the first's record.
 * - **No folder to compare** (no source, or a source without a plugin id: the UMD path, programmatic calls): merges
 *   as above but adds no assets, and in development warns once per id that it can't tell whether this is the same
 *   plugin.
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
	const registration = register(plugin, source, runningStudioVersion);
	if (registration.outcome === 'skipped') console.error(registration.message);
	return registration.outcome === 'registered';
}

function register(plugin: PluginDescriptor, source?: PluginFileBuilder, runningStudioVersion?: string): Registration {
	const existing = plugins.get(plugin.id);
	const alreadyRegistered = plugins.has(plugin.id);

	// --- Identity (before the preflight, so a skipped registration writes nothing) ---
	const folder = pluginFolderOf(source);
	const existingFolder = alreadyRegistered ? pluginFolderOf(existing?.source) : null;
	if (alreadyRegistered && folder && existingFolder && folder.key !== existingFolder.key) {
		return {
			outcome: 'skipped',
			message:
				`Plugin id "${plugin.id}" is already used by the plugin in ${existingFolder.description}. ` +
				`The plugin in ${folder.description} was not loaded. Give one of the two plugins its own id.`
		};
	}
	if (alreadyRegistered && (!folder || !existingFolder) && import.meta.env.DEV && !unidentifiedRepeats.has(plugin.id)) {
		unidentifiedRepeats.add(plugin.id);
		console.warn(
			`Plugin "${plugin.id}" was registered again without a plugin folder to compare (no source, or no plugin id in ` +
				`it), so Studio can't tell whether it is the same plugin. Its contributions were merged.`
		);
	}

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
		// Only a file known to be of the same plugin adds its assets; without a folder there is nothing to resolve against.
		if (folder && existingFolder) appendPluginAssets(plugin, source);
		if (runningStudioVersion) notifyBuildMismatch(plugin, runningStudioVersion);
		return { outcome: 'merged' };
	}

	plugins.set(plugin.id, { ...plugin, source } as PluginDescriptorWithSource);
	if (runningStudioVersion) notifyBuildMismatch(plugin, runningStudioVersion);
	registerComponents(plugin.widgets);
	augmentTranslations(plugin.locales);
	appendPluginAssets(plugin, source);
	return { outcome: 'registered' };
}

export function registerComponents(widgets?: LookupTable<WidgetRecord>): void {
	if (!widgets) return;
	Object.entries(widgets).forEach(([id, widget]) => {
		// Skip registration if component with same id already exists
		if (!components.has(id)) {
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
	return appendLoadable('link', { rel: 'stylesheet', ...(typeof href === 'string' ? { href } : href) });
}

export function appendScript(src: string): Promise<Event>;
export function appendScript(attributes: object): Promise<Event>;
export function appendScript(src: string | object): Promise<Event>;
export function appendScript(src: string | object): Promise<Event> {
	return appendLoadable('script', typeof src === 'string' ? { src } : src);
}

function appendLoadable(type: 'link' | 'script', attributes: object): Promise<Event> {
	return new Promise((resolve, reject) => {
		const element = document.createElement(type);
		for (let attr in attributes) {
			if (Object.prototype.hasOwnProperty.call(attributes, attr)) {
				element.setAttribute(attr, attributes[attr]);
			}
		}
		element.onload = resolve;
		element.onerror = reject;
		document.head.appendChild(element);
	});
}

function hasProtocol(url: string): boolean {
	return /^(http)(s?):\/\//.test(url);
}
