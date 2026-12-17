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

// Covers what src/runtime.mjs does to the descriptor and the plugin and widget ids (craftersoftware/craftercms#9655,
// spec W15, D-55). A built plugin keeps the descriptor id its author wrote; one without an id gets the plugin id of
// craftercms-plugin.yaml, and `build.pluginId` always names the package. Widget ids are never renamed: the ones that
// start with neither `<descriptor id>.` nor `<pluginId>.` give one build warning listing them, or fail the build with
// `widgetIdPrefix: 'error'`. A descriptor the build can't read statically (returned by a call other than `definePlugin`
// or `Object.freeze`, or with a spread that may replace `widgets`) gives a "cannot check" warning instead, and so does
// a descriptor id the build can't read (a call, or a spread or computed key that may supply it: it may be the prefix of
// the widgets, so none is called foreign). A
// `const` holding the id string is read. `export *` follows ES: a star back to the entry is skipped, and two stars
// that reach one binding through an import of it are not ambiguous. Studio-side
// notices about foreign or duplicated ids belong to #9656. Runs on Rollup 4, Vite 6, Vite 7 and Vite 8; a rebuild from
// Rollup's cache, as in watch mode, is checked like a cold build.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { applyBuildInfo } from '../src/runtime.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import { createProject, evaluate, tools } from './helpers.mjs';

const build = {
	pluginId: 'org.example.plugin',
	pluginVersion: '1.0.0',
	crafterCmsVersions: [],
	studioUi: '6.0.0',
	productVersions: ['5.0']
};

describe('applyBuildInfo', () => {
	it("attaches the build info and keeps the author's id and widgets as they are", () => {
		const widgets = { Panel: () => null };
		const result = applyBuildInfo({ id: 'something-else', locales: {}, widgets }, build);
		assert.deepEqual(result, { id: 'something-else', locales: {}, widgets, build });
		assert.equal(result.widgets, widgets);
	});

	it('fills in the plugin id when the descriptor has none', () => {
		for (const descriptor of [{}, { id: undefined }, { id: null }, { id: '' }]) {
			const result = applyBuildInfo(descriptor, build);
			assert.equal(result, descriptor, 'stamped in place');
			assert.equal(result.id, 'org.example.plugin');
			assert.equal(result.build, build);
		}
	});

	it('stamps the object it is given, so its identity is kept', () => {
		const descriptor = { id: 'x' };
		assert.equal(applyBuildInfo(descriptor, build), descriptor);
		assert.equal(descriptor.build, build);
		const bare = Object.assign(Object.create(null), { id: 'x' });
		assert.equal(applyBuildInfo(bare, build), bare);
	});

	it('stamps a copy of an object that cannot take the build info, and leaves it alone', () => {
		for (const descriptor of [
			Object.freeze({ id: 'x' }),
			Object.seal({ id: 'x' }),
			// A setter is no promise that the value is stored (here it is dropped), so this gets a copy too.
			{
				id: 'x',
				get build() {
					return undefined;
				},
				set build(value) {}
			}
		]) {
			const result = applyBuildInfo(descriptor, build);
			assert.notEqual(result, descriptor);
			assert.equal(result.build, build);
			assert.equal(result.id, 'x');
			assert.equal(descriptor.build, undefined);
		}
	});

	it("keeps the author's id on the copy when the id is not enumerable", () => {
		// A frozen descriptor whose id was defined with Object.defineProperty (non-enumerable by default): the copy's spread
		// would drop it, and Studio rejects a descriptor without an id.
		const descriptor = Object.freeze(Object.defineProperty({ widgets: {} }, 'id', { value: 'org.example.other' }));
		const result = applyBuildInfo(descriptor, build);
		assert.notEqual(result, descriptor);
		assert.equal(result.id, 'org.example.other');
		assert.equal(result.build, build);
		assert.equal(descriptor.build, undefined);
	});

	it('stamps a copy when the missing id cannot be filled in, and leaves the object alone', () => {
		for (const descriptor of [
			Object.freeze({}),
			Object.defineProperty({}, 'id', { value: '', enumerable: true }),
			{
				get id() {
					return undefined;
				},
				set id(value) {}
			}
		]) {
			const result = applyBuildInfo(descriptor, build);
			assert.notEqual(result, descriptor);
			assert.equal(result.build, build);
			assert.equal(descriptor.build, undefined);
			assert.equal(Object.getOwnPropertyDescriptor(result, 'id').value, 'org.example.plugin', 'a plain data property');
		}
	});

	it('stamps in place an object whose id it keeps, even when that id is read-only or an accessor', () => {
		for (const descriptor of [
			Object.defineProperty({}, 'id', { value: 'x', enumerable: true }),
			{
				get id() {
					return 'x';
				}
			}
		]) {
			const result = applyBuildInfo(descriptor, build);
			assert.equal(result, descriptor);
			assert.equal(result.id, 'x');
			assert.equal(result.build, build);
		}
	});

	it('passes through what is not a plain object', () => {
		const plugin = () => {};
		assert.equal(applyBuildInfo(plugin, build), plugin);
		assert.equal(applyBuildInfo(undefined, build), undefined);
	});

	it('only attaches the build info when there is no plugin id', () => {
		const descriptor = { id: 'x' };
		const result = applyBuildInfo(descriptor, { ...build, pluginId: null });
		assert.equal(result.id, 'x');
		assert.equal(result.build.pluginId, null);
	});
});

