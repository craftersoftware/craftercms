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
 * `formItemInfoOf` is what plugins learn about the item a form edits (B16): `craftercms.formsEngine.controls.useFormItemInfo()`
 * and a plugin validator's `ctx.item` both return it. Covers the path/mode rules (the ones form controllers get), that
 * the snapshot is frozen and holds nothing else of the host's meta, and that it is the same object for the same meta,
 * which is what keeps the hook stable across renders.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../test/registerTsLoader.mjs';
import type { FormsEngineItemMetaContextProps } from './formsEngineContext.ts';

const { formItemInfoOf } = await import('./formItemInfo.ts');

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
			meta({ path: '/site/website/articles/a/index.xml', pathInSite: '/articles/a', mode: 'edit' })
		);
		assert.deepEqual(info, { path: '/site/website/articles/a/index.xml', pathInSite: '/articles/a', mode: 'edit' });
		assert.deepEqual(Object.keys(info).sort(), ['mode', 'path', 'pathInSite']);
	});

	it('reports a create form with no path, where the create was asked for', () => {
		assert.deepEqual(formItemInfoOf(meta({ path: null, pathInSite: '/articles', mode: 'create' })), {
			path: undefined,
			pathInSite: '/articles',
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

	it('answers "new item, no folder" when there is no meta', () => {
		assert.deepEqual(formItemInfoOf(null), { path: undefined, pathInSite: '', mode: 'create' });
		assert.equal(formItemInfoOf(undefined), formItemInfoOf(null));
	});
});
