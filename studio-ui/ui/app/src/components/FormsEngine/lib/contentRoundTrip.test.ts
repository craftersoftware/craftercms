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
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import type ContentInstance from '../../../models/ContentInstance';
import type ContentType from '../../../models/ContentType';
import type { FormsEngineAtoms, StableFormContextProps } from './formsEngineContext';
import '../../../../test/registerTsLoader.mjs';

const { window } = new JSDOM('');
Object.assign(globalThis, {
	DOMParser: window.DOMParser,
	XMLSerializer: window.XMLSerializer,
	Element: window.Element
});

const { createStore } = await import('jotai');
const { getItemDataSourceId, parseLegacyFormDefinition } = await import('../../../services/contentTypes.ts');
const { deserialize, entityEncodingTagValueProcessor, fromString } = await import('../../../utils/xml.ts');
const { createParsedValuesObject, deserializeContentDoc } = await import('./valueRetrievers.ts');
const {
	complementValuesWithSystemProps,
	composePathForType,
	createObjectWithSystemProps,
	embeddedFileName,
	extractAtomValues,
	folderNameElementForXml,
	getBasePath,
	setFieldAtoms,
	xmlFileNamesForPath
} = await import('./formUtils.tsx');
const { buildContentXml } = await import('./valueSerializers.ts');
const { XmlKeys, xmlDataSourceAttribute } = await import('./formConsts.ts');
const { itemsFromTaxonomyDoc } = await import('../dataSources/modules/simpleTaxonomy.ts');
const { parseConfiguredListItems } = await import('../dataSources/modules/configuredList.ts');

const blueprintsDir = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../../../../../studio/src/main/webapp/repo-bootstrap/global/blueprints'
);

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const file = path.join(dir, name);
		if (statSync(file).isDirectory()) {
			walk(file, out);
		} else {
			out.push(file);
		}
	}
	return out;
}

function parseType(xml: string) {
	return parseLegacyFormDefinition(
		deserialize(xml, { parseTagValue: false, tagValueProcessor: entityEncodingTagValueProcessor }).form
	);
}

/**
 * Open the item for edit and save it without changes, as FormsEngine and useSaveForm do.
 * `itemPath` is the repo path when known; without it, embeds pass the stored `<file-name>`
 * (or `{objectId}.xml` when the element is missing).
 */
function saveWithoutChanges(xml: string, contentTypesById: Record<string, ContentType>, itemPath?: string): Document {
	const contentObject = deserializeContentDoc(fromString(xml));
	const contentType = contentTypesById[contentObject[XmlKeys.contentTypeId] as string];
	const atoms = { valueByFieldId: {}, validationByFieldId: {} } as FormsEngineAtoms;
	const values = createParsedValuesObject(
		contentType.fields,
		contentObject,
		contentTypesById,
		(fieldId, value, isAdditional) =>
			setFieldAtoms(
				{ current: {} as StableFormContextProps },
				contentType,
				contentType.fields,
				fieldId,
				atoms,
				value,
				undefined,
				isAdditional,
				itemPath
			)
	);
	const saved = extractAtomValues(createStore(), atoms.valueByFieldId);
	const objectId = values[XmlKeys.modelId] as string;
	complementValuesWithSystemProps(objectId, saved, contentObject, contentType, false);
	const savedXml = itemPath
		? buildContentXml({ ...saved, ...xmlFileNamesForPath(itemPath) }, contentTypesById)
		: (() => {
				saved[XmlKeys.fileName] = embeddedFileName(
					objectId,
					contentObject[XmlKeys.fileName] as string | null | undefined
				);
				return buildContentXml(saved, contentTypesById);
			})();
	return fromString(savedXml);
}