describe('the widgetIdPrefix option', () => {
	it("only takes 'warn' or 'error'", () => {
		assert.throws(() => studioPlugin({ widgetIdPrefix: 'rename' }), /widgetIdPrefix must be 'warn' or 'error'/);
	});
});

const yaml = `
descriptorVersion: 2
plugin:
    id: org.example.plugin
    version:
        major: 1
        minor: 0
        patch: 0
    crafterCmsVersions:
        - major: 5
          minor: 0
          patch: 0
`;
const project = createProject({
	'craftercms-plugin.yaml': yaml,
	'src/index.js': `
		import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
		export default definePlugin({ id: 'org.example.panels', widgets: { Panel: 'panel', 'org.example.plugin.Other': 'other', 'org.example.pluginX': 'x' } });
	`,
	'src/prefixed.js': `
		const widgets = { 'org.example.plugin.Panel': 'panel' };
		const descriptor = { id: 'org.example.plugin', widgets };
		export default descriptor;
	`,
	'src/imported.js': `
		import descriptor from './descriptor.js';
		export default descriptor;
	`,
	'src/descriptor.js': `export default { id: 'org.example.plugin', widgets: { Imported: 'imported' } };`,
	// One package, several plugins (D-55): a bundle with its own id; its widgets may start with it or with the YAML id.
	'src/own-id.js': `
		export default {
			id: 'org.example.other',
			widgets: { 'org.example.other.Panel': 'panel', 'org.example.plugin.Shared': 'shared', 'com.foreign.Panel': 'foreign' }
		};
	`,
	// An id that is a top-level const holding a string is read like a literal one.
	'src/const-id.js': `
		const id = 'org.example.other';
		export default { id, widgets: { 'org.example.other.Panel': 'panel', 'org.example.plugin.Shared': 'shared' } };
	`,
	// An id the build can't read (a call): it may be the prefix of the widgets, so none of them is called foreign. The
	// widgets that start with the YAML id are fine either way.
	'src/unread-id.js': `
		const id = ['org.example', 'other'].join('.');
		export default { id, widgets: { 'org.example.other.Panel': 'panel', 'org.example.plugin.Shared': 'shared' } };
	`,
	'src/unread-id-matching.js': `
		const id = ['org.example', 'other'].join('.');
		export default { id, widgets: { 'org.example.plugin.Panel': 'panel' } };
	`,
	'src/no-id.js': `export default { widgets: { 'org.example.plugin.Panel': 'panel' } };`,
	// A \`plugin\` that reaches the entry only through \`export *\` (Rollup lists the entry's exports as \`*\`), directly and
	// through a second \`export *\`; an entry whose \`export *\` brings no descriptor stays a library.
	'src/star.js': `export * from './star-descriptor.js';`,
	'src/star-descriptor.js': `export const plugin = { widgets: { 'org.example.plugin.Panel': 'panel' } };`,
	'src/star-nested.js': `export * from './star.js';`,
	'src/star-library.js': `export * from './star-helpers.js';`,
	'src/star-helpers.js': `export const helper = { widgets: {} };`,
	// The descriptor Studio loads behind an \`export *\` is the one checked (widget-ids.mjs follows the star as ES does): a
	// \`plugin\` that is null there hands the check over to the default export, a name the entry declares itself wins over
	// the star's, and a name two stars both supply is ambiguous, so it can't be told.
	'src/star-foreign.js': `export * from './star-foreign-descriptor.js';`,
	'src/star-foreign-descriptor.js': `export const plugin = { widgets: { Panel: 'panel' } };`,
	'src/star-nullish.js': `
		export * from './star-nullish-plugin.js';
		export default { id: 'org.example.plugin', widgets: { Panel: 'panel' } };
	`,
	'src/star-nullish-plugin.js': `export const plugin = null;`,
	'src/star-own.js': `
		export * from './star-foreign-descriptor.js';
		export const plugin = { id: 'org.example.plugin', widgets: { 'org.example.plugin.Panel': 'panel' } };
	`,
	'src/star-ambiguous.js': `
		export * from './star-foreign-descriptor.js';
		export * from './star-other-descriptor.js';
	`,
	'src/star-other-descriptor.js': `export const plugin = { widgets: { Other: 'other' } };`,
	// Two stars that lead to one binding (two barrels re-exporting the same \`plugin\`) are not ambiguous in ES, which
	// resolves the name to that binding, so its widget ids are checked. Each barrel reaches the binding in its own way.
	'src/star-same-binding.js': `
		export * from './star-left.js';
		export * from './star-right.js';
	`,
	'src/star-left.js': `export { plugin } from './star-foreign-descriptor.js';`,
	'src/star-right.js': `export * from './star-foreign-descriptor.js';`,
	// The same binding when a barrel imports it and exports the import (it names it by its own local, not by the module
	// that declares it); two imports of separately declared bindings stay ambiguous.
	'src/star-same-import.js': `
		export * from './star-left-import.js';
		export * from './star-right.js';
	`,
	'src/star-left-import.js': `
		import { plugin } from './star-foreign-descriptor.js';
		export { plugin };
	`,
	'src/star-ambiguous-import.js': `
		export * from './star-left-import.js';
		export * from './star-other-import.js';
	`,
	'src/star-other-import.js': `
		import { plugin } from './star-other-descriptor.js';
		export { plugin };
	`,
	// A star back to the entry is a cycle ES skips; the other star still brings the descriptor.
	'src/star-cycle.js': `
		export * from './star-cycle-loop.js';
		export * from './star-foreign-descriptor.js';
	`,
	'src/star-cycle-loop.js': `export * from './star-cycle.js';`,
	// A module's own \`Object\` is not the built-in one: its \`freeze\` may return another object.
	'src/object-shadowed.js': `
		const Object = { freeze: (descriptor) => ({ ...descriptor, widgets: { 'org.example.plugin.Panel': 'panel' } }) };
		export default Object.freeze({ id: 'org.example.plugin', widgets: { Panel: 'panel' } });
	`,
	// \`__proto__: value\` sets the widgets map's prototype and creates no key (ES B.3.1), so it is no widget; a shorthand or
	// a method named \`__proto__\` does create one.
	'src/proto-setter.js': `
		export default { id: 'org.example.plugin', widgets: { '__proto__': null, 'org.example.plugin.Panel': () => null } };
	`,
	'src/proto-setter-bare.js': `
		export default { id: 'org.example.plugin', widgets: { __proto__: null, 'org.example.plugin.Panel': () => null } };
	`,
	'src/proto-shorthand.js': `
		const __proto__ = () => null;
		export default { id: 'org.example.plugin', widgets: { __proto__, 'org.example.plugin.Panel': () => null } };
	`,
	'src/proto-method.js': `
		export default { id: 'org.example.plugin', widgets: { __proto__() { return null; }, 'org.example.plugin.Panel': () => null } };
	`,
	'src/computed.js': `
		const key = 'Panel';
		export default { id: 'org.example.plugin', widgets: { [key]: 'panel' } };
	`,
	// A factory of the plugin's own may return another object than it is given: here it prefixes the ids.
	'src/factory.js': `
		const makePlugin = ({ widgets }) => ({
			id: 'org.example.plugin',
			widgets: Object.fromEntries(Object.entries(widgets).map(([key, value]) => ['org.example.plugin.' + key, value]))
		});
		export default makePlugin({ widgets: { Panel: 'panel' } });
	`,
	// Calls known to return their argument: definePlugin under another name, and Object.freeze.
	'src/identity.js': `
		import typed from '@craftercms/studio-ui/utils/definePlugin';
		export default Object.freeze(typed({ id: 'org.example.plugin', widgets: { Frozen: 'frozen' } }));
	`,
	// A later spread replaces \`widgets\`; a spread before it, or a key written twice, does not change the reading.
	'src/overridden.js': `
		export default { widgets: { Panel: 'panel' }, ...{ widgets: { 'org.example.plugin.Panel': 'panel' } } };
	`,
	// Studio loads the default export when \`plugin\` is null, so that is the descriptor to check.
	'src/nullish.js': `
		export const plugin = null;
		export default { id: 'org.example.plugin', widgets: { Panel: 'panel' } };
	`,
	// \`plugin\` declared without a value and never written is undefined, so the default export is the one to check too.
	'src/uninitialised.js': `
		export let plugin;
		export default { id: 'org.example.plugin', widgets: { Panel: 'panel' } };
	`,
	// Written after the declaration: the value Studio reads can't be told.
	'src/assigned-later.js': `
		export let plugin;
		plugin = { id: 'org.example.plugin', widgets: { Other: 'other' } };
		export default { id: 'org.example.plugin', widgets: { Panel: 'panel' } };
	`,
	// Writes after the declaration: the first map is not what Studio receives.
	'src/reassigned.js': `
		let widgets = { Panel: 'panel' };
		widgets = { 'org.example.plugin.Panel': 'panel' };
		export default { id: 'org.example.plugin', widgets };
	`,
	'src/mutated.js': `
		const widgets = { 'org.example.plugin.Panel': 'panel' };
		widgets.Other = 'other';
		export default { id: 'org.example.plugin', widgets };
	`,
	'src/assigned.js': `
		const widgets = { 'org.example.plugin.Panel': 'panel' };
		Object.assign(widgets, { Other: 'other' });
		export default { id: 'org.example.plugin', widgets };
	`,
	// \`delete widgets?.Panel\` writes to the map through an optional chain (#9680, review).
	'src/deleted-optional.js': `
		const widgets = { Panel: 'panel', 'org.example.plugin.Other': 'other' };
		delete widgets?.Panel;
		export default { id: 'org.example.plugin', widgets };
	`,
	// A destructured local named \`undefined\` is not the global: the named export holds a descriptor, so the default
	// (whose Panel is foreign) is not what Studio loads (#9680, review).
	'src/local-undefined.js': `
		const { undefined } = { undefined: { id: 'org.example.plugin', widgets: { 'org.example.plugin.Panel': 'panel' } } };
		export { undefined as plugin };
		export default { id: 'org.example.plugin', widgets: { Panel: 'panel' } };
	`,
	// Two stars that supply different \`plugin\` bindings leave the name ambiguous, so the entry has none and Studio loads
	// the default export: that is the one to check (#9680, review).
	'src/star-ambiguous-default.js': `
		export * from './star-foreign-descriptor.js';
		export * from './star-other-descriptor.js';
		export default { id: 'org.example.plugin', widgets: { Panel: 'panel' } };
	`,
	// A \`let\` nothing writes to keeps its literal reading.
	'src/unchanged-let.js': `
		let widgets = { Panel: 'panel' };
		export default { id: 'org.example.plugin', widgets };
	`,
	'src/last-wins.js': `
		const base = { id: 'org.example.plugin' };
		export default { ...base, id: 'org.example.plugin', widgets: { Early: 'early' }, widgets: { Late: 'late', Late: 'again' } };
	`,
	// A spread or a computed key may supply the id the descriptor doesn't write as a key (#9680, review): it can't be told.
	'src/spread-id.js': `
		export default { ...{ id: 'org.example.other' }, widgets: { 'org.example.other.Panel': 'panel' } };
	`,
	'src/computed-id.js': `
		export default { ['id']: 'org.example.other', widgets: { 'org.example.other.Panel': 'panel' } };
	`,
	'src/spread-id-prefixed.js': `
		export default { ...{ id: 'org.example.other' }, widgets: { 'org.example.plugin.Panel': 'panel' } };
	`
});
after(() => project.dispose());

