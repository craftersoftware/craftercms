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

/**
 * A plugin file locator has a value that would be a dot-segment (`.` or `..`) in the plugin file URL, so
 * `buildFileUrl` refuses to build it. `encodeURIComponent` leaves `.` and `..` unchanged, and URL parsing treats
 * them (and `%2e` / `%2e%2e`) as path navigation, so the browser would collapse them before sending the request and
 * the URL could point outside `/studio/1/plugin/{site}/file/{id}/`, where the server-side containment of the plugin
 * file route never sees it. Callers that load plugins treat it as a failed load (see `importPlugin`).
 * See craftersoftware/craftercms#9656 (W10), review finding L1 on #9672.
 */
export class InvalidPluginFileError extends Error {
	/**
	 * @param part the locator value that was refused (`site`, `id`, `type`, `name` or `file`)
	 * @param value the refused value (the whole path, for `file`)
	 */
	constructor(part: string, value: string) {
		super(
			`Plugin file ${part} "${value}" is not allowed: "." and ".." can't be a plugin file URL segment, the browser ` +
				`would resolve them as path navigation and the URL could point outside the plugin's files.`
		);
		this.name = 'InvalidPluginFileError';
	}
}
