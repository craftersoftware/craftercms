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

import ContentType, { type ContentTypeField } from '../../../models/ContentType';
import LookupTable from '../../../models/LookupTable';
import { asArray } from '../../../utils/array';
import type { NodeSelectorItem } from '../controls/NodeSelector';
import type { JotaiStore } from '../types';
import { embeddedItemContentTypeId, type NodeSelectorMoveSource } from './nodeSelectorMoveTargets';
import { extractAtomValues } from './formUtils';
import { getPropertyValue } from './fieldPropertyUtils';
import type { StableFormContextProps } from './formsEngineContext';
import { Primitive } from '../../../models';

export interface ApplyNodeSelectorMoveToValuesArgs {
	rootValues: LookupTable<unknown>;
	rootModelId: string;
	rootContentType: ContentType;
	contentTypesById: LookupTable<ContentType>;
	/** The item being moved (caller already has it). */
	item: NodeSelectorItem;
	source: NodeSelectorMoveSource;
	target: {
		modelId: string;
		fieldId: string;
	};
	/** Splice index into the destination array (`InsertPositionPicker` value). */
	targetIndex: number;
}

export interface ApplyNodeSelectorMoveToValuesResult {
	rootValues: LookupTable<unknown>;
	/** Root-level field ids whose atoms must be written. */
	changedRootFieldIds: string[];
	item: NodeSelectorItem;
	/** Index of the item in the destination field after the move. */
	insertedIndex: number;
	/** Post-move source and target field arrays (for syncing open stacked form atoms). */
	sourceItems: NodeSelectorItem[];
	targetItems: NodeSelectorItem[];
}

export interface ApplyNodeSelectorMoveArgs extends Omit<ApplyNodeSelectorMoveToValuesArgs, 'rootValues'> {
	store: JotaiStore;
	/** Root form (usually `formsStackData[0]`). */
	rootForm: StableFormContextProps;
	/** Used to sync open stacked forms when source/target fields live on them. */
	formsStackData?: StableFormContextProps[];
}

/** Receives the field's current items and the field definition that holds them (when it can be resolved). */
type FieldUpdater = (items: NodeSelectorItem[], field: ContentTypeField | undefined) => NodeSelectorItem[];

interface UpdateModelFieldResult {
	values: LookupTable<unknown>;
	/** Root NS field that owns this change in the values map. */
	rootFieldId: string;
}

function nodeSelectorItems(value: unknown): NodeSelectorItem[] {
	return asArray(value as NodeSelectorItem | NodeSelectorItem[]);
}

/**
 * Immutably runs `updater` on `fieldId` of the model identified by `modelId`.
 * Returns null when that model is not present under this values object.
 */
function updateModelFieldInValues(
	values: LookupTable<unknown>,
	contentType: ContentType,
	contentTypesById: LookupTable<ContentType>,
	modelId: string,
	fieldId: string,
	updater: FieldUpdater,
	/** Root NS field that owns this path; set on the first hop, then threaded through recursion. */
	rootFieldId?: string
): UpdateModelFieldResult | null {
	if (!contentType?.fields) return null;

	for (const field of Object.values(contentType.fields)) {
		// A repeat is not entered, matching the destination list. A field inside one cannot be updated.
		if (field.type !== 'node-selector') continue;
		const items = nodeSelectorItems(values[field.id]);
		const pathRootFieldId = rootFieldId ?? field.id;

		for (let index = 0; index < items.length; index++) {
			const entry = items[index];
			if (!entry?.component) continue;

			if (entry.key === modelId) {
				const entryTypeId = embeddedItemContentTypeId(entry);
				const entryContentType = entryTypeId ? contentTypesById[entryTypeId] : undefined;
				const nextItems = items.slice();
				nextItems[index] = {
					...entry,
					component: {
						...entry.component,
						[fieldId]: updater(
							nodeSelectorItems(entry.component[fieldId]),
							entryContentType?.fields?.[fieldId]
						) as unknown as Record<string, Primitive>
					}
				};
				return {
					values: { ...values, [field.id]: nextItems },
					rootFieldId: pathRootFieldId
				};
			}

			const childTypeId = embeddedItemContentTypeId(entry);
			const childType = childTypeId ? contentTypesById[childTypeId] : undefined;
			if (!childType) continue;

			const nested = updateModelFieldInValues(
				entry.component as LookupTable<unknown>,
				childType,
				contentTypesById,
				modelId,
				fieldId,
				updater,
				pathRootFieldId
			);
			if (!nested) continue;

			const nextItems = items.slice();
			nextItems[index] = { ...entry, component: nested.values as unknown as Record<string, Primitive> };
			return {
				values: { ...values, [field.id]: nextItems },
				rootFieldId: nested.rootFieldId
			};
		}
	}

	return null;
}

