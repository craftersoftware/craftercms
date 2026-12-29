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
 * The move dialog omits a destination whose sibling ids already include the parser-renamed twin of
 * the field being moved, the same way it omits a destination that already holds the same id.
 */

import '../../../../test/stringListDomSetup.mjs';
import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RawIntlProvider } = await import('react-intl');
const { createTestIntl } = await import('../../../../test/createTestIntl.mjs');
const { MoveFieldToSectionDialogBody } = await import('./MoveFieldToSectionDialog.tsx');
const { createEmptyTypeStructure } = await import('../utils.ts');

const intl = createTestIntl();
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function inputField(id: string) {
	return { id, name: id, type: 'input', fields: {}, properties: {}, validations: {} };
}

function repeatField(id: string, name: string, children: Record<string, ReturnType<typeof inputField>>) {
	return { id, name, type: 'repeat', fields: children, properties: {}, validations: {} };
}

async function renderTargets(props: {
	fieldIdPath: string;
	field: ReturnType<typeof inputField>;
	sectionId: string;
	type: ReturnType<typeof createEmptyTypeStructure>;
}): Promise<string[]> {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			React.createElement(
				RawIntlProvider,
				{ value: intl as never },
				React.createElement(MoveFieldToSectionDialogBody, {
					open: true,
					fieldIdPath: props.fieldIdPath,
					field: props.field,
					sectionId: props.sectionId,
					type: props.type,
					controlDescriptor: { id: '/form-control/input', description: 'Input' },
					onClose() {},
					onMoveFieldToSection() {}
				})
			)
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return [...host.querySelectorAll('label')]
		.map((label) => label.textContent ?? '')
		.filter((text) => text.startsWith('Move to '));
}

describe('MoveFieldToSectionDialog twin destinations', () => {
	it('omits a repeat group that already holds the twin', async () => {
		const type = createEmptyTypeStructure({
			fields: {
				toString: inputField('toString'),
				group_o: repeatField('group_o', 'Items', { __toString: inputField('__toString') }),
				other_o: repeatField('other_o', 'Other items', { title_s: inputField('title_s') })
			},
			sections: [
				{
					id: 'main',
					title: 'Main',
					fields: ['toString', 'group_o', 'other_o'],
					description: '',
					expandByDefault: true
				}
			]
		});
		const labels = await renderTargets({
			fieldIdPath: 'toString',
			field: inputField('toString'),
			sectionId: 'main',
			type
		});
		assert.deepEqual(labels, ['Move to "Other items"']);
	});

	it('omits root sections when the twin is already a root field', async () => {
		const type = createEmptyTypeStructure({
			fields: {
				__toString: inputField('__toString'),
				group_o: repeatField('group_o', 'Items', { toString: inputField('toString') }),
				other_o: repeatField('other_o', 'Other items', { title_s: inputField('title_s') })
			},
			sections: [
				{ id: 'main', title: 'Main', fields: ['__toString', 'group_o'], description: '', expandByDefault: true },
				{ id: 'extra', title: 'Extra', fields: ['other_o'], description: '', expandByDefault: true }
			]
		});
		const labels = await renderTargets({
			fieldIdPath: 'group_o.toString',
			field: inputField('toString'),
			sectionId: 'main',
			type
		});
		assert.deepEqual(labels, ['Move to "Other items"']);
	});

	it('still lists a destination that does not hold the twin', async () => {
		const type = createEmptyTypeStructure({
			fields: {
				toString: inputField('toString'),
				group_o: repeatField('group_o', 'Items', { title_s: inputField('title_s') })
			},
			sections: [{ id: 'main', title: 'Main', fields: ['toString', 'group_o'], description: '', expandByDefault: true }]
		});
		const labels = await renderTargets({
			fieldIdPath: 'toString',
			field: inputField('toString'),
			sectionId: 'main',
			type
		});
		assert.deepEqual(labels, ['Move to "Items"']);
	});
});
