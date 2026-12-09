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

import type PluginDescriptor from '../models/PluginDescriptor';

/**
 * Types a plugin descriptor: `export default definePlugin({ id, widgets, ... })`. It returns the descriptor as is.
 * It has no other argument and does nothing at runtime. What a plugin was built for (`descriptor.build`) is attached to
 * the entry's default export by `@craftercms/vite-plugin-studio` at build time, whether or not this helper is used
 * (D2, W2); an earlier design that wrapped this function in the build was dropped for that reason.
 */
export function definePlugin<T extends PluginDescriptor>(descriptor: T): T {
	return descriptor;
}

export default definePlugin;
