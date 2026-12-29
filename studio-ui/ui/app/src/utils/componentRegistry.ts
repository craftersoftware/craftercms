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

// The component registry behind `components` in utils/constants. Widgets, dialogs and plugin components are plain Map
// entries. MUI icon ids (`@mui/icons-material/<Name>`) are not: registering the ~4,250 Rounded and Outlined icons
// as eager `lazy()` entries cost ~786 KB raw at startup (craftersoftware/craftercms#9658). They resolve through a
// generated name-to-loader table (env/iconLoaders.ts, see scripts/generateCode.js) that lives in its own chunk and is
// fetched on the first `get()` of an icon id.
//
// `get()` and `has()` are synchronous across the app (Widget, SystemIcon, DialogStackItemContainer, plugin
// registration), so `get()` can't wait for the table. It returns a `lazy()` component that loads the table, then the
// icon, inside the Suspense boundary the callers already render. Rejected: making `get()` async, which would change
// the registry API plugins use through `craftercms.utils.constants.components`.
//
// Icons are not Map entries, so `keys()`, `entries()`, `forEach()` and `size` no longer list them. Nothing in this
// repository enumerates the registry (checked for craftersoftware/craftercms#9658).
//
// The ten icons that the global menu renders on every page are the exception: they are registered as entries, so the
// table is not loaded for them (env/globalMenuIcons.ts, W11, ledger L180).

import { lazy, type ComponentType } from 'react';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import type WidgetRecord from '../models/WidgetRecord';

export const ICON_ID_PREFIX = '@mui/icons-material/';

export type IconModule = { default: ComponentType<SvgIconProps> };
export type IconLoaders = Record<string, () => Promise<IconModule>>;

export interface ComponentRegistryOptions {
	/** Loads the generated icon table. Defaults to the `env/iconLoaders` chunk. */
	loadIconLoaders?: () => Promise<{ default: IconLoaders }>;
	/** Creates what renders for an icon id that is not in the table. Called once per id. */
	createMissingIcon: (id: string) => ComponentType<SvgIconProps>;
}

export class ComponentRegistry extends Map<string, WidgetRecord> {
	private readonly loadIconLoaders: NonNullable<ComponentRegistryOptions['loadIconLoaders']>;
	private readonly createMissingIcon: ComponentRegistryOptions['createMissingIcon'];
	private readonly icons = new Map<string, WidgetRecord>();
	private readonly warned = new Set<string>();
	private iconLoaders: IconLoaders | undefined;
	private iconLoadersPromise: Promise<IconLoaders> | undefined;
	// The current table load as seen by `resolves()`: settles (never rejects) with it, and `iconLoadFailed` is set when
	// it rejected. Both are replaced when a new load starts.
	private iconLoadersSettled: Promise<void> | undefined;
	private iconLoadFailed = false;

	constructor({ loadIconLoaders = () => import('../env/iconLoaders'), createMissingIcon }: ComponentRegistryOptions) {
		super();
		this.loadIconLoaders = loadIconLoaders;
		this.createMissingIcon = createMissingIcon;
	}

	get(id: string): WidgetRecord | undefined {
		const registered = super.get(id);
		if (registered !== undefined || !isIconId(id)) return registered;
		let icon = this.icons.get(id);
		if (!icon) {
			icon = lazy(() => this.loadIcon(id)) as WidgetRecord;
			this.icons.set(id, icon);
		}
		return icon;
	}

	// For render paths (Widget, DialogStackItemContainer). Before the table is loaded every icon-shaped id is reported
	// as present, since the answer needs the table, so the caller goes on to `get()`. Once it is loaded, the answer is
	// exact. Entries set explicitly (e.g. by plugins) always win.
	has(id: string): boolean {
		if (super.has(id)) return true;
		if (!isIconId(id)) return false;
		return this.iconLoaders ? Object.hasOwn(this.iconLoaders, id) : true;
	}

	/**
	 * Whether `get(id)` gives a component of its own, as opposed to nothing or the missing-icon fallback: an entry set
	 * explicitly, or an icon id that is in the table. Unlike `has()`, it is exact for icon-shaped ids before the table
	 * has loaded: it then returns the pending table load (one promise shared by all callers), and the answer is a
	 * boolean once it settles. React callers pass the promise to `use()` to suspend until then.
	 *
	 * For callers that have another way to resolve an id when the registry can't. Widget uses it so that a widget with
	 * a `plugin` descriptor loads its plugin for any id the registry doesn't resolve, including an icon-shaped id that
	 * is not in the table, while table icons keep taking precedence over the plugin, as they did when they were
	 * registered eagerly (craftersoftware/craftercms#9658, W11).
	 *
	 * A failed table load counts as "not resolved": the promise settles rather than rejects (a rejection passed to
	 * `use()` would go to the error boundary and skip the plugin), and the answer is `false` until a new load starts,
	 * so Widget falls back to the plugin or its "Plugin load failed" state. `resolves()` doesn't start that new load
	 * itself, or every render after a failure would refetch the chunk; the next `get()` of an icon id does, as before.
	 */
	resolves(id: string): boolean | Promise<unknown> {
		if (super.has(id)) return true;
		if (!isIconId(id)) return false;
		if (this.iconLoaders) return Object.hasOwn(this.iconLoaders, id);
		if (this.iconLoadFailed) return false;
		this.getIconLoaders();
		// Set by getIconLoaders() together with the load it starts or already has.
		return this.iconLoadersSettled as Promise<void>;
	}

	/**
	 * Whether `set()` was called for the id. Unlike `has()` it ignores the icon table, so it is what registration must
	 * use for duplicate checks: before the table loads `has()` is optimistic for every icon-shaped id, which would make
	 * a plugin that registers its own component under an icon id look like a duplicate.
	 */
	isRegistered(id: string): boolean {
		return super.has(id);
	}

	private getIconLoaders(): Promise<IconLoaders> {
		// One promise shared by all the first `get()` callers. Cleared on failure so a later render can retry.
		if (!this.iconLoadersPromise) {
			this.iconLoadFailed = false;
			this.iconLoadersPromise = this.loadIconLoaders().then(
				(module) => (this.iconLoaders = module.default),
				(error) => {
					this.iconLoadersPromise = undefined;
					this.iconLoadFailed = true;
					throw error;
				}
			);
			// One object per load, so React's `use()` sees the same promise on every render while it is pending.
			this.iconLoadersSettled = this.iconLoadersPromise.then(
				() => undefined,
				() => undefined
			);
		}
		return this.iconLoadersPromise;
	}

	private async loadIcon(id: string): Promise<IconModule> {
		try {
			const loaders = await this.getIconLoaders();
			if (!Object.hasOwn(loaders, id)) {
				if (!this.warned.has(id)) {
					this.warned.add(id);
					console.warn(`Icon "${id}" was not found in the icon registry. Rendering a fallback icon.`);
				}
				return { default: this.createMissingIcon(id) };
			}
			return await loaders[id]();
		} catch (error) {
			// React caches a rejected `lazy()` for good. Dropping it lets the next `get()` build a new one and retry.
			this.icons.delete(id);
			throw error;
		}
	}
}

function isIconId(id: string): boolean {
	return typeof id === 'string' && id.startsWith(ICON_ID_PREFIX);
}
