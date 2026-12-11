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

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import type ContentType from '../../../models/ContentType';
import type { ContentTypeField } from '../../../models/ContentType';
import type { NodeSelectorItem } from '../controls/NodeSelector';

const { applyNodeSelectorMove, applyNodeSelectorMoveToValues, readValuesWithOpenForms, undoNodeSelectorMove } =
	await import('./applyNodeSelectorMove.ts');
const { enumerateNodeSelectorMoveTargets } = await import('./nodeSelectorMoveTargets.ts');
const { buildContentXml } = await import('./valueSerializers.ts');
const { createStore } = await import('jotai');
const { createFieldAtoms, createFormStackData } = await import('./formUtils.tsx');

function nsField(id: string, name: string, allowed: string[]): ContentTypeField {
	return {
		id,
		name,
		type: 'node-selector',
		sortable: false,
		validations: {
			allowedContentTypes: {
				id: 'allowedContentTypes',
				level: 'required',
				value: Object.fromEntries(allowed.map((typeId) => [typeId, { embedded: true, shared: true }]))
			}
		}
	};
}

function type(id: string, fields: ContentTypeField[]): ContentType {
	return {
		id,
		name: id,
		type: id.startsWith('/page') ? 'page' : 'component',
		displayTemplate: '',
		sections: [],
		fields: Object.fromEntries(fields.map((field) => [field.id, field])),
		dataSources: null,
		quickCreate: false,
		quickCreatePath: '',
		hasLegacyFormDefinitionPath: false
	};
}

const heroType = '/component/hero';
const pageType = type('/page/home', [
	nsField('left_o', 'Left Rail', [heroType]),
	nsField('right_o', 'Right Rail', [heroType])
]);
const heroContentType = type(heroType, [nsField('children_o', 'Children', [heroType])]);
const contentTypesById = {
	[pageType.id]: pageType,
	[heroType]: heroContentType
};

function embeddedHero(key: string, label: string, children: NodeSelectorItem[] = []): NodeSelectorItem {
	return {
		key,
		value: label,
		component: {
			'content-type': heroType,
			objectId: key,
			'internal-name': label,
			children_o: children
		}
	};
}

function sharedHero(path: string, label: string): NodeSelectorItem {
	return { key: path, value: label, include: path };
}

const rootModelId = 'page-1';

