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
import { messageSource } from '../../../../test/messageSource.mjs';
import type { ContentTypeField } from '../../../models/ContentType';
import type { FieldValidityMessage } from './validators.ts';

const { checkboxGroupValidator, isFieldRequired, nodeSelectorValidator, repeatGroupValidator, validateFieldValue } =
	await import('./validators.ts');
const {
	createFileNameAtom,
	createFormsEngineAtoms,
	createFormStackData,
	fileNameFromItemPath,
	rootPagePath,
	setFieldAtoms
} = await import('./formUtils.tsx');
const { createStore, atom } = await import('jotai');

/**
 * Forms Engine validation of item counts, the file name, and the required marker.
 * Repeat, node selector and checkbox group share one occurrence message. A positive minCount is the marker,
 * and it does not also produce "This field is required."
 * The Type Builder editor check runs from the itemCount validation, not from the string or int control type.
 * A validations key is used only when it is an own key of the validator map, so constructor is not a validator.
 * File name: the file-name validator owns required and validates the value it is given, which starts from the
 * file-name atom. A blank name is invalid except on /site/website/index.xml, where blank is allowed unless the
 * stored required constraint says otherwise. The asterisk is that stored constraint. A form with no path is not the root.
 */

const meta = {
	siteId: 'editorial',
	itemMeta: { path: '/site/website/index.xml' }
};

/** The context a built-in validator receives. */
function ctxFor(field: ContentTypeField, metaData: typeof meta = meta) {
	return {
		field,
		signal: new AbortController().signal,
		siteId: metaData.siteId,
		getValue: () => undefined,
		meta: metaData
	};
}

function repeatField(validations: ContentTypeField['validations']): ContentTypeField {
	return {
		id: 'articles_o',
		name: 'Articles',
		type: 'repeat',
		validations
	};
}

function validation(id: string, value: number | boolean) {
	return { id, value, level: 'required' as const };
}

function messageOf(message: FieldValidityMessage): { text?: string; values?: unknown } {
	if (Array.isArray(message)) {
		const [descriptor, values] = message;
		return { text: typeof descriptor === 'string' ? descriptor : messageSource(descriptor.defaultMessage), values };
	}
	if (typeof message === 'string') return { text: message };
	return { text: messageSource(message.defaultMessage) };
}

