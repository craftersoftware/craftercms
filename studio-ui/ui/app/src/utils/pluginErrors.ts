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
 * A plugin file loaded but doesn't export a {@link PluginDescriptor} with a string `id`. Distinct from a failed import
 * so callers can tell a file that isn't a (current) Studio plugin, for example a control built for Forms Engine v1,
 * from one that couldn't be fetched.
 */
export class InvalidPluginDescriptorError extends Error {
	constructor(url: string) {
		super(`Plugin file at "${url}" must export a PluginDescriptor with a string id.`);
		this.name = 'InvalidPluginDescriptorError';
	}
}
