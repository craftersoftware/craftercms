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
import { describe, it, mock } from 'node:test';
import '../../../test/registerTsLoader.mjs';

const { createElement, isValidElement } = await import('react');
const { default: Link } = await import('@mui/material/Link');
const { createIntl } = await import('react-intl');
const { parseLegacyFormDefinition } = await import('../../services/contentTypes.ts');
const {
	applyTranslations,
	buildContentTypeXml,
	createTypeFieldValuesObject,
	createVirtualTypeForField,
	createVirtualTypeFormContext,
	prepareSerializeToXmlTypeObject,
	reactNodeToText,
	reverseTypeFieldValuesObject,
	toContentTypeMixin
} = await import('./utils.ts');
const { deserialize, entityEncodingTagValueProcessor } = await import('../../utils/xml.ts');
const { inputDescriptor } = await import('./descriptors/controls/input.ts');
const { localeSelectorDescriptor } = await import('./descriptors/controls/localeSelector.ts');
const { extractAtomValues } = await import('../FormsEngine/lib/formUtils.tsx');
const { createStore } = await import('jotai');
const { Subject } = await import('rxjs');

// The descriptor's own properties are always written, with their defaults when the field didn't store them.
const descriptorProperties = ['maxlength', 'readonly', 'tokenize', 'escapeContent'];
const consoleLevels = ['log', 'warn', 'error', 'info', 'debug'] as const;

function namedList<T>(value: T | T[] | null | undefined): T[] {
	if (value == null) return [];
	return Array.isArray(value) ? value : [value];
}

function property(name: string, value: string, type = 'string') {
	return `<property><name>${name}</name><label>${name}</label><value>${value}</value><type>${type}</type></property>`;
}

function parseInputType(properties: string[]) {
	const xml = `<form>
		<title>Article</title>
		<content-type>/component/article</content-type>
		<objectType>component</objectType>
		<sections>
			<section>
				<title>Main</title>
				<defaultOpen>true</defaultOpen>
				<fields>
					<field>
						<type>input</type>
						<id>title_t</id>
						<title>Title</title>
						<properties>${properties.join('')}</properties>
					</field>
				</fields>
			</section>
		</sections>
	</form>`;
	return parseLegacyFormDefinition(
		deserialize(xml, { parseTagValue: false, tagValueProcessor: entityEncodingTagValueProcessor }).form
	);
}

// Opens the field's properties form as EditTypeView does (virtual type, form context, atom values) and commits it
// unchanged, recording any console output on the way.
function openAndCommit(properties: string[]) {
	const spies = consoleLevels.map((level) => mock.method(console, level, () => undefined));
	try {
		const parsed = parseInputType(properties);
		const field = parsed.fields.title_t;
		const virtualType = createVirtualTypeForField(inputDescriptor, ({ defaultMessage }) => String(defaultMessage));
		const formContext = createVirtualTypeFormContext(
			virtualType,
			createTypeFieldValuesObject(field),
			{},
			{
				fieldUpdates$: new Subject()
			}
		);
		const values = extractAtomValues(createStore(), formContext.atoms.valueByFieldId);
		const edited = reverseTypeFieldValuesObject(field, values, inputDescriptor);
		const type = { ...parsed, fields: { ...parsed.fields, title_t: edited } };
		const sectionXml = prepareSerializeToXmlTypeObject(type).sections.section;
		const xmlField = namedList(namedList(sectionXml)[0].fields.field)[0];
		return {
			values,
			edited,
			savedProperties: namedList(xmlField.properties?.property),
			xml: buildContentTypeXml(prepareSerializeToXmlTypeObject(type)),
			consoleCalls: spies.reduce((total, spy) => total + spy.mock.callCount(), 0)
		};
	} finally {
		spies.forEach((spy) => spy.mock.restore());
	}
}

describe('reverseTypeFieldValuesObject dropping properties the descriptor does not define', () => {
	// Given a stored description property (a name that survives into the form values but is not in the descriptor), committing the form drops it from the saved properties and writes nothing to the console.
	// The value still shows up as the field's own description element: that collision is the known lossy case tracked under #9288, and is not pinned here.
	it('drops a stored property that reaches the form values but not the descriptor, silently', () => {
		const result = openAndCommit([property('maxlength', '50', 'int'), property('description', 'PROP_DESC_VALUE')]);
		assert.equal(Object.hasOwn(result.values, 'description'), true);
		assert.equal(Object.hasOwn(inputDescriptor.fields, 'description'), false);
		assert.equal(Object.hasOwn(result.edited.properties, 'description'), false);
		assert.deepEqual(
			result.savedProperties.map((item) => item.name),
			descriptorProperties
		);
		assert.equal(result.xml.includes('<name>description</name>'), false);
		assert.equal(result.consoleCalls, 0);
	});

	// Given a genuinely obsolete property, it is not a field of the virtual type, so it never reaches the form values and the first guard drops it.
	it('drops an obsolete property that never reaches the form values, silently', () => {
		const result = openAndCommit([property('maxlength', '50', 'int'), property('size', '40', 'int')]);
		assert.equal(Object.hasOwn(result.values, 'size'), false);
		assert.equal(Object.hasOwn(inputDescriptor.fields, 'size'), false);
		assert.equal(Object.hasOwn(result.edited.properties, 'size'), false);
		assert.deepEqual(
			result.savedProperties.map((item) => item.name),
			descriptorProperties
		);
		assert.equal(result.xml.includes('<name>size</name>'), false);
		assert.equal(result.consoleCalls, 0);
	});
});