describe('repeatGroupValidator', () => {
	// Given minCount 2 and maxCount 3, one item fails the minimum, four fail the maximum, and 2 or 3 are valid.
	it('reports the minimum and the maximum, and accepts a count on either bound', async () => {
		const field = repeatField({
			minCount: validation('minCount', 2),
			maxCount: validation('maxCount', 3)
		});

		const below = await repeatGroupValidator([{}], ctxFor(field));
		assert.equal(below.valid, false);
		assert.deepEqual(below.messages.map(messageOf), [
			{ text: 'At least {minCount, plural, one {# item is} other {# items are}} required.', values: { minCount: 2 } }
		]);

		const above = await repeatGroupValidator([{}, {}, {}, {}], ctxFor(field));
		assert.equal(above.valid, false);
		assert.deepEqual(above.messages.map(messageOf), [
			{ text: 'No more than {maxCount, plural, one {# item is} other {# items are}} allowed.', values: { maxCount: 3 } }
		]);

		const onBound = await repeatGroupValidator([{}, {}], ctxFor(field));
		assert.equal(onBound.valid, true);
		assert.deepEqual(onBound.messages, []);
		assert.equal((await repeatGroupValidator([{}, {}, {}], ctxFor(field))).valid, true);
	});

	// Given only a required constraint and no minCount, an empty repeat is valid. Required is not a minimum.
	it('does not treat a required constraint as a minimum', async () => {
		const field = repeatField({ required: validation('required', true) });
		const result = await repeatGroupValidator([], ctxFor(field));
		assert.equal(result.valid, true);
		assert.deepEqual(result.messages, []);
	});

	// Given minCount 1 and an empty value, the only message is the occurrence message, not "This field is required."
	it('does not add the generic required message on top of the occurrence message', async () => {
		const field = repeatField({
			minCount: validation('minCount', 1)
		});
		const result = await validateFieldValue(field, [], meta);
		assert.equal(result.isValid, false);
		assert.deepEqual(result.messages.map(messageOf), [
			{ text: 'At least {minCount, plural, one {# item is} other {# items are}} required.', values: { minCount: 1 } }
		]);
		assert.equal(
			result.messages.some((message) => messageOf(message).text === 'This field is required.'),
			false
		);
	});

	// An invalid sub-field turns the repeat invalid, adds an aggregate message, and lists the item by key.
	it('reports invalid items with an aggregate message and per-item detail', async () => {
		const field = {
			...repeatField({}),
			fields: {
				title_s: {
					id: 'title_s',
					name: 'Title',
					type: 'input',
					validations: { required: validation('required', true) }
				}
			}
		} as ContentTypeField;
		const items = [{ title_s: 'ok' }, { title_s: '' }];
		const result = await repeatGroupValidator(items, {
			...ctxFor(field),
			meta: {
				...meta,
				getListItemKey: (_item, index) => (index === 0 ? 'row-a' : 'row-b')
			}
		});
		assert.equal(result.valid, false);
		assert.deepEqual(result.messages.map(messageOf), [{ text: 'One or more items are invalid.' }]);
		assert.deepEqual(
			result.invalidItems?.map((item) => ({
				key: item.key,
				fields: item.fields.map((entry) => ({
					fieldId: entry.fieldId,
					fieldName: entry.fieldName,
					messages: entry.messages.map(messageOf)
				}))
			})),
			[
				{
					key: 'row-b',
					fields: [{ fieldId: 'title_s', fieldName: 'Title', messages: [{ text: 'This field is required.' }] }]
				}
			]
		);
	});

	it('reports an outer repeat item as invalid when a nested repeat inside it has an invalid item', async () => {
		const field = {
			...repeatField({}),
			fields: {
				inner_o: {
					id: 'inner_o',
					name: 'Inner Items',
					type: 'repeat',
					validations: {},
					fields: {
						label_s: {
							id: 'label_s',
							name: 'Label',
							type: 'input',
							validations: { required: validation('required', true) }
						}
					}
				}
			}
		} as ContentTypeField;
		const items = [{ inner_o: [{ label_s: 'ok' }] }, { inner_o: [{ label_s: 'ok' }, { label_s: '' }] }];
		const result = await repeatGroupValidator(items, {
			...ctxFor(field),
			meta: {
				...meta,
				getListItemKey: (_item, index) => (index === 0 ? 'outer-a' : 'outer-b')
			}
		});
		assert.equal(result.valid, false);
		assert.deepEqual(result.messages.map(messageOf), [{ text: 'One or more items are invalid.' }]);
		assert.deepEqual(
			result.invalidItems?.map((item) => ({
				key: item.key,
				fields: item.fields.map((entry) => ({
					fieldId: entry.fieldId,
					fieldName: entry.fieldName,
					messages: entry.messages.map(messageOf)
				}))
			})),
			[
				{
					key: 'outer-b',
					fields: [
						{
							fieldId: 'inner_o',
							fieldName: 'Inner Items',
							messages: [{ text: 'One or more items are invalid.' }]
						}
					]
				}
			]
		);
	});

	// The outer resolver keys the outer rows only. A nested repeat's rows must not reach it, or they would be keyed with the outer resolver.
	it('does not pass nested repeat rows to the outer getListItemKey resolver', async () => {
		const field = {
			...repeatField({}),
			fields: {
				inner_o: {
					id: 'inner_o',
					name: 'Inner Items',
					type: 'repeat',
					validations: {},
					fields: {
						label_s: {
							id: 'label_s',
							name: 'Label',
							type: 'input',
							validations: { required: validation('required', true) }
						}
					}
				}
			}
		} as ContentTypeField;
		const items = [{ inner_o: [{ label_s: 'ok' }] }, { inner_o: [{ label_s: '' }] }];
		const keyedItems: unknown[] = [];
		await repeatGroupValidator(items, {
			...ctxFor(field),
			meta: {
				...meta,
				getListItemKey: (item, index) => {
					keyedItems.push(item);
					return `outer-${index}`;
				}
			}
		});
		assert.deepEqual(keyedItems, items);
	});
});