/** Applies `updater` to a node-selector on `modelId`, starting from the root form. */
function updateModelFieldFromRoot(
	rootValues: LookupTable<unknown>,
	rootModelId: string,
	rootContentType: ContentType,
	contentTypesById: LookupTable<ContentType>,
	modelId: string,
	fieldId: string,
	updater: FieldUpdater
): UpdateModelFieldResult | null {
	if (modelId === rootModelId) {
		if (rootContentType.fields?.[fieldId]?.type !== 'node-selector') return null;
		return {
			values: {
				...rootValues,
				[fieldId]: updater(nodeSelectorItems(rootValues[fieldId]), rootContentType.fields[fieldId])
			},
			rootFieldId: fieldId
		};
	}

	// Recursive embed walk: look for `modelId` in the values map, then descend into embedded items.
	return updateModelFieldInValues(rootValues, rootContentType, contentTypesById, modelId, fieldId, updater);
}

/** Current items of `fieldId` on `modelId` within `values`, or null when that model/field is not present. */
function readFieldItems(
	values: LookupTable<unknown>,
	args: Pick<ApplyNodeSelectorMoveToValuesArgs, 'rootModelId' | 'rootContentType' | 'contentTypesById'>,
	modelId: string,
	fieldId: string
): NodeSelectorItem[] | null {
	let items: NodeSelectorItem[] | null = null;
	updateModelFieldFromRoot(
		values,
		args.rootModelId,
		args.rootContentType,
		args.contentTypesById,
		modelId,
		fieldId,
		(current) => {
			items = current;
			return current;
		}
	);
	return items;
}

/**
 * Pure values move: splices `item` out of `source` and into `target` at `targetIndex`.
 * Source and target must be different fields (Move to field never retargets the origin).
 * Returns null when the source index is out of range or a model/field cannot be resolved.
 */
export function applyNodeSelectorMoveToValues(
	args: ApplyNodeSelectorMoveToValuesArgs
): ApplyNodeSelectorMoveToValuesResult | null {
	const { rootValues, rootModelId, rootContentType, contentTypesById, item, source, target, targetIndex } = args;

	let sourceItems: NodeSelectorItem[] | null = null;
	const removed = updateModelFieldFromRoot(
		rootValues,
		rootModelId,
		rootContentType,
		contentTypesById,
		source.modelId,
		source.fieldId,
		(items) => {
			if (items[source.index]?.key !== item.key) return items;
			const next = items.slice();
			next.splice(source.index, 1);
			sourceItems = next;
			return next;
		}
	);
	if (!removed || !sourceItems) return null;

	let insertedIndex = Math.max(0, targetIndex);
	let targetItems: NodeSelectorItem[] | null = null;
	// The item as placed: it takes the receiving field's `disableFlattening` property, as an item added or edited there
	// does.
	let placedItem: NodeSelectorItem = item;
	const inserted = updateModelFieldFromRoot(
		removed.values,
		rootModelId,
		rootContentType,
		contentTypesById,
		target.modelId,
		target.fieldId,
		(items, targetField) => {
			const next = items.slice();
			insertedIndex = Math.min(insertedIndex, next.length);
			placedItem = {
				...item,
				disableFlattening: getPropertyValue(targetField?.properties, 'disableFlattening', false) as boolean
			};
			next.splice(insertedIndex, 0, placedItem);
			targetItems = next;
			return next;
		}
	);
	if (!inserted || !targetItems) return null;

	// The insert is the last write, so `targetItems` is already the final array for the target field.
	// The source list can be stale: when the source field contains the target (e.g. P.children holds Q,
	// and the item moves into Q.children), the insert rebuilds the source's parent chain, so re-read it.
	const sourceAfter = readFieldItems(inserted.values, args, source.modelId, source.fieldId);
	if (!sourceAfter) return null;

	return {
		rootValues: inserted.values,
		changedRootFieldIds: [...new Set([removed.rootFieldId, inserted.rootFieldId])],
		item: placedItem,
		insertedIndex,
		sourceItems: sourceAfter,
		targetItems
	};
}

