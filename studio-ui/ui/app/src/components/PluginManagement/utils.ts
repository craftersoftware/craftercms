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

import type { PluginRecord } from '../../models/Plugin';
import type PluginFileBuilder from '../../models/PluginFileBuilder';

/**
 * Finds the build manifest (`<file>.stamp.json`, written by `@craftercms/vite-plugin-studio` beside each plugin file)
 * among the files an installed plugin copied, as the builder `fetchPluginStamp` needs. The installed path is
 * `<plugin folder>/<plugin id as a path>/<type>/<name>/<file>` (studio-config.yaml `plugin.base.pattern`), which is
 * how the type and name are known without loading anything. `undefined` for a plugin built without the preset.
 */
export function getPluginStampBuilder(site: string, plugin: PluginRecord): PluginFileBuilder | undefined {
	const idPath = plugin.id.replace(/\./g, '/');
	const pattern = new RegExp(`/${idPath}/([^/]+)/([^/]+)/(.+)\\.stamp\\.json$`);
	for (const { path } of plugin.files ?? []) {
		const match = pattern.exec(path);
		if (match) return { site, type: match[1], name: match[2], file: match[3], id: plugin.id };
	}
	return undefined;
}
