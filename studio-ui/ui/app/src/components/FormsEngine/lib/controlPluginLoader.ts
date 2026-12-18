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

import { type ComponentType, createElement, use } from 'react';
import type { SxProps, Theme } from '@mui/material/styles';
import type ContentType from '../../../models/ContentType';
import type { ContentTypeField, FormDefinitionPlugin } from '../../../models/ContentType';
import type PluginDescriptor from '../../../models/PluginDescriptor';
import type LookupTable from '../../../models/LookupTable';
import { buildFileUrl, importPlugin } from '../../../services/plugin';
import { InvalidPluginDescriptorError, InvalidPluginFileError } from '../../../utils/pluginErrors';
import { getRegisteredControlContribution, type RegisteredControlContribution } from '../controls/registry';
import type { DataSourceBinding } from '../dataSources/types';
import type { AnyValue, ControlProps } from '../types';
import { XmlKeys } from './formConsts';
import { itemListWithJsonDefaultExtractor } from './valueRetrievers';

export interface LoadedControlPlugin {
	/** Resolved control Component + bindings; `url` is the plugin file URL used for cache/errors. */
	Component: ComponentType<ControlProps<AnyValue>>;
	bindings: readonly DataSourceBinding[];
	/**
	 * Whether the host wraps `Component` in `FormsEngineField`. `false` for a control that opted out and for the
	 * load-error placeholder, which wraps itself.
	 */
	fieldChrome: boolean;
	/** `sx` for the default wrapper. */
	fieldSx?: SxProps<Theme>;
	url: string;
}

/**
 * Why a control plugin resolved to the load-error placeholder. Decides the message of the in-place field error.
 * - `migration`: the import rejected or the module has no `PluginDescriptor` export. A Forms Engine v1 control (a
 *   classic script, or a module that calls APIs that no longer exist) fails this way, so it may have been built for
 *   the previous forms engine and need to be migrated.
 * - `load`: the file could not be fetched (404, network, permissions), or its locator can't be a plugin file URL (a
 *   `.` / `..` value, InvalidPluginFileError). Nothing points at the control's code.
 * - `contribution`: the descriptor loaded but doesn't contribute the control type.
 */
export type ControlPluginLoadErrorKind = 'migration' | 'load' | 'contribution';

/** Extra props of the load-error placeholder, on top of the {@link ControlProps} of any control. */
export interface ControlPluginErrorProps {
	errorKind: ControlPluginLoadErrorKind;
}

/** Cache of in-flight / completed importPlugin calls, keyed by plugin file URL. */
const controlPluginCache = new Map<string, Promise<PluginDescriptor>>();

/** Cache of final LoadedControlPlugin promises, keyed by plugin URL + control type. */
const loadedControlPluginCache = new Map<string, Promise<LoadedControlPlugin>>();

function loadedCacheKey(url: string, controlType: string): string {
	return `${url}::${controlType}`;
}

/**
 * Control types whose render-time load failed, by plugin URL: the entries of {@link loadedControlPluginCache} that hold
 * the load-error placeholder because the import failed (not because the plugin lacks the contribution, which a retry
 * can't change). A failed result stays cached until the next form load asks for the plugin again, see
 * {@link forgetFailedControlPluginLoads}.
 */
const failedLoadedControlTypes = new Map<string, Set<string>>();

/**
 * Drops the load-error results of a plugin so the next render of its controls imports it again. Forms Engine calls
 * {@link preloadControlPluginsForFields} for every form it opens, so that is where a failed plugin is given another
 * chance (a fixed or reinstalled file, a server that was down), instead of when React happens to render a control again.
 */
function forgetFailedControlPluginLoads(url: string): void {
	failedLoadedControlTypes
		.get(url)
		?.forEach((controlType) => loadedControlPluginCache.delete(loadedCacheKey(url, controlType)));
	failedLoadedControlTypes.delete(url);
}

