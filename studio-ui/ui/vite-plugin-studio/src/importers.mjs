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
 * The names a plugin imports from a shared module, read from the (already transformed) JavaScript of the modules
 * that import it. Rolldown (Vite 8) has no `syntheticNamedExports`, and `@craftercms/studio-ui/...` cannot be
 * introspected in Node, so the virtual module that stands in for the shared one declares exactly these names.
 */

const isNode = (value) => value !== null && typeof value === 'object' && typeof value.type === 'string';

function walk(node, visit) {
	if (!isNode(node)) return;
	visit(node);
	for (const key of Object.keys(node)) {
		const child = node[key];
		if (Array.isArray(child)) child.forEach((item) => walk(item, visit));
		else walk(child, visit);
	}
}

/**
 * Walks like {@link walk}, and also passes the names declared by the scopes around each node. A local binding with
 * the namespace's name (a parameter, a `let`, a catch parameter...) shadows the import inside its scope, so
 * `function remove(content) { content.delete() }` reads the parameter, not the imported `content`: its members are
 * not names the plugin imports. Without this, `delete` would become an `export const delete` of the generated module,
 * which is a syntax error.
 */
function walkScoped(node, visit, shadowed = new Set()) {
	if (!isNode(node)) return;
	const declared = declaredIn(node);
	const inner = declared.length ? new Set([...shadowed, ...declared]) : shadowed;
	visit(node, inner);
	for (const key of Object.keys(node)) {
		const child = node[key];
		const scope = childScope(node, key, shadowed, inner);
		if (Array.isArray(child)) child.forEach((item) => walkScoped(item, visit, scope));
		else walkScoped(child, visit, scope);
	}
}

/**
 * The scope a part of a node is read in, where it is not the whole node's (`inner`). A function's parameters, and the
 * default values among them, see the parameters and the function's own name but not the `var`s of its body
 * (`function f(value = rx.of(1)) { var rx; }` reads the imported `rx`). A switch's discriminant sees none of the
 * `let`s of its cases (`switch (rx.of) { default: let rx; }` too). Decision D-43.
 */
function childScope(node, key, shadowed, inner) {
	if (key === 'discriminant' && node.type === 'SwitchStatement') return shadowed;
	if (key === 'params' && /Function/.test(node.type)) {
		const names = node.params.flatMap((param) => patternNames(param));
		if (node.type === 'FunctionExpression' && node.id) names.push(node.id.name);
		return names.length ? new Set([...shadowed, ...names]) : shadowed;
	}
	return inner;
}

/** The names a pattern (`a`, `{ a, b: [c] }`, `a = 1`, `...a`) binds. */
function patternNames(pattern, names = []) {
	if (!isNode(pattern)) return names;
	switch (pattern.type) {
		case 'Identifier':
			names.push(pattern.name);
			break;
		case 'ObjectPattern':
			pattern.properties.forEach((property) =>
				patternNames(property.type === 'RestElement' ? property.argument : property.value, names)
			);
			break;
		case 'ArrayPattern':
			pattern.elements.forEach((element) => patternNames(element, names));
			break;
		case 'AssignmentPattern':
			patternNames(pattern.left, names);
			break;
		case 'RestElement':
			patternNames(pattern.argument, names);
			break;
	}
	return names;
}

/**
 * The `var` names of a function body, which belong to the whole function; nested functions keep their own, and so do
 * class static blocks (`class C { static { var x; } }`), which are `var` scopes of their own in ES2022.
 */
export function varNames(node, names = []) {
	if (!isNode(node) || /Function/.test(node.type) || node.type === 'StaticBlock') return names;
	if (node.type === 'VariableDeclaration' && node.kind === 'var') {
		node.declarations.forEach((declaration) => patternNames(declaration.id, names));
	}
	for (const key of Object.keys(node)) {
		const child = node[key];
		if (Array.isArray(child)) child.forEach((item) => varNames(item, names));
		else varNames(child, names);
	}
	return names;
}

/** The block-scoped names (`let`, `const`, `class`, `function`) of a list of statements. */
export function lexicalNames(statements, names = []) {
	for (const statement of statements) {
		if (statement.type === 'VariableDeclaration' && statement.kind !== 'var') {
			statement.declarations.forEach((declaration) => patternNames(declaration.id, names));
		} else if ((statement.type === 'ClassDeclaration' || statement.type === 'FunctionDeclaration') && statement.id) {
			names.push(statement.id.name);
		}
	}
	return names;
}

/**
 * The names a node declares for the code inside it. The module's top level is not a scope here: an import and a
 * top-level declaration can't share a name.
 */