describe('applyNodeSelectorMoveToValues', () => {
	it('moves a shared item between root node-selectors and preserves include', () => {
		const moving = sharedHero('/site/components/hero.xml', 'Shared');
		const other = sharedHero('/site/components/other.xml', 'Other');
		const result = applyNodeSelectorMoveToValues({
			rootValues: { left_o: [moving, other], right_o: [] },
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: moving,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(result);
		assert.deepEqual(
			(result.rootValues.left_o as NodeSelectorItem[]).map((item) => item.key),
			[other.key]
		);
		assert.deepEqual(result.rootValues.right_o, [{ ...moving, disableFlattening: false }]);
		assert.equal(moving.include, '/site/components/hero.xml');
		assert.deepEqual(result.changedRootFieldIds.sort(), ['left_o', 'right_o']);
		assert.equal(result.insertedIndex, 0);
	});

	it('moves an embedded item between root fields without losing component content', () => {
		const child = embeddedHero('child', 'Child');
		const moving = embeddedHero('h1', 'Hero', [child]);
		const result = applyNodeSelectorMoveToValues({
			rootValues: { left_o: [moving], right_o: [] },
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: moving,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(result);
		assert.deepEqual(result.rootValues.left_o, []);
		const landed = (result.rootValues.right_o as NodeSelectorItem[])[0];
		assert.equal(landed.key, 'h1');
		assert.deepEqual(landed.component?.children_o, [child]);
	});

	it('moves into a nested field under an embedded owner and only dirties the root parent field', () => {
		const moving = embeddedHero('h2', 'Hero Two');
		const parent = embeddedHero('p1', 'Parent');
		const result = applyNodeSelectorMoveToValues({
			rootValues: { left_o: [parent, moving], right_o: [] },
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: moving,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 },
			target: { modelId: parent.key, fieldId: 'children_o' },
			targetIndex: 0
		});
		assert.ok(result);
		const left = result.rootValues.left_o as NodeSelectorItem[];
		assert.equal(left.length, 1);
		assert.equal(left[0].key, 'p1');
		assert.deepEqual(left[0].component?.children_o, [{ ...moving, disableFlattening: false }]);
		assert.deepEqual(result.changedRootFieldIds, ['left_o']);
	});

	it('moves out of a nested field up to an ancestor root field', () => {
		const child = embeddedHero('c1', 'Child');
		const parent = embeddedHero('p1', 'Parent', [child]);
		const result = applyNodeSelectorMoveToValues({
			rootValues: { left_o: [parent], right_o: [] },
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: child,
			source: { modelId: parent.key, fieldId: 'children_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(result);
		const left = result.rootValues.left_o as NodeSelectorItem[];
		assert.deepEqual(left[0].component?.children_o, []);
		assert.deepEqual(result.rootValues.right_o, [{ ...child, disableFlattening: false }]);
		assert.deepEqual(result.changedRootFieldIds.sort(), ['left_o', 'right_o']);
	});

	it('inserts at the requested splice index in the destination field', () => {
		const moving = embeddedHero('a', 'A');
		const b = embeddedHero('b', 'B');
		const c = embeddedHero('c', 'C');
		const result = applyNodeSelectorMoveToValues({
			rootValues: { left_o: [moving], right_o: [b, c] },
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: moving,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 1
		});
		assert.ok(result);
		assert.deepEqual(result.rootValues.left_o, []);
		assert.deepEqual(
			(result.rootValues.right_o as NodeSelectorItem[]).map((item) => item.key),
			['b', 'a', 'c']
		);
		assert.equal(result.insertedIndex, 1);
	});

	it('returns null when the source index is out of range', () => {
		const moving = embeddedHero('h1', 'Hero');
		const result = applyNodeSelectorMoveToValues({
			rootValues: { left_o: [moving], right_o: [] },
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: moving,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 4 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.equal(result, null);
	});

	it('serializes like a normal form save: shared include and embed content land in the destination field', () => {
		const shared = sharedHero('/site/components/hero.xml', 'Shared');
		const child = embeddedHero('child', 'Child');
		const embedded = embeddedHero('h1', 'Hero', [child]);
		const sharedMove = applyNodeSelectorMoveToValues({
			rootValues: {
				'content-type': pageType.id,
				objectId: rootModelId,
				left_o: [shared],
				right_o: []
			},
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: shared,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(sharedMove);
		const sharedXml = buildContentXml(sharedMove.rootValues as never, contentTypesById);
		assert.match(sharedXml, /<right_o[\s\S]*<include>\/site\/components\/hero\.xml<\/include>/);
		assert.doesNotMatch(sharedXml, /<left_o[\s\S]*hero\.xml[\s\S]*<\/left_o>/);

		const embedMove = applyNodeSelectorMoveToValues({
			rootValues: {
				'content-type': pageType.id,
				objectId: rootModelId,
				left_o: [embedded],
				right_o: []
			},
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			item: embedded,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(embedMove);
		const embedXml = buildContentXml(embedMove.rootValues as never, contentTypesById);
		assert.match(embedXml, /<right_o[\s\S]*<objectId>h1<\/objectId>[\s\S]*<objectId>child<\/objectId>/);
		assert.doesNotMatch(embedXml, /<left_o[\s\S]*<objectId>h1<\/objectId>[\s\S]*<\/left_o>/);
	});
});

describe('applyNodeSelectorMove', () => {
	it('writes changed root atoms and tracks them as dirty', () => {
		const moving = embeddedHero('h1', 'Hero');
		const store = createStore();
		const context = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId } as never,
			originalValues: { left_o: [moving], right_o: [] }
		});
		context.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, context.originalValues[field.id], {
				current: context
			});
			context.atoms.valueByFieldId[field.id] = valueAtom;
			context.atoms.validationByFieldId[field.id] = validationAtom;
		}
		const emitted: string[] = [];
		context.fieldUpdates$.subscribe((update) => emitted.push(update.fieldId));

		const result = applyNodeSelectorMove({
			store,
			rootForm: context,
			item: moving,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});

		assert.ok(result);
		assert.deepEqual(store.get(context.atoms.valueByFieldId.left_o), []);
		assert.deepEqual(store.get(context.atoms.valueByFieldId.right_o), [{ ...moving, disableFlattening: false }]);
		assert.deepEqual([...store.get(context.changedFieldIds!)].sort(), ['left_o', 'right_o']);
		assert.deepEqual(emitted.sort(), ['left_o', 'right_o']);
	});

	it('syncs an open stacked form atom when the move targets that model', () => {
		const moving = embeddedHero('h2', 'Hero Two');
		const parent = embeddedHero('p1', 'Parent');
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId } as never,
			originalValues: { left_o: [parent, moving], right_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}

		const childForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: parent.key, contentType: heroContentType } as never,
			originalValues: { children_o: [] }
		});
		childForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		const childrenField = heroContentType.fields.children_o;
		const [childrenAtom, childrenValidation] = createFieldAtoms(childrenField, [], { current: childForm });
		childForm.atoms.valueByFieldId.children_o = childrenAtom;
		childForm.atoms.validationByFieldId.children_o = childrenValidation;

		const result = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			formsStackData: [rootForm, childForm],
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 },
			target: { modelId: parent.key, fieldId: 'children_o' },
			targetIndex: 0
		});

		assert.ok(result);
		assert.deepEqual(store.get(childForm.atoms.valueByFieldId.children_o), [{ ...moving, disableFlattening: false }]);
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as (typeof parent)[];
		assert.equal(left.length, 1);
		assert.deepEqual(left[0].component?.children_o, [{ ...moving, disableFlattening: false }]);
	});

	it('preserves unsaved stacked-form list items when moving into that field', () => {
		const moving = embeddedHero('h2', 'Hero Two');
		const unsaved = embeddedHero('u1', 'Unsaved Child');
		// Root still has an empty children_o; the open stacked form has an unsaved item.
		const parent = embeddedHero('p1', 'Parent');
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId } as never,
			originalValues: { left_o: [parent, moving], right_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}

		const childForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: parent.key, contentType: heroContentType } as never,
			originalValues: { children_o: [unsaved] }
		});
		childForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		const childrenField = heroContentType.fields.children_o;
		const [childrenAtom, childrenValidation] = createFieldAtoms(childrenField, [unsaved], { current: childForm });
		childForm.atoms.valueByFieldId.children_o = childrenAtom;
		childForm.atoms.validationByFieldId.children_o = childrenValidation;

		const result = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			formsStackData: [rootForm, childForm],
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 },
			target: { modelId: parent.key, fieldId: 'children_o' },
			targetIndex: 1
		});

		assert.ok(result);
		assert.deepEqual(
			(store.get(childForm.atoms.valueByFieldId.children_o) as NodeSelectorItem[]).map((item) => item.key),
			['u1', 'h2']
		);
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[];
		assert.equal(left.length, 1);
		assert.deepEqual(
			(left[0].component?.children_o as NodeSelectorItem[]).map((item) => item.key),
			['u1', 'h2']
		);
	});

	it('counts the open stacked-form items when enumerating destinations, not just the root copy', () => {
		const x = embeddedHero('x', 'X');
		const a = embeddedHero('a', 'A');
		const n = embeddedHero('n', 'N');
		// Root copy of the parent knows only [a]; its open form has [a, n] and maxCount is 2.
		const parent = embeddedHero('p1', 'Parent', [a]);
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId } as never,
			originalValues: { left_o: [parent, x], right_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}

		const cappedChildren: ContentTypeField = {
			...heroContentType.fields.children_o,
			validations: {
				...heroContentType.fields.children_o.validations,
				maxCount: { id: 'maxCount', level: 'required', value: 2 }
			}
		};
		const cappedHeroType = { ...heroContentType, fields: { children_o: cappedChildren } };
		const cappedTypes = { ...contentTypesById, [heroType]: cappedHeroType };
		const childForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: parent.key, contentType: cappedHeroType } as never,
			originalValues: { children_o: [a, n] }
		});
		childForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		const [childrenAtom, childrenValidation] = createFieldAtoms(cappedChildren, [a, n], { current: childForm });
		childForm.atoms.valueByFieldId.children_o = childrenAtom;
		childForm.atoms.validationByFieldId.children_o = childrenValidation;

		const targets = enumerateNodeSelectorMoveTargets({
			item: x,
			itemContentTypeId: heroType,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 },
			rootModelId,
			rootValues: readValuesWithOpenForms(store, [rootForm, childForm], pageType, cappedTypes),
			rootContentType: pageType,
			contentTypesById: cappedTypes
		});

		const children = targets.find((target) => target.modelId === parent.key && target.fieldId === 'children_o');
		assert.equal(children?.disabled, true);
		assert.equal(children?.reason, 'maxCount');
		assert.deepEqual(
			children?.items.map((item) => item.key),
			['a', 'n']
		);
	});

	it('removes from the open stacked-form source list, not a stale root copy', () => {
		const a = embeddedHero('a', 'A');
		const b = embeddedHero('b', 'B');
		const c = embeddedHero('c', 'C');
		// Root embed only knows about [a]; stacked form has unsaved [a, b, c].
		const parent = embeddedHero('p1', 'Parent', [a]);
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId } as never,
			originalValues: { left_o: [parent], right_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}

		const childForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: parent.key, contentType: heroContentType } as never,
			originalValues: { children_o: [a, b, c] }
		});
		childForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		const childrenField = heroContentType.fields.children_o;
		const [childrenAtom, childrenValidation] = createFieldAtoms(childrenField, [a, b, c], { current: childForm });
		childForm.atoms.valueByFieldId.children_o = childrenAtom;
		childForm.atoms.validationByFieldId.children_o = childrenValidation;

		const result = applyNodeSelectorMove({
			store,
			rootForm,
			item: b,
			formsStackData: [rootForm, childForm],
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: parent.key, fieldId: 'children_o', index: 1 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});

		assert.ok(result);
		assert.deepEqual(
			(store.get(childForm.atoms.valueByFieldId.children_o) as NodeSelectorItem[]).map((item) => item.key),
			['a', 'c']
		);
		assert.deepEqual(store.get(rootForm.atoms.valueByFieldId.right_o), [{ ...b, disableFlattening: false }]);
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[];
		assert.deepEqual(
			(left[0].component?.children_o as NodeSelectorItem[]).map((item) => item.key),
			['a', 'c']
		);
	});

	it('keeps the moved item when the source field is an ancestor of the target field', () => {
		// P.children = [Q, M]; M moves into Q.children. The open P form must show Q with M inside it.
		const m = embeddedHero('m', 'M');
		const q = embeddedHero('q', 'Q');
		const p = embeddedHero('p', 'P', [q, m]);
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId } as never,
			originalValues: { left_o: [p], right_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}

		const parentForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: p.key } as never,
			originalValues: { children_o: [q, m] }
		});
		parentForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		const childrenField = heroContentType.fields.children_o;
		const [childrenAtom, childrenValidation] = createFieldAtoms(childrenField, [q, m], { current: parentForm });
		parentForm.atoms.valueByFieldId.children_o = childrenAtom;
		parentForm.atoms.validationByFieldId.children_o = childrenValidation;

		const result = applyNodeSelectorMove({
			store,
			rootForm,
			item: m,
			formsStackData: [rootForm, parentForm],
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: p.key, fieldId: 'children_o', index: 1 },
			target: { modelId: q.key, fieldId: 'children_o' },
			targetIndex: 0
		});

		assert.ok(result);
		const parentChildren = store.get(parentForm.atoms.valueByFieldId.children_o) as NodeSelectorItem[];
		assert.deepEqual(
			parentChildren.map((item) => item.key),
			['q']
		);
		assert.deepEqual(
			(parentChildren[0].component?.children_o as NodeSelectorItem[]).map((item) => item.key),
			['m']
		);
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[];
		const rootChildren = left[0].component?.children_o as NodeSelectorItem[];
		assert.deepEqual(
			rootChildren.map((item) => item.key),
			['q']
		);
		assert.deepEqual(
			(rootChildren[0].component?.children_o as NodeSelectorItem[]).map((item) => item.key),
			['m']
		);
	});

	it('updates the open ancestor form that holds the source embed, so no stale copy survives the source closing', () => {
		// P.children = [S], S.children = [M]. Forms open: root, P, S. M moves out of S to the root right rail.
		const m = embeddedHero('m', 'M');
		const sEmbed = embeddedHero('s', 'S', [m]);
		const p = embeddedHero('p', 'P', [sEmbed]);
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId, contentType: pageType } as never,
			originalValues: { left_o: [p], right_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}
		const openChildForm = (id: string, children: NodeSelectorItem[]) => {
			const form = createFormStackData({
				itemMeta: { path: '/site/website/index.xml', id, contentType: heroContentType } as never,
				originalValues: { children_o: children }
			});
			form.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
			const [valueAtom, validationAtom] = createFieldAtoms(heroContentType.fields.children_o, children, {
				current: form
			});
			form.atoms.valueByFieldId.children_o = valueAtom;
			form.atoms.validationByFieldId.children_o = validationAtom;
			return form;
		};
		const parentForm = openChildForm('p', [sEmbed]);
		const sourceForm = openChildForm('s', [m]);

		const result = applyNodeSelectorMove({
			store,
			rootForm,
			item: m,
			formsStackData: [rootForm, parentForm, sourceForm],
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: 's', fieldId: 'children_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});

		assert.ok(result);
		const parentChildren = store.get(parentForm.atoms.valueByFieldId.children_o) as NodeSelectorItem[];
		assert.deepEqual(parentChildren[0].component?.children_o, []);

		// The source form closes. The next read of the open forms must not bring the moved row back under S.
		const values = readValuesWithOpenForms(store, [rootForm, parentForm], pageType, contentTypesById);
		const left = values.left_o as NodeSelectorItem[];
		const sAfter = (left[0].component?.children_o as NodeSelectorItem[])[0];
		assert.deepEqual(sAfter.component?.children_o, []);
		assert.deepEqual(
			(values.right_o as NodeSelectorItem[]).map((item) => item.key),
			['m']
		);
	});
});