// Node selector counts use the same minCount/maxCount messages. 0 is unlimited, the same as a repeat.
describe('nodeSelectorValidator', () => {
	function selector(validations: ContentTypeField['validations']): ContentTypeField {
		return { id: 'articles_o', name: 'Articles', type: 'node-selector', validations };
	}

	// Given articles_o with minCount 2 and maxCount 0, one item fails the minimum and 0 is not a cap. An empty required selector with minCount 1 reports only the occurrence message.
	it('reads minCount and maxCount, and treats 0 as unlimited', async () => {
		const below = await validateFieldValue(
			selector({ minCount: validation('minCount', 2), maxCount: validation('maxCount', 0) }),
			[{}],
			meta
		);
		assert.equal(below.isValid, false);
		assert.equal(
			messageOf(below.messages[0]).text,
			'At least {minCount, plural, one {# item is} other {# items are}} required.'
		);
		assert.deepEqual(messageOf(below.messages[0]).values, { minCount: 2 });
		assert.equal(
			below.messages.some((message) => messageOf(message).text === 'This field is required.'),
			false
		);

		const atMax = await nodeSelectorValidator([{}], ctxFor(selector({ maxCount: validation('maxCount', 1) })));
		assert.equal(atMax.valid, true);

		const unlimited = await nodeSelectorValidator(
			[{}, {}, {}],
			ctxFor(selector({ minCount: validation('minCount', 0), maxCount: validation('maxCount', 0) }))
		);
		assert.equal(unlimited.valid, true);

		const empty = await validateFieldValue(
			selector({
				required: validation('required', true),
				minCount: validation('minCount', 1)
			}),
			[],
			meta
		);
		assert.deepEqual(empty.messages.map(messageOf), [
			{ text: 'At least {minCount, plural, one {# item is} other {# items are}} required.', values: { minCount: 1 } }
		]);
	});

	it('reports only the invalid embedded items by objectId when several embedded items are present', async () => {
		const cardType = {
			id: '/component/card',
			name: 'Card',
			type: 'component',
			fields: {
				title_s: {
					id: 'title_s',
					name: 'Title',
					type: 'input',
					validations: { required: validation('required', true) }
				},
				summary_s: {
					id: 'summary_s',
					name: 'Summary',
					type: 'input',
					validations: { required: validation('required', true) }
				}
			}
		};
		const result = await validateFieldValue(
			selector({}),
			[
				{ key: '/site/components/linked.xml', value: 'Linked' },
				{ component: { 'content-type': '/component/card', objectId: 'emb-1', title_s: 'Valid', summary_s: 'Ok' } },
				{ component: { 'content-type': '/component/card', objectId: 'emb-2', title_s: '', summary_s: 'Ok' } },
				{ component: { 'content-type': '/component/card', objectId: 'emb-3', title_s: 'Has title', summary_s: '' } }
			],
			{ ...meta, contentTypesById: { '/component/card': cardType as never } }
		);
		assert.equal(result.isValid, false);
		assert.deepEqual(result.messages.map(messageOf), [{ text: 'One or more embedded content items are invalid.' }]);
		assert.deepEqual(
			result.invalidItems?.map((item) => ({
				key: item.key,
				fields: item.fields.map((entry) => ({
					fieldId: entry.fieldId,
					fieldName: entry.fieldName,
					messages: entry.messages.map(messageOf)
				}))
			})),
			[
				{
					key: 'emb-2',
					fields: [{ fieldId: 'title_s', fieldName: 'Title', messages: [{ text: 'This field is required.' }] }]
				},
				{
					key: 'emb-3',
					fields: [{ fieldId: 'summary_s', fieldName: 'Summary', messages: [{ text: 'This field is required.' }] }]
				}
			]
		);
	});

	it('reports an embedded item as invalid when a nested repeat inside it has an invalid item', async () => {
		const sectionType = {
			id: '/component/section',
			name: 'Section',
			type: 'component',
			fields: {
				rows_o: {
					id: 'rows_o',
					name: 'Rows',
					type: 'repeat',
					validations: {},
					fields: {
						heading_s: {
							id: 'heading_s',
							name: 'Heading',
							type: 'input',
							validations: { required: validation('required', true) }
						}
					}
				}
			}
		};
		const result = await validateFieldValue(
			selector({}),
			[
				{ component: { 'content-type': '/component/section', objectId: 'sec-1', rows_o: [{ heading_s: 'Ok' }] } },
				{ component: { 'content-type': '/component/section', objectId: 'sec-2', rows_o: [{ heading_s: '' }] } }
			],
			{ ...meta, contentTypesById: { '/component/section': sectionType as never } }
		);
		assert.equal(result.isValid, false);
		assert.deepEqual(result.messages.map(messageOf), [{ text: 'One or more embedded content items are invalid.' }]);
		assert.deepEqual(
			result.invalidItems?.map((item) => ({
				key: item.key,
				fields: item.fields.map((entry) => ({
					fieldId: entry.fieldId,
					fieldName: entry.fieldName,
					messages: entry.messages.map(messageOf)
				}))
			})),
			[
				{
					key: 'sec-2',
					fields: [
						{
							fieldId: 'rows_o',
							fieldName: 'Rows',
							messages: [{ text: 'One or more items are invalid.' }]
						}
					]
				}
			]
		);
	});

	it('does not pass rows nested in an embedded item to the outer getListItemKey resolver', async () => {
		const sectionType = {
			id: '/component/section',
			name: 'Section',
			type: 'component',
			fields: {
				rows_o: {
					id: 'rows_o',
					name: 'Rows',
					type: 'repeat',
					validations: {},
					fields: {
						heading_s: {
							id: 'heading_s',
							name: 'Heading',
							type: 'input',
							validations: { required: validation('required', true) }
						}
					}
				}
			}
		};
		const keyedItems: unknown[] = [];
		await validateFieldValue(
			selector({}),
			[{ component: { 'content-type': '/component/section', objectId: 'sec-1', rows_o: [{ heading_s: '' }] } }],
			{
				...meta,
				contentTypesById: { '/component/section': sectionType as never },
				getListItemKey: (item) => {
					keyedItems.push(item);
					return 'outer';
				}
			}
		);
		assert.deepEqual(keyedItems, []);
	});
});