/** Element path => text, and element path@attribute => value. Item paths carry their index. */
function flatten(element: Element, prefix = '', out = new Map<string, string>()) {
	const counts: Record<string, number> = {};
	Array.from(element.attributes).forEach((attr) => out.set(`${prefix}@${attr.name}`, attr.value));
	if (!element.children.length) out.set(prefix, element.textContent.trim());
	Array.from(element.children).forEach((child) => {
		const index = (counts[child.tagName] = (counts[child.tagName] ?? -1) + 1);
		flatten(child, `${prefix}/${child.tagName}${child.tagName === 'item' ? `[${index}]` : ''}`, out);
	});
	return out;
}

const blueprints = existsSync(blueprintsDir) ? readdirSync(blueprintsDir) : [];

const field = (id: string, type: string, extra = '') =>
	`<field><type>${type}</type><id>${id}</id><title>${id}</title><properties></properties><constraints></constraints>${extra}</field>`;

describe('xmlFileNamesForPath', () => {
	it('uses the path basename and page folder slug for pages and components', () => {
		assert.deepEqual(xmlFileNamesForPath('/site/website/about/index.xml'), {
			[XmlKeys.fileName]: 'index.xml',
			[XmlKeys.folderName]: 'about'
		});
		assert.deepEqual(xmlFileNamesForPath('/site/components/headers/header.xml'), {
			[XmlKeys.fileName]: 'header.xml',
			[XmlKeys.folderName]: ''
		});
	});
});

describe('embeddedFileName', () => {
	it('keeps the stored name and falls back to {objectId}.xml', () => {
		assert.equal(embeddedFileName('c646ba89-a4c3-308f-3492-93be61429fec'), 'c646ba89-a4c3-308f-3492-93be61429fec.xml');
		assert.equal(embeddedFileName('abc'), 'abc.xml');
		assert.equal(embeddedFileName('abc', 'manual-name.xml'), 'manual-name.xml');
		assert.equal(embeddedFileName('abc', null), 'abc.xml');
	});
});

describe('folderNameElementForXml', () => {
	it('uses the page folder slug, blank for home, and blank for components', () => {
		assert.equal(folderNameElementForXml('/site/website/about/index.xml'), 'about');
		assert.equal(folderNameElementForXml('/site/website/health/index.xml'), 'health');
		assert.equal(folderNameElementForXml('/site/website/index.xml'), '');
		assert.equal(folderNameElementForXml('/site/components/headers/header.xml'), '');
	});
});

/**
 * Same XML-building step useSaveForm runs before writeContent / onSave.
 * Returns repository XML, the values object handed to onSave/the parent, and name elements in that XML.
 */
function saveFileNameOutcome(
	slug: string,
	contentType: ContentType,
	target: { path: string } | { embeddedObjectId: string; storedFileName?: string | null }
) {
	const values: Record<string, unknown> = {
		[XmlKeys.contentTypeId]: contentType.id,
		[XmlKeys.modelId]: '0123abcd-0000-0000-0000-000000000000',
		[XmlKeys.fileName]: slug,
		[XmlKeys.folderName]: 'stale-folder',
		[XmlKeys.internalName]: 'Label'
	};
	const types = { [contentType.id]: contentType };
	const xml =
		'path' in target
			? buildContentXml({ ...values, ...xmlFileNamesForPath(target.path) }, types)
			: (() => {
					values[XmlKeys.fileName] = embeddedFileName(target.embeddedObjectId, target.storedFileName);
					return buildContentXml(values, types);
				})();
	const root = fromString(xml).documentElement;
	return {
		xml,
		values,
		xmlFileName: root.querySelector(':scope > file-name')?.textContent,
		xmlFolderName: root.querySelector(':scope > folder-name')?.textContent
	};
}

const pageType = parseType(`<form><title>T</title><content-type>/page/t</content-type><objectType>page</objectType>
	<properties></properties><sections><section><title>S</title><fields>
	${field('file-name', 'file-name')}${field('internal-name', 'input')}
	</fields></section></sections></form>`);
const componentType = parseType(
	`<form><title>C</title><content-type>/component/c</content-type><objectType>component</objectType>
	<properties></properties><sections><section><title>S</title><fields>
	${field('file-name', 'file-name')}${field('internal-name', 'input')}
	</fields></section></sections></form>`
);

