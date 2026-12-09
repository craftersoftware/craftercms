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
 * `pluginExportOf` in src/runtime.mjs), through `definePlugin(...)` or any other call that wraps it,
 * a top-level `const`, and imports of other modules of the plugin. Anything else (a computed key, a spread, a value
 * built at runtime) makes the ids unknown, and the caller says it couldn't check them.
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
			// `definePlugin({...})`, `Object.freeze({...})` and the like return the descriptor they are given.
			return node.arguments.length ? valueOf(context, module, node.arguments[0], codeOf, hops) : unknown;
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

async function widgetIdsOf(descriptor) {
	const properties = descriptor.node.properties;
	const widgets = properties.find(
		(property) => property.type === 'Property' && !property.computed && nameOf(property.key) === 'widgets'
	);
	if (!widgets)
		return properties.some((property) => property.type !== 'Property') ? unknown : { status: 'ids', ids: [] };
	const map = await descriptor.resolve(widgets.value);
	if (map === none || map === unknown) return unknown;
	const ids = [];
	for (const property of map.node.properties) {
		if (property.type !== 'Property' || property.computed) return unknown;
		ids.push(nameOf(property.key));
	}
	return { status: 'ids', ids };
}