// Checkbox groups have a minimum only. There is no maximum to exceed.
describe('checkboxGroupValidator', () => {
	function group(minCount?: number): ContentTypeField {
		return {
			id: 'topics_o',
			name: 'Topics',
			type: 'checkbox-group',
			validations: minCount == null ? {} : { minCount: validation('minCount', minCount) }
		};
	}

	// Given topics_o, minCount 2 rejects one selection and an empty selection. minCount 0 or a missing minimum accepts an empty selection.
	it('reads minCount and treats 0 as no minimum', async () => {
		const below = await validateFieldValue(group(2), ['a'], meta);
		assert.equal(below.isValid, false);
		assert.equal(
			messageOf(below.messages[0]).text,
			'At least {minCount, plural, one {# item is} other {# items are}} required.'
		);
		assert.deepEqual(messageOf(below.messages[0]).values, { minCount: 2 });
		assert.equal(
			below.messages.some((message) => messageOf(message).text === 'This field is required.'),
			false
		);

		const atMin = checkboxGroupValidator(['a'], ctxFor(group(1)));
		assert.equal(atMin.valid, true);

		const unlimited = await validateFieldValue(group(0), [], meta);
		assert.equal(unlimited.isValid, true);
		const blank = await validateFieldValue(group(), [], meta);
		assert.equal(blank.isValid, true);

		const empty = await validateFieldValue(group(2), [], meta);
		assert.equal(empty.isValid, false);
		assert.deepEqual(empty.messages.map(messageOf), [
			{ text: 'At least {minCount, plural, one {# item is} other {# items are}} required.', values: { minCount: 2 } }
		]);
	});
});