describe('useSaveForm file-name (xmlFileNamesForPath / embeddedFileName)', () => {
	it('create writes the path basename in XML and keeps the UI slug on values for onSave', () => {
		const path = composePathForType('/site/website/', 'about', pageType);
		const { xmlFileName, xmlFolderName, values } = saveFileNameOutcome('about', pageType, { path });
		assert.equal(path, '/site/website/about/index.xml');
		assert.equal(xmlFileName, 'index.xml');
		assert.equal(xmlFolderName, 'about');
		assert.equal(values[XmlKeys.fileName], 'about');
		assert.equal(values[XmlKeys.folderName], 'stale-folder');
	});

	it('plain update writes the path basename in XML and keeps the UI slug on values for onSave', () => {
		const path = '/site/website/about/index.xml';
		const { xmlFileName, xmlFolderName, values } = saveFileNameOutcome('about', pageType, { path });
		assert.equal(xmlFileName, 'index.xml');
		assert.equal(xmlFolderName, 'about');
		assert.equal(values[XmlKeys.fileName], 'about');

		const componentPath = '/site/components/headers/header.xml';
		const component = saveFileNameOutcome('header', componentType, { path: componentPath });
		assert.equal(component.xmlFileName, 'header.xml');
		assert.equal(component.xmlFolderName, '');
		assert.equal(component.values[XmlKeys.fileName], 'header');
	});

	it('rename writes the new path basename and folder-name in XML and keeps the new UI slug on values for onSave', () => {
		const itemPath = '/site/website/health/index.xml';
		const path = composePathForType(getBasePath(itemPath, true), 'wellness', pageType);
		const { xmlFileName, xmlFolderName, values } = saveFileNameOutcome('wellness', pageType, { path });
		assert.equal(path, '/site/website/wellness/index.xml');
		assert.equal(xmlFileName, 'index.xml');
		assert.equal(xmlFolderName, 'wellness');
		assert.equal(values[XmlKeys.fileName], 'wellness');
		assert.equal(values[XmlKeys.folderName], 'stale-folder');

		const componentItemPath = '/site/components/headers/header.xml';
		const componentPath = composePathForType(getBasePath(componentItemPath, false), 'footer', componentType);
		const component = saveFileNameOutcome('footer', componentType, { path: componentPath });
		assert.equal(componentPath, '/site/components/headers/footer.xml');
		assert.equal(component.xmlFileName, 'footer.xml');
		assert.equal(component.xmlFolderName, '');
		assert.equal(component.values[XmlKeys.fileName], 'footer');
	});

	it('embedded with no stored file-name writes {objectId}.xml into both the XML and the values object parents merge', () => {
		const objectId = 'c646ba89-a4c3-308f-3492-93be61429fec';
		const { xmlFileName, values } = saveFileNameOutcome('', componentType, { embeddedObjectId: objectId });
		assert.equal(xmlFileName, `${objectId}.xml`);
		assert.equal(values[XmlKeys.fileName], `${objectId}.xml`);
	});
	it('embedded keeps its stored file-name (stacked: no atom value; root: parent slug in the atom)', () => {
		const objectId = 'c646ba89-a4c3-308f-3492-93be61429fec';
		for (const slug of ['', 'about']) {
			const { xmlFileName, values } = saveFileNameOutcome(slug, componentType, {
				embeddedObjectId: objectId,
				storedFileName: 'manual-name.xml'
			});
			assert.equal(xmlFileName, 'manual-name.xml', slug);
			assert.equal(values[XmlKeys.fileName], 'manual-name.xml', slug);
		}
	});
	it('root embedded edit with no stored file-name never writes the parent page slug', () => {
		const objectId = 'c646ba89-a4c3-308f-3492-93be61429fec';
		const { xmlFileName, values } = saveFileNameOutcome('about', componentType, {
			embeddedObjectId: objectId,
			storedFileName: null
		});
		assert.equal(xmlFileName, `${objectId}.xml`);
		assert.equal(values[XmlKeys.fileName], `${objectId}.xml`);
	});
});

