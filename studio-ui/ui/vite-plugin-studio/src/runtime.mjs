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

// Whether `object[key] = value` stores `value` in strict mode code (which every ES module is) instead of throwing: a
// writable data property, or a key the object can still add. An accessor is not trusted even when it has a setter,
// because nothing says the setter stores what it is given (`set id(value) {}` is accepted and ignored), and the stamp
// has to land: Studio finds the build info in `build`, and registers the descriptor under its `id` (filled in when the
// author left it out).
function canSet(object, key) {
	const property = Object.getOwnPropertyDescriptor(object, key);
	return property ? Boolean(property.writable) : Object.isExtensible(object);
}

/**
 * The export of a plugin's entry file that Studio loads: a named `plugin` export when it has a value, else the default
 * export. This is Studio's own rule (`pluginExportOf` in ui/app/src/utils/pluginExport.ts, used by `importPlugin`), so
 * the build stamp always lands on the descriptor Studio registers. Both forms have been supported since Studio 3.2;
 * the named one is for teams whose lint rules ban default exports. Written without `??` to stay within ES2019.
 */
export function pluginExportOf(entry) {
	return entry.plugin !== undefined && entry.plugin !== null ? entry.plugin : entry.default;
}

/**
 * Stamps the export Studio loads (see {@link pluginExportOf}) and returns the entry's `plugin` and `default` exports
 * as the wrapper re-exports them. When both are the same object they stay the same object after stamping, also when it
 * had to be copied (a frozen descriptor). When they differ, only the loaded one (`plugin`) is stamped; the build and
 * Studio both warn about that case.
 */
export function stampEntry(entry, build) {
	const loaded = pluginExportOf(entry);
	const stamped = applyBuildInfo(loaded, build);
	return {
		plugin: entry.plugin === loaded ? stamped : entry.plugin,
		default: entry.default === loaded ? stamped : entry.default
	};
}

/**
 * Adds what the build knows to the plugin descriptor, the export of the plugin's entry file that Studio loads (#9655,
 * spec W2 and W15; see {@link stampEntry}):
 * - `build`: what the plugin was built for, so Studio finds it in the plugin's own code. It is attached whether or not
 *   the author called `definePlugin`, which stays a plain typing helper.
 * - `id`, only when the descriptor has none (missing, `null` or `''`): the plugin id of `craftercms-plugin.yaml`, so the
 *   plugin still registers. An id the author wrote is kept (decision D-55, reversing the first half of D12): one
 *   package may ship several plugins, each bundle under its own id, and `build.pluginId` is what links a bundle to the
 *   package it was installed with. Without a YAML there is nothing to fill it with.
 *
 * Widget ids are never renamed: the build can't rewrite the site's `ui.xml`, which references them, so the preset
 * only reports ids that start with neither the descriptor id nor the plugin id (see src/widget-ids.mjs and the
 * `widgetIdPrefix` option).
 *
 * The properties are set on the author's own object, so its identity, getters and later changes to it are what
 * Studio sees: the descriptor belongs to the plugin, nothing outside it is touched. When the object can't take them
 * (frozen, sealed, a getter / setter for `build`, or, when the id is filled in, a read-only `id` or one with a getter /
 * setter, whose setter may not store the value), a stamped shallow copy is returned and the original is left as it is;
 * an `id` of the author's that the copy's spread would leave out (non-enumerable) is carried over to it.
 * An export that isn't a plain object (a function, a class, an instance) is not a descriptor the build can
 * recognise, so it is returned unchanged and the plugin shows as Unknown in Studio.
 */
export function applyBuildInfo(descriptor, build) {
	if (!isPlainObject(descriptor)) return descriptor;
	const hasId = descriptor.id !== undefined && descriptor.id !== null && descriptor.id !== '';
	const updates = build.pluginId && !hasId ? { build, id: build.pluginId } : { build };
	const inPlace = Object.keys(updates).every((key) => canSet(descriptor, key));
	const target = inPlace ? descriptor : { ...descriptor };
	// The spread copies enumerable properties only, so an `id` the author defined as non-enumerable (a read-only one from
	// `Object.defineProperty` on a frozen descriptor) would be lost from the copy, and Studio rejects a descriptor without
	// an id. The id is the author's (D-55), so it is carried over as an ordinary property.
	if (!inPlace && hasId) target.id = descriptor.id;
	return Object.assign(target, updates);
}