/**
 * Root values for the document that `documentStack` starts at, with the node-selector lists of its open stacked
 * forms patched in. An open form can hold unsaved items that the root's copy of the embedded item lacks, so the live
 * lists are what the user sees. The stack runs shallow to deep, so a deeper form's live list is written after the
 * stale copy its parent form holds.
 */
export function readValuesWithOpenForms(
	store: JotaiStore,
	documentStack: StableFormContextProps[],
	rootContentType: ContentType,
	contentTypesById: LookupTable<ContentType>
): LookupTable<unknown> {
	const [rootForm, ...stacked] = documentStack;
	const rootModelId = String(rootForm.itemMeta.id);
	let values = extractAtomValues(store, rootForm.atoms.valueByFieldId);
	for (const form of stacked) {
		const modelId = String(form.itemMeta?.id ?? form.props?.update?.modelId);
		const fields = form.itemMeta?.contentType?.fields ?? {};
		for (const [fieldId, atom] of Object.entries(form.atoms?.valueByFieldId ?? {})) {
			// Only node-selector fields: updateModelFieldInValues writes any fieldId it is given.
			if (fields[fieldId]?.type !== 'node-selector') continue;
			const patched = updateModelFieldFromRoot(
				values,
				rootModelId,
				rootContentType,
				contentTypesById,
				modelId,
				fieldId,
				() => nodeSelectorItems(store.get(atom))
			);
			if (patched) values = patched.values;
		}
	}
	return values;
}

/** Value atom for `fieldId` on an open stacked form whose model is `modelId`, if any. */
function stackedFormFieldAtom(formsStackData: StableFormContextProps[], modelId: string, fieldId: string) {
	for (const entry of formsStackData) {
		const entryModelId = entry.itemMeta?.id ?? entry.props?.update?.modelId;
		if (entryModelId == null || String(entryModelId) !== modelId) continue;
		return entry.atoms?.valueByFieldId?.[fieldId];
	}
}

/**
 * Applies a move to the root form atoms. Does not call `content.moveItem`; persistence waits for
 * the normal form save.
 *
 * When a stacked embed form is open, its field atoms can have unsaved items the root embed copy
 * lacks. Those live lists are merged into the values tree before the splice, then written back
 * after. Root-only stacks (`formsStackData.length === 1`) skip that path.
 */
