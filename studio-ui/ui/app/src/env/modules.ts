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
 * `craftercms.modules`: the modules Studio lends to plugins built with `@craftercms/vite-plugin-studio`
 * (craftersoftware/craftercms#9655; spec W4 creates it, D3 and D5 define what it carries, ledger L151).
 *
 * Why it exists: a plugin must run on the one copy of React, MUI and the rest that Studio runs, or hooks and contexts
 * (`IntlProvider`, the redux `Provider`, MUI's theme) break across the two copies. The preset leaves those imports out
 * of the plugin and, when the plugin file evaluates, reads each one with `craftercms.modules.get(specifier)`
 * (`readShared` in ui/vite-plugin-studio/src/registry.mjs). This file is Studio's side of that contract; the preset's
 * list of specifiers is `sharedLibraries` in ui/vite-plugin-studio/src/shared.mjs, and
 * utils/pluginSharedLibraries.test.ts fails when the two drift apart.
 *
 * What it answers, keyed by the import specifier a plugin wrote:
 * - the shared libraries (D3), as the module namespace Studio imports itself, so `useState` and every other member is
 *   the same function in the plugin and in Studio. Compare members, not namespace objects: bundlers may wrap them;
 * - the contract modules (D1): the `@craftercms/studio-ui/...` paths a plugin may import, as listed in
 *   env/pluginContract.mjs (the file the npm `exports` map and `contract.json` are generated from too);
 * - deep imports of the packages Studio ships as one barrel (`@mui/material/Button`), derived from that barrel.
 *
 * The registry is synchronous because the plugin reads it while it evaluates, so everything it serves is imported by
 * this file and is therefore already in Studio's main bundle. Making that lazy, and adding the legacy namespaces
 * (`craftercms.services`, `utils` and `components`) behind it, is W8; `get` returns `undefined` for anything it does not
 * provide, which the preset turns into an error naming the specifier.
 *
 * It is a member of the `craftercms` global (`env/craftercms.ts`), published with it before any plugin is imported.
 */

import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as jsxDevRuntime from 'react/jsx-dev-runtime';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as ReactIntl from 'react-intl';
import * as ReactRedux from 'react-redux';
import * as rxjs from 'rxjs';
import * as rxjsOperators from 'rxjs/operators';
import * as rxjsAjax from 'rxjs/ajax';
import * as rxjsWebSocket from 'rxjs/webSocket';
import * as rxjsFetch from 'rxjs/fetch';
import * as MuiMaterial from '@mui/material';
import * as muiColors from '@mui/material/colors';
import * as MuiSystem from '@mui/system';
import * as MuiUtils from '@mui/utils';
import * as emotionReact from '@emotion/react';
import * as emotionReactJsxRuntime from '@emotion/react/jsx-runtime';
import * as emotionReactJsxDevRuntime from '@emotion/react/jsx-dev-runtime';
import * as emotionStyled from '@emotion/styled';
import * as emotionStyledBase from '@emotion/styled/base';
import * as emotionCss from '@emotion/css';
import * as emotionCssCreateInstance from '@emotion/css/create-instance';
import * as emotionCache from '@emotion/cache';
import * as useActiveSiteId from '../hooks/useActiveSiteId';
import * as useActiveSite from '../hooks/useActiveSite';
import * as useActiveUser from '../hooks/useActiveUser';
import * as useEnv from '../hooks/useEnv';
import * as useCurrentPreviewItem from '../hooks/useCurrentPreviewItem';
import * as usePreviewGuest from '../hooks/usePreviewGuest';
import * as useContentTypes from '../hooks/useContentTypes';
import * as useContentTypeList from '../hooks/useContentTypeList';
import * as useContentItem from '../hooks/useContentItem';
import * as useRoles from '../hooks/useRoles';
import * as usePermissionsBySite from '../hooks/usePermissionsBySite';
import * as useSiteList from '../hooks/useSiteList';
import * as subjects from '../utils/subjects';
import * as dialogs from '../utils/dialogs';
import * as definePlugin from '../utils/definePlugin';
import { contract, studioUiPackageName } from './pluginContract.mjs';

/** A module namespace object: what `import * as x from '...'` gives, or an object shaped like one. */
export type PluginModule = Record<string, unknown>;

export interface PluginModuleRegistry {
	/** The module for `specifier`, or `undefined` when Studio does not provide it to plugins. */
	get(specifier: string): PluginModule | undefined;
	has(specifier: string): boolean;
}

// The namespace of each contract path (env/pluginContract.mjs). The imports have to be static, so that the modules are
// in the main bundle when a plugin reads them synchronously, which is why the paths appear here a second time; the
// contract test fails when this table and the contract file list different paths. Exported for that test only.
export const contractModules: Readonly<Record<string, PluginModule>> = {
	'hooks/useActiveSiteId': useActiveSiteId,
	'hooks/useActiveSite': useActiveSite,
	'hooks/useActiveUser': useActiveUser,
	'hooks/useEnv': useEnv,
	'hooks/useCurrentPreviewItem': useCurrentPreviewItem,
	'hooks/usePreviewGuest': usePreviewGuest,
	'hooks/useContentTypes': useContentTypes,
	'hooks/useContentTypeList': useContentTypeList,
	'hooks/useContentItem': useContentItem,
	'hooks/useRoles': useRoles,
	'hooks/usePermissionsBySite': usePermissionsBySite,
	'hooks/useSiteList': useSiteList,
	'utils/subjects': subjects,
	'utils/dialogs': dialogs,
	'utils/definePlugin': definePlugin
};

// Every module served by its exact specifier (a Map, so `constructor` and the like are not found). Both parts are what
// plugins may rely on, so adding an entry is a public API decision (spec D1 for the contract, D3 for the libraries) and
// removing one is a breaking change.
const provided = new Map<string, PluginModule>([
	...Object.entries<PluginModule>({
		// Shared libraries (D3). Subpaths are listed where Studio imports the real module; deep MUI paths come from the
		// barrels below.
		react: React,
		'react/jsx-runtime': jsxRuntime,
		'react/jsx-dev-runtime': jsxDevRuntime,
		'react-dom': ReactDOM,
		'react-dom/client': ReactDOMClient,
		'react-intl': ReactIntl,
		'react-redux': ReactRedux,
		rxjs,
		'rxjs/operators': rxjsOperators,
		'rxjs/ajax': rxjsAjax,
		'rxjs/webSocket': rxjsWebSocket,
		'rxjs/fetch': rxjsFetch,
		'@mui/material': MuiMaterial,
		// A real module because `import { red } from '@mui/material/colors'` needs the palette's own names, which the
		// barrel only has under `colors`.
		'@mui/material/colors': muiColors,
		'@mui/system': MuiSystem,
		'@mui/utils': MuiUtils,
		'@emotion/react': emotionReact,
		'@emotion/react/jsx-runtime': emotionReactJsxRuntime,
		'@emotion/react/jsx-dev-runtime': emotionReactJsxDevRuntime,
		'@emotion/styled': emotionStyled,
		// The file `@emotion/styled` itself is built on, so this adds nothing to Studio's bundle.
		'@emotion/styled/base': emotionStyledBase,
		'@emotion/css': emotionCss,
		'@emotion/css/create-instance': emotionCssCreateInstance,
		'@emotion/cache': emotionCache
	}),
	// Contract modules (D1): exactly the paths of the contract file, so the registry, the npm `exports` map and
	// `contract.json` can't list different modules (env/pluginContract.test.ts). A plugin that imports one gets Studio's
	// instance, which is what makes the store-backed hooks work under Studio's providers.
	...contract.map(({ path }): [string, PluginModule] => [`${studioUiPackageName}/${path}`, contractModules[path]])
]);

// Packages whose files Studio does not import one by one: a deep import of one of them (`@mui/material/Button`,
// `@mui/utils/useId`) is answered from the package's barrel, so it shares members with the barrel Studio uses.
const barrels = new Map<string, PluginModule>([
	['@mui/material', MuiMaterial],
	['@mui/system', MuiSystem],
	['@mui/utils', MuiUtils]
]);

// Deep imports whose default export the barrel doesn't have under any name `fromBarrel` tries (MUI keeps them out of
// the root). Answering them with the barrel would hand the plugin the barrel as the default; they are not provided, so a
// plugin fails at load by name instead. Kept complete by env/modules.test.ts, which checks every subpath in the
// packages' `exports`.
const notInBarrel = new Set([
	'@mui/material/ButtonBase/TouchRipple',
	'@mui/material/DefaultPropsProvider',
	'@mui/material/useLazyRipple',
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
	'@mui/utils/useLocalStorageState'
]);

// `@scope/package/path` or `package/path`: the package, then the path inside it.
const deepImport = /^((?:@[^/]+\/)?[^/]+)\/(.+)$/;

const derived = new Map<string, PluginModule | undefined>();

/**
 * Answers a deep import from its package's barrel. The barrel has the named exports of every file, and what the file
 * exports as default (`Button` for `@mui/material/Button`, `styled` for `@mui/material/styles/styled`) is the barrel's
 * member of the same name as the last path segment, or, for what MUI marks unstable or internal, that name with the
 * `unstable_` or `internal_` prefix (`@mui/utils/useId` is `unstable_useId`). Paths whose name is not a barrel member
 * (`@mui/material/styles`) are the barrel itself. One module per specifier, so repeated imports see the same object.
 */
function fromBarrel(specifier: string): PluginModule | undefined {
	if (!derived.has(specifier)) {
		const [, packageName, path] = deepImport.exec(specifier) ?? [];
		const barrel = notInBarrel.has(specifier) ? undefined : barrels.get(packageName);
		const name = path?.split('/').pop();
		const member = barrel && name && [name, `unstable_${name}`, `internal_${name}`].find((key) => key in barrel);
		derived.set(
			specifier,
			barrel && name
				? member
					? // The barrel stays the prototype: no copy of its hundreds of members per import.
						Object.create(barrel, { default: { value: barrel[member], enumerable: true } })
					: barrel
				: undefined
		);
	}
	return derived.get(specifier);
}

const get = (specifier: string): PluginModule | undefined => provided.get(specifier) ?? fromBarrel(specifier);

export const modules: PluginModuleRegistry = Object.freeze({
	get,
	has: (specifier: string) => get(specifier) !== undefined
});

export default modules;
