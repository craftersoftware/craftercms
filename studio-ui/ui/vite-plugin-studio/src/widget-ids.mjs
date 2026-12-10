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
 * Reads the widget ids a plugin declares, at build time, from the JavaScript of its entry file, so the preset can tell
 * the author about ids that don't start with the plugin id (craftersoftware/craftercms#9655, spec W15). The preset
 * only reports them: Studio's `ui.xml` references widgets by id, and the build can't rewrite a site's `ui.xml`, so
 * renaming them in the bundle would make the source and the site configuration disagree.
 *
 * The descriptor is found statically: the export Studio loads (`plugin` when the entry has one, else the default; see
 * `pluginExportOf` in src/runtime.mjs), through the calls known to return the object they are given (Studio's
 * `definePlugin`, `Object.freeze`, `Object.seal`, `Object.preventExtensions`), a top-level `const`, and imports of
 * other modules of the plugin. Anything else (another call, which may return something else; a computed key or a
 * spread that may override `widgets`; a value built at runtime) makes the ids unknown, and the caller says it couldn't
 * check them.
 */

const MAX_HOPS = 8;

const nameOf = (node) => (node.type === 'Identifier' ? node.name : String(node.value));

/** @typedef {{ status: 'ids', ids: string[] } | { status: 'unknown' } | { status: 'none' }} WidgetIdsResult */
const unknown = { status: 'unknown' };
const none = { status: 'none' };

/**
 * @param {object} context Rollup plugin context (`parse`, `resolve`, `load`)
 * @param {string} moduleId the entry module
 * @param {(id: string) => string | undefined} codeOf a module's JavaScript after every other transform
 * @param {'plugin' | 'default'} [exportName] the export Studio loads
 * @returns {Promise<WidgetIdsResult>} `none` when that export isn't an object descriptor at all (a function or
 * a class: Studio shows such a plugin as Unknown anyway)
 */
export async function findWidgetIds(context, moduleId, codeOf, exportName = 'default') {
	try {
		const descriptor = await exportedValue(context, moduleId, exportName, codeOf, 0);
		if (descriptor === none || descriptor === unknown) return descriptor;
		return await widgetIdsOf(descriptor);
	} catch {
		return unknown;
	}
}

/**
 * Whether an entry's `plugin` and `default` exports are, statically, the same descriptor object: `'same'` when both
 * lead to one object literal (through aliases, `definePlugin(...)` or `Object.freeze(...)`, and imports), `'different'`
 * when they lead to two, and `'unknown'` otherwise (Studio still warns at runtime when they differ).
 * @returns {Promise<'same' | 'different' | 'unknown'>}
 */
export async function comparePluginExports(context, moduleId, codeOf) {
	try {
		const [plugin, fallback] = await Promise.all([
			exportedValue(context, moduleId, 'plugin', codeOf, 0),
			exportedValue(context, moduleId, 'default', codeOf, 0)
		]);
		if (!plugin.node || !fallback.node) return 'unknown';
		// Each lookup parses the module again, so the same literal is told by its module and position.
		const same = plugin.module.id === fallback.module.id && plugin.node.start === fallback.node.start;
		return same ? 'same' : 'different';
	} catch {
		return 'unknown';
	}
}

async function moduleOf(context, moduleId, codeOf) {
	const code = codeOf(moduleId);
	if (code === undefined) return undefined;
	return { id: moduleId, body: context.parse(code).body };
}

// The expression a module exports as `name`, followed through re-exports and imports of other plugin modules.
async function exportedValue(context, moduleId, name, codeOf, hops) {
	if (hops > MAX_HOPS) return unknown;
	const module = await moduleOf(context, moduleId, codeOf);
	if (!module) return unknown;
	for (const node of module.body) {
		if (node.type === 'ExportDefaultDeclaration' && name === 'default') {
			return valueOf(context, module, node.declaration, codeOf, hops);
		}
		if (node.type === 'ExportNamedDeclaration') {
			for (const specifier of node.specifiers ?? []) {
				if (nameOf(specifier.exported) !== name) continue;
				const local = nameOf(specifier.local);
				if (node.source) return followImport(context, module.id, node.source.value, local, codeOf, hops);
				return valueOf(context, module, { type: 'Identifier', name: local }, codeOf, hops);
			}
			const declarator = node.declaration?.declarations?.find((item) => item.id.name === name);
			if (declarator) return valueOf(context, module, declarator.init, codeOf, hops);
		}
	}
	return unknown;
}