describe('undoNodeSelectorMove', () => {
	function pageForm(originalValues: Record<string, NodeSelectorItem[]>) {
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId, contentType: pageType } as never,
			originalValues
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(pageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}
		return { store, rootForm };
	}

	const keys = (
		store: ReturnType<typeof createStore>,
		rootForm: ReturnType<typeof createFormStackData>,
		fieldId: string
	) => (store.get(rootForm.atoms.valueByFieldId[fieldId]) as NodeSelectorItem[]).map((item) => item.key);

	it('restores the moved item after the destination list is reordered', () => {
		const moving = embeddedHero('h1', 'Hero');
		const other = embeddedHero('h2', 'Other');
		const { store, rootForm } = pageForm({ left_o: [moving], right_o: [other] });
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(applied);
		// The move landed at index 0. Reorder puts it last.
		store.set(rootForm.atoms.valueByFieldId.right_o, [other, moving]);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: { modelId: rootModelId, fieldId: 'right_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 }
		});

		assert.ok(undone);
		assert.deepEqual(keys(store, rootForm, 'left_o'), ['h1']);
		assert.deepEqual(keys(store, rootForm, 'right_o'), ['h2']);
	});

	it('restores edits made to the item after the move', () => {
		const moving = embeddedHero('h1', 'Hero');
		const { store, rootForm } = pageForm({ left_o: [moving], right_o: [] });
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(applied);
		const edited: NodeSelectorItem = {
			...moving,
			value: 'Renamed',
			component: { ...moving.component, 'internal-name': 'Renamed' }
		};
		store.set(rootForm.atoms.valueByFieldId.right_o, [edited]);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: { modelId: rootModelId, fieldId: 'right_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 }
		});

		assert.ok(undone);
		const restored = (store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[])[0];
		assert.equal(restored.value, 'Renamed');
		assert.equal(restored.component?.['internal-name'], 'Renamed');
		assert.deepEqual(keys(store, rootForm, 'right_o'), []);
	});

	// P1 is not an open form. Its children live only in the page values, which is the tree the move reads.
	function moveIntoClosedParent() {
		const moving = embeddedHero('x', 'X');
		const parent = embeddedHero('p1', 'P1');
		const { store, rootForm } = pageForm({ left_o: [parent, moving], right_o: [] });
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 },
			target: { modelId: parent.key, fieldId: 'children_o' },
			targetIndex: 0
		});
		assert.ok(applied);
		return { store, rootForm, moving, applied };
	}

	function renameInParent(
		store: ReturnType<typeof createStore>,
		rootForm: ReturnType<typeof createFormStackData>,
		children: NodeSelectorItem[]
	) {
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[];
		const parent = left[0];
		store.set(rootForm.atoms.valueByFieldId.left_o, [
			{ ...parent, component: { ...parent.component, children_o: children } }
		]);
	}

	it('keeps a rename made in a closed embedded field after another item was inserted before it', () => {
		const { store, rootForm, moving, applied } = moveIntoClosedParent();
		const renamed: NodeSelectorItem = {
			...moving,
			value: 'Renamed',
			component: { ...moving.component, 'internal-name': 'Renamed' }
		};
		renameInParent(store, rootForm, [embeddedHero('y', 'Y'), renamed]);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: { modelId: 'p1', fieldId: 'children_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 }
		});

		assert.ok(undone);
		const restored = (store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[]).find(
			(item) => item.key === 'x'
		);
		assert.equal(restored?.value, 'Renamed');
		assert.equal(restored?.component?.['internal-name'], 'Renamed');
		const parent = (store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[])[0];
		assert.deepEqual(
			(parent.component?.children_o as NodeSelectorItem[]).map((item) => item.key),
			['y']
		);
	});

	it('keeps a rename made in a closed embedded field', () => {
		const { store, rootForm, moving, applied } = moveIntoClosedParent();
		const renamed: NodeSelectorItem = {
			...moving,
			value: 'Renamed',
			component: { ...moving.component, 'internal-name': 'Renamed' }
		};
		renameInParent(store, rootForm, [renamed]);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: { modelId: 'p1', fieldId: 'children_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'left_o', index: 1 }
		});

		assert.ok(undone);
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[];
		const restored = left.find((item) => item.key === 'x');
		assert.equal(restored?.value, 'Renamed');
		assert.equal(restored?.component?.['internal-name'], 'Renamed');
		assert.deepEqual(
			(left[0].component?.children_o as NodeSelectorItem[]).map((item) => item.key),
			[]
		);
	});

	it('puts the second item back and leaves the first item in the destination', () => {
		const first = embeddedHero('h1', 'First');
		const second = embeddedHero('h2', 'Second');
		const { store, rootForm } = pageForm({ left_o: [first, second], right_o: [] });
		const firstMove = applyNodeSelectorMove({
			store,
			rootForm,
			item: first,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(firstMove);
		// Undo is given only the second move. The first item stays in the destination.
		const secondMove = applyNodeSelectorMove({
			store,
			rootForm,
			item: second,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 1
		});
		assert.ok(secondMove);
		assert.deepEqual(keys(store, rootForm, 'left_o'), []);
		assert.deepEqual(keys(store, rootForm, 'right_o'), ['h1', 'h2']);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: {
				modelId: rootModelId,
				fieldId: 'right_o',
				index: secondMove.insertedIndex,
				item: secondMove.item
			},
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 }
		});

		assert.ok(undone);
		assert.deepEqual(keys(store, rootForm, 'left_o'), ['h2']);
		assert.deepEqual(keys(store, rootForm, 'right_o'), ['h1']);
	});

	it('puts back the moved row, not an earlier row with the same key, when the destination allows duplicates', () => {
		const earlier = { ...embeddedHero('h1', 'Earlier copy') };
		const moving = embeddedHero('h1', 'Moved copy');
		const { store, rootForm } = pageForm({ left_o: [moving], right_o: [earlier] });
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 1
		});
		assert.ok(applied);
		assert.equal(applied.insertedIndex, 1);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: { modelId: rootModelId, fieldId: 'right_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 }
		});

		assert.ok(undone);
		const left = store.get(rootForm.atoms.valueByFieldId.left_o) as NodeSelectorItem[];
		const right = store.get(rootForm.atoms.valueByFieldId.right_o) as NodeSelectorItem[];
		assert.deepEqual(
			left.map((item) => item.value),
			['Moved copy']
		);
		assert.deepEqual(
			right.map((item) => item.value),
			['Earlier copy']
		);
	});

	it('falls back to the key when another row now sits at the recorded index', () => {
		const moving = embeddedHero('h1', 'Moved copy');
		const { store, rootForm } = pageForm({ left_o: [moving], right_o: [] });
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			rootModelId,
			rootContentType: pageType,
			contentTypesById,
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'right_o' },
			targetIndex: 0
		});
		assert.ok(applied);
		// A row with another key is inserted before it, so the recorded index now holds a different row.
		const other = embeddedHero('h9', 'Other');
		store.set(rootForm.atoms.valueByFieldId.right_o, [other, applied.item]);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById,
			applied: { modelId: rootModelId, fieldId: 'right_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'left_o', index: 0 }
		});

		assert.ok(undone);
		assert.deepEqual(keys(store, rootForm, 'left_o'), ['h1']);
		assert.deepEqual(keys(store, rootForm, 'right_o'), ['h9']);
	});
});