describe('fileNameValidator', () => {
	// A page under the site, so its file name is the folder "about". The root index has no editable file name.
	const aboutPath = '/site/website/about/index.xml';

	function fileNameField(required = false, maxLength?: number): ContentTypeField {
		const validations: ContentTypeField['validations'] = {};
		if (required) validations.required = validation('required', true);
		if (maxLength != null) validations.maxLength = validation('maxLength', maxLength);
		return {
			id: 'file-name',
			name: 'File Name',
			type: 'file-name',
			validations
		};
	}

	function nameMeta(path: string | undefined) {
		return { ...meta, itemMeta: { path } };
	}

	// Given a required file name on a page under the site and the name "about", the name is valid. The generic required check does not apply: the file-name validator decides.
	it('accepts a required non-root name when the value is set', async () => {
		const stored = fileNameField(true);
		assert.equal(isFieldRequired(stored), true);
		const result = await validateFieldValue(stored, 'about', nameMeta(aboutPath));
		assert.equal(result.isValid, true);
		assert.deepEqual(result.messages, []);
	});

	// Given no stored required constraint, a blank name on a page under the site is still invalid. The asterisk stays off. One required message.
	it('requires a file name on a non-root item even when the field is not marked required', async () => {
		const stored = fileNameField(false);
		assert.equal(isFieldRequired(stored), false);
		const missing = await validateFieldValue(stored, '', nameMeta(aboutPath));
		assert.equal(missing.isValid, false);
		assert.deepEqual(missing.messages.map(messageOf), [{ text: 'This field is required.' }]);
	});

	// Given a required file name on a page under the site and a blank or whitespace-only name, the name is invalid. The result is one required message, not two.
	it('requires a non-root file name when the value is blank', async () => {
		const stored = fileNameField(true);
		const fromRaw = await validateFieldValue(stored, '', nameMeta(aboutPath));
		assert.equal(fromRaw.isValid, false);
		assert.deepEqual(fromRaw.messages.map(messageOf), [{ text: 'This field is required.' }]);
		const fromWhitespace = await validateFieldValue(stored, '  ', nameMeta(aboutPath));
		assert.deepEqual(fromWhitespace.messages.map(messageOf), [{ text: 'This field is required.' }]);
	});

	// Given the home page and a blank name, the name is valid unless the stored required constraint says otherwise. The asterisk follows that constraint. Each case has one outcome.
	it('allows a blank name on the site root index unless it is stored as required', async () => {
		const optional = fileNameField(false);
		assert.equal(isFieldRequired(optional), false);
		const allowed = await validateFieldValue(optional, '', nameMeta(rootPagePath));
		assert.equal(allowed.isValid, true);
		assert.deepEqual(allowed.messages, []);

		const stored = fileNameField(true);
		assert.equal(isFieldRequired(stored), true);
		const required = await validateFieldValue(stored, '  ', nameMeta(rootPagePath));
		assert.equal(required.isValid, false);
		assert.deepEqual(required.messages.map(messageOf), [{ text: 'This field is required.' }]);
	});

	// Given the Type Builder preview, there is no item path. A blank name is invalid, the same as any page that is not the root index.
	it('rejects a blank name when the form has no item path', async () => {
		const stored = fileNameField(false);
		const noPath = await validateFieldValue(stored, '', nameMeta(undefined));
		assert.equal(noPath.isValid, false);
		assert.deepEqual(noPath.messages.map(messageOf), [{ text: 'This field is required.' }]);
	});

	// Given an edit of /site/website/about/index.xml whose xml file-name is empty, the file-name value starts as "about" from the path, not from that xml. A stored required constraint still passes.
	it('seeds the file-name value from the path on edit, so an empty xml file-name against a real path is valid', async () => {
		assert.equal(fileNameFromItemPath(aboutPath), 'about');
		assert.equal(fileNameFromItemPath(rootPagePath), '');
		assert.equal(fileNameFromItemPath(''), '');

		const formContextRef = { current: createFormStackData() };
		const atoms = createFormsEngineAtoms('author', {
			lockResult: atom({ locked: true, lockError: null, affectedPackages: null }),
			readonly: atom(false),
			fileName: createFileNameAtom(aboutPath, formContextRef)
		});
		formContextRef.current.atoms = atoms;
		formContextRef.current.itemMeta = { path: aboutPath } as never;
		const stored = fileNameField(true);
		const contentType = { id: '/page/article', name: 'Article', fields: { 'file-name': stored } } as never;
		setFieldAtoms(formContextRef, contentType, contentType.fields, 'file-name', atoms, '', undefined, false, aboutPath);
		assert.equal(isFieldRequired(stored), true);

		const store = createStore();
		assert.equal(store.get(atoms.fileName), 'about');
		assert.equal(store.get(atoms.valueByFieldId['file-name']), 'about');
		const validity = await store.get(atoms.validationByFieldId['file-name']);
		assert.equal(validity.isValid, true);
		assert.deepEqual(validity.messages, []);
	});

	// Given an edit of /site/website/about/index.xml whose xml file-name says something else, the path wins: the value atom starts from the path-derived name and the validator validates that name.
	it('starts the file-name value from the path, not from a differing xml file-name', async () => {
		const formContextRef = { current: createFormStackData() };
		const atoms = createFormsEngineAtoms('author', {
			lockResult: atom({ locked: true, lockError: null, affectedPackages: null }),
			readonly: atom(false),
			fileName: createFileNameAtom(aboutPath, formContextRef)
		});
		formContextRef.current.atoms = atoms;
		formContextRef.current.itemMeta = { path: aboutPath } as never;
		const stored = fileNameField(true);
		const contentType = { id: '/page/article', name: 'Article', fields: { 'file-name': stored } } as never;
		setFieldAtoms(
			formContextRef,
			contentType,
			contentType.fields,
			'file-name',
			atoms,
			'legacy-name',
			undefined,
			false,
			aboutPath
		);

		const store = createStore();
		assert.equal(store.get(atoms.valueByFieldId['file-name']), 'about');
		assert.equal(store.get(atoms.valueByFieldId['file-name']), store.get(atoms.fileName));
		const validity = await store.get(atoms.validationByFieldId['file-name']);
		assert.equal(validity.isValid, true);
		// The validator checks the value it is given, so the path-derived name is what is validated.
		assert.equal(
			(await validateFieldValue(stored, store.get(atoms.valueByFieldId['file-name']), nameMeta(aboutPath))).isValid,
			true
		);
		const blank = await validateFieldValue(stored, '', nameMeta(aboutPath));
		assert.equal(blank.isValid, false);
	});

	// Given a create form, there is no path yet, so the file-name atom starts blank and the name is invalid.
	it('starts a new item with a blank name, which is invalid', async () => {
		const formContextRef = { current: createFormStackData() };
		const atoms = createFormsEngineAtoms('author', {
			lockResult: atom({ locked: true, lockError: null, affectedPackages: null }),
			readonly: atom(false),
			fileName: createFileNameAtom('', formContextRef)
		});
		formContextRef.current.atoms = atoms;
		formContextRef.current.itemMeta = { path: undefined } as never;
		const stored = fileNameField(false);
		const contentType = { id: '/page/article', name: 'Article', fields: { 'file-name': stored } } as never;
		setFieldAtoms(formContextRef, contentType, contentType.fields, 'file-name', atoms, '');

		const store = createStore();
		assert.equal(store.get(atoms.fileName), '');
		const validity = await store.get(atoms.validationByFieldId['file-name']);
		assert.equal(validity.isValid, false);
		assert.deepEqual(validity.messages.map(messageOf), [{ text: 'This field is required.' }]);
	});

	// Max length is measured on the name after applyContentNameRules. Special characters that strip away do not count.
	it('rejects a name longer than maxLength after content-name normalization', async () => {
		const limited = fileNameField(false, 5);
		const tooLong = await validateFieldValue(limited, 'abcdef', nameMeta(aboutPath));
		assert.equal(tooLong.isValid, false);
		assert.deepEqual(tooLong.messages.map(messageOf), [
			{ text: 'The value is greater than the allowed maximum ({maxLength}).', values: { maxLength: 5 } }
		]);

		// Same path as the atom, so uniqueness is skipped.
		const withinLimit = await validateFieldValue(limited, 'about', nameMeta(aboutPath));
		assert.equal(withinLimit.isValid, true);

		// "ab!!!c" normalizes to "abc" (length 3). Omit siteId so uniqueness is not attempted.
		const afterRules = await validateFieldValue(limited, 'ab!!!c', { ...nameMeta(aboutPath), siteId: undefined });
		assert.equal(afterRules.isValid, true);
	});
});

