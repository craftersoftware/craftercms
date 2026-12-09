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
 * What the preset does to the descriptor a plugin passes to `definePlugin`. The function is copied as text into the
 * plugin's bundle (see `index.mjs`), so it must not use anything from this module.
 *
 * - `build` carries what the plugin was built for (D2).
 * - `id` is the plugin id of `craftercms-plugin.yaml` and every widget id starts with it (W15), so a widget id says
 *   which plugin it comes from. Ids that already start with it are kept. Without a plugin id (no YAML) the ids stay.
 *
 * Studio-side notices about ids that were changed here, duplicated or foreign are not part of this (W9 and W15 later):
 * they can compare `descriptor.build.pluginId` with the ids the registered plugin carries.
 */
export function applyBuildInfo(descriptor, build) {
	const { pluginId } = build;
	const result = { ...descriptor, build };
	if (!pluginId) return result;
	result.id = pluginId;
	if (descriptor.widgets) {
		result.widgets = Object.fromEntries(
			Object.entries(descriptor.widgets).map(([id, widget]) => [
				id.startsWith(pluginId) ? id : `${pluginId}.${id}`,
				widget
			])
		);
	}
	return result;
}
