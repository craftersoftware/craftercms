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
 * Code that runs inside the built plugin, not in the build. The entry wrapper in `index.mjs` loads this file's text as
 * a module of the plugin's bundle (craftersoftware/craftercms#9655), so it must stay self-contained: no imports, no
 * Node APIs, nothing newer than ES2019, and no comment markers inside strings (the build drops this file's comments).
 * It is read as text rather than serialised with `String(fn)`, so that coverage
 * instrumentation or a minified preset can never change what ends up in the plugin.
 */

function isPlainObject(value) {
	if (value === null || typeof value !== 'object') return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

// Whether `object[key] = value` would work in strict mode code (which every ES module is) instead of throwing.
function canSet(object, key) {
	const property = Object.getOwnPropertyDescriptor(object, key);
	return property ? Boolean(property.writable || property.set) : Object.isExtensible(object);
}

/**
 * Adds what the build knows to the plugin descriptor, the default export of the plugin's entry file (#9655, spec W2
 * and W15):
 * - `build`: what the plugin was built for, so Studio finds it in the plugin's own code. It is attached whether or not
 *   the author called `definePlugin`, which stays a plain typing helper.
 * - `id`: the plugin id of `craftercms-plugin.yaml`, so the descriptor and the installed plugin always agree. Without
 *   one (no YAML) the id is left alone.
 *
 * Widget ids are never renamed: the build can't rewrite the site's `ui.xml`, which references them, so the preset
 * only reports ids that don't start with the plugin id (see src/widget-ids.mjs and the `widgetIdPrefix` option).
 *
 * The properties are set on the author's own object, so its identity, getters and later changes to it are what
 * Studio sees: the descriptor belongs to the plugin, nothing outside it is touched. When the object can't take them
 * (frozen, sealed, or a read-only `id`), a stamped shallow copy is returned and the original is left as it is.
 * A default export that isn't a plain object (a function, a class, an instance) is not a descriptor the build can
 * recognise, so it is returned unchanged and the plugin shows as Unknown in Studio.
 */
export function applyBuildInfo(descriptor, build) {
	if (!isPlainObject(descriptor)) return descriptor;
	const updates = build.pluginId ? { build, id: build.pluginId } : { build };
	const target = Object.keys(updates).every((key) => canSet(descriptor, key)) ? descriptor : { ...descriptor };
	return Object.assign(target, updates);
}
