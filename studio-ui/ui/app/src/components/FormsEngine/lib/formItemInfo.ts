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
 * - `pathInSite`: the folder in the site the item is (or will be) in, without `/site/website` style roots
 *   (`createPathInProject`). For a new item it is where the create was asked for.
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
			pathInSite: itemMeta.pathInSite ?? '',
			mode: itemMeta.mode ?? (path ? 'edit' : 'create')
		});
		snapshots.set(itemMeta, snapshot);
	}
	return snapshot;
}