describe('createVirtualTypeFormContext', () => {
	it('creates its own fieldUpdates$ Subject when mixin is omitted', () => {
		const virtualType = createVirtualTypeForField(inputDescriptor, ({ defaultMessage }) => String(defaultMessage));
		const context = createVirtualTypeFormContext(virtualType, {}, {});
		assert.ok(context.fieldUpdates$ instanceof Subject);
	});
});

describe('applyTranslations with descriptor description tuples', () => {
	const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });

	it('formats [descriptor, values] tuples into rich ReactNodes', () => {
		const translated = applyTranslations(localeSelectorDescriptor, intl.formatMessage);
		assert.ok(Array.isArray(translated.description), 'tuple description with tag values should format to a node array');
		const findAnchor = (node: unknown): ReturnType<typeof createElement> | undefined => {
			if (Array.isArray(node)) {
				for (const item of node) {
					const found = findAnchor(item);
					if (found) return found;
				}
				return undefined;
			}
			if (isValidElement<{ children?: unknown }>(node)) {
				if (node.type === Link) return node;
				return findAnchor(node.props.children);
			}
			return undefined;
		};
		const anchor = findAnchor(translated.description);
		assert.ok(
			anchor && isValidElement<{ href: string }>(anchor),
			'formatted description should include the anchor element'
		);
		assert.equal(
			anchor.props.href,
			'https://craftercms.com/docs/current/reference/modules/studio.html#translation-configuration'
		);
		assert.equal(
			reactNodeToText(translated.description),
			'Requires locales to be configured for the project. See the localization documentation for details.'
		);
	});

	it('still formats plain string and MessageDescriptor descriptions', () => {
		const fromDescriptor = applyTranslations(inputDescriptor, intl.formatMessage);
		assert.equal(typeof fromDescriptor.description, 'string');
		assert.ok((fromDescriptor.description as string).length > 0);

		const fromString = applyTranslations({ ...inputDescriptor, description: 'Plain text' }, intl.formatMessage);
		assert.equal(fromString.description, 'Plain text');
	});
});

describe('reactNodeToText', () => {
	it('extracts text from strings, numbers, arrays, nested React elements, and ignores null/boolean', () => {
		assert.equal(reactNodeToText('hello'), 'hello');
		assert.equal(reactNodeToText(0), '0');
		assert.equal(reactNodeToText(42), '42');
		assert.equal(reactNodeToText(null), '');
		assert.equal(reactNodeToText(undefined), '');
		assert.equal(reactNodeToText(true), '');
		assert.equal(reactNodeToText(false), '');
		assert.equal(reactNodeToText(['a', 1, null, false, 'b']), 'a1b');
		assert.equal(
			reactNodeToText(
				createElement(
					'span',
					null,
					'See ',
					createElement('a', { href: 'https://example.com' }, createElement('strong', null, 'docs')),
					'.'
				)
			),
			'See docs.'
		);
	});
});

describe('toContentTypeMixin', () => {
	const intl = createIntl({ locale: 'en', messages: {}, onError: () => undefined });
	const base = applyTranslations(inputDescriptor, intl.formatMessage);

	it('preserves string descriptions including empty string', () => {
		assert.equal(toContentTypeMixin({ ...base, description: 'A control' }).description, 'A control');
		assert.equal(toContentTypeMixin({ ...base, description: '' }).description, '');
	});

	it('flattens rich descriptions to plain text', () => {
		const translated = applyTranslations(localeSelectorDescriptor, intl.formatMessage);
		assert.equal(
			toContentTypeMixin(translated).description,
			'Requires locales to be configured for the project. See the localization documentation for details.'
		);
	});

	it('returns null for null, undefined, boolean, and empty ReactNode descriptions', () => {
		assert.equal(toContentTypeMixin({ ...base, description: null }).description, null);
		assert.equal(toContentTypeMixin({ ...base, description: undefined }).description, null);
		assert.equal(toContentTypeMixin({ ...base, description: false }).description, null);
		assert.equal(toContentTypeMixin({ ...base, description: true }).description, null);
		assert.equal(toContentTypeMixin({ ...base, description: createElement('span') }).description, null);
	});
});