function declaredIn(node) {
	switch (node.type) {
		case 'FunctionDeclaration':
		case 'FunctionExpression':
		case 'ArrowFunctionExpression': {
			const names = node.params.flatMap((param) => patternNames(param));
			if (node.type === 'FunctionExpression' && node.id) names.push(node.id.name);
			return node.body.type === 'BlockStatement' ? varNames(node.body, names) : names;
		}
		case 'ClassExpression':
			return node.id ? [node.id.name] : [];
		case 'BlockStatement':
			return lexicalNames(node.body);
		case 'StaticBlock':
			// Its `var`s are its own, like a function body's (see varNames).
			return node.body.reduce((names, statement) => varNames(statement, names), lexicalNames(node.body));
		case 'SwitchStatement':
			return lexicalNames(node.cases.flatMap((item) => item.consequent));
		case 'CatchClause':
			return patternNames(node.param);
		case 'ForStatement':
			return node.init?.type === 'VariableDeclaration' && node.init.kind !== 'var' ? lexicalNames([node.init]) : [];
		case 'ForInStatement':
		case 'ForOfStatement':
			return node.left.type === 'VariableDeclaration' && node.left.kind !== 'var' ? lexicalNames([node.left]) : [];
		default:
			return [];
	}
}

const nameOf = (node) => (node.type === 'Identifier' ? node.name : node.value);

/**
 * @param {object} ast ESTree program of the importing module
 * @param {string} specifier
 * @returns {{ names: Set<string>, complete: boolean }} `complete` is false when a use of the module cannot be
 * resolved statically (dynamic `import()`, `export *`, a namespace that is passed around or indexed dynamically).
 */
export function collectImportedNames(ast, specifier) {
	const names = new Set();
	let complete = true;
	const namespaces = new Set();
	const declarations = new Set();
	walk(ast, (node) => {
		switch (node.type) {
			case 'ImportDeclaration':
				if (node.source.value !== specifier) break;
				for (const item of node.specifiers) {
					if (item.type === 'ImportSpecifier') names.add(nameOf(item.imported));
					else if (item.type === 'ImportDefaultSpecifier') names.add('default');
					else {
						namespaces.add(item.local.name);
						declarations.add(item.local);
					}
				}
				break;
			case 'ExportNamedDeclaration':
				if (node.source?.value !== specifier) break;
				node.specifiers.forEach((item) => names.add(nameOf(item.local)));
				break;
			case 'ExportAllDeclaration':
				if (node.source.value === specifier) complete = false;
				break;
			case 'ImportExpression':
				if (node.source.value === specifier) complete = false;
				break;
			// A CommonJS module (`require('react/jsx-runtime')`) that the bundler hasn't converted to an import yet, as
			// Rolldown (Vite 8) does: its result is a namespace whose members are read through whatever the module binds it
			// to, so the names can't be told (proof-run bug, see `importedNames` in index.mjs).
			case 'CallExpression':
				if (
					node.callee.type === 'Identifier' &&
					node.callee.name === 'require' &&
					node.arguments[0]?.value === specifier
				)
					complete = false;
				break;
		}
	});
	if (namespaces.size) {
		const memberObjects = new Set();
		// The names after the dot (`config.ui`, `{ ui: 1 }`, `class { ui() {} }`): written like the namespace but not references
		// to it, so they must not count as the namespace escaping (#9655).
		const propertyNames = new Set();
		const isNamespace = (node, shadowed) =>
			node.type === 'Identifier' && namespaces.has(node.name) && !shadowed.has(node.name);
		walkScoped(ast, (node, shadowed) => {
			if (!node.computed && node.type === 'MemberExpression') propertyNames.add(node.property);
			// A shorthand property (`{ ui }`) is a reference, and may share its key node with its value, so it is left out.
			if (!node.computed && !node.shorthand && /^(Property|MethodDefinition|PropertyDefinition)$/.test(node.type)) {
				propertyNames.add(node.key);
			}
			if (node.type !== 'MemberExpression' || !isNamespace(node.object, shadowed)) return;
			memberObjects.add(node.object);
			if (!node.computed) names.add(node.property.name);
			else if (node.property.type === 'Literal' && typeof node.property.value === 'string')
				names.add(node.property.value);
			else complete = false;
		});
		// Any other reference to the namespace (passed as an argument, spread, destructured...) hides the names it reads.
		walkScoped(ast, (node, shadowed) => {
			if (
				isNamespace(node, shadowed) &&
				!memberObjects.has(node) &&
				!declarations.has(node) &&
				!propertyNames.has(node)
			) {
				complete = false;
			}
		});
	}
	return { names, complete };
}