describe('no-edit save of blueprint content', { skip: !blueprints.length && 'blueprints not found' }, () => {
	for (const blueprint of blueprints) {
		const typesDir = path.join(blueprintsDir, blueprint, 'config/studio/content-types');
		if (!existsSync(typesDir)) continue;
		const contentTypesById = {};
		walk(typesDir)
			.filter((file) => file.endsWith('form-definition.xml'))
			.forEach((file) => {
				const type = parseType(readFileSync(file, 'utf8'));
				contentTypesById[type.id] = type;
			});
		for (const file of walk(path.join(blueprintsDir, blueprint, 'site')).filter((f) => f.endsWith('.xml'))) {
			const xml = readFileSync(file, 'utf8');
			const doc = fromString(xml);
			if (!contentTypesById[doc.querySelector(':scope > content-type')?.textContent.trim()]) continue;
			const repoPath = file.replaceAll('\\', '/').split('/site')[1];
			const itemPath = `/site${repoPath}`;
			it(`${blueprint}${repoPath} keeps preserved elements, item attributes and text`, () => {
				const before = flatten(doc.documentElement);
				const savedDoc = saveWithoutChanges(xml, contentTypesById, itemPath);
				const after = flatten(savedDoc.documentElement);
				for (const [key, value] of before) {
					const kept =
						/\/(objectGroupId|orderDefault_f|placeInNav)$/.test(key) ||
						/\/item\[\d+\]@/.test(key) ||
						/\/item\[\d+\]\/[^/]+$/.test(key);
					if (kept) assert.equal(after.get(key), value, key);
				}
				assert.equal(
					savedDoc.documentElement.querySelector(':scope > file-name')?.textContent,
					path.basename(file),
					'root file-name matches the path basename'
				);
				assert.equal(
					savedDoc.documentElement.querySelector(':scope > folder-name')?.textContent,
					folderNameElementForXml(itemPath),
					'root folder-name matches the path-derived folder slug'
				);
				const firstObjectId = savedDoc.documentElement.getElementsByTagName(XmlKeys.modelId)[0];
				assert.equal(
					firstObjectId?.parentElement,
					savedDoc.documentElement,
					'the root objectId comes before any embedded one'
				);
			});
		}
	}
});

const typedType = parseType(`<form><title>T</title><content-type>/page/t</content-type><objectType>page</objectType>
	<properties></properties><sections><section><title>S</title><fields>
	${field('file-name', 'file-name')}${field('internal-name', 'input')}${field('code_s', 'input')}${field('notes_t', 'textarea')}
	${field('choice_s', 'dropdown')}${field('count_i', 'numeric-input')}${field('empty_i', 'numeric-input')}
	${field('flag_b', 'checkbox')}${field('placeInNav', 'page-nav-order')}${field('links_o', 'node-selector')}
	</fields></section></sections></form>`);
const typedXml = (body: string) =>
	`<page><content-type>/page/t</content-type><objectId>0123abcd-0000-0000-0000-000000000000</objectId>${body}</page>`;

