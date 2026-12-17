/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import { firstValueFrom } from 'rxjs';
import { fetchVersion } from './monitoring';

/**
 * Everything plugin loading (`importPlugin` in services/plugin.ts) needs from outside, in one place so that it can be
 * replaced: by the tests, and by the lazy legacy global of craftersoftware/craftercms#9656, which fills in
 * `loadLegacyGlobal`. It is a module of its own, not an export of services/plugin.ts, because every export of that
 * module is published on the legacy `craftercms.services.plugin` global; this one is not for plugins (#9655).
 * @internal
 */
export const pluginLoaderEnv = {
	/**
	 * Whether the legacy global (`craftercms.libs`, `craftercms.components` and the rest of what plugins built before
	 * `@craftercms/vite-plugin-studio` read from `window.craftercms`) is there. Studio publishes it at startup today, so
	 * this is always true until #9656 makes it lazy; the manifest check in `ensureLegacyGlobalFor` (services/pluginStamp.ts) is dormant
	 * until then.
	 */
	isLegacyGlobalLoaded: (): boolean => Boolean((globalThis as { craftercms?: { libs?: unknown } }).craftercms?.libs),
	/** Publishes the legacy global. Nothing to do while Studio publishes it at startup; #9656 replaces this. */
	loadLegacyGlobal: async (): Promise<void> => {},
	importModule: (url: string): Promise<unknown> => import(/* @vite-ignore */ url),
	/** The running Studio's version (`x.y.z`), or undefined when it can't be known. See {@link readStudioVersion}. */
	getStudioVersion: (): Promise<string | undefined> => readStudioVersion()
};

let fetchedStudioVersion: Promise<string | undefined>;

/**
 * The running Studio's version for the build check. The Redux env state usually has it already (the launcher, the
 * global nav and Plugin Management ask for it through `useSystemVersion`), so the monitoring endpoint is only asked,
 * once, when nothing has asked yet. Never rejects. The store is imported lazily: `state/store` pulls in every epic, and
 * this module has to stay loadable without them (in plugin hosts and in the unit tests).
 */
function readStudioVersion(): Promise<string | undefined> {
	return import('../state/store')
		.then(
			({ getStoreSync }) => getStoreSync()?.getState().env.version ?? undefined,
			() => undefined
		)
		.then(
			(known) =>
				known ??
				(fetchedStudioVersion ??= firstValueFrom(fetchVersion()).then(
					// Same normalisation as the env reducer's `version`.
					({ packageVersion }) => packageVersion.replace('-SNAPSHOT', ''),
					() => undefined
				))
		);
}
