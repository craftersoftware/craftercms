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
		}
	});
	if (namespaces.size) {
		const memberObjects = new Set();
		walk(ast, (node) => {
			if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier' || !namespaces.has(node.object.name))
				return;
			memberObjects.add(node.object);
			if (!node.computed) names.add(node.property.name);
			else if (node.property.type === 'Literal' && typeof node.property.value === 'string')
				names.add(node.property.value);
			else complete = false;
		});
		// Any other reference to the namespace (passed as an argument, spread, destructured...) hides the names it reads.
		walk(ast, (node) => {
			if (
				node.type === 'Identifier' &&
				namespaces.has(node.name) &&
				!memberObjects.has(node) &&
				!declarations.has(node)
			)
				complete = false;
		});
	}
	return { names, complete };
}
