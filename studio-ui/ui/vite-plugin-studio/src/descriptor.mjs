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
 * What the preset does to the plugin descriptor, the default export of the plugin's entry file (W2, W15). Both
 * functions are copied as text into the plugin's bundle (see the entry wrapper in `index.mjs`), so they must not use
 * anything from this module except each other.
 */

/**
 * W15: a widget id starts with the id of the plugin it comes from, so the origin of a widget (and a collision between
 * two plugins) is visible in the id. Ids that already start with it are kept.
 *
 * Decision (agreed in round 2, open for review): the preset renames, so authors reference the prefixed id in `ui.xml`.
 * The alternative is to only validate and warn, and leave the ids as written.
 */
export function prefixWidgetIds(widgets, pluginId) {
	return Object.fromEntries(
		Object.entries(widgets).map(([id, widget]) => [id.startsWith(pluginId) ? id : `${pluginId}.${id}`, widget])
	);
}

/**
 * Returns the descriptor with what the build knows about the plugin (D2, D12):
 * - `build`: what the plugin was built for. It is attached to the entry's default export whether or not the author
 *   called `definePlugin` (which stays a plain typing helper), so Studio finds it in the plugin's own code.
 * - `id`: the plugin id of `craftercms-plugin.yaml` (W15). Without one (no YAML) ids are left alone.
 * - widget ids: see {@link prefixWidgetIds}. To stop renaming and only validate, delete the `result.widgets` line.
 *
 * Only a plain object is touched, and a copy is returned: a default export that is anything else (a function, a class,
 * a frozen or shared object) is not the author's descriptor as far as the build can tell, so it is passed through.
 * Studio-side notices about foreign or duplicated ids are not done here (W9, W15 later); they can compare
 * `descriptor.build.pluginId` with the ids of the registered plugin.
 */
export function applyBuildInfo(descriptor, build) {
	const prototype =
		descriptor !== null && typeof descriptor === 'object' ? Object.getPrototypeOf(descriptor) : undefined;
	if (prototype !== Object.prototype && prototype !== null) return descriptor;
	const result = { ...descriptor, build };
	if (!build.pluginId) return result;
	result.id = build.pluginId;
	if (descriptor.widgets) result.widgets = prefixWidgetIds(descriptor.widgets, build.pluginId);
	return result;
}
