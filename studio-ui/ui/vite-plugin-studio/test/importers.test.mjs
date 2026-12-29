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

// Covers which names src/importers.mjs reads from the modules that import a shared one. The virtual module that
// stands in for it declares exactly these names, so a name read from something else (a local binding that shadows an
// imported namespace) would be declared too, and a real read hidden by a wrongly scoped local would be missing
// (craftersoftware/craftercms#9655). Scopes follow ES: function bodies and class static blocks own their `var`s.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseAst } from 'rollup/parseAst';
import { collectImportedNames } from '../src/importers.mjs';

const specifier = '@craftercms/studio-ui/services/content';
const namesIn = (code) => {
	const { names, complete } = collectImportedNames(parseAst(code), specifier);
	return { names: [...names].sort(), complete };
};
const header = `import * as content from '${specifier}';\n`;

describe('collectImportedNames', () => {
	it('reads the members of an imported namespace', () => {
		assert.deepEqual(namesIn(header + `export const a = content.fetchAll; export const b = content['other'];`), {
			names: ['fetchAll', 'other'],
			complete: true
		});
	});

	it("keeps a static block's var inside the block", () => {
		const code =
			header +
			`export function f() { class C { static { var content = {}; content.local; } } return content.fetchAll; }`;
		assert.deepEqual(namesIn(code), { names: ['fetchAll'], complete: true });
	});

	it('ignores a parameter that shadows the namespace', () => {
		assert.deepEqual(
			namesIn(
				header + `export function remove(content) { return content.delete(); }\nexport const fetch = content.fetchAll;`
			),
			{ names: ['fetchAll'], complete: true }
		);
	});

	for (const [shadow, code] of Object.entries({
		'a destructured or defaulted parameter': `const f = ({ content } = {}) => content.delete; const g = (...[content]) => content.delete;`,
		'an arrow function parameter': `const f = (content) => content.delete;`,
		'a function expression name': `const f = function content() { return content.delete; };`,
		'a var of the function': `function f() { if (true) { var content = {}; } return content.delete; }`,
		'a let or const of a block': `{ const content = {}; content.delete; } for (const content of []) content.delete;`,
		'a let of a for loop': `for (let content = {}; ; ) { content.delete; }`,
		'a class or function declared in a block': `{ class content {} content.delete; } { function content() {} content.delete; }`,
		'a declaration in a switch case': `switch (1) { case 1: let content = {}; content.delete; }`,
		'a catch parameter': `try {} catch (content) { content.delete; }`
	})) {
		it(`ignores ${shadow}`, () => {
			assert.deepEqual(namesIn(header + code + `\nexport const fetch = content.fetchAll;`), {
				names: ['fetchAll'],
				complete: true
			});
		});
	}

	it('still reads the namespace outside the scope that shadows it', () => {
		assert.deepEqual(namesIn(header + `function f(content) { return content.delete; }\nf(content.other);`), {
			names: ['other'],
			complete: true
		});
	});

	// The parts of a function or switch that its own declarations don't reach still read the import.
	for (const [part, code] of Object.entries({
		'a parameter default, beside a var of the body with its name': `export function f(value = content.fetchAll) { var content; return value; }`,
		'a switch discriminant, beside a let of a case with its name': `switch (content.fetchAll) { default: let content; }`
	})) {
		it(`reads ${part}`, () => {
			assert.deepEqual(namesIn(header + code), { names: ['fetchAll'], complete: true });
		});
	}

	it('still lets a parameter shadow the namespace in a later parameter default', () => {
		assert.deepEqual(namesIn(header + `export function f(content, value = content.delete) { return value; }`), {
			names: [],
			complete: true
		});
	});

	it('is incomplete when the namespace itself is passed around', () => {
		assert.equal(namesIn(header + `export default Object.keys(content);`).complete, false);
		assert.equal(namesIn(header + `function f(content) { return content; }\nf(1);`).complete, true);
		// A shorthand property is a reference to the namespace, not a name.
		assert.equal(namesIn(header + `export default { content };`).complete, false);
	});

	// `config.content` and `{ content: 1 }` are names that happen to read like the namespace, not uses of it.
	it('does not count a property name equal to the namespace as the namespace escaping', () => {
		const code =
			header +
			`const config = { content: 1, other() {} };\nclass C { content = 1; content() {} }\n` +
			`export default [content.fetchAll, config.content, config.other];`;
		assert.deepEqual(namesIn(code), { names: ['fetchAll'], complete: true });
		// Together with a real escape it is still incomplete.
		assert.equal(namesIn(code + `\nObject.keys(content);`).complete, false);
	});
});
