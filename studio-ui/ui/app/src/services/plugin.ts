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
import { components, plugins } from '../utils/constants';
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
import { controlMap } from '../components/FormsEngine/lib/controlMap';
import { controlMap as descriptorControlMap } from '../components/ContentTypeManagement/controlMap';
import type { ValueRetriever, ValueSerializer } from '../components/FormsEngine/lib/controlValueTypes';
import { CONTROL_API_VERSION, type AnyValue, type ControlProps } from '../components/FormsEngine/types';
import type { Validator } from '../components/FormsEngine/lib/validators';
import { InvalidPluginDescriptorError } from '../utils/pluginErrors';

const DEFAULT_FILE_NAME = 'index.js';

/** Value of the plugin id URL segment for plugins that don't have an id (the segment can't be left out). */
const NO_PLUGIN_ID = '_';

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
 * See https://github.com/craftersoftware/craftercms/issues/9656
 */
export function buildFileUrl(fileBuilder: PluginFileBuilder): string;
export function buildFileUrl(site: string, type: string, name: string): string;
export function buildFileUrl(site: string, type: string, name: string, file: string): string;
export function buildFileUrl(site: string, type: string, name: string, file: string, id: string): string;
export function buildFileUrl(...args: PluginFileArgs): string {
	const { site, type, name, file, id } = toFileBuilder(args);
	const filePath = (file ?? DEFAULT_FILE_NAME)
		.split('/')
		.filter((segment) => segment !== '')
		.map(encodeURIComponent)
		.join('/');
	return [
		'/studio/1/plugin',
		encodeURIComponent(site),
		'file',
		id ? encodeURIComponent(id) : NO_PLUGIN_ID,
		encodeURIComponent(type),
		encodeURIComponent(name),
		filePath
	].join('/');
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
export function importFile(...args: PluginFileArgs): Promise<PluginModule> {
	let url = buildFileUrl(toFileBuilder(args));
	if (import.meta.env.DEV && !hasProtocol(url)) {
		url = `${origin}${url}`;
	}
	return import(/* @vite-ignore */ url);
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
export function importPlugin(...args: PluginFileArgs): Promise<PluginDescriptor> {
	const builder = toFileBuilder(args);
	const url = buildFileUrl(builder);
	return importFile(builder).then((module) => {
		const plugin = (module.plugin ?? module.default) as PluginDescriptor | undefined;
		if (!plugin?.id || typeof plugin.id !== 'string') {
			throw new InvalidPluginDescriptorError(url);
		}
		// Always call registerPlugin: when the id is already known (e.g. widget host loaded first),
		// registerPlugin still installs any new FE controls/dataSources contributions.
		registerPlugin(plugin, builder);
		return plugin;
	});
}

export function isPluginRegistered(plugin: PluginDescriptor): boolean {
	return plugins.has(plugin?.id);
}

/**
 * Registers widgets / locales and **always** installs FE `dataSources` / `controls`, even when
 * `plugin.id` was already registered (e.g. widget host loaded first without FE contributions).
 *
 * FE contributions are fully preflighted before any registry write so a mid-flight failure leaves
 * no partial DS/control state. A control or data-source `apiVersion` other than the current
 * contract (a missing value counts as that version) throws here, same as any other invalid contribution.
 * Returns `false` if the id already existed; merges contributions onto
 * the stored descriptor. Prefer this over calling FE registries directly from plugin code.
 */
export function registerPlugin(plugin: PluginDescriptor, source?: PluginFileBuilder): boolean {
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
		const existing = plugins.get(plugin.id);
		// Merge newly contributed FE fields onto the stored descriptor so later lookups see them.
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
		return false;
	}

	const extendedDescriptor = { ...plugin, source } as PluginDescriptorWithSource;
	plugins.set(plugin.id, extendedDescriptor);
	registerComponents(plugin.widgets);
	augmentTranslations(plugin.locales);
	// TODO: Allow externals?
	if (source) {
		plugin.stylesheets?.forEach((href) =>
			appendStylesheet(
				typeof href === 'string' ? (hasProtocol(href) ? href : buildFileUrl({ ...source, file: href })) : href
			)
		);
		plugin.scripts?.forEach((src) =>
			appendScript(typeof src === 'string' ? (hasProtocol(src) ? src : buildFileUrl({ ...source, file: src })) : src)
		);
	} else {
		console.error('Scripts & stylesheets not allowed for umd bundles');
	}
	return true;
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

function hasProtocol(url: string): boolean {
	return /^(http)(s?):\/\//.test(url);
}
