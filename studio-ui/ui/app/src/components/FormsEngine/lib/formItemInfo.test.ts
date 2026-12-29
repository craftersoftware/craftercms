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
 * `formItemInfoOf` is what plugins learn about the item a form edits (B16):
 * `craftercms.formsEngine.controls.useFormItemInfo()` and a plugin validator's `ctx.item` both return it. Covers the
 * path/mode rules (the ones form controllers get), that the snapshot is frozen and holds nothing else of the host's
 * meta, and that it is the same object for the same meta, which is what keeps the hook stable across renders.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import type { FormsEngineItemMetaContextProps } from './formsEngineContext.ts';

const { folderInSite, formItemInfoOf, toPathInSite } = await import('./formItemInfo.ts');

const meta = (props: Partial<FormsEngineItemMetaContextProps>) =>
	({
		id: 'model-1',
		sourceMap: {},
		contentType: { id: '/page/article' },
		contentObject: { title_s: 'Secret' },
		contentXml: '<page/>',
		...props
	}) as FormsEngineItemMetaContextProps;

describe('formItemInfoOf', () => {
	it('gives path, pathInSite and mode, and none of the rest of the meta', () => {
		const info = formItemInfoOf(
			meta({ path: '/site/website/articles/a/index.xml', pathInSite: '/articles/', mode: 'edit' })
		);
		assert.deepEqual(info, { path: '/site/website/articles/a/index.xml', pathInSite: '/articles/', mode: 'edit' });
		assert.deepEqual(Object.keys(info).sort(), ['mode', 'path', 'pathInSite']);
	});

	it('reports a create form with no path, where the create was asked for', () => {
		assert.deepEqual(formItemInfoOf(meta({ path: null, pathInSite: '/site/website/articles', mode: 'create' })), {
			path: undefined,
			pathInSite: '/articles/',
			mode: 'create'
		});
	});

	it('keeps the mode the meta was opened with, even when it disagrees with the path', () => {
		// An existing embedded component opened from a parent that is being created has no path of its own to report,
		// and is still edited (formControllers' rule).
		assert.equal(formItemInfoOf(meta({ path: null, pathInSite: '/articles', mode: 'edit' })).mode, 'edit');
		// A repeat item opened as its own form reports its parent's path and mode.
		assert.equal(formItemInfoOf(meta({ path: '/site/website/a.xml', pathInSite: '/', mode: 'create' })).mode, 'create');
	});

	it('falls back to the path for a meta built without a mode', () => {
		assert.equal(formItemInfoOf(meta({ path: '/site/website/a.xml', pathInSite: '/' })).mode, 'edit');
		assert.equal(formItemInfoOf(meta({ path: '', pathInSite: '/' })).mode, 'create');
	});

	it('is frozen, so a plugin cannot change what another one reads', () => {
		const info = formItemInfoOf(meta({ path: '/site/website/a.xml', pathInSite: '/', mode: 'edit' }));
		assert.equal(Object.isFrozen(info), true);
		assert.throws(() => {
			(info as { path?: string }).path = '/elsewhere.xml';
		}, TypeError);
	});

	it('returns the same object for the same meta, and a new one for a new meta', () => {
		const first = meta({ path: '/site/website/a.xml', pathInSite: '/', mode: 'edit' });
		assert.equal(formItemInfoOf(first), formItemInfoOf(first));
		assert.notEqual(formItemInfoOf({ ...first, path: '/site/website/b.xml' }), formItemInfoOf(first));
	});

	// The host fills `pathInSite` two ways: an edit form with `createPathInProject(path)` (`/articles/2020/6/`), a create
	// form with the macro-processed `create.path` (`/site/website/articles/2020/6`); repeat items inherit the parent's.
	// Plugins must get one shape in every mode: no `/site/<root>`, a leading and a trailing slash.
	it('gives pathInSite one shape for edit, create and repeat items', () => {
		const edit = formItemInfoOf(
			meta({
				path: '/site/website/articles/2020/6/my-article/index.xml',
				pathInSite: '/articles/2020/6/',
				mode: 'edit'
			})
		);
		const create = formItemInfoOf(meta({ path: null, pathInSite: '/site/website/articles/2020/6', mode: 'create' }));
		assert.equal(edit.pathInSite, '/articles/2020/6/');
		assert.equal(create.pathInSite, '/articles/2020/6/');
		// A repeat item opened as its own form carries its parent's value, whichever shape that is.
		const repeatOfCreate = meta({ path: null, pathInSite: '/site/website/articles/2020/6', mode: 'create' });
		assert.equal(formItemInfoOf(repeatOfCreate).pathInSite, '/articles/2020/6/');
		const repeatOfEdit = meta({
			path: '/site/website/articles/2020/6/my-article/index.xml',
			pathInSite: '/articles/2020/6/'
		});
		assert.equal(formItemInfoOf(repeatOfEdit).pathInSite, '/articles/2020/6/');
	});

	// What a create form is opened with (`create.path`, the folder asked for) and where the saved item ends up (a page
	// as `<folder>/<name>/index.xml`, anything else as `<folder>/<name>.xml`, formUtils.tsx). The edit meta's own
	// `pathInSite` is what `createPathInProject` gives, which drops two segments, so it is wrong for non-pages.
	const sameFolderCases = [
		{
			name: 'a nested page',
			createPath: '/site/website/articles/2020/6',
			savedPath: '/site/website/articles/2020/6/my-post/index.xml',
			editMetaPathInSite: '/articles/2020/6/',
			folder: '/articles/2020/6/'
		},
		{
			name: 'a page at the site root',
			createPath: '/site/website',
			savedPath: '/site/website/my-post/index.xml',
			editMetaPathInSite: '/',
			folder: '/'
		},
		{
			name: 'the home page',
			createPath: null,
			savedPath: '/site/website/index.xml',
			editMetaPathInSite: '/',
			folder: '/'
		},
		{
			name: 'a nested component',
			createPath: '/site/components/articles/2020',
			savedPath: '/site/components/articles/2020/x.xml',
			editMetaPathInSite: '/articles/',
			folder: '/articles/2020/'
		},
		{
			name: 'a component at the root of components',
			createPath: '/site/components',
			savedPath: '/site/components/x.xml',
			editMetaPathInSite: '/',
			folder: '/'
		},
		{
			name: 'a component named index.xml (only pages have the page folder)',
			createPath: '/site/components/headers',
			savedPath: '/site/components/headers/index.xml',
			editMetaPathInSite: '/',
			folder: '/headers/'
		},
		{
			name: 'a taxonomy',
			createPath: '/site/taxonomy',
			savedPath: '/site/taxonomy/categories.xml',
			editMetaPathInSite: '/',
			folder: '/'
		}
	];

	for (const { name, createPath, savedPath, editMetaPathInSite, folder } of sameFolderCases) {
		it(`gives the same pathInSite for ${name} in create and edit forms`, () => {
			const edit = formItemInfoOf(meta({ path: savedPath, pathInSite: editMetaPathInSite, mode: 'edit' }));
			assert.equal(edit.pathInSite, folder);
			assert.equal(folderInSite(savedPath), folder);
			if (createPath !== null) {
				const create = formItemInfoOf(meta({ path: null, pathInSite: createPath, mode: 'create' }));
				assert.equal(create.pathInSite, edit.pathInSite);
			}
		});
	}

	it('falls back to the meta pathInSite for a path outside /site/<root>/', () => {
		assert.equal(folderInSite('/config/studio/site-config.xml'), null);
		assert.equal(folderInSite('/site/website'), null);
		assert.equal(folderInSite('relative/x.xml'), null);
		assert.equal(
			formItemInfoOf(meta({ path: '/static-assets/x.xml', pathInSite: '/static-assets/' })).pathInSite,
			'/static-assets/'
		);
	});

	it('normalizes pathInSite the way createPathInProject does, for any root', () => {
		assert.equal(toPathInSite('/site/components/headers'), '/headers/');
		assert.equal(toPathInSite('/site/website'), '/');
		assert.equal(toPathInSite('/site/website/'), '/');
		assert.equal(toPathInSite('/'), '/');
		assert.equal(toPathInSite('/articles/2020/6/'), '/articles/2020/6/', 'an edit value is unchanged');
		assert.equal(toPathInSite('/site/website//articles'), '/articles/');
		// Only a leading `/site/<root>` is a root: a folder named "site" inside the site stays.
		assert.equal(toPathInSite('/site/website/site/x'), '/site/x/');
		assert.equal(toPathInSite('/sites/x'), '/sites/x/');
		assert.equal(toPathInSite(''), '');
		assert.equal(toPathInSite(null), '');
		assert.equal(toPathInSite(undefined), '');
	});

	it('answers "new item, no folder" when there is no meta', () => {
		assert.deepEqual(formItemInfoOf(null), { path: undefined, pathInSite: '', mode: 'create' });
		assert.equal(formItemInfoOf(undefined), formItemInfoOf(null));
	});
});