describe('isFieldRequired', () => {
	// Given a positive minCount on a repeat, node selector or checkbox group, the field is marked required. 0 is not. A stored required constraint still is.
	it('uses a positive minCount as the marker for every item-count control', () => {
		assert.equal(isFieldRequired(repeatField({ minCount: validation('minCount', 1) })), true);
		assert.equal(
			isFieldRequired({
				id: 'articles_o',
				name: 'Articles',
				type: 'node-selector',
				validations: { minCount: validation('minCount', 2) }
			}),
			true
		);
		assert.equal(
			isFieldRequired({
				id: 'topics_o',
				name: 'Topics',
				type: 'checkbox-group',
				validations: { minCount: validation('minCount', 1) }
			}),
			true
		);
		assert.equal(isFieldRequired(repeatField({})), false);
		assert.equal(isFieldRequired(repeatField({ minCount: validation('minCount', 0) })), false);
		assert.equal(isFieldRequired(repeatField({ required: validation('required', true) })), true);
	});
});

// Type Builder fields declare { role, partner } on itemCount. The check runs because that key is present.
describe('item count editor validation', () => {
	function boundField(id: string, type: string, role: 'min' | 'max', partner?: string): ContentTypeField {
		return {
			id,
			name: id,
			type,
			validations: {
				itemCount: {
					id: 'itemCount',
					value: partner ? { role, partner } : { role },
					level: 'required'
				}
			} as ContentTypeField['validations']
		};
	}

	// Given maxOccurs (string, partner minOccurs) and maxSize/minOccurs (int), '*' and blank are unlimited, 0 and junk are rejected, and min greater than max fails. The partner id is the one declared on the validation.
	it('accepts star or blank, rejects 0 and junk, and rejects a minimum above the maximum', async () => {
		const maxOccurs = boundField('maxOccurs', 'string', 'max', 'minOccurs');
		for (const value of ['*', '', '4']) {
			const result = await validateFieldValue(maxOccurs, value, meta);
			assert.equal(result.isValid, true, String(value));
		}
		const zero = await validateFieldValue(maxOccurs, '0', meta);
		assert.equal(zero.isValid, false);
		assert.match(messageOf(zero.messages[0]).text ?? '', /1 or more/);

		const above = await validateFieldValue(maxOccurs, '2', {
			...meta,
			getValue: (fieldId) => {
				assert.equal(fieldId, 'minOccurs');
				return 5;
			}
		});
		assert.equal(above.isValid, false);
		assert.equal(messageOf(above.messages[0]).text, 'Minimum cannot be greater than maximum.');

		const within = await validateFieldValue(maxOccurs, '5', { ...meta, getValue: () => 2 });
		assert.equal(within.isValid, true);

		const maxSize = boundField('maxSize', 'int', 'max', 'minSize');
		assert.equal((await validateFieldValue(maxSize, 0, meta)).isValid, false);
		assert.equal((await validateFieldValue(maxSize, 2, { ...meta, getValue: () => 4 })).isValid, false);
		assert.equal((await validateFieldValue(maxSize, 4, { ...meta, getValue: () => 2 })).isValid, true);

		const minOccurs = boundField('minOccurs', 'int', 'min', 'maxOccurs');
		assert.equal((await validateFieldValue(minOccurs, 0, { ...meta, getValue: () => 3 })).isValid, true);
		assert.equal((await validateFieldValue(minOccurs, 4, { ...meta, getValue: () => '3' })).isValid, false);
		assert.equal((await validateFieldValue(minOccurs, 'abc', meta)).isValid, false);
	});

	// Given a max field whose itemCount partner is customPartner, the range check reads that id, not a map of field ids.
	it('reads the partner from the itemCount validation', async () => {
		const field = boundField('maxOccurs', 'string', 'max', 'customPartner');
		const result = await validateFieldValue(field, '2', {
			...meta,
			getValue: (fieldId) => {
				assert.equal(fieldId, 'customPartner');
				return 5;
			}
		});
		assert.equal(result.isValid, false);
		assert.equal(messageOf(result.messages[0]).text, 'Minimum cannot be greater than maximum.');
	});

	// Given a string field whose only validation key is constructor, validation still succeeds. That name is on the prototype, not a validator.
	it('ignores a prototype key such as constructor on the validations object', async () => {
		const field = {
			id: 'title_s',
			name: 'Title',
			type: 'string',
			validations: { constructor: { id: 'constructor', value: true, level: 'required' } }
		} as ContentTypeField;
		const result = await validateFieldValue(field, 'hello', meta);
		assert.equal(result.isValid, true);
		assert.equal(result.messages.length, 0);
	});

	// Given a title string and a count int with no itemCount validation, '0' and 'abc' stay valid. The rule is not a type override.
	it('does not apply the item-count rule to a string or int field without an itemCount validation', async () => {
		const text = { id: 'title_s', name: 'Title', type: 'string', validations: {} } as ContentTypeField;
		assert.equal((await validateFieldValue(text, '0', meta)).isValid, true);
		assert.equal((await validateFieldValue(text, 'abc', meta)).isValid, true);
		const number = { id: 'count_i', name: 'Count', type: 'int', validations: {} } as ContentTypeField;
		assert.equal((await validateFieldValue(number, 0, meta)).isValid, true);
	});
});