describe('no-edit save of typed values', () => {
	const saved = saveWithoutChanges(
		typedXml(`<internal-name>2021</internal-name><code_s>007</code_s><notes_t>1e3</notes_t><choice_s>01</choice_s>
		<count_i>05</count_i><empty_i></empty_i><flag_b>true</flag_b><placeInNav>true</placeInNav><orderDefault_f>-1</orderDefault_f>
		<links_o item-list="true"><item datasource="ds"><key>/site/x.xml</key><value>1.50</value><include>/site/x.xml</include></item></links_o>`),
		{ [typedType.id]: typedType }
	).documentElement;
	const text = (selector: string) => saved.querySelector(selector)?.textContent;
	it('keeps numeric-looking text as written', () => {
		assert.equal(text('internal-name'), '2021');
		assert.equal(text('code_s'), '007');
		assert.equal(text('notes_t'), '1e3');
		assert.equal(text('choice_s'), '01');
		assert.equal(text('links_o > item > value'), '1.50');
	});
	it('keeps typed fields working', () => {
		assert.equal(text('count_i'), '5');
		assert.equal(text('empty_i'), '');
		assert.equal(text('flag_b'), 'true');
		assert.equal(text('placeInNav'), 'true');
		assert.equal(text('orderDefault_f'), '-1');
	});
	it('keeps item attributes', () => {
		assert.equal(saved.querySelector('links_o > item').getAttribute('datasource'), 'ds');
	});
});

[
	['input-link', 'link_s', 'link', 'https://x.com/?a=1'],
	['input-email', 'email_s', 'email', 'a@x.com?a=1'],
	['input-phone', 'phone_s', 'phone', '+1 555 0100 ext=1']
].forEach(([controlType, fieldId, name, sample]) =>
	describe(`escapeContent on ${controlType}`, () => {
		const typedType = (escapeContent: boolean) =>
			parseType(`<form><title>T</title><content-type>/page/${name}</content-type><objectType>page</objectType>
		<properties></properties><sections><section><title>S</title><fields>
		${field('file-name', 'file-name')}${field('internal-name', 'input')}
		<field><type>${controlType}</type><id>${fieldId}</id><title>${fieldId}</title>
		<properties><property><name>escapeContent</name><value>${escapeContent}</value><type>boolean</type></property></properties>
		<constraints></constraints></field>
		</fields></section></sections></form>`);
		const typedXml = (value: string) =>
			`<page><content-type>/page/${name}</content-type><objectId>0123abcd-0000-0000-0000-000000000000</objectId><${fieldId}>${value}</${fieldId}></page>`;
		const savedText = (value: string, escapeContent: boolean) => {
			const type = typedType(escapeContent);
			return saveWithoutChanges(typedXml(value), { [type.id]: type }).querySelector(fieldId).textContent;
		};
		it('keeps a value with & as written when escapeContent is off', () => {
			assert.equal(savedText(`${sample}&amp;b=2`, false), `${sample}&b=2`);
		});
		it('keeps double-encoded text as written when escapeContent is on', () => {
			// Stored as &amp;amp; the editor shows &, so saving must encode it back to the same stored text.
			assert.equal(savedText(`${sample}&amp;amp;b=2`, true), `${sample}&amp;b=2`);
			assert.equal(savedText('&amp;lt;p&amp;gt;', true), '&lt;p&gt;');
		});
		// form-definition.xml names the property `tokenize`; saved content XML uses the `tokenized` attribute
		// (read by TokenizedElementParser for indexing). This test checks both sides of that mapping.
		it('writes tokenized="true" for a field created in Type Builder with Tokenize for Indexing on', async () => {
			const { controlDescriptors } = await import('../../ContentTypeManagement/descriptors/controls/index.ts');
			const { getNewFieldFromDescriptor } = await import('../../ContentTypeManagement/utils.ts');
			const created = getNewFieldFromDescriptor(controlType, controlDescriptors[controlType]);
			assert.ok('tokenize' in created.properties);
			assert.ok(!('tokenized' in created.properties));
			const type = typedType(false);
			type.fields[fieldId].properties.tokenize = { ...created.properties.tokenize, value: true };
			const saved = saveWithoutChanges(typedXml(sample), { [type.id]: type }).querySelector(fieldId);
			assert.equal(saved.getAttribute('tokenized'), 'true');
		});
	})
);