function toFieldList(
	fields: LookupTable<ContentTypeField> | ContentTypeField[] | undefined | null
): ContentTypeField[] {
	if (!fields) return [];
	return Array.isArray(fields) ? fields : Object.values(fields);
}

/** Same shape as `arrayFieldExtractor`: raw XML deserializes to `{ item: [] }`, parsed values are arrays. */
function toItemList(value: unknown): unknown[] {
	return Array.isArray(value) ? value : ((value as Record<'item', unknown[]> | null | undefined)?.item ?? []);
}

/**
 * Item list of a repeat or node-selector field: the stored value when there is one, otherwise the JSON default.
 * Same precedence as `retrieveFieldValue`.
 */
function collectionItemsOf(field: ContentTypeField, currentValues?: LookupTable<unknown> | null): unknown[] {
	const stored = currentValues?.[field.id];
	return stored != null ? toItemList(stored) : itemListWithJsonDefaultExtractor(field.defaultValue, { field });
}

/**
 * Collects unique form-definition plugin locators from a field tree (including repeat nested fields
 * and node-selector embedded content types when `contentTypesLookup` is provided).
 * Embedded components come from the stored values, or from the JSON default when nothing is stored.
 * "Which plugin files does this form need?"
 */
export function collectControlPluginLocators(
	siteId: string,
	fields: LookupTable<ContentTypeField> | ContentTypeField[] | undefined | null,
	values?: LookupTable<unknown> | null,
	contentTypesLookup?: LookupTable<ContentType> | null
): FormDefinitionPlugin[] {
	const out: FormDefinitionPlugin[] = [];
	const seen = new Set<string>();
	// Defaults being walked. A default that embeds its own content type would otherwise recurse forever.
	const defaultsInProgress = new Set<ContentTypeField>();
	const forEachItem = (
		field: ContentTypeField,
		currentValues: LookupTable<unknown> | null | undefined,
		visit: (items: unknown[]) => void
	) => {
		const fromDefault = currentValues?.[field.id] == null;
		if (fromDefault && defaultsInProgress.has(field)) return;
		if (fromDefault) defaultsInProgress.add(field);
		try {
			visit(collectionItemsOf(field, currentValues));
		} finally {
			if (fromDefault) defaultsInProgress.delete(field);
		}
	};
	const walk = (list: ContentTypeField[], currentValues?: LookupTable<unknown> | null) => {
		for (const field of list) {
			const plugin = field.properties?.plugin as FormDefinitionPlugin | undefined;
			if (isControlPluginLocator(plugin)) {
				const key = pluginLocatorKey(siteId, plugin);
				if (!seen.has(key)) {
					seen.add(key);
					out.push(plugin);
				}
			}
			if (field.fields) {
				const nestedFields = toFieldList(field.fields);
				// Always walk nested field defs once so type-level plugins are found without values.
				walk(nestedFields);
				// Walk each repeat item so nested node-selectors can resolve embeds.
				if (field.type === 'repeat') {
					forEachItem(field, currentValues, (items) => {
						for (const item of items) {
							if (item && typeof item === 'object') {
								walk(nestedFields, item as LookupTable<unknown>);
							}
						}
					});
				}
			}
			// Mirror createParsedValueForField: embedded node-selector components use another content type's fields.
			if (field.type === 'node-selector' && contentTypesLookup) {
				forEachItem(field, currentValues, (items) => {
					for (const item of items) {
						const component = (item as { component?: LookupTable<unknown> } | null | undefined)?.component;
						if (!component) continue;
						const contentTypeId = (component[XmlKeys.contentTypeId] as string | undefined)?.trim();
						const contentType = contentTypeId ? contentTypesLookup[contentTypeId] : undefined;
						if (contentType?.fields) {
							walk(toFieldList(contentType.fields), component);
						}
					}
				});
			}
		}
	};
	walk(toFieldList(fields), values);
	return out;
}

