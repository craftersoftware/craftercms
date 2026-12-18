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
 * The plugin contract of `@craftercms/studio-ui` (craftersoftware/craftercms#9655; spec W4, decision D1; ledger L81,
 * L84, L113): the modules a plugin may import and rely on across 5.x. This file is the one place they are listed;
 * everything else is derived from it:
 * - `craftercms.modules` (env/modules.ts) serves exactly these paths at runtime, from Studio's own instances, through
 *   the COMMITTED table `env/contractModules.generated.ts`, which `yarn contract:generate` (ui/app) writes from this
 *   file (scripts/contractModules.mjs). Adding a path is therefore: edit this file, run that command, commit both;
 * - scripts/package.js writes `contract.json` and the explicit entries of the npm `exports` map from it
 *   (scripts/packageExports.mjs);
 * - `@craftercms/vite-plugin-studio` reads that `contract.json` from the installed package to decide which
 *   `@craftercms/studio-ui/...` imports to read from Studio and which names each one exports (its src/contract.mjs).
 * env/pluginContract.test.ts fails when the registry, the real modules or the generated files drift from this list,
 * the generated table included, with the command to run.
 *
 * Each entry:
 * - `path`: the import path inside the package (`hooks/useActiveSiteId` is imported as
 *   `@craftercms/studio-ui/hooks/useActiveSiteId`). It names a file or a folder with an index under `src/`.
 * - `since`: the `@craftercms/studio-ui` npm version that added it to the contract. npm versions run one major ahead
 *   of the product here: npm 6.0.0 is CrafterCMS 5.0 (ledger L18, L162).
 * - `exports`: every name the module exports, `default` included. They are part of the contract because a bundler
 *   that reads the module from Studio cannot look inside it (Rolldown, Vite 8, has no `syntheticNamedExports`; spec W6),
 *   so the preset declares these names on the module it stands in with. Adding a name here is adding public API; the
 *   test fails when a module exports a name that is not listed, or stops exporting one that is.
 *
 * - `beta`: optional; the names in `exports` that are NOT yet stable (see "Stability" below). Every name not listed is
 *   stable. Most entries have no such field, so adding an entry stays a one-file, one-object change.
 *
 * Stability (owner's decision, decided 15 Dec 2026 (#9655), from a comparison with Backstage, VS Code, WordPress,
 * Directus and Contentful; D1 freezes the v1 contract until CrafterCMS 6.0). "CrafterCMS" below is the product; "npm" is this
 * package, whose 6.x ships in CrafterCMS 5.x:
 * - a stable export is frozen until CrafterCMS 6.0: no breaking change in CrafterCMS 5.x (precedent: VS Code's stable `vscode` API, and
 *   WordPress's backward-compatibility promise for its public functions);
 * - a `beta` export is provided by Studio, may change within CrafterCMS 5.x with a note in the changelog, and graduates to stable
 *   (the name leaves `beta`) by CrafterCMS 6.0 (precedent: Backstage's `@alpha` and `@beta` release tags in API reports, and VS
 *   Code's proposed APIs). The preset prints a build warning, once per export per build, when a plugin imports one, and
 *   never fails the build (a plugin must be able to use a beta export knowingly);
 * - a breaking change to anything in the contract is marked **BREAKING** in the changelog.
 * The per-EXPORT granularity (and not a per-entry flag) is the point: `utils/dialogs` has eleven stable exports and two
 * beta ones, and an entry-wide flag would either hide the beta ones or demote the stable ones. The source of each beta
 * export carries a `@beta` JSDoc tag, and env/pluginContract.test.ts checks that every beta name is a real export of
 * its entry. `contract.json` carries the list (scripts/packageExports.mjs), which the preset reads.
 *
 * Adding or removing a path is a public API decision (spec D1): record it in the build spec's W4 item. Removing one is a
 * breaking change for plugins (npm major). What is not here (the rest of the package) still resolves through the
 * `./*` wildcard of the `exports` map for all of 5.x (ledger L114), but plugins built with the preset bundle it, with a
 * warning, instead of sharing Studio's copy. The modules behind the legacy `craftercms.services`, `utils` and
 * `components` namespaces are NOT listed here: the registry answers them from that global, and `contract.json` lists
 * them apart, in its `legacy` section, as provided by Studio but not stable (owner's decision of 14 Dec 2026: the D15
 * "legacy bucket" is pulled forward from W8 to before GA; D17's separate "legacy chunk" is dropped).
 *
 * Plain JavaScript (`.mjs`) and no imports, so the packaging script (CommonJS, run by Node on the build output) and the
 * preset can load it as is, and Studio's bundle can import it.
 */

/** The npm package the paths below belong to; a plugin imports `${studioUiPackageName}/${path}`. */
export const studioUiPackageName = '@craftercms/studio-ui';

/**
 * @typedef {object} ContractModule
 * @property {string} path Import path inside the package, without the package name and without an extension.
 * @property {string} since The `@craftercms/studio-ui` npm version that added it to the contract.
 * @property {ReadonlyArray<string>} exports Every name the module exports, `default` included.
 * @property {ReadonlyArray<string>} [beta] The names in `exports` that are beta: provided, but they may change within CrafterCMS 5.x
 *   (decided 15 Dec 2026, #9655; see "Stability" above). Anything not listed is stable.
 * @property {boolean} [lazy] The module only exports React components, which Studio loads on first render instead of
 *   at startup (spec W4; owner's decision of 14 Dec 2026). `contractModules.generated.ts` then has no static import for
 *   it, but `React.lazy` wrappers that `import()` it. Only components can be lazy: a hook or a function is called while
 *   the plugin renders, so it can't wait for a chunk. env/pluginContract.test.ts checks that every listed export of a
 *   lazy entry is a component of the module. The preset needs nothing from it (it is also in `contract.json`).
 */

/** @type {ReadonlyArray<ContractModule>} */
export const contract = Object.freeze([
	// Hooks that read Studio's store (spec W4: the 12 hooks of D1). A plugin must use Studio's instance, under Studio's
	// redux Provider; a bundled copy reads the same store only by accident of the shared `react-redux`.
	{ path: 'hooks/useActiveSiteId', since: '6.0.0', exports: ['default', 'useActiveSiteId'] },
	{ path: 'hooks/useActiveSite', since: '6.0.0', exports: ['default', 'useActiveSite'] },
	{ path: 'hooks/useActiveUser', since: '6.0.0', exports: ['default', 'useActiveUser'] },
	{ path: 'hooks/useEnv', since: '6.0.0', exports: ['default', 'useEnv'] },
	{ path: 'hooks/useCurrentPreviewItem', since: '6.0.0', exports: ['default', 'useCurrentPreviewItem'] },
	{ path: 'hooks/usePreviewGuest', since: '6.0.0', exports: ['default', 'usePreviewGuest'] },
	{ path: 'hooks/useContentTypes', since: '6.0.0', exports: ['default', 'useContentTypes'] },
	{ path: 'hooks/useContentTypeList', since: '6.0.0', exports: ['default', 'useContentTypeList'] },
	{ path: 'hooks/useContentItem', since: '6.0.0', exports: ['default', 'useContentItem'] },
	{ path: 'hooks/useRoles', since: '6.0.0', exports: ['default', 'useRoles'] },
	{ path: 'hooks/usePermissionsBySite', since: '6.0.0', exports: ['default', 'usePermissionsBySite'] },
	{ path: 'hooks/useSiteList', since: '6.0.0', exports: ['default', 'useSiteList'] },
	// The message bus getters (spec W5, ledger L135): the Subjects are module-level singletons, so a bundled copy would
	// be a second, silent bus. Studio's own action types on the bus are not contract.
	{
		path: 'utils/subjects',
		since: '6.0.0',
		exports: ['getGuestToGuestBus', 'getGuestToHostBus', 'getHostToGuestBus', 'getHostToHostBus']
	},
	// The Promise-returning dialog helpers (spec W5). They push on Studio's dialog stack and read Studio's store, so a
	// bundled copy would open nothing.
	{
		path: 'utils/dialogs',
		since: '6.0.0',
		// openContentForm and ContentFormError are new in 5.0 and their shape may still move (decided 15 Dec 2026, #9655);
		// the other eleven helpers are stable.
		beta: ['openContentForm', 'ContentFormError'],
		exports: [
			'ContentFormError',
			'generateDialogId',
			'openBrowseFilesDialog',
			'openCodeEditor',
			'openConfirmDialog',
			'openContentForm',
			'openDependenciesDialog',
			'openErrorDialog',
			'openHistoryDialog',
			'openPathSelector',
			'openPreviewDialog',
			'openPublishDialog',
			'openWidgetDialog'
		]
	},
	// The typing helper for plugin descriptors (spec W2).
	{ path: 'utils/definePlugin', since: '6.0.0', exports: ['default', 'definePlugin'] }
]);

/**
 * Subpaths of the shared libraries (spec D3) that `craftercms.modules` does not serve, although the preset shares their
 * package with its subpaths (#9655, spec W4; decision D-56). Studio answers a deep `@mui/*` import from the package's
 * barrel (`fromBarrel` in env/modules.ts), which is only right when the barrel has what the file exports: these files
 * have a default export the barrel lacks under any name `fromBarrel` tries, or (answered with the barrel itself) named
 * exports it lacks. Answering them would hand a plugin the barrel, or `undefined` members, with no error.
 *
 * `contract.json` lists them (as `notProvided`), so the preset fails the build of a plugin that imports one, naming it;
 * at runtime the registry returns `undefined` for them, so a plugin built without that check fails at load by name too.
 * They are not imported one by one to serve them because the registry is synchronous: everything it serves is in
 * Studio's startup bundle, and none of these is needed by Studio itself. Serving any of them later is an addition, not
 * a breaking change. A subpath that is safe to bundle goes in {@link bundledSubpaths} instead, so that a plugin can use
 * it.
 *
 * Kept complete for the installed MUI by env/modules.test.ts, which checks every subpath in the packages' `exports`
 * against this list and {@link bundledSubpaths}.
 * @type {ReadonlyArray<string>}
 */
export const unprovidedSubpaths = Object.freeze([
	'@mui/material/ButtonBase/TouchRipple',
	'@mui/material/DefaultPropsProvider',
	'@mui/material/useLazyRipple',
	'@mui/material/zero-styled',
	'@mui/system/DefaultPropsProvider',
	'@mui/system/InitColorSchemeScript',
	'@mui/system/cssGrid',
	'@mui/system/cssVars',
	'@mui/system/memoize',
	'@mui/system/merge',
	'@mui/system/propsToClassKey',
	'@mui/utils/appendOwnerState',
	'@mui/utils/isHostComponent',
	'@mui/utils/mergeSlotProps',
	'@mui/utils/omitEventHandlers',
	'@mui/utils/useLocalStorageState',
	'@mui/utils/useRovingTabIndex'
]);

/**
 * Subpaths of the shared libraries that the preset bundles into the plugin, although their package is shared (#9655,
 * spec W4; decision D-58, which supersedes the locale part of D-56). `contract.json` lists them (as `bundled`): the
 * preset resolves an import of one like any other dependency, and its build check for a bundled copy of a shared
 * library exempts the files under them, and only those.
 *
 * Only a subpath that is pure data, with no React context and no module-level state that must be one per page, belongs
 * here, because a second copy of such a module is harmless. `@mui/material/locale` is that: 59 translation objects and
 * `buildFormatNumber` (`Intl.NumberFormat`). It is bundled instead of served because the registry is synchronous (see
 * {@link unprovidedSubpaths}: its ~130 kB of source would sit in Studio's startup bundle), and a plugin that
 * imports `{ esES }` ends up with about 2 kB of it after tree-shaking.
 *
 * Why Studio owns this list and a plugin author can't extend it (no preset option in 5.0): whether a subpath is safe
 * to bundle depends on the library version Studio ships, which a plugin's author doesn't see. A stateful subpath that
 * was bundled would duplicate the library's context or singletons next to Studio's, and an author option would turn off
 * the build check that catches exactly that. Adding a subpath later is an addition, not a breaking change. It must not
 * also be in {@link unprovidedSubpaths}.
 *
 * Serving these on demand through a Studio loader was considered and rejected for now: it needs an async registry API
 * to save a few kB per plugin (D-58).
 * @type {ReadonlyArray<string>}
 */
export const bundledSubpaths = Object.freeze(['@mui/material/locale']);