describe('level descriptor without an internal-name field', () => {
	const levelType = parseType(
		`<form><title>Section Defaults</title><content-type>/component/level-descriptor</content-type><objectType>component</objectType>
		<properties></properties><sections><section><title>S</title><fields>
		${field('file-name', 'file-name')}
		</fields></section></sections></form>`
	);
	const types = { [levelType.id]: levelType };
	const itemPath = '/site/website/crafter-level-descriptor.level.xml';
	const shell = (body: string) =>
		`<component><content-type>/component/level-descriptor</content-type><objectId>0a68e8ad-77d8-0a58-e7bf-09a71fb3077b</objectId><file-name>crafter-level-descriptor.level.xml</file-name>${body}</component>`;

	it('does not add internal-name when the document has none', () => {
		const saved = saveWithoutChanges(shell(''), types, itemPath);
		assert.equal(saved.querySelector('internal-name'), null);
	});

	it('keeps an internal-name the document already has', () => {
		const saved = saveWithoutChanges(shell('<internal-name>Kept label</internal-name>'), types, itemPath);
		assert.equal(saved.documentElement.querySelector(':scope > internal-name')?.textContent, 'Kept label');
	});

	it('keeps an empty internal-name element instead of dropping it', () => {
		const saved = saveWithoutChanges(shell('<internal-name></internal-name>'), types, itemPath);
		const element = saved.querySelector('internal-name');
		assert.ok(element);
		assert.equal(element.textContent, '');
	});

	it('does not invent an internal-name for a new item', () => {
		const created = createObjectWithSystemProps(levelType);
		assert.equal(XmlKeys.internalName in created, false);
		const values: Record<string, unknown> = {};
		complementValuesWithSystemProps(created[XmlKeys.modelId] as string, values, created, levelType, false);
		assert.equal(XmlKeys.internalName in values, false);
		assert.equal(fromString(buildContentXml(values, types)).querySelector('internal-name'), null);
	});

	it('still writes an empty internal-name when the type defines the field and no value was supplied', () => {
		const created = createObjectWithSystemProps(typedType);
		assert.equal(created[XmlKeys.internalName], '');
	});

	it(
		'saves the Website Editorial level descriptors without adding internal-name',
		{ skip: !blueprints.length && 'blueprints not found' },
		() => {
			const formPath = path.join(
				blueprintsDir,
				'1000_website_editorial/config/studio/content-types/component/level-descriptor/form-definition.xml'
			);
			const type = parseType(readFileSync(formPath, 'utf8'));
			const contentTypes = { [type.id]: type };
			for (const rel of [
				'1000_website_editorial/site/website/crafter-level-descriptor.level.xml',
				'1000_website_editorial/site/website/articles/crafter-level-descriptor.level.xml'
			]) {
				const xml = readFileSync(path.join(blueprintsDir, rel), 'utf8');
				const saved = saveWithoutChanges(xml, contentTypes, `/${rel.slice('1000_website_editorial/'.length)}`);
				assert.equal(saved.querySelector('internal-name'), null, rel);
			}
		}
	);
});

describe('objectGroupId', () => {
	it('is created from the objectId', () => {
		const props = createObjectWithSystemProps(typedType);
		assert.equal(props[XmlKeys.groupId], (props[XmlKeys.modelId] as string).substring(0, 4));
	});
	it('is added on save when the stored item has none', () => {
		const saved = saveWithoutChanges(typedXml('<internal-name>A</internal-name>'), { [typedType.id]: typedType });
		assert.equal(saved.documentElement.querySelector(':scope > objectGroupId').textContent, '0123');
	});
});

describe('datasource option keys', () => {
	it('stay as written, so they match content values', () => {
		const items = '<item><key>01</key><value>A</value></item><item><key>1.50</key><value>B</value></item>';
		const keys = (list: Array<{ key: string }>) => list.map((item) => item.key);
		assert.deepEqual(keys(itemsFromTaxonomyDoc(fromString(`<component><items>${items}</items></component>`))), [
			'01',
			'1.50'
		]);
		assert.deepEqual(keys(parseConfiguredListItems(fromString(`<list><values>${items}</values></list>`))), [
			'01',
			'1.50'
		]);
	});
});