/**
 * Whether a field's `plugin` property is enough to load a control: the type, name and filename. `pluginId` is
 * optional, as it always was in Forms Engine v1 and in the backend (`_` in the plugin file URL, see `buildFileUrl`):
 * a plugin installed without an id lives in the site's plugin folder. Requiring it here (added with the preload in
 * #8882, with no reason stated) left those controls out of preload, so their `valueRetriever` / `valueSerializer` /
 * `validator` were missing at parse and save. The upgrade manager copies `<plugin>` entries unchanged into v5, so
 * sites that upgrade have them. See #9656 (W10).
 */
export function isControlPluginLocator(
	plugin: Partial<FormDefinitionPlugin> | undefined | null
): plugin is FormDefinitionPlugin {
	return Boolean(plugin?.type && plugin.name && plugin.filename);
}

/**
 * Locator identity, shared by preload (dedupe, failure-to-field mapping) and render: the plugin file URL. It is the
 * key of the importPlugin cache and what a failure reports, so an entry without `pluginId` and one with it can't be
 * confused, and two locators are the same only when they load the same file.
 *
 * Never throws: collect, preload and render all key on it synchronously, and a throw there would break the form. A
 * locator `buildFileUrl` refuses (a `.` / `..` value, InvalidPluginFileError, #9656 review L1 on #9672) gets a key
 * built from its raw values instead, which can't collide with a URL; its `importPlugin` rejects with that error, so it
 * goes through the same path as any other failed load: a preload failure (save blocked) and the in-place error.
 */
function pluginLocatorKey(siteId: string, plugin: FormDefinitionPlugin): string {
	try {
		return buildControlPluginUrl(siteId, plugin);
	} catch (error) {
		if (!(error instanceof InvalidPluginFileError)) throw error;
		return `invalid-plugin-file:${JSON.stringify([siteId, plugin.type, plugin.name, plugin.filename, plugin.pluginId ?? null])}`;
	}
}

/** A control plugin that failed to import during form bootstrap preload. */
export interface ControlPluginPreloadFailure {
	plugin: FormDefinitionPlugin;
	url: string;
	reason: unknown;
}

/** Form field whose control plugin failed to preload (IO hooks may be missing). */
export interface AffectedPluginControlField {
	fieldId: string;
	fieldName: string;
	/**
	 * True when the failure was recorded at form bootstrap (values may have been parsed
	 * without the plugin `valueRetriever`). Persist until the form reloads; do not clear
	 * for an in-place save retry — a later successful import can still hand raw values to
	 * `valueSerializer` and write incorrect XML.
	 */
	fromBootstrap?: boolean;
}

/**
 * Demand-loads every control plugin referenced by `fields` so `valueRetriever` /
 * `valueSerializer` / `validator` contributions are registered before form bootstrap
 * parse and before XML serialize on save. Safe to call repeatedly; uses the same
 * URL-keyed importPlugin cache as control rendering.
 * “Load those plugins now, not when React first draws the control.”
 *
 * Pass `values` + `contentTypesLookup` when parsing or saving content that may include
 * node-selector embeds so embedded content-type control plugins are registered before
 * `createParsedValueForField` / `buildContentXml` walks `item.component`.
 *
 * Resolves with the list of failed imports (empty on full success). Bootstrap callers
 * record failures on `StableFormContext.affectedPluginControlFields` with
 * `fromBootstrap: true` (persist until reload). Save callers should block on failure
 * (avoids unconverted XML shapes) but must not clear bootstrap-tagged entries for retry.
 */
