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
 * Covers how the dialog stack reducer treats a second content form (craftersoftware/craftercms#9655, spec W5 and W13:
 * `showContentForm`, `showEditDialog` and `openContentForm` all push a `FormsEngineDialog`). A form for the target of one
 * that is already open brings that one up instead of stacking another: an edit is the same target for the same item path,
 * a creation for the same folder and content type. Creations used to be compared by `update?.path`, which a creation
 * does not have, so a creation request for another folder or content type was dropped in favour of the form already
 * open.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../test/registerTsLoader.mjs';
// The loader above has to be registered before the reducer's extensionless imports are resolved.
const { default: reducer } = await import('./dialogStack.ts');
const { pushDialog } = await import('../actions/dialogStack.ts');

const form = (id: string, formProps: Record<string, unknown>) =>
	pushDialog({
		id,
		component: 'craftercms.components.FormsEngineDialog',
		props: { formProps }
	});
const edit = (id: string, path: string) => form(id, { update: { path } });
const create = (id: string, path: string, contentTypeId: string) => form(id, { create: { path, contentTypeId } });
const stackOf = (...actions: ReturnType<typeof pushDialog>[]) =>
	actions.reduce((state, action) => reducer(state, action), reducer(undefined, { type: '@@init' }));

describe('dialogStack: a second form for the same target', () => {
	it('brings the open edit form up instead of stacking another, and stacks an edit of another item', () => {
		const same = stackOf(edit('a', '/site/website/a.xml'), edit('b', '/site/website/a.xml'));
		assert.deepEqual(same.ids, ['a']);
		const other = stackOf(edit('a', '/site/website/a.xml'), edit('b', '/site/website/b.xml'));
		assert.deepEqual(other.ids, ['a', 'b']);
	});

	it('stacks a second creation form even when one for the same folder and content type is already open', () => {
		const state = stackOf(create('a', '/site/website', '/page/article'), create('b', '/site/website', '/page/article'));
		assert.deepEqual(state.ids, ['a', 'b']);
	});

	it('stacks a creation for another folder or another content type', () => {
		const folder = stackOf(
			create('a', '/site/website', '/page/article'),
			create('b', '/site/website/blog', '/page/article')
		);
		assert.deepEqual(folder.ids, ['a', 'b']);
		const type = stackOf(create('a', '/site/website', '/page/article'), create('b', '/site/website', '/page/home'));
		assert.deepEqual(type.ids, ['a', 'b']);
	});

	it('does not mistake a creation for an edit of the item at its folder path', () => {
		const state = stackOf(edit('a', '/site/website'), create('b', '/site/website', '/page/article'));
		assert.deepEqual(state.ids, ['a', 'b']);
	});

	it('stacks a CodeEditorDialog while a FormsEngineDialog is open without throwing', () => {
		const codeEditor = pushDialog({
			id: 'code',
			component: 'craftercms.components.CodeEditorDialog',
			props: { path: '/scripts/rest/hello.get.groovy' }
		});
		const state = stackOf(edit('form', '/site/website/a.xml'), codeEditor);
		assert.deepEqual(state.ids, ['form', 'code']);
	});
});