describe('XB item datasource', () => {
	const prop = (name: string, value: string, type = 'boolean') =>
		`<property><name>${name}</name><value>${value}</value><type>${type}</type></property>`;
	const dataSource = (id: string, contentTypes: string, props: string) =>
		`<datasource><type>components</type><id>${id}</id><title>${id}</title><interface>item</interface><properties>${prop('contentTypes', contentTypes, 'contentTypes')}${props}</properties></datasource>`;
	const type = parseType(`<form><title>T</title><content-type>/page/t</content-type><objectType>page</objectType>
		<properties></properties><sections><section><title>S</title><fields><field><type>node-selector</type><id>items_o</id>
		<title>Items</title><properties>${prop('itemManager', 'a,b', 'datasource:item')}</properties><constraints></constraints></field>
		</fields></section></sections><datasources>${dataSource('a', '/component/x,/component/y', prop('allowEmbedded', 'true'))}
		${dataSource('b', '/component/y', prop('allowEmbedded', 'true') + prop('enableBrowse', 'true'))}</datasources></form>`);
	const id = (itemType: string, mode: 'embedded' | 'shared' | 'sharedExisting') =>
		getItemDataSourceId(type, type.fields.items_o, itemType, mode);
	it('is the only data source that allows the item', () => {
		assert.equal(id('/component/x', 'embedded'), 'a');
		assert.equal(id('/component/y', 'sharedExisting'), 'b');
	});
	it('is unknown when none or several data sources allow the item', () => {
		assert.equal(id('/component/x', 'shared'), undefined);
		assert.equal(id('/component/y', 'embedded'), undefined);
	});
	it('is written by XB inserts only when known', async (t) => {
		const { insertComponent, insertInstance } = await import('../../../services/content.ts');
		const { getCurrentIntl } = await import('../../../utils/i18n.ts');
		// Messages get their ids at build time, so the version comment is stubbed.
		const intl = getCurrentIntl();
		const { formatMessage } = intl;
		const { XMLHttpRequest } = globalThis;
		t.after(() => {
			Object.assign(intl, { formatMessage });
			Object.assign(globalThis, { XMLHttpRequest });
		});
		Object.assign(intl, { formatMessage: () => '' });
		// XB inserts read the parent document and write it back through the API, so XHR is faked here.
		const written: string[] = [];
		class FakeXhr extends EventTarget {
			status = 0;
			response: unknown = null;
			responseType = '';
			upload = new EventTarget();
			#method = '';
			open(method: string) {
				this.#method = method;
			}
			setRequestHeader() {}
			abort() {}
			getResponseHeader() {
				return 'application/xml';
			}
			getAllResponseHeaders() {
				return 'content-type: application/xml';
			}
			send(body: string) {
				const isGet = this.#method === 'GET';
				if (!isGet && body.includes('"content"')) written.push(JSON.parse(body).content);
				this.status = 200;
				this.response = isGet
					? new Blob(['<page><objectId>p</objectId><items_o item-list="true"></items_o></page>'])
					: {};
				queueMicrotask(() => this.dispatchEvent(new Event('load')));
			}
		}
		Object.assign(globalThis, { XMLHttpRequest: FakeXhr });
		const item = (contentTypeId: string) => ({
			craftercms: { id: 'abcd1234', label: 'L', path: '/site/c.xml', contentTypeId }
		});
		const lastItem = () => fromString(written.at(-1)).querySelector('items_o > item');
		const run = (observable) =>
			new Promise((resolve, reject) => observable.subscribe({ complete: resolve, error: reject }));
		await run(insertInstance('s', '/site/p.xml', 'p', 'items_o', 0, type, item('/component/y') as ContentInstance));
		assert.equal(lastItem().getAttribute('datasource'), 'b');
		await run(insertInstance('s', '/site/p.xml', 'p', 'items_o', 0, type, item('/component/x') as ContentInstance));
		assert.equal(lastItem().hasAttribute('datasource'), false);
		await run(
			insertComponent(
				's',
				'/site/p.xml',
				'p',
				'items_o',
				0,
				type,
				item('/component/y') as ContentInstance,
				{ id: '/component/y' } as ContentType
			)
		);
		assert.equal(lastItem().hasAttribute('datasource'), false);
		assert.equal(lastItem().querySelector('component > objectGroupId').textContent, 'abcd');
	});
});

