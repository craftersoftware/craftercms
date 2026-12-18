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
 * The URL building behind `buildFileUrl` (services/plugin.ts), in a module of its own so that Studio's internal plugin
 * code (the build manifest reads in services/pluginStamp.ts) can build plugin file URLs without importing
 * services/plugin.ts, which imports that internal code back. Every export of services/plugin.ts is published on the
 * legacy `craftercms.services.plugin` global, so the manifest helpers moved out of it (#9661 review L3) and need these
 * from here. `buildFileUrl` stays the public entry point and documents the URL shape and its rules
 * (craftersoftware/craftercms#9655, #9656).
 * @internal
 */

import type PluginFileBuilder from '../models/PluginFileBuilder';
import { DEFAULT_PLUGIN_FILE_NAME as DEFAULT_FILE_NAME } from './constants';
import { InvalidPluginFileError } from './pluginErrors';

/** Value of the plugin id URL segment for plugins that don't have an id (the segment can't be left out). */
const NO_PLUGIN_ID = '_';

/**
 * Returns `value`, or throws {@link InvalidPluginFileError} when it is exactly `.` or `..`, which the browser would
 * treat as path navigation in the plugin file URL (see `buildFileUrl`). `whole` is what the error reports, the
 * whole file path when `value` is one of its segments.
 */
function rejectDotSegment(value: string, part: string, whole: string = value): string {
	if (value === '.' || value === '..') throw new InvalidPluginFileError(part, whole);
	return value;
}

/**
 * The URL of a plugin file, `/studio/1/plugin/{site}/file/{id|_}/{type}/{name}/{file path}`. See `buildFileUrl` in
 * services/plugin.ts for why it has this shape and why a `.` or `..` segment throws {@link InvalidPluginFileError}.
 */
export function toPluginFileUrl({ site, type, name, file, id }: PluginFileBuilder): string {
	const filePath = (file ?? DEFAULT_FILE_NAME)
		.split('/')
		.filter((segment) => segment !== '')
		.map((segment) => encodeURIComponent(rejectDotSegment(segment, 'file', file)))
		.join('/');
	return [
		'/studio/1/plugin',
		encodeURIComponent(rejectDotSegment(site, 'site')),
		'file',
		id ? encodeURIComponent(rejectDotSegment(id, 'id')) : NO_PLUGIN_ID,
		encodeURIComponent(rejectDotSegment(type, 'type')),
		encodeURIComponent(rejectDotSegment(name, 'name')),
		filePath
	].join('/');
}

export function hasProtocol(url: string): boolean {
	return /^(http)(s?):\/\//.test(url);
}

/** The URL to request a plugin file at: in dev mode a path is made absolute with the page's origin, as plugin imports always were. */
export function toRequestUrl(url: string): string {
	return import.meta.env.DEV && !hasProtocol(url) ? `${origin}${url}` : url;
}
