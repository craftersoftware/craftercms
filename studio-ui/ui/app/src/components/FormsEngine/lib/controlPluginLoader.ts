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

import { type ComponentType, use } from 'react';
import type { SxProps, Theme } from '@mui/material/styles';
import type ContentType from '../../../models/ContentType';
import type { ContentTypeField, FormDefinitionPlugin } from '../../../models/ContentType';
import type PluginDescriptor from '../../../models/PluginDescriptor';
import type LookupTable from '../../../models/LookupTable';
import { buildFileUrl, importPlugin } from '../../../services/plugin';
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

/** Cache of in-flight / completed importPlugin calls, keyed by plugin file URL. */
const controlPluginCache = new Map<string, Promise<PluginDescriptor>>();

/** Cache of final LoadedControlPlugin promises, keyed by plugin URL + control type. */
const loadedControlPluginCache = new Map<string, Promise<LoadedControlPlugin>>();

function loadedCacheKey(url: string, controlType: string): string {
	return `${url}::${controlType}`;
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
			if (plugin?.pluginId && plugin.type && plugin.name && plugin.filename) {
				const key = `${plugin.pluginId}|${plugin.type}|${plugin.name}|${plugin.filename}`;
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

/** Locator identity used to match preload failures back to form fields. */
function pluginLocatorKey(plugin: FormDefinitionPlugin): string {
	return `${plugin.pluginId}|${plugin.type}|${plugin.name}|${plugin.filename}`;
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
	const locators = collectControlPluginLocators(fields, values, contentTypesLookup);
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
			const url = buildFileUrl(builder);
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
	fields: LookupTable<ContentTypeField> | ContentTypeField[] | undefined | null,
	failures: ControlPluginPreloadFailure[],
	values?: LookupTable<unknown> | null,
	contentTypesLookup?: LookupTable<ContentType> | null
): AffectedPluginControlField[] {
	if (!failures.length) return [];
	const failedKeys = new Set(failures.map((failure) => pluginLocatorKey(failure.plugin)));
	const out: AffectedPluginControlField[] = [];
	const seenFieldIds = new Set<string>();
	const collectFromFields = (list: ContentTypeField[], currentValues?: LookupTable<unknown> | null) => {
		for (const field of list) {
			const plugin = field.properties?.plugin as FormDefinitionPlugin | undefined;
			if (plugin?.pluginId && plugin.type && plugin.name && plugin.filename) {
				if (failedKeys.has(pluginLocatorKey(plugin)) && !seenFieldIds.has(field.id)) {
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

function errorPlugin(errorComponent: ComponentType<ControlProps>, url: string): LoadedControlPlugin {
	// The placeholder wraps itself in FormsEngineField, so the host must not wrap it again.
	return { Component: errorComponent, bindings: [], fieldChrome: false, url };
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
	errorComponent: ComponentType<ControlProps>
): LoadedControlPlugin {
	if (!contribution) {
		console.error(
			`Plugin "${descriptor.id}" loaded from "${url}" does not contribute control type "${controlType}". ` +
				`Add it to PluginDescriptor.controls.`
		);
		return errorPlugin(errorComponent, url);
	}
	// Compare against the descriptor we just loaded — not the form-definition locator id.
	if (contribution.pluginId !== descriptor.id) {
		console.error(
			`Control type "${controlType}" is registered by plugin "${contribution.pluginId}", but the bundle at ` +
				`"${url}" has PluginDescriptor.id "${descriptor.id}". Refusing to use the mismatched contribution.`
		);
		return errorPlugin(errorComponent, url);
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
 * so Suspense/`use` sees a stable promise across renders.
 *
 * Ownership is checked against {@link PluginDescriptor.id} from the loaded bundle — never
 * against the form-definition locator `pluginId`, which is a separate identity.
 * On miss after load, returns `errorComponent` instead of throwing so the form stays open.
 */
export function loadControlPluginModule(
	siteId: string,
	plugin: FormDefinitionPlugin,
	controlType: string,
	errorComponent: ComponentType<ControlProps>
): Promise<LoadedControlPlugin> {
	const builder = {
		site: siteId,
		type: plugin.type,
		name: plugin.name,
		file: plugin.filename,
		id: plugin.pluginId
	};
	const url = buildFileUrl(builder);
	const cacheKey = loadedCacheKey(url, controlType);

	const cached = loadedControlPluginCache.get(cacheKey);
	if (cached) return cached;

	// Always go through the URL-keyed importPlugin promise. Do not fast-path on
	// `plugin.pluginId` vs `RegisteredControlContribution.pluginId` — those are unrelated
	// identities (asset locator vs PluginDescriptor.id).
	let loading = controlPluginCache.get(url);
	if (!loading) {
		loading = importPlugin(builder).catch((reason) => {
			controlPluginCache.delete(url);
			loadedControlPluginCache.delete(cacheKey);
			console.error(
				// TODO: Docs or internal URL
				`An error occurred loading the control. The form attempted to load the control from \`${url}\`. Forms Engine v1 controls are not compatible with this version. If you haven't migrated this control, please check the migration guide at https://docs.craftercms.org/.\n\n`,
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
		.catch(() => errorPlugin(errorComponent, url));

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
	errorComponent: ComponentType<ControlProps>
): LoadedControlPlugin {
	return use(loadControlPluginModule(siteId, plugin, controlType, errorComponent));
}