describe('node selector datasource', () => {
	it('stamps a known data source id and leaves items unchanged when it is unknown', async () => {
		const { withDataSourceId } = await import('./withDataSourceId.ts');
		const item = { key: '/site/x.xml', value: 'X', include: '/site/x.xml' };
		const [stamped] = withDataSourceId([item], 'ds');
		assert.equal(stamped[xmlDataSourceAttribute], 'ds');
		assert.equal(stamped.key, item.key);
		assert.equal(stamped.value, item.value);
		assert.equal(stamped.include, item.include);
		assert.equal(item[xmlDataSourceAttribute], undefined);
		const items = [item];
		assert.equal(withDataSourceId(items, undefined), items);
		assert.equal(withDataSourceId(items, '')[0][xmlDataSourceAttribute], undefined);
	});
});

describe('repeat child named valueOf', () => {
	const repeatType =
		parseType(`<form><title>T</title><content-type>/page/valueof</content-type><objectType>page</objectType>
		<properties></properties><sections><section><title>S</title><fields>
		${field('file-name', 'file-name')}${field('internal-name', 'input')}
		${field('items_o', 'repeat', `<fields>${field('valueOf', 'input')}</fields>`)}
		</fields></section></sections></form>`);
	const xml = `<page><content-type>/page/valueof</content-type><objectId>0123abcd-0000-0000-0000-000000000000</objectId>
		<items_o item-list="true"><item><valueOf>kept</valueOf><unicode>U+0041</unicode></item></items_o></page>`;
	it('stays stable across two saves and does not write __valueOf', () => {
		const types = { [repeatType.id]: repeatType };
		const once = saveWithoutChanges(xml, types);
		const onceXml = new XMLSerializer().serializeToString(once);
		const twice = saveWithoutChanges(onceXml, types);
		const twiceXml = new XMLSerializer().serializeToString(twice);
		const withoutModified = (value: string) =>
			value.replace(/<lastModifiedDate(_dt)?>[^<]*<\/lastModifiedDate(_dt)?>/g, '');
		assert.equal(once.getElementsByTagName('__valueOf').length, 0);
		assert.equal(twice.getElementsByTagName('__valueOf').length, 0);
		assert.equal(once.getElementsByTagName('valueOf').length, 1);
		assert.equal(twice.getElementsByTagName('valueOf').length, 1);
		assert.equal(once.querySelector('items_o > item > valueOf')?.textContent, 'kept');
		assert.equal(once.querySelector('items_o > item > unicode')?.textContent, 'U+0041');
		assert.equal(withoutModified(twiceXml), withoutModified(onceXml));
	});
});

describe('XB duplicate', () => {
	it('gives a component new ids, even without file-name or objectGroupId', async () => {
		const { updateComponentId } = await import('../../../services/content.ts');
		const component = fromString(
			'<component><internal-name>A</internal-name><objectId>old</objectId></component>'
		).documentElement;
		updateComponentId(component, 'ef01aaaa-0000');
		assert.equal(component.querySelector(':scope > objectId').textContent, 'ef01aaaa-0000');
		assert.equal(component.querySelector(':scope > objectId').previousElementSibling.tagName, 'objectGroupId');
		assert.equal(component.querySelector(':scope > objectGroupId').textContent, 'ef01');
		updateComponentId(component, '2345bbbb-0000');
		assert.equal(component.querySelectorAll(':scope > objectGroupId').length, 1);
		assert.equal(component.querySelector(':scope > objectGroupId').textContent, '2345');
	});
});