async function followImport(context, importerId, source, name, codeOf, hops) {
	const resolved = await context.resolve(source, importerId);
	if (!resolved || resolved.external) return unknown;
	await context.load({ id: resolved.id });
	return exportedValue(context, resolved.id, name, codeOf, hops + 1);
}

// An expression of the module, as the object literal it stands for when that can be told statically.
async function valueOf(context, module, node, codeOf, hops) {
	if (!node) return unknown;
	switch (node.type) {
		case 'ObjectExpression':
			return { module, node, resolve: (value) => valueOf(context, module, value, codeOf, hops) };
		case 'CallExpression':
			// Only calls known to return their first argument stand for it: a plugin's own factory may build another object.
			return node.arguments.length && returnsItsArgument(module, node.callee)
				? valueOf(context, module, node.arguments[0], codeOf, hops)
				: unknown;
		case 'FunctionDeclaration':
		case 'FunctionExpression':
		case 'ArrowFunctionExpression':
		case 'ClassDeclaration':
		case 'ClassExpression':
			return none;
		case 'Identifier':
			for (const statement of module.body) {
				const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
				if (declaration?.type === 'VariableDeclaration') {
					const declarator = declaration.declarations.find((item) => item.id.name === node.name);
					if (declarator) return valueOf(context, module, declarator.init, codeOf, hops);
				}
				if (statement.type === 'ImportDeclaration') {
					const specifier = statement.specifiers.find((item) => item.local.name === node.name);
					if (specifier?.type === 'ImportDefaultSpecifier') {
						return followImport(context, module.id, statement.source.value, 'default', codeOf, hops);
					}
					if (specifier?.type === 'ImportSpecifier') {
						return followImport(context, module.id, statement.source.value, nameOf(specifier.imported), codeOf, hops);
					}
					if (specifier) return unknown;
				}
			}
			return unknown;
		default:
			return unknown;
	}
}

const DEFINE_PLUGIN = /^@craftercms\/studio-ui\/utils\/definePlugin(\.js)?$/;
const OBJECT_IDENTITIES = new Set(['freeze', 'seal', 'preventExtensions']);

/**
 * Whether a callee returns the object it is given: `definePlugin` imported from `@craftercms/studio-ui` (named or
 * default, under any local name), or `Object.freeze`, `Object.seal` and `Object.preventExtensions` (D-43).
 */
function returnsItsArgument(module, callee) {
	if (callee.type === 'MemberExpression') {
		return (
			!callee.computed &&
			callee.object.type === 'Identifier' &&
			callee.object.name === 'Object' &&
			OBJECT_IDENTITIES.has(callee.property.name)
		);
	}
	if (callee.type !== 'Identifier') return false;
	return module.body.some(
		(statement) =>
			statement.type === 'ImportDeclaration' &&
			DEFINE_PLUGIN.test(statement.source.value) &&
			statement.specifiers.some(
				(item) =>
					item.local.name === callee.name &&
					(item.type === 'ImportDefaultSpecifier' ||
						(item.type === 'ImportSpecifier' && nameOf(item.imported) === 'definePlugin'))
			)
	);
}

const isWidgetsKey = (property) =>
	property.type === 'Property' && !property.computed && nameOf(property.key) === 'widgets';

async function widgetIdsOf(descriptor) {
	const properties = descriptor.node.properties;
	// The last `widgets` wins, as at runtime. A spread or a computed key after it (or anywhere, when there is none) may
	// set `widgets` itself, so the ids are unknown then.
	const index = properties.findLastIndex(isWidgetsKey);
	const mayOverride = (property) => property.type !== 'Property' || property.computed;
	if (properties.slice(index + 1).some(mayOverride)) return unknown;
	if (index === -1) return { status: 'ids', ids: [] };
	const map = await descriptor.resolve(properties[index].value);
	if (map === none || map === unknown) return unknown;
	const ids = [];
	for (const property of map.node.properties) {
		if (property.type !== 'Property' || property.computed) return unknown;
		ids.push(nameOf(property.key));
	}
	// A key written twice is one widget.
	return { status: 'ids', ids: [...new Set(ids)] };
}