describe('disableFlattening on a moved item', () => {
	function withFlattening(field: ContentTypeField, disabled: boolean): ContentTypeField {
		return {
			...field,
			properties: {
				...field.properties,
				disableFlattening: { id: 'disableFlattening', type: 'boolean', value: disabled }
			}
		};
	}

	const flatType = '/component/flat';
	const flatPageType = type('/page/flat', [
		withFlattening(nsField('keep_o', 'Keep Flattening', [flatType]), false),
		withFlattening(nsField('skip_o', 'Skip Flattening', [flatType]), true),
		nsField('default_o', 'Default', [flatType])
	]);
	const flatContentType = type(flatType, [withFlattening(nsField('children_o', 'Children', [flatType]), true)]);
	const flatTypesById = { [flatPageType.id]: flatPageType, [flatType]: flatContentType };

	function move(
		rootValues: Record<string, NodeSelectorItem[]>,
		item: NodeSelectorItem,
		sourceFieldId: string,
		targetFieldId: string,
		targetModelId = rootModelId
	) {
		return applyNodeSelectorMoveToValues({
			rootValues,
			rootModelId,
			rootContentType: flatPageType,
			contentTypesById: flatTypesById,
			item,
			source: { modelId: rootModelId, fieldId: sourceFieldId, index: 0 },
			target: { modelId: targetModelId, fieldId: targetFieldId },
			targetIndex: 0
		});
	}

	it('applies the destination field value when the source field disables flattening', () => {
		const moving = { ...sharedHero('/site/components/a.xml', 'A'), disableFlattening: true };
		const result = move({ skip_o: [moving], keep_o: [] }, moving, 'skip_o', 'keep_o');
		assert.ok(result);
		assert.deepEqual(result.rootValues.keep_o, [
			{ key: '/site/components/a.xml', value: 'A', include: '/site/components/a.xml', disableFlattening: false }
		]);
		assert.equal(result.item.disableFlattening, false);
		assert.equal(moving.disableFlattening, true);
	});

	it('applies the destination field value when the source field keeps flattening', () => {
		const moving = { ...sharedHero('/site/components/a.xml', 'A'), disableFlattening: false };
		const result = move({ keep_o: [moving], skip_o: [] }, moving, 'keep_o', 'skip_o');
		assert.ok(result);
		assert.deepEqual(result.rootValues.skip_o, [
			{ key: '/site/components/a.xml', value: 'A', include: '/site/components/a.xml', disableFlattening: true }
		]);
		assert.equal(result.item.disableFlattening, true);
	});

	it('defaults to false when the destination field does not set it', () => {
		const moving = { ...sharedHero('/site/components/a.xml', 'A'), disableFlattening: true };
		const result = move({ skip_o: [moving], default_o: [] }, moving, 'skip_o', 'default_o');
		assert.ok(result);
		assert.equal((result.rootValues.default_o as NodeSelectorItem[])[0].disableFlattening, false);
	});

	it('uses the field of the embedded owner when the destination is a nested field', () => {
		const moving = { ...sharedHero('/site/components/a.xml', 'A'), disableFlattening: false };
		const owner: NodeSelectorItem = {
			key: 'owner',
			value: 'Owner',
			component: { 'content-type': flatType, objectId: 'owner', 'internal-name': 'Owner', children_o: [] }
		};
		const result = move({ keep_o: [moving], skip_o: [owner] }, moving, 'keep_o', 'children_o', 'owner');
		assert.ok(result);
		const nested = ((result.rootValues.skip_o as NodeSelectorItem[])[0].component?.children_o ??
			[]) as unknown as NodeSelectorItem[];
		assert.equal(nested.length, 1);
		assert.equal(nested[0].key, '/site/components/a.xml');
		assert.equal(nested[0].include, '/site/components/a.xml');
		assert.equal(nested[0].disableFlattening, true);
	});

	it('applies the original field value again when the move is undone', () => {
		const moving = { ...sharedHero('/site/components/a.xml', 'A'), disableFlattening: false };
		const store = createStore();
		const rootForm = createFormStackData({
			itemMeta: { path: '/site/website/index.xml', id: rootModelId, contentType: flatPageType } as never,
			originalValues: { keep_o: [moving], skip_o: [], default_o: [] }
		});
		rootForm.atoms = { valueByFieldId: {}, validationByFieldId: {} } as never;
		for (const field of Object.values(flatPageType.fields)) {
			const [valueAtom, validationAtom] = createFieldAtoms(field, rootForm.originalValues[field.id], {
				current: rootForm
			});
			rootForm.atoms.valueByFieldId[field.id] = valueAtom;
			rootForm.atoms.validationByFieldId[field.id] = validationAtom;
		}
		const applied = applyNodeSelectorMove({
			store,
			rootForm,
			item: moving,
			rootModelId,
			rootContentType: flatPageType,
			contentTypesById: flatTypesById,
			source: { modelId: rootModelId, fieldId: 'keep_o', index: 0 },
			target: { modelId: rootModelId, fieldId: 'skip_o' },
			targetIndex: 0
		});
		assert.ok(applied);
		assert.equal((store.get(rootForm.atoms.valueByFieldId.skip_o) as NodeSelectorItem[])[0].disableFlattening, true);

		const undone = undoNodeSelectorMove({
			store,
			documentStack: [rootForm],
			contentTypesById: flatTypesById,
			applied: { modelId: rootModelId, fieldId: 'skip_o', index: applied.insertedIndex, item: applied.item },
			source: { modelId: rootModelId, fieldId: 'keep_o', index: 0 }
		});

		assert.ok(undone);
		assert.deepEqual(store.get(rootForm.atoms.valueByFieldId.skip_o), []);
		assert.deepEqual(store.get(rootForm.atoms.valueByFieldId.keep_o), [moving]);
	});
});