export function preloadControlPluginsForFields(
	siteId: string,
	fields: LookupTable<ContentTypeField> | ContentTypeField[] | undefined | null,
	values?: LookupTable<unknown> | null,
	contentTypesLookup?: LookupTable<ContentType> | null
): Promise<ControlPluginPreloadFailure[]> {
	const locators = collectControlPluginLocators(siteId, fields, values, contentTypesLookup);
	if (!locators.length) return Promise.resolve([]);
	// Load in parallel; convert each rejection into a failure object so siblings still finish.
	return Promise.all(
		locators.map((plugin) => {
			const builder = {
				site: siteId,
				type: plugin.type,
				name: plugin.name,
				file: plugin.filename,
				id: plugin.pluginId
			};
			const url = pluginLocatorKey(siteId, plugin);
			// A form is loading: a control that failed to load for an earlier form is tried again (see loadControlPluginModule).
			forgetFailedControlPluginLoads(url);
			let loading = controlPluginCache.get(url);
			if (!loading) {
				loading = importPlugin(builder).catch((reason) => {
					controlPluginCache.delete(url);
					console.error(
						`Failed to preload control plugin from \`${url}\` (needed for valueRetriever/valueSerializer/validator).`,
						reason
					);
					throw reason;
				});
				controlPluginCache.set(url, loading);
			}
			return loading.then(
				(): ControlPluginPreloadFailure | null => null,
				(reason): ControlPluginPreloadFailure => ({ plugin, url, reason })
			);
		})
	).then((results) => results.filter((result): result is ControlPluginPreloadFailure => result != null));
}

/**
 * Maps preload failures to the form fields that reference those plugin locators
 * (including nested repeat / node-selector embed fields when values are provided).
 */
export function collectAffectedPluginControlFields(
	siteId: string,
	fields: LookupTable<ContentTypeField> | ContentTypeField[] | undefined | null,
	failures: ControlPluginPreloadFailure[],
	values?: LookupTable<unknown> | null,
	contentTypesLookup?: LookupTable<ContentType> | null
): AffectedPluginControlField[] {
	if (!failures.length) return [];
	const failedKeys = new Set(failures.map((failure) => pluginLocatorKey(siteId, failure.plugin)));
	const out: AffectedPluginControlField[] = [];
	const seenFieldIds = new Set<string>();
	const collectFromFields = (list: ContentTypeField[], currentValues?: LookupTable<unknown> | null) => {
		for (const field of list) {
			const plugin = field.properties?.plugin as FormDefinitionPlugin | undefined;
			if (isControlPluginLocator(plugin)) {
				if (failedKeys.has(pluginLocatorKey(siteId, plugin)) && !seenFieldIds.has(field.id)) {
					seenFieldIds.add(field.id);
					out.push({ fieldId: field.id, fieldName: field.name });
				}
			}
			if (field.fields) {
				const nestedFields = toFieldList(field.fields);
				collectFromFields(nestedFields);
				if (field.type === 'repeat' && currentValues) {
					for (const item of toItemList(currentValues[field.id])) {
						if (item && typeof item === 'object') {
							collectFromFields(nestedFields, item as LookupTable<unknown>);
						}
					}
				}
			}
			if (field.type === 'node-selector' && currentValues && contentTypesLookup) {
				for (const item of toItemList(currentValues[field.id])) {
					const component = (item as { component?: LookupTable<unknown> } | null | undefined)?.component;
					if (!component) continue;
					const contentTypeId = (component[XmlKeys.contentTypeId] as string | undefined)?.trim();
					const contentType = contentTypeId ? contentTypesLookup[contentTypeId] : undefined;
					if (contentType?.fields) {
						collectFromFields(toFieldList(contentType.fields), component);
					}
				}
			}
		}
	};
	collectFromFields(toFieldList(fields), values);
	return out;
}

/** Builds the Studio plugin file URL for a form-definition plugin ref (same shape as DS plugin load). */
export function buildControlPluginUrl(siteId: string, plugin: FormDefinitionPlugin): string {
	return buildFileUrl(siteId, plugin.type, plugin.name, plugin.filename, plugin.pluginId);
}

type ControlPluginErrorComponent = ComponentType<ControlProps & ControlPluginErrorProps>;

