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

import type { FormControllerMode } from '../formControllers/types';
import type { FormsEngineItemMetaContextProps } from './formsEngineContext';

/**
 * Where the item a form edits lives, and whether it is being created or edited: what a plugin control
 * (`craftercms.formsEngine.controls.useFormItemInfo()`) and a plugin validator (`ValidatorContext.item`) may know about
 * the item. Public contract, read only and frozen.
 *
 * Why (proof-run inventory B16, craftersoftware/craftercms#9655): built-in controls read the item's path from the
 * host's internal contexts (`FileName`, `NodeSelector`, `PageNavOrder` use `useItemMetaContext`), but a plugin
 * had no way to. The case that found it is a plugin URL/slug control: it shows a prefix that follows from where the
 * item lives (`pathInSite`), and its validator checks that the URL isn't already used by another item, which needs
 * the item's own `path` to skip it, and `mode` because a new item has no path to skip.
 *
 * The rules are the ones form controllers already get (`FormControllerRelevanceContext`, formControllers/types.ts),
 * so a controller and a control in the same form agree:
 * - `path`: the item's path when it exists; `undefined` while it is being created. A repeat item opened as its own
 *   form and an embedded component report the path of the item that contains them.
 * - `pathInSite`: the folder in the site the item is (or will be) in, without the `/site/website` (`/site/components`,
 *   ...) root, with a leading and a trailing slash, `/` at the top. It is the same folder in create and edit forms:
 *   the folder a create was asked for is the one the saved item is in. A page `/site/website/articles/2020/6/my-post/`
 *   `index.xml` and a component `/site/components/articles/2020/6/x.xml` both give `/articles/2020/6/`. See
 *   `folderInSite` and `toPathInSite`.
 * - `mode`: `'create'` or `'edit'`, how the form was opened. An existing embedded component is `'edit'`, a repeat
 *   item opened as its own form has the mode of the form it belongs to. That is the mode in the component's or item's
 *   own form: when the parent validates them in place (validators.ts, the nested runs), the snapshot is the parent's,
 *   mode included, so a validator that branches on `mode` can see either (documented in the plugin guide).
 */
export interface FormItemInfo {
	readonly path: string | undefined;
	readonly pathInSite: string;
	readonly mode: FormControllerMode;
}

// When there is no item (a form that is still preparing, or a validation run outside an item form). A plugin then
// sees "new item, no folder", the same answer a create form gives before it knows where it saves.
const noItem: FormItemInfo = Object.freeze({ path: undefined, pathInSite: '', mode: 'create' });

// One snapshot per item meta object. The host replaces the meta as a whole (never edits it in place), so the cache
// can't go stale, and a control re-rendering or a validator re-running gets the very same object: `useFormItemInfo()`
// is stable across renders, which keeps it safe in a plugin's effect and memo dependencies.
const snapshots = new WeakMap<FormsEngineItemMetaContextProps, FormItemInfo>();

/**
 * The item meta's `pathInSite` in the one shape the contract promises: no `/site/<root>`, a leading and a trailing
 * slash.
 *
 * Why here: a create form's meta holds the macro-processed `create.path` (FormsEngine.tsx, the create branch), the
 * full `/site/website/articles/2020/6`, and a repeat item inherits its parent's. Built-in code reads that shape as it
 * is (`createPath`, the create header, `FileName`'s base path in validators.ts), so the meta keeps it, and only the
 * plugin snapshot is normalized. Idempotent: `/articles/2020/6/` passes through unchanged. Empty stays empty (no folder
 * known).
 */
export function toPathInSite(pathInSite: string | null | undefined): string {
	if (!pathInSite) return '';
	// `/site/website`, `/site/components`, ...: `/site` and the root folder after it, as `createPathInProject` drops
	// them.
	const inSite = pathInSite.replace(/^\/site\/[^/]+(?=\/|$)/, '');
	return `/${inSite}/`.replace(/\/+/g, '/');
}

/**
 * The folder in the site that holds the item at `path`, in the `toPathInSite` shape, or null when `path` isn't under
 * `/site/<root>/`. A page is `<folder>/<page-name>/index.xml` under `/site/website`: its folder is the one above its
 * own (`/site/website/articles/my-post/index.xml` gives `/articles/`, `/site/website/index.xml` gives `/`). Anything
 * else (components, taxonomy, ...) is a file in its folder (`/site/components/articles/x.xml` gives `/articles/`).
 *
 * Why not the edit meta's `pathInSite`: that is `createPathInProject(path)` (formUtils.tsx), which always drops the
 * last two segments, as for a page, so a component at `/site/components/articles/2020/x.xml` reads `/articles/` in
 * edit while its create form had `/articles/2020/`. `FileName` and `NodeSelector` read that value as it is, so it
 * stays, and plugins get this one instead.
 */
export function folderInSite(path: string): string | null {
	const [empty, site, root, ...rest] = path.split('/');
	if (empty !== '' || site !== 'site' || !root || rest.length === 0) return null;
	const fileName = rest.pop();
	if (root === 'website' && fileName === 'index.xml') rest.pop();
	return toPathInSite(`/${rest.join('/')}`);
}

/**
 * The plugin-facing snapshot of a form's item meta. Derived, never stored: the host's meta stays the one source.
 * `mode` falls back to the path (an item with a path is being edited) for a meta built without one, as tests do.
 */
export function formItemInfoOf(itemMeta: FormsEngineItemMetaContextProps | null | undefined): FormItemInfo {
	if (!itemMeta) return noItem;
	let snapshot = snapshots.get(itemMeta);
	if (!snapshot) {
		const path = itemMeta.path || undefined;
		snapshot = Object.freeze({
			path,
			// An existing item's folder comes from its path, the same rule a create form's folder follows; a new item
			// (no path yet) has only where the create was asked for.
			pathInSite: (path && folderInSite(path)) ?? toPathInSite(itemMeta.pathInSite),
			mode: itemMeta.mode ?? (path ? 'edit' : 'create')
		});
		snapshots.set(itemMeta, snapshot);
	}
	return snapshot;
}
