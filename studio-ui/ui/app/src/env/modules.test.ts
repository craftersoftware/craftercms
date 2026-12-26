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
 * Covers `craftercms.modules` (`env/modules.ts`, craftersoftware/craftercms#9655, spec W4), the registry that plugins
 * built with `@craftercms/vite-plugin-studio` read Studio's shared libraries and contract modules from. It checks what
 * the registry guarantees to those plugins:
 * - a plugin gets Studio's own members (one `useState`, one MUI `Button`), including through deep MUI imports derived
 *   from the barrel, and a deep MUI import whose default or named exports the barrel lacks is not provided rather than
 *   answered wrongly;
 * - every contract module is there, and anything else (private paths, names that merely look like keys of an object) is
 *   not, so the preset reports it by name instead of getting a wrong module;
 * - the legacy `craftercms.services`, `utils` and `components` namespaces are served by path (owner's decision of
 *   14 Dec 2026, D15 pulled forward from W8): services and utils as the very module namespaces of the global, a
 *   component as `{ default, [Name] }` around the global's lazy wrapper, nested and renamed paths included;
 * - the registry is a member of the `craftercms` global that Studio publishes;
 * - a plugin built by the real preset evaluates against the real registry, with no library code in the bundle.
 * Tests compare members, not namespace objects: bundlers may wrap a namespace.
 */

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { after, describe, it } from 'node:test';
import '../../test/registerTsLoader.mjs';
// The `craftercms` global reaches the Redux store, which reads `window` when it loads.
import '../../test/stringListDomSetup.mjs';
import { contractJsonOf } from '../../scripts/packageExports.mjs';
import { legacyOf, legacyReexports } from '../../scripts/contractModules.mjs';
// @ts-expect-error: plain JavaScript of the preset package, without types.
import studioPlugin from '../../../vite-plugin-studio/index.mjs';
// @ts-expect-error: plain JavaScript test harness of the preset package, without types.
import { createProject, evaluate, codeOf, markers, tools } from '../../../vite-plugin-studio/test/helpers.mjs';

const React = await import('react');
const MuiMaterial = await import('@mui/material');
const MuiUtils = await import('@mui/utils');
const ReactIntl = await import('react-intl');
const ReactRedux = await import('react-redux');
const emotionReact = await import('@emotion/react');
const createEmotion = await import('@emotion/css/create-instance');
const rxjsOperators = await import('rxjs/operators');
const { modules } = await import('./modules.ts');
const { bundledSubpaths, contract, studioUiPackageName, unprovidedSubpaths } = await import('./pluginContract.mjs');
const { craftercms, publishCrafterGlobal } = await import('./craftercms.ts');
const studioUI = await import('./studioUI.ts');
const get = (specifier: string) => modules.get(specifier) as Record<string, unknown>;

// The contract's hooks (env/pluginContract.mjs; pluginContract.test.ts checks the registry against the whole file).
const contractHooks = contract
	.filter(({ path }) => path.startsWith('hooks/'))
	.map(({ path }) => path.slice('hooks/'.length));

describe('craftercms.modules: shared libraries', () => {
	it("gives plugins Studio's own members", () => {
		assert.equal(get('react').useState, React.useState);
		assert.equal(get('@mui/material').Button, MuiMaterial.Button);
		assert.equal(get('rxjs/operators').map, rxjsOperators.map);
		assert.equal(get('react-intl').IntlProvider, ReactIntl.IntlProvider);
		assert.equal(get('react-redux').Provider, ReactRedux.Provider);
		assert.equal(get('@emotion/react').ThemeContext, emotionReact.ThemeContext);
		assert.equal(get('@emotion/css/create-instance').default, createEmotion.default);
	});

	it('answers deep MUI imports from the barrel: default is the file default, names are the barrel names', () => {
		const button = get('@mui/material/Button');
		assert.equal(button.default, MuiMaterial.Button);
		assert.equal(button.buttonClasses, MuiMaterial.buttonClasses);
		assert.equal(get('@mui/material/styles/styled').default, MuiMaterial.styled);
		// MUI exports some hooks from the root only with a prefix.
		assert.equal(get('@mui/utils/useId').default, MuiUtils.unstable_useId);
		assert.equal(typeof MuiUtils.unstable_useId, 'function');
	});

	it('gives every MUI file that has a default export that default, or does not provide it', () => {
		// Every file path in the packages' `exports`; the ones whose default the barrel lacks must be left out.
		const require = createRequire(import.meta.url);
		for (const packageName of ['@mui/material', '@mui/system', '@mui/utils']) {
			const exportsMap = require(`${packageName}/package.json`).exports as Record<string, unknown>;
			for (const key of Object.keys(exportsMap).filter(
				(key) => key.startsWith('./') && !/[*]|package\.json/.test(key)
			)) {
				const specifier = `${packageName}/${key.slice(2)}`;
				let file: { default?: unknown };
				try {
					file = require(specifier);
				} catch {
					continue;
				}
				if (file.default === undefined) continue;
				const module = modules.get(specifier);
				if (module) assert.equal(typeof module.default, typeof file.default, specifier);
				else assert.ok(!modules.has(specifier), specifier);
				assert.notEqual(module?.default, get(packageName), specifier);
			}
		}
	});

	it('answers a file only when the barrel has its named exports, else does not provide it (D-56, D-58)', () => {
		// A path that is not a barrel member is answered with the barrel itself, which is only right when the barrel has
		// every name the file exports: `@mui/material/locale` (59 translations) would otherwise give plugins `undefined`. It is
		// not served: the preset bundles it into the plugin instead (D-58).
		const require = createRequire(import.meta.url);
		for (const packageName of ['@mui/material', '@mui/system', '@mui/utils']) {
			const barrel = require(packageName);
			const exportsMap = require(`${packageName}/package.json`).exports as Record<string, unknown>;
			for (const key of Object.keys(exportsMap).filter(
				(key) => key.startsWith('./') && !/[*]|package\.json/.test(key)
			)) {
				const specifier = `${packageName}/${key.slice(2)}`;
				let file: Record<string, unknown>;
				try {
					file = require(specifier);
				} catch {
					continue;
				}
				const module = modules.get(specifier);
				if (module !== get(packageName)) continue;
				const missing = Object.keys(file).filter(
					(name) => name !== 'default' && name !== '__esModule' && !(name in barrel)
				);
				assert.deepEqual(missing, [], `${specifier} is answered with the barrel, which lacks these names`);
			}
		}
		assert.equal(modules.has('@mui/material/locale'), false);
	});

	it('answers a path that is not a barrel member with the barrel itself', () => {
		assert.equal(get('@mui/material/styles').createTheme, MuiMaterial.createTheme);
		assert.ok(!('default' in get('@mui/material/styles')));
	});

	it("serves the palette's own names for @mui/material/colors", () => {
		assert.equal(get('@mui/material/colors').red, MuiMaterial.colors.red);
	});

	it('gives the same object for the same deep import every time', () => {
		assert.equal(modules.get('@mui/material/Box'), modules.get('@mui/material/Box'));
	});
});

describe('craftercms.modules: what it does not provide', () => {
	it('returns undefined, and has() is false, for anything else', () => {
		for (const specifier of [
			'left-pad',
			// The icons stay in the plugin: Studio holds no icons synchronously.
			'@mui/icons-material/Add',
			// Another package's deep path is not derived from a barrel.
			'react/unknown',
			// A key of the legacy `services` global is not a file name (`services.content` is `services/contentApi`).
			'@craftercms/studio-ui/services/notAService',
			'@craftercms/studio-ui/components/NotAComponent',
			// Not a namespace of the legacy global.
			'@craftercms/studio-ui/icons/Sites',
			'@craftercms/studio-ui/services/constructor',
			'@craftercms/studio-ui/hooks/useNotAHook',
			'@mui/material/',
			'',
			// Properties of any object, not modules.
			'constructor',
			'__proto__',
			'toString',
			'constructor/constructor'
		]) {
			assert.equal(modules.get(specifier), undefined, specifier);
			assert.equal(modules.has(specifier), false, specifier);
		}
	});
});

describe('craftercms.modules: the legacy namespaces (decision of 14 Dec 2026)', () => {
	const specifierOf = (path: string) => `@craftercms/studio-ui/${path}`;

	it("serves services and utils as the global's own module namespaces, so the auth set on them applies", () => {
		// Studio sets the JWT and the CSRF token on ITS `utils/ajax` (`setJwt` in utils/auth.ts): a copy would answer 401s.
		assert.equal(modules.get(specifierOf('services/contentApi')), studioUI.services.content);
		assert.equal(modules.get(specifierOf('services/sites')), studioUI.services.sites);
		assert.equal(modules.get(specifierOf('utils/ajax')), studioUI.utils.ajax);
		assert.equal(modules.get(specifierOf('utils/contentType')), studioUI.utils.contentType);
	});

	it('serves a component as a module-shaped object with its default and its same-named export', () => {
		const dialog = get(specifierOf('components/ConfirmDialog'));
		assert.equal(dialog.default, studioUI.components.ConfirmDialog);
		assert.equal(dialog.ConfirmDialog, studioUI.components.ConfirmDialog);
		assert.deepEqual(Object.keys(dialog).sort(), ['ConfirmDialog', 'default']);
		assert.equal(modules.get(specifierOf('components/ConfirmDialog')), dialog, 'one module per path');
	});

	it("serves the files a member re-exports with that member, so the usual services/content path gets Studio's auth", () => {
		// `services/content` is the path plugins have always imported; `services.content` of the global is `contentApi`,
		// which re-exports it and `contentUpload` (split off in this release).
		assert.equal(modules.get(specifierOf('services/content')), studioUI.services.content);
		assert.equal(modules.get(specifierOf('services/contentUpload')), studioUI.services.content);
		assert.equal(modules.get(specifierOf('services/contentApi')), studioUI.services.content);
	});

	it("lists as re-exported by a member exactly what the member's file re-exports", () => {
		// Keeps `legacyReexports` (scripts/contractModules.mjs) honest: a new `export *` in the file would be a path the
		// registry does not answer, and a plugin importing it would bundle a copy without Studio's auth.
		for (const [member, aliases] of Object.entries(legacyReexports)) {
			const source = readFileSync(new URL(`../${member}.ts`, import.meta.url), 'utf8');
			const reexported = [...source.matchAll(/^export \* from '\.\/(\w+)';$/gm)].map(([, file]) => `services/${file}`);
			assert.deepEqual([...aliases].sort(), reexported.sort(), member);
		}
	});

	it('maps a path by the file it imports, not by the key of the global (renamed and nested files)', () => {
		// `components.BrowseExternalAssetDialog` is the file `BrowseS3Dialog`; `FormsEngine` is the folder index.
		assert.equal(get(specifierOf('components/BrowseS3Dialog')).default, studioUI.components.BrowseExternalAssetDialog);
		assert.equal(
			get(specifierOf('components/BrowseS3Dialog')).BrowseS3Dialog,
			studioUI.components.BrowseExternalAssetDialog
		);
		assert.equal(get(specifierOf('components/FormsEngine')).FormsEngine, studioUI.components.FormsEngine);
		assert.equal(
			get(specifierOf('components/FormsEngine/FormsEngineDialog')).FormsEngineDialog,
			studioUI.components.FormsEngineDialog
		);
		assert.equal(modules.has(specifierOf('components/BrowseExternalAssetDialog')), false);
	});

	it('leaves a contract path to the contract, even when the global has it too', () => {
		assert.notEqual(modules.get(specifierOf('utils/subjects')), undefined);
		assert.deepEqual(
			Object.keys(get(specifierOf('utils/subjects'))).sort(),
			contract
				.find(({ path }) => path === 'utils/subjects')!
				.exports.slice()
				.sort()
		);
	});

	it('lists exactly the keys the runtime global has (studioUI.ts as it really is, not as the generator would write it)', () => {
		// An alias row is a file a member re-exports, not another key of the global.
		const legacy = legacyOf(readFileSync(new URL('./studioUI.ts', import.meta.url), 'utf8'), contract).filter(
			({ of }) => !of
		);
		const listed = legacy.map(({ namespace, key }) => `${namespace}.${key}`).sort();
		const contractPaths = new Set(contract.map(({ path }) => path));
		// A member whose module is in the contract is answered by the contract (`utils.subjects`), so it is not legacy.
		const inContract = (namespace: string, key: string) => {
			const member = (studioUI as Record<string, Record<string, unknown>>)[namespace][key];
			return [...contractPaths].some((path) => modules.get(specifierOf(path)) === member);
		};
		const runtime = (['services', 'utils', 'components'] as const)
			.flatMap((namespace) =>
				Object.keys(studioUI[namespace])
					.filter((key) => !inContract(namespace, key))
					.map((key) => `${namespace}.${key}`)
			)
			.sort();
		assert.deepEqual(listed, runtime);
		// And each listed path is served with the member of its own key.
		for (const { path, namespace, key } of legacy) {
			const member = (studioUI as Record<string, Record<string, unknown>>)[namespace][key];
			const module = get(specifierOf(path));
			assert.ok(module === member || module.default === member, path);
		}
	});

	it('serves exactly the legacy paths contract.json lists, with the kind it lists', () => {
		const { legacy } = contractJsonOf({
			contract,
			legacy: legacyOf(readFileSync(new URL('./studioUI.ts', import.meta.url), 'utf8'), contract),
			unprovidedSubpaths,
			bundledSubpaths,
			packageName: studioUiPackageName,
			version: '6.0.0'
		});
		assert.ok(Object.keys(legacy).length > 300);
		for (const [specifier, kind] of Object.entries<string>(legacy)) {
			const module = get(specifier);
			assert.ok(module, specifier);
			const path = specifier.slice(`${studioUiPackageName}/`.length);
			// `component` modules carry the wrapper under `default` and the file's name; `module`s are the full namespaces.
			if (kind === 'component') assert.deepEqual(Object.keys(module).sort(), [path.split('/').pop(), 'default'].sort());
			else
				assert.ok(
					Object.keys(module).length > 0 && !('default' in module && Object.keys(module).length === 1),
					specifier
				);
		}
		// Every member of the global is reachable by exactly one path, and nothing else is served under those folders.
		const members = [studioUI.services, studioUI.utils, studioUI.components].flatMap((namespace) =>
			Object.values(namespace)
		);
		const served = Object.keys(legacy).map((specifier) => get(specifier));
		const contractPaths = new Set(contract.map(({ path }) => specifierOf(path)));
		const reachable = members.filter(
			(member) =>
				served.some((module) => module === member || module.default === member) ||
				[...contractPaths].some((specifier) => get(specifier) === member)
		);
		assert.equal(reachable.length, members.length, 'a member of the legacy global has no path');
	});
});

describe('craftercms.modules: contract modules', () => {
	it('has the 12 hooks, each exporting itself by name and as default', () => {
		assert.equal(contractHooks.length, 12);
		for (const hook of contractHooks) {
			const module = get(`@craftercms/studio-ui/hooks/${hook}`);
			assert.equal(typeof module[hook], 'function', hook);
			assert.equal(module.default, module[hook], hook);
		}
	});

	it('has the bus getters, the dialog helpers and definePlugin', () => {
		assert.equal(typeof get('@craftercms/studio-ui/utils/subjects').getHostToGuestBus, 'function');
		assert.equal(typeof get('@craftercms/studio-ui/utils/dialogs').generateDialogId, 'function');
		assert.equal(typeof get('@craftercms/studio-ui/utils/dialogs').openConfirmDialog, 'function');
		const definePlugin = get('@craftercms/studio-ui/utils/definePlugin').definePlugin as (d: object) => object;
		const descriptor = { id: 'test' };
		assert.equal(definePlugin(descriptor), descriptor);
	});
});

describe('the craftercms global', () => {
	it('carries the registry, so publishing the global publishes it before any plugin is imported', () => {
		assert.equal(craftercms.modules, modules);
		publishCrafterGlobal();
		assert.equal(window.craftercms.modules, modules);
	});
});

describe('a plugin built with the preset, evaluated against the real registry', () => {
	const project = createProject({
		'src/index.js': `
			import { useState } from 'react';
			import { jsx } from 'react/jsx-runtime';
			import { useIntl } from 'react-intl';
			import { useDispatch } from 'react-redux';
			import { map } from 'rxjs/operators';
			import { Button } from '@mui/material';
			import Box from '@mui/material/Box';
			import useActiveSiteId from '@craftercms/studio-ui/hooks/useActiveSiteId';
			import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
			import { openConfirmDialog } from '@craftercms/studio-ui/utils/dialogs';
			export default definePlugin({
				id: 'test',
				parts: [useState, jsx, useIntl, useDispatch, map, Button, Box, useActiveSiteId, openConfirmDialog]
			});
		`
	});

	after(() => project.dispose());

	it('runs on Studio’s members and bundles none of the libraries', async () => {
		const output = await tools.rollup(project.root, 'src/index.js', [studioPlugin()]);
		for (const marker of Object.values(markers))
			assert.ok(!codeOf(output).includes(marker as string), marker as string);
		const { default: descriptor } = await evaluate(project, output, modules);
		const [useState, , useIntl, , map, Button, Box, useActiveSiteId, openConfirmDialog] = descriptor.parts;
		assert.equal(useState, React.useState);
		assert.equal(useIntl, ReactIntl.useIntl);
		assert.equal(map, rxjsOperators.map);
		assert.equal(Button, MuiMaterial.Button);
		assert.equal(Box, MuiMaterial.Box);
		assert.equal(typeof useActiveSiteId, 'function');
		// A plugin opens Studio's dialogs with Studio's own helper, with no Redux import (spec W5).
		assert.equal(openConfirmDialog, get('@craftercms/studio-ui/utils/dialogs').openConfirmDialog);
	});
});