function errorPlugin(
	errorComponent: ControlPluginErrorComponent,
	url: string,
	errorKind: ControlPluginLoadErrorKind
): LoadedControlPlugin {
	// The failure reason travels to the placeholder as a prop, so the host renders every control the same way. The
	// result is cached per plugin URL + control type, which keeps this component's identity stable across renders.
	const Component = (props: ControlProps) => createElement(errorComponent, { ...props, errorKind });
	// The placeholder wraps itself in FormsEngineField, so the host must not wrap it again.
	return { Component, bindings: [], fieldChrome: false, url };
}

/**
 * Why `importPlugin` failed, from what the failure itself says (there is no per-control-type knowledge here):
 * - The browser couldn't fetch the module (404, network, blocked): a generic load failure. Browsers report it as a
 *   `TypeError` with an engine-specific message (Chrome/Edge "Failed to fetch dynamically imported module", Firefox
 *   "error loading dynamically imported module", Safari "Importing a module script failed").
 * - Anything else means the file was found but isn't a Forms Engine v2 plugin: the module threw while evaluating (a
 *   v1 control calls globals or APIs that don't exist anymore), failed to parse, or has no `PluginDescriptor` export.
 *   Controls in that state were most likely built for the previous forms engine and need to be migrated.
 *
 * Why a message match: `import()` rejects with a plain `TypeError` for every fetch/network/MIME failure and the
 * specification gives it no code or subclass to tell it apart from a `TypeError` the module itself throws, so the
 * engine's own wording is the only signal. A static import of a
 * missing dependency inside the plugin file fails the same way, so it counts as a load failure too. The match is
 * deliberately narrow and everything unrecognized falls to `migration`: the cost of a wrong guess is only which of two
 * messages the user reads, since the control is unavailable and the in-place error is shown either way (#9656, W10).
 */
export function classifyControlPluginImportFailure(reason: unknown): 'migration' | 'load' {
	if (reason instanceof InvalidPluginDescriptorError) return 'migration';
	// The locator can't be a plugin file URL (#9656 review L1), so nothing was imported: not a v1 control.
	if (reason instanceof InvalidPluginFileError) return 'load';
	const isFetchFailure =
		reason instanceof TypeError && /dynamically imported module|importing a module script failed/i.test(reason.message);
	return isFetchFailure ? 'load' : 'migration';
}

/**
 * Maps a loaded descriptor and the contribution registered for `controlType` to the control the form renders.
 * A missing contribution, or one owned by another plugin than the loaded bundle, resolves to `errorComponent`.
 */
export function toLoadedControlPlugin(
	descriptor: Pick<PluginDescriptor, 'id'>,
	contribution: RegisteredControlContribution | undefined,
	controlType: string,
	url: string,
	errorComponent: ControlPluginErrorComponent
): LoadedControlPlugin {
	if (!contribution) {
		console.error(
			`Plugin "${descriptor.id}" loaded from "${url}" does not contribute control type "${controlType}". ` +
				`Add it to PluginDescriptor.controls.`
		);
		return errorPlugin(errorComponent, url, 'contribution');
	}
	// Compare against the descriptor we just loaded — not the form-definition locator id.
	if (contribution.pluginId !== descriptor.id) {
		console.error(
			`Control type "${controlType}" is registered by plugin "${contribution.pluginId}", but the bundle at ` +
				`"${url}" has PluginDescriptor.id "${descriptor.id}". Refusing to use the mismatched contribution.`
		);
		return errorPlugin(errorComponent, url, 'contribution');
	}
	return {
		Component: contribution.Component,
		bindings: contribution.bindings,
		fieldChrome: contribution.fieldChrome ?? true,
		fieldSx: contribution.fieldSx,
		url
	};
}

