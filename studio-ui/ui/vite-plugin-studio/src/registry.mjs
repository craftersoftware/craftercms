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
 * Code that runs inside the built plugin, not in the build: how a plugin reads a library Studio provides
 * (craftersoftware/craftercms#9655). Every shared import of the plugin becomes a small module that calls
 * `readShared(specifier)` (see `load` in index.mjs); this file is bundled into the plugin once, so the registry check, its
 * error text and the lookups exist once per plugin file instead of once per shared import (a plugin with 11 shared
 * specifiers had 27 copies of the check and its message). Like src/runtime.mjs it is read as text and must stay
 * self-contained: no imports, no Node APIs, nothing newer than ES2019, no comment markers inside strings (the build drops
 * this file's comments).
 */
const modules = new Map();

/** The module Studio registered for `specifier` in `craftercms.modules`, read once per plugin file. */
export function readShared(specifier) {
	if (modules.has(specifier)) return modules.get(specifier);
	// Studio creates the registry before it imports any plugin; an older Studio has none.
	const registry = globalThis.craftercms && globalThis.craftercms.modules;
	if (!registry) {
		throw new Error(
			'This plugin was built with @craftercms/vite-plugin-studio and needs a Studio that provides craftercms.modules (CrafterCMS 5+).'
		);
	}
	const found = registry.get(specifier);
	if (!found) throw new Error('This Studio does not provide "' + specifier + '" to plugins (craftercms.modules).');
	modules.set(specifier, found);
	return found;
}
