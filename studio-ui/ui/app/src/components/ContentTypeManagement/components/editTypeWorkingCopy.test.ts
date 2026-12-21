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
 * EditTypeView keeps a deep working copy and applies structural updates from the latest
 * state (not a render-time closure). Side effects must run outside setState updaters so
 * React StrictMode cannot double-fire them.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';

const {
	applyTypeSectionReorder,
	assignCreatedTypeTemplate,
	createTypeWorkingCopy,
	deleteDataSourceFromType,
	findFieldsReferencingDataSource,
	insertDataSourceIntoType,
	reorderTypeSections,
	typeTemplatePathFromCreatedItem
} = await import('./editTypeWorkingCopy.ts');
const { createEmptyTypeStructure } = await import('../utils.ts');

function section(id: string, title = id) {
	return { id, title, description: '', fields: [], expandByDefault: true, color: null };
}

function dataSource(id: string) {
	return { id, title: id, type: 'components', interface: '', properties: {} };
}

function datasourceProp(name: string, type: string, value: string) {
	return { name, type, value };
}

function makeType() {
	return createEmptyTypeStructure({
		id: '/page/article',
		name: 'Article',
		type: 'page',
		sections: [section('a', 'A'), section('b', 'B'), section('c', 'C')],
		dataSources: [dataSource('ds-a'), dataSource('ds-b')],
		fields: {
			title_s: { id: 'title_s', name: 'Title', type: 'input', fields: {}, properties: {}, validations: {} },
			hero_o: {
				id: 'hero_o',
				name: 'Hero',
				type: 'image-picker',
				fields: {},
				properties: {
					imageManager: datasourceProp('imageManager', 'datasource:image', 'ds-a,ds-b')
				},
				validations: {}
			},
			group_o: {
				id: 'group_o',
				name: 'Group',
				type: 'repeat',
				fields: {
					thumb_o: {
						id: 'thumb_o',
						name: 'Thumb',
						type: 'image-picker',
						fields: {},
						properties: {
							imageManager: datasourceProp('imageManager', 'datasource:image', 'ds-a')
						},
						validations: {}
					}
				},
				properties: {},
				validations: {}
			}
		}
	});
}

describe('editTypeWorkingCopy', () => {
	// Baseline isolation: mutating the working copy must not change props.type (rollback/diff source).
	it('keeps the working copy isolated from the baseline type', () => {
		const baseline = makeType();
		const working = createTypeWorkingCopy(baseline);

		working.name = 'Edited';
		working.sections[0].title = 'Mutated section';
		working.fields.title_s.name = 'Mutated field';
		working.dataSources[0].title = 'Mutated DS';
		working.sections.push(section('d', 'D'));

		assert.equal(baseline.name, 'Article');
		assert.equal(baseline.sections[0].title, 'A');
		assert.equal(baseline.fields.title_s.name, 'Title');
		assert.equal(baseline.dataSources[0].title, 'ds-a');
		assert.equal(baseline.sections.length, 3);
		assert.notEqual(working.sections[0], baseline.sections[0]);
		assert.notEqual(working.fields.title_s, baseline.fields.title_s);
	});

	it('reorders sections by the requested key order', () => {
		const next = reorderTypeSections(makeType(), [{ key: 'c' }, { key: 'a' }, { key: 'b' }]);
		assert.deepEqual(
			next.sections.map((s) => s.id),
			['c', 'a', 'b']
		);
	});

	it('applies the section reorder through setType and runs handleEditTypeProperties once with the result', () => {
		const baseType = makeType();
		const events: string[] = [];
		const setTypeArgs: object[] = [];
		const sideEffectArgs: object[] = [];

		const result = applyTypeSectionReorder(baseType, [{ key: 'c' }, { key: 'a' }, { key: 'b' }], {
			setType: (next) => {
				events.push('setType');
				setTypeArgs.push(next);
			},
			handleEditTypeProperties: (next) => {
				events.push('handleEditTypeProperties');
				sideEffectArgs.push(next);
			}
		});

		assert.deepEqual(
			result.sections.map((s) => s.id),
			['c', 'a', 'b']
		);
		// Exactly one state write and one side effect, both receiving the same reordered type.
		assert.equal(setTypeArgs.length, 1);
		assert.equal(sideEffectArgs.length, 1);
		assert.strictEqual(setTypeArgs[0], result);
		assert.strictEqual(sideEffectArgs[0], result);
		// State is written before the side effect runs.
		assert.deepEqual(events, ['setType', 'handleEditTypeProperties']);
		// The base type passed in is not mutated.
		assert.deepEqual(
			baseType.sections.map((s) => s.id),
			['a', 'b', 'c']
		);
	});

	// Delete must read current state so a pending insert since the last render is not dropped.
	it('deletes a data source from the current state, preserving pending inserts', () => {
		const renderTimeType = makeType();
		// Simulated pending change applied after the render that closed over `type`.
		let current = insertDataSourceIntoType(renderTimeType, dataSource('ds-pending'), 1);

		// Wrong (historical bug): filter the closed-over render-time snapshot, then spread into an updater.
		const staleDelete = {
			...current,
			dataSources: renderTimeType.dataSources.filter((ds) => ds.id !== 'ds-a')
		};
		assert.equal(
			staleDelete.dataSources.some((ds) => ds.id === 'ds-pending'),
			false,
			'stale closed-over filter drops the pending insert'
		);

		// Right: derive the next list from the updater's current value.
		current = deleteDataSourceFromType(current, 'ds-a');
		assert.deepEqual(
			current.dataSources.map((ds) => ds.id),
			['ds-pending', 'ds-b']
		);
	});

	it('finds root and nested fields that reference a data source', () => {
		const refs = findFieldsReferencingDataSource(makeType(), 'ds-a');
		assert.deepEqual(
			refs.map((f) => f.id),
			['hero_o', 'thumb_o']
		);
	});

	it('strips the deleted data source id from field properties in the same update', () => {
		const original = makeType();
		const next = deleteDataSourceFromType(original, 'ds-a');
		assert.equal(next.fields.hero_o.properties.imageManager.value, 'ds-b');
		assert.equal(next.fields.group_o.fields.thumb_o.properties.imageManager.value, '');
		// Untouched fields keep the same object identity.
		assert.equal(next.fields.title_s, original.fields.title_s);
	});

	// Header-link "create template" must assign displayTemplate; opening the editor alone is not enough.
	it('assigns displayTemplate on the working type after header-link template creation', () => {
		const working = createTypeWorkingCopy(makeType());
		assert.equal(working.displayTemplate, null);

		const created = { path: '/templates/web', fileName: 'article.ftl' };
		assert.equal(typeTemplatePathFromCreatedItem(created), '/templates/web/article.ftl');

		const next = assignCreatedTypeTemplate(working, created);
		assert.equal(next.displayTemplate, '/templates/web/article.ftl');
		// Prior state stays unset (updater pattern; do not mutate in place).
		assert.equal(working.displayTemplate, null);
	});
});