/**
 * Resolves a plugin control for `controlType` (`field.type`).
 *
 * Loads through the shared plugin system (`importPlugin` → `registerPlugin` →
 * `descriptor.controls`), then looks up the contribution by control type.
 * Cached by plugin file URL so one bundle can contribute multiple controls.
 * The final {@link LoadedControlPlugin} promise is also cached by URL + control type
 * so Suspense/`use` sees a stable promise across renders. That includes a failed load, whose result is the load-error
 * placeholder: it stays cached until the next form load (see {@link forgetFailedControlPluginLoads}). Evicting it as
 * soon as the import fails, as this function used to, hands `use` a new promise on every render, and when each new
 * attempt takes a network request (the plugin manifest, `fetchPluginStamp`, once the legacy global is lazy, #9656 W8,
 * and a transient failure isn't cached, #9680) React suspends again and again and never settles (#9672, #9680).
 *
 * Ownership is checked against {@link PluginDescriptor.id} from the loaded bundle — never
 * against the form-definition locator `pluginId`, which is a separate identity.
 * On miss after load, returns `errorComponent` instead of throwing so the form stays open.
 */
export function loadControlPluginModule(
	siteId: string,
	plugin: FormDefinitionPlugin,
	controlType: string,
	errorComponent: ControlPluginErrorComponent
): Promise<LoadedControlPlugin> {
	const builder = {
		site: siteId,
		type: plugin.type,
		name: plugin.name,
		file: plugin.filename,
		id: plugin.pluginId
	};
	const url = pluginLocatorKey(siteId, plugin);
	const cacheKey = loadedCacheKey(url, controlType);

	const cached = loadedControlPluginCache.get(cacheKey);
	if (cached) return cached;

	// Always go through the URL-keyed importPlugin promise. Do not fast-path on
	// `plugin.pluginId` vs `RegisteredControlContribution.pluginId` — those are unrelated
	// identities (asset locator vs PluginDescriptor.id).
	let loading = controlPluginCache.get(url);
	if (!loading) {
		loading = importPlugin(builder).catch((reason) => {
			// The import cache drops the failure so that the next load (a form preload, a save) asks again. The
			// loaded-result cache does not: see the doc of loadControlPluginModule.
			controlPluginCache.delete(url);
			const kind = classifyControlPluginImportFailure(reason);
			const pluginRef = `plugin "${plugin.name}"${plugin.pluginId ? ` (id "${plugin.pluginId}")` : ''}`;
			// No link to a migration guide on purpose: there is no public page to point to yet (the docs are tracked
			// on #9656), and a link that leads nowhere is worse than none.
			console.error(
				kind === 'migration'
					? `The control ${pluginRef} could not be loaded from \`${url}\`. It was probably built for the previous forms engine (Forms Engine v1 controls are not compatible with this version) and must be migrated.\n\n`
					: `The control ${pluginRef} could not be fetched from \`${url}\`. Check that the file exists and is readable.\n\n`,
				reason
			);
			throw reason;
		});
		controlPluginCache.set(url, loading);
	}

	const result = loading
		.then((descriptor) =>
			toLoadedControlPlugin(descriptor, getRegisteredControlContribution(controlType), controlType, url, errorComponent)
		)
		.catch((reason) => {
			failedLoadedControlTypes.set(url, (failedLoadedControlTypes.get(url) ?? new Set()).add(controlType));
			return errorPlugin(errorComponent, url, classifyControlPluginImportFailure(reason));
		});

	loadedControlPluginCache.set(cacheKey, result);
	return result;
}

/**
 * Suspense-friendly hook for plugin control modules (`use` over {@link loadControlPluginModule}).
 * Must be rendered under a Suspense boundary.
 */
export function useControlPluginModule(
	siteId: string,
	plugin: FormDefinitionPlugin,
	controlType: string,
	errorComponent: ControlPluginErrorComponent
): LoadedControlPlugin {
	return use(loadControlPluginModule(siteId, plugin, controlType, errorComponent));
}
