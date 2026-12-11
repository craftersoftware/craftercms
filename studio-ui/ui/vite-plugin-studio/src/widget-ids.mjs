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
 * Reads the widget ids a plugin declares, and its descriptor id when it is written as a string, at build time, from the
 * JavaScript of its entry file, so the preset can tell the author about widget ids that start with neither the
 * descriptor id nor the plugin id of `craftercms-plugin.yaml` (craftersoftware/craftercms#9655, spec W15, D-55). The preset
 * only reports them: Studio's `ui.xml` references widgets by id, and the build can't rewrite a site's `ui.xml`, so
 * renaming them in the bundle would make the source and the site configuration disagree.
 *
 * The descriptor is found statically: the export Studio loads (`plugin` when the entry has one, else the default; see
 * `pluginExportOf` in src/runtime.mjs), through the calls known to return the object they are given (Studio's
 * `definePlugin`, `Object.freeze`, `Object.seal`, `Object.preventExtensions`), a top-level `const`, and imports and
 * `export *` re-exports of other modules of the plugin. Anything else (another call, which may return something else; a computed key or a
 * spread that may override `widgets`; a value built at runtime) makes the ids unknown, and the caller says it couldn't
 * check them. So does a binding the module writes to after its declaration (`let widgets = {...}; widgets = {...}`,
 * `widgets.Panel = ...`, `Object.assign(widgets, ...)`): the initializer is then not what Studio receives, and judging
 * the build on it could fail a correct plugin (or pass a wrong one) under `widgetIdPrefix: 'error'`.
 */

const MAX_HOPS = 8;

const nameOf = (node) => (node.type === 'Identifier' ? node.name : String(node.value));

/**
 * `descriptorId` is the descriptor's `id` when it is a string the build can read (a literal not overridden by a later
 * spread or computed key), else `null`, and the caller checks against the YAML id alone.
 * @typedef {{ status: 'ids', ids: string[], descriptorId: string | null } | { status: 'unknown' } | { status: 'none' }} WidgetIdsResult
 */
const unknown = { status: 'unknown' };
const none = { status: 'none' };
// The value is statically `null` or `undefined`. Not a result of the analysis: `findWidgetIds` turns it into the export
// Studio uses instead (see `pluginExportOf` in src/runtime.mjs), or into `none`.
const nullish = { status: 'nullish' };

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
		let descriptor = await exportedValue(context, moduleId, exportName, codeOf, 0);
		// Studio loads the default export when `plugin` is null or undefined (`export const plugin = null;`), and the
		// runtime stamps that one, so the build checks it too. A default that is nullish has no descriptor at all.
		if (descriptor === nullish && exportName === 'plugin') {
			descriptor = await exportedValue(context, moduleId, 'default', codeOf, 0);
		}
		if (descriptor === nullish) return none;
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

// What `resolveExport` returns for a name the module does not export at all, as opposed to `unknown` (exported, but
// where it is bound can't be told statically). The difference matters for `export *`: a module that leaves a name out
// lets the next `export *` supply it.
const notExported = { status: 'not-exported' };

// The expression a module exports as `name`, followed through re-exports and imports of other plugin modules. A name the
// module doesn't export is `unknown`, like any value the build can't tell.
async function exportedValue(context, moduleId, name, codeOf, hops) {
	const binding = await resolveExport(context, moduleId, name, codeOf, hops);
	if (binding === notExported || binding === unknown) return unknown;
	const expression = binding.declaration ?? { type: 'Identifier', name: binding.local };
	return valueOf(context, binding.module, expression, codeOf, binding.hops);
}

/**
 * Where a module's export `name` is bound, as ES's ResolveExport finds it: through `export { a } from` to the module that
 * declares or imports `a`, and through `export *` (see `resolveThroughStars`). Kept apart from the value the binding
 * holds so that two stars leading to one binding can be told from two stars leading to two (D-55 follows `export *` as
 * ES does, and ES only calls the second case ambiguous).
 * @returns {Promise<{ module: object, hops: number, declaration: object } | { module: object, hops: number, local: string }
 * | typeof notExported | typeof unknown>} `declaration` for `export default <expression>`, `local` for a name the
 * module declares or imports
 */
async function resolveExport(context, moduleId, name, codeOf, hops) {
	if (hops > MAX_HOPS) return unknown;
	const module = await moduleOf(context, moduleId, codeOf);
	if (!module) return unknown;
	for (const node of module.body) {
		if (node.type === 'ExportDefaultDeclaration' && name === 'default') {
			return { module, hops, declaration: node.declaration };
		}
		if (node.type === 'ExportNamedDeclaration') {
			for (const specifier of node.specifiers ?? []) {
				if (nameOf(specifier.exported) !== name) continue;
				const local = nameOf(specifier.local);
				if (!node.source) return { module, hops, local };
				const resolved = await context.resolve(node.source.value, module.id);
				if (!resolved || resolved.external) return unknown;
				await context.load({ id: resolved.id });
				// A re-export of a name the other module doesn't export is an error ES reports at link time; the build
				// can't tell more than `unknown` about it.
				const binding = await resolveExport(context, resolved.id, local, codeOf, hops + 1);
				return binding === notExported ? unknown : binding;
			}
			if (node.declaration?.declarations?.some((item) => item.id.name === name)) return { module, hops, local: name };
		}
	}
	return resolveThroughStars(context, module, name, codeOf, hops);
}

// A name the module doesn't declare itself may come from one of its `export * from` declarations, as in ES: a module's
// own exports win over a star's, `default` never comes through a star, and a name two stars supply is ambiguous (ES
// leaves it out of the module's exports), so it can't be told, unless both stars lead to the same binding (two barrels
// re-exporting one `plugin`), which ES resolves to that binding. The entry the preset stamps is often only a barrel of
// this kind (`export * from './plugin.js'`); without this, the widget ids of its `plugin` export would go unchecked, and
// a `plugin` that is `null` there would not hand the check over to the default export Studio then loads.
async function resolveThroughStars(context, module, name, codeOf, hops) {
	if (name === 'default') return notExported;
	let found = notExported;
	for (const node of module.body) {
		if (node.type !== 'ExportAllDeclaration' || node.exported) continue;
		const resolved = await context.resolve(node.source.value, module.id);
		// A shared (`\0` id) or external module is not where a descriptor comes from, so it supplies nothing the build
		// can read; counting it would also make every name look ambiguous.
		if (!resolved || resolved.external || resolved.id.startsWith('\0')) continue;
		await context.load({ id: resolved.id });
		const binding = await resolveExport(context, resolved.id, name, codeOf, hops + 1);
		if (binding === notExported) continue;
		// A star whose binding can't be told may or may not be the one the others lead to.
		if (binding === unknown) return unknown;
		if (found === notExported) found = binding;
		else if (bindingKey(found) !== bindingKey(binding)) return unknown;
	}
	return found;
}

// Which binding `resolveExport` found: its module and local name, or the position of an `export default` expression
// (each lookup parses the module again, so the node itself differs between lookups, as in `comparePluginExports`).
const bindingKey = (binding) => `${binding.module.id}\0${binding.local ?? `default@${binding.declaration.start}`}`;

async function followImport(context, importerId, source, name, codeOf, hops) {
	const resolved = await context.resolve(source, importerId);
	if (!resolved || resolved.external) return unknown;
	await context.load({ id: resolved.id });
	return exportedValue(context, resolved.id, name, codeOf, hops + 1);
}

// The value of a top-level variable. One the module assigns to or changes after declaring it can't be told statically.
// One it never writes and declares without an initializer (`export let plugin;`) is `undefined` for good, so Studio
// loads the default export and the build checks that one (see `findWidgetIds`).
function bindingValue(context, module, declarator, codeOf, hops) {
	if (isWritten(module.body, declarator.id.name)) return unknown;
	return declarator.init ? valueOf(context, module, declarator.init, codeOf, hops) : nullish;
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
		case 'Literal':
			return node.value === null && !node.regex ? nullish : unknown;
		case 'Identifier':
			for (const statement of module.body) {
				const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
				if (declaration?.type === 'VariableDeclaration') {
					const declarator = declaration.declarations.find((item) => item.id.name === node.name);
					if (declarator) return bindingValue(context, module, declarator, codeOf, hops);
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
			// `undefined` is a global, so a module that declares or imports its own `undefined` has returned above.
			return node.name === 'undefined' ? nullish : unknown;
		default:
			return unknown;
	}
}

// The root object of a member chain: `a` for `a.b[c].d`, the node itself when it is not a member expression.
function rootOf(node) {
	while (node?.type === 'MemberExpression') node = node.object;
	return node;
}

const mentions = (node, name) =>
	node !== null &&
	typeof node === 'object' &&
	(Array.isArray(node)
		? node.some((item) => mentions(item, name))
		: (node.type === 'Identifier' && node.name === name) || Object.values(node).some((value) => mentions(value, name)));

const OBJECT_WRITERS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']);

/**
 * Whether code in the module writes to the binding `name` after its declaration: an assignment to it or to one of its
 * members (`name = ...`, `name.a.b = ...`, `[name] = ...`), `++` / `--`, `delete name.a`, a `for (name of ...)` target,
 * or `Object.assign` / `defineProperty` / `defineProperties` / `setPrototypeOf` called on it. The initializer of a
 * binding that is written to is not the value Studio receives, so the ids read from it can't be trusted.
 *
 * It is deliberately coarse: it ignores scopes, so an unrelated variable of the same name inside a function counts
 * too, which only costs a "cannot check" warning. A write through another route (the object handed to a function that
 * mutates it, an alias) is not seen; the check is advisory and `widgetIdPrefix: 'error'` is meant for plugins
 * that declare their widgets in plain literals.
 */
function isWritten(node, name) {
	if (node === null || typeof node !== 'object') return false;
	if (Array.isArray(node)) return node.some((item) => isWritten(item, name));
	switch (node.type) {
		case 'AssignmentExpression':
			if (node.left.type === 'Identifier' || node.left.type === 'MemberExpression') {
				if (rootOf(node.left).name === name) return true;
			} else if (mentions(node.left, name)) return true; // a destructuring target
			break;
		case 'UpdateExpression':
			if (rootOf(node.argument).name === name) return true;
			break;
		case 'UnaryExpression':
			if (node.operator === 'delete' && rootOf(node.argument).name === name) return true;
			break;
		case 'ForInStatement':
		case 'ForOfStatement':
			if (node.left.type !== 'VariableDeclaration' && mentions(node.left, name)) return true;
			break;
		case 'CallExpression': {
			const { callee } = node;
			if (
				callee.type === 'MemberExpression' &&
				!callee.computed &&
				callee.object.name === 'Object' &&
				OBJECT_WRITERS.has(callee.property.name) &&
				rootOf(node.arguments[0])?.name === name
			) {
				return true;
			}
			break;
		}
	}
	return Object.values(node).some((value) => isWritten(value, name));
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

// `__proto__: value` (also `'__proto__': value`) in an object literal sets the object's prototype and creates no own
// property (ES B.3.1), so it is not a widget; only that colon form does it, while a shorthand (`{ __proto__ }`) or a
// method (`__proto__() {}`) defines an own property named `__proto__`. Studio registers the own properties of `widgets`.
const setsPrototype = (property) =>
	!property.computed &&
	!property.shorthand &&
	!property.method &&
	property.kind === 'init' &&
	nameOf(property.key) === '__proto__';

const isWidgetsKey = (property) =>
	property.type === 'Property' && !property.computed && nameOf(property.key) === 'widgets';

const isIdKey = (property) => property.type === 'Property' && !property.computed && nameOf(property.key) === 'id';

// A spread or a computed key may set any key, so a property followed by one (or a key never written, when there is
// one anywhere) can't be told.
const mayOverride = (property) => property.type !== 'Property' || property.computed;

// The descriptor's `id` as written: a string literal, or a template without expressions; `null` when it is anything
// else (a constant, a call), when a later spread or computed key may replace it, or when the author left it out.
function descriptorIdOf(properties) {
	const index = properties.findLastIndex(isIdKey);
	if (index === -1 || properties.slice(index + 1).some(mayOverride)) return null;
	const value = properties[index].value;
	if (value.type === 'Literal' && typeof value.value === 'string') return value.value || null;
	if (value.type === 'TemplateLiteral' && !value.expressions.length) return value.quasis[0].value.cooked || null;
	return null;
}

async function widgetIdsOf(descriptor) {
	const properties = descriptor.node.properties;
	const descriptorId = descriptorIdOf(properties);
	// The last `widgets` wins, as at runtime. A spread or a computed key after it (or anywhere, when there is none) may
	// set `widgets` itself, so the ids are unknown then.
	const index = properties.findLastIndex(isWidgetsKey);
	if (properties.slice(index + 1).some(mayOverride)) return unknown;
	if (index === -1) return { status: 'ids', ids: [], descriptorId };
	const map = await descriptor.resolve(properties[index].value);
	if (map === none || map === unknown || map === nullish) return unknown;
	const ids = [];
	for (const property of map.node.properties) {
		if (property.type !== 'Property' || property.computed) return unknown;
		if (!setsPrototype(property)) ids.push(nameOf(property.key));
	}
	// A key written twice is one widget.
	return { status: 'ids', ids: [...new Set(ids)], descriptorId };
}