export function applyNodeSelectorMove(args: ApplyNodeSelectorMoveArgs): ApplyNodeSelectorMoveToValuesResult | null {
	const { store, rootForm, formsStackData, ...valueArgs } = args;
	const valueAtoms = rootForm.atoms?.valueByFieldId;
	if (!valueAtoms) return null;

	const stack = formsStackData && formsStackData.length > 1 ? formsStackData : null;
	// Live NS lists from open stacked forms are merged in before splicing.
	const rootValues = stack
		? readValuesWithOpenForms(store, stack, valueArgs.rootContentType, valueArgs.contentTypesById)
		: extractAtomValues(store, valueAtoms);

	const applied = applyNodeSelectorMoveToValues({ ...valueArgs, rootValues });
	if (!applied) return null;

	// The splice used the lists on screen, which can include items added or reordered in the open form
	// and not yet saved. Those lists are written to the parent so the moved item keeps the position the author
	// picked in that order. Cancelling the embedded form still discards its other edits. These lists remain, and
	// Undo reverses the move against them.
	for (const fieldId of applied.changedRootFieldIds) {
		const atom = valueAtoms[fieldId];
		if (atom) store.set(atom, applied.rootValues[fieldId]);
	}

	// Write post-move lists back onto open stacked forms (skip root — already committed above).
	if (stack) {
		for (const [side, items] of [
			[valueArgs.source, applied.sourceItems],
			[valueArgs.target, applied.targetItems]
		] as const) {
			if (side.modelId === valueArgs.rootModelId) continue;
			const atom = stackedFormFieldAtom(stack, side.modelId, side.fieldId);
			if (atom) store.set(atom, items);
		}

		// An open form between the root and the source holds a copy of the source's embed in one of its own lists. That
		// copy still has the moved row. Once the deeper form closes, `readValuesWithOpenForms` reads it and the next move
		// writes the row back under the source. Every open form's lists are brought in line with the post-move values.
		for (const form of stack.slice(1)) {
			const formModelId = String(form.itemMeta?.id ?? form.props?.update?.modelId);
			const fields = form.itemMeta?.contentType?.fields ?? {};
			for (const [fieldId, atom] of Object.entries(form.atoms?.valueByFieldId ?? {})) {
				if (fields[fieldId]?.type !== 'node-selector') continue;
				const items = readFieldItems(applied.rootValues, valueArgs, formModelId, fieldId);
				if (!items) continue;
				const current = nodeSelectorItems(store.get(atom));
				if (current.length === items.length && current.every((entry, index) => entry === items[index])) continue;
				store.set(atom, items);
			}
		}
	}

	return applied;
}

export interface UndoNodeSelectorMoveArgs {
	store: JotaiStore;
	/** Stack from the document root to the top, the same one the move was applied with. */
	documentStack: StableFormContextProps[];
	contentTypesById: LookupTable<ContentType>;
	/** Where the move placed the item, and the item as it was then. */
	applied: NodeSelectorMoveSource & { item: NodeSelectorItem };
	/** The field and index the item came from. */
	source: NodeSelectorMoveSource;
}

/**
 * Reverses a move. Reads the item by key from the same tree the move uses, so an edit or reorder made afterwards is
 * kept, including inside an embedded item that is no longer open. Returns null when the document root is missing or
 * the item can no longer be found.
 */
export function undoNodeSelectorMove(args: UndoNodeSelectorMoveArgs): ApplyNodeSelectorMoveToValuesResult | null {
	const { store, documentStack, contentTypesById, applied, source } = args;
	const rootForm = documentStack[0];
	const rootModelId = rootForm?.itemMeta?.id;
	const rootContentType = rootForm?.itemMeta?.contentType;
	if (!rootForm || !rootModelId || !rootContentType) return null;

	// Find the item where it is now, by key: in an open form's live list, else in the root values.
	const values = readValuesWithOpenForms(store, documentStack, rootContentType, contentTypesById);
	let items: NodeSelectorItem[] = [];
	updateModelFieldFromRoot(
		values,
		String(rootModelId),
		rootContentType,
		contentTypesById,
		applied.modelId,
		applied.fieldId,
		(current) => (items = current)
	);
	// A destination that allows duplicates can hold another row with the same key. The recorded index picks the moved
	// one while it is still where the move put it. The key search covers a row that has since been reordered.
	const placedIndex =
		items[applied.index]?.key === applied.item.key
			? applied.index
			: items.findIndex((item) => item?.key === applied.item.key);
	if (placedIndex === -1) return null;
	const currentItem = items[placedIndex];

	return applyNodeSelectorMove({
		store,
		rootForm,
		item: currentItem,
		formsStackData: documentStack,
		rootModelId,
		rootContentType,
		contentTypesById,
		source: { modelId: applied.modelId, fieldId: applied.fieldId, index: placedIndex },
		target: { modelId: source.modelId, fieldId: source.fieldId },
		targetIndex: source.index
	});
}