const registry = { '@craftercms/studio-ui/utils/definePlugin': { definePlugin: (descriptor) => descriptor } };
const widgetWarnings = (warnings) => warnings.filter((message) => /widget ids/i.test(message));

for (const [name, run] of Object.entries(tools)) {
	const build = async (entry, options = {}) => {
		const warnings = [];
		const output = await run(project.root, entry, [studioPlugin({ root: project.root, ...options })], {
			onwarn: (message) => warnings.push(message)
		});
		return { output, warnings: widgetWarnings(warnings) };
	};

	describe(`ids in a built plugin on ${name}`, () => {
		it("keeps the author's descriptor id and the widget ids as written", async () => {
			const { output } = await build('src/index.js');
			const { default: descriptor } = await evaluate(project, output, registry);
			assert.equal(descriptor.id, 'org.example.panels');
			assert.deepEqual(Object.keys(descriptor.widgets), ['Panel', 'org.example.plugin.Other', 'org.example.pluginX']);
			assert.equal(descriptor.build.pluginId, 'org.example.plugin');
		});

		it('lists the widget ids that do not start with the plugin id in one warning', async () => {
			const { warnings } = await build('src/index.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]index\.js: Panel, org\.example\.pluginX\n/);
			assert.doesNotMatch(warnings[0], /org\.example\.plugin\.Other/);
		});

		it("fails the build with the same list with widgetIdPrefix: 'error'", async () => {
			await assert.rejects(
				build('src/index.js', { widgetIdPrefix: 'error' }),
				/src[\\/]index\.js: Panel, org\.example\.pluginX/
			);
		});

		it('gives a descriptor without an id the YAML id', async () => {
			const { output, warnings } = await build('src/no-id.js', { widgetIdPrefix: 'error' });
			const { default: descriptor } = await evaluate(project, output, registry);
			assert.equal(descriptor.id, 'org.example.plugin');
			assert.equal(descriptor.build.pluginId, 'org.example.plugin');
			assert.deepEqual(warnings, []);
		});

		for (const file of ['src/star.js', 'src/star-nested.js']) {
			it(`stamps a plugin export that comes through export * (${file})`, async () => {
				const { output } = await build(file);
				const { plugin } = await evaluate(project, output, registry);
				assert.equal(plugin.id, 'org.example.plugin');
				assert.equal(plugin.build.pluginId, 'org.example.plugin');
			});
		}

		it('checks the widget ids of a plugin that comes through export *', async () => {
			const { warnings } = await build('src/star-foreign.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]star-foreign\.js: Panel\n/);
			await assert.rejects(
				build('src/star-foreign.js', { widgetIdPrefix: 'error' }),
				/src[\\/]star-foreign\.js: Panel/
			);
		});

		it('checks the default descriptor when the plugin export behind export * is null', async () => {
			const { warnings } = await build('src/star-nullish.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]star-nullish\.js: Panel\n/);
			await assert.rejects(
				build('src/star-nullish.js', { widgetIdPrefix: 'error' }),
				/src[\\/]star-nullish\.js: Panel/
			);
		});

		it("prefers the entry's own plugin export to the one behind export *", async () => {
			const { warnings } = await build('src/star-own.js', { widgetIdPrefix: 'error' });
			assert.deepEqual(warnings, []);
		});

		it('cannot check a plugin export that two export * declarations both supply', async () => {
			const { warnings } = await build('src/star-ambiguous.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]star-ambiguous\.js/);
		});

		it('checks the default descriptor when two export * declarations make the plugin export ambiguous', async () => {
			const { warnings } = await build('src/star-ambiguous-default.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]star-ambiguous-default\.js: Panel\n/);
		});

		it('does not take a local binding named undefined for the global', async () => {
			// It can't be read through the destructuring, so it is "cannot check", not the foreign Panel of the unused default.
			const { warnings } = await build('src/local-undefined.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]local-undefined\.js/);
		});

		it('checks a plugin export that two export * declarations lead to through one binding', async () => {
			const { warnings } = await build('src/star-same-binding.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]star-same-binding\.js: Panel\n/);
			await assert.rejects(
				build('src/star-same-binding.js', { widgetIdPrefix: 'error' }),
				/src[\\/]star-same-binding\.js: Panel/
			);
		});

		it('follows an imported binding to where it is declared when two stars lead to it', async () => {
			const { warnings } = await build('src/star-same-import.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]star-same-import\.js: Panel\n/);
			await assert.rejects(
				build('src/star-same-import.js', { widgetIdPrefix: 'error' }),
				/src[\\/]star-same-import\.js: Panel/
			);
		});

		it('still cannot tell a name that two stars import from separately declared bindings', async () => {
			const { warnings } = await build('src/star-ambiguous-import.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]star-ambiguous-import\.js/);
		});

		it('skips a star that leads back to the entry, and reads the descriptor of the other', async () => {
			const { warnings } = await build('src/star-cycle.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]star-cycle\.js: Panel\n/);
			await assert.rejects(build('src/star-cycle.js', { widgetIdPrefix: 'error' }), /src[\\/]star-cycle\.js: Panel/);
		});

		it('does not read through the freeze of a module’s own Object', async () => {
			const { warnings } = await build('src/object-shadowed.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]object-shadowed\.js/);
		});

		it('does not count a __proto__ prototype setter as a widget, but counts a shorthand or method of that name', async () => {
			for (const file of ['proto-setter', 'proto-setter-bare']) {
				const { warnings } = await build(`src/${file}.js`, { widgetIdPrefix: 'error' });
				assert.deepEqual(warnings, []);
			}
			for (const file of ['proto-shorthand', 'proto-method']) {
				await assert.rejects(
					build(`src/${file}.js`, { widgetIdPrefix: 'error' }),
					new RegExp(`src[\\\\/]${file}\\.js: __proto__`)
				);
			}
		});

		it('passes through an entry whose export * brings no descriptor', async () => {
			const { output } = await build('src/star-library.js');
			const { helper, plugin } = await evaluate(project, output, registry);
			assert.equal(plugin, undefined);
			assert.equal(helper.build, undefined);
		});

		it('accepts widget ids that start with the descriptor id or the plugin id, and lists the others', async () => {
			const { output, warnings } = await build('src/own-id.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]own-id\.js: com\.foreign\.Panel\n/);
			const { default: descriptor } = await evaluate(project, output, registry);
			assert.equal(descriptor.id, 'org.example.other');
			assert.equal(descriptor.build.pluginId, 'org.example.plugin');
		});

		it('reads a descriptor id held by a top-level const', async () => {
			const { warnings } = await build('src/const-id.js', { widgetIdPrefix: 'error' });
			assert.deepEqual(warnings, []);
		});

		it('says it cannot check, and does not fail the build, when the descriptor id is one the build cannot read', async () => {
			// The id may be the very prefix of the widgets, so none of them can be called foreign.
			for (const widgetIdPrefix of ['warn', 'error']) {
				const { warnings } = await build('src/unread-id.js', { widgetIdPrefix });
				assert.equal(warnings.length, 1);
				assert.match(warnings[0], /Cannot check the widget ids of src[\\/]unread-id\.js: its descriptor id/);
			}
			// Widgets that start with the YAML id are fine whatever the id is.
			const { warnings } = await build('src/unread-id-matching.js', { widgetIdPrefix: 'error' });
			assert.deepEqual(warnings, []);
		});

		it('says nothing when every widget id starts with the plugin id', async () => {
			const { warnings } = await build('src/prefixed.js', { widgetIdPrefix: 'error' });
			assert.deepEqual(warnings, []);
		});

		it('follows a descriptor imported from another module', async () => {
			const { warnings } = await build('src/imported.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]imported\.js: Imported\n/);
		});

		it('says when it cannot read the widget ids, and does not fail the build for it', async () => {
			const { warnings } = await build('src/computed.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]computed\.js/);
		});

		it('cannot check a descriptor returned by a call other than definePlugin or Object.freeze', async () => {
			const { warnings } = await build('src/factory.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]factory\.js/);
		});

		it('reads through definePlugin under any local name and Object.freeze', async () => {
			const { warnings } = await build('src/identity.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]identity\.js: Frozen\n/);
		});

		it('cannot check widgets that a later spread may replace', async () => {
			const { warnings } = await build('src/overridden.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]overridden\.js/);
		});

		for (const file of ['nullish', 'uninitialised']) {
			it(`checks the default descriptor when the plugin export is null or undefined (${file})`, async () => {
				const { warnings } = await build(`src/${file}.js`);
				assert.equal(warnings.length, 1);
				assert.match(warnings[0], new RegExp(`src[\\\\/]${file}\\.js: Panel\n`));
				await assert.rejects(
					build(`src/${file}.js`, { widgetIdPrefix: 'error' }),
					new RegExp(`src[\\\\/]${file}\\.js: Panel`)
				);
			});
		}

		it('cannot check a plugin export assigned after an empty declaration', async () => {
			const { warnings } = await build('src/assigned-later.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /Cannot check the widget ids of src[\\/]assigned-later\.js/);
		});

		for (const file of ['reassigned', 'mutated', 'assigned', 'deleted-optional']) {
			it(`cannot check widgets whose map the module writes to after declaring it (${file})`, async () => {
				const { warnings } = await build(`src/${file}.js`, { widgetIdPrefix: 'error' });
				assert.equal(warnings.length, 1);
				assert.match(warnings[0], new RegExp(`Cannot check the widget ids of src[\\\\/]${file}\\.js`));
			});
		}

		it('still reads a let that nothing writes to', async () => {
			const { warnings } = await build('src/unchanged-let.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]unchanged-let\.js: Panel\n/);
		});

		for (const file of ['spread-id', 'computed-id']) {
			it(`cannot tell a descriptor id that a spread or a computed key may supply, so it fails no build (${file})`, async () => {
				const { warnings } = await build(`src/${file}.js`, { widgetIdPrefix: 'error' });
				assert.equal(warnings.length, 1);
				assert.match(warnings[0], new RegExp(`Cannot check the widget ids of src[\\\\/]${file}\\.js`));
			});
		}

		it('still accepts widgets with the plugin id prefix when a spread may supply the descriptor id', async () => {
			const { warnings } = await build('src/spread-id-prefixed.js', { widgetIdPrefix: 'error' });
			assert.equal(warnings.length, 0);
		});

		it('reads the last widgets written, each id once', async () => {
			const { warnings } = await build('src/last-wins.js');
			assert.equal(warnings.length, 1);
			assert.match(warnings[0], /src[\\/]last-wins\.js: Late\n/);
		});
	});
}

// Rollup's watch mode rebuilds with the previous build's cache, and takes a module that didn't change from it without
// transforming it again. The entry here is such a module, while the descriptor it re-exports changes to an id without
// the prefix: the rebuild must still read the entry and fail, as a cold build would.
describe('ids in a plugin rebuilt from the Rollup cache', () => {
	const cached = createProject({
		'craftercms-plugin.yaml': yaml,
		'src/index.js': `export { default } from './descriptor.js';`,
		'src/descriptor.js': `export default { id: 'org.example.plugin', widgets: { 'org.example.plugin.Panel': 'panel' } };`
	});
	after(() => cached.dispose());

	it('reads an unchanged entry and fails on the changed descriptor', async () => {
		const plugin = studioPlugin({ root: cached.root, widgetIdPrefix: 'error' });
		const options = { input: join(cached.root, 'src/index.js'), plugins: [plugin, nodeResolve()], onwarn() {} };
		// The foreign ids are reported when the output is generated.
		const build = async (cache) => {
			const bundle = await rollup({ ...options, cache });
			try {
				await bundle.generate({ format: 'es' });
				return bundle.cache;
			} finally {
				await bundle.close();
			}
		};
		const cache = await build();
		writeFileSync(join(cached.root, 'src/descriptor.js'), `export default { id: 'x', widgets: { Panel: 'panel' } };`);
		await assert.rejects(build(cache), /src[\\/]index\.js: Panel/);
	});
});
