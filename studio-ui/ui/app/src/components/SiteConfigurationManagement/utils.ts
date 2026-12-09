/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

export function findPendingEncryption(tags): { tag: Element; text: string }[] {
	const items = [];
	tags.forEach((tag) => {
		tag.getAttribute('encrypted') === '' && items.push({ tag: tag, text: tag.innerHTML.trim() });
	});
	return items;
}

/**
 * Identifies the configuration file of a site in an environment. The editor saves only when the key of the XML it
 * loaded matches the key of the current selection. The environment is null for files that ignore it.
 */
export function getConfigFileTargetKey(site: string, fileId: string, environment: string | null): string {
	return JSON.stringify([site, fileId, environment ?? null]);
}
