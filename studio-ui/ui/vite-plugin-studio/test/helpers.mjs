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

// Test harness: writes a throwaway plugin project (with tiny fake packages standing in for React, MUI and
// studio-ui, each carrying a marker string) and builds it with Rollup 4, Vite 6, Vite 7 and Vite 8. Vite 6 is in the
// matrix because the peer range includes it (#9655 asks for Vite 6 and 7, and existing customer plugin builds
// are still on Vite 6); like Vite 7 it bundles with Rollup 4.
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transform } from 'esbuild';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import { build as vite6Build } from 'vite6';
import { build as viteBuild } from 'vite7';
import { build as rolldownViteBuild } from 'vite8';

export const markers = {
	react: 'FAKE_REACT_SOURCE_MARKER',
	mui: 'FAKE_MUI_SOURCE_MARKER',
	intl: 'FAKE_INTL_SOURCE_MARKER',
	redux: 'FAKE_REDUX_SOURCE_MARKER',
	rxjs: 'FAKE_RXJS_SOURCE_MARKER',
	icons: 'FAKE_ICONS_SOURCE_MARKER',
	studioUi: 'FAKE_STUDIO_UI_SOURCE_MARKER',
	// `@mui/material/locale`, which the contract has the preset bundle (D-58): one marker per translation.
	localeEs: 'FAKE_LOCALE_ES_SOURCE_MARKER',
	localeZh: 'FAKE_LOCALE_ZH_SOURCE_MARKER'
};

const fakePackages = {
	'react/package.json': { name: 'react', main: 'index.js' },
	'react/index.js': `export const useState = () => '${markers.react}'; export default { useState };`,
	'react/jsx-runtime.js': `export const jsx = () => '${markers.react}';`,
	'@mui/material/package.json': { name: '@mui/material', main: 'index.js' },
	'@mui/material/index.js': `export const Button = '${markers.mui}';`,
	'@mui/material/Box/index.js': `export default '${markers.mui}';`,
	// Shaped like MUI's: an index that re-exports one file per locale, which share a helper under `utils`. Plain data, so
	// Rollup drops a locale nobody imports.
	'@mui/material/locale/index.js': `export * from './esES.js'; export * from './zhCN.js';`,
	'@mui/material/locale/esES.js': `import format from './utils/buildFormatNumber.js'; export const esES = { name: '${markers.localeEs}', format };`,
	'@mui/material/locale/zhCN.js': `import format from './utils/buildFormatNumber.js'; export const zhCN = { name: '${markers.localeZh}', format };`,
	'@mui/material/locale/utils/buildFormatNumber.js': `export default (value) => String(value);`,
	'react-intl/package.json': { name: 'react-intl', main: 'index.js' },
	'react-intl/index.js': `export const useIntl = () => '${markers.intl}';`,
	'react-redux/package.json': { name: 'react-redux', main: 'index.js' },
	'react-redux/index.js': `export const useDispatch = () => '${markers.redux}';`,
	'rxjs/package.json': {
		name: 'rxjs',
		main: 'index.js',
		exports: { '.': './index.js', './operators': './operators.js', './ajax': './ajax.js' }
	},
	'rxjs/index.js': `export const of = () => '${markers.rxjs}';`,
	'rxjs/operators.js': `export const map = () => '${markers.rxjs}';`,
	'rxjs/ajax.js': `export const ajax = () => '${markers.rxjs}';`,
	'@mui/icons-material/package.json': { name: '@mui/icons-material', main: 'index.js' },
	'@mui/icons-material/Add.js': `'use client';\nexport default '${markers.icons}';`,
	'@craftercms/studio-ui/package.json': {
		name: '@craftercms/studio-ui',
		version: '6.0.0',
		exports: { './*': './*.js' }
	},
	'@craftercms/studio-ui/services/content.js': `export const fetchAll = '${markers.studioUi}'; export const other = 1;`,
	'@craftercms/studio-ui/services/contentApi.js': `export const fetchAll = '${markers.studioUi}';`,
	'@craftercms/studio-ui/components/Panel.js': `export default '${markers.studioUi}'; export const Panel = '${markers.studioUi}'; export const PanelHelper = '${markers.studioUi}';`,
	'@craftercms/studio-ui/components/Nested/Nested.js': `export default '${markers.studioUi}'; export const Nested = '${markers.studioUi}';`,
	'@craftercms/studio-ui/hooks/useActiveSiteId.js': `export default '${markers.studioUi}';`,
	'@craftercms/studio-ui/utils/definePlugin.js': `export const definePlugin = (descriptor) => descriptor;`,
	'left-pad/package.json': { name: 'left-pad', main: 'index.js' },
	'left-pad/index.js': `export default (s) => s;`
};

// `entry` is one file (a string) or several (an object of name to file); `build` resolves to the generated files, and
// `output` adds Rollup output options (`inlineDynamicImports`, say). The Vite tools also take `define` (Vite's own
// option, which Rollup has no equivalent of).
const entriesOf = (root, entry) =>
	typeof entry === 'string'
		? join(root, entry)
		: Object.fromEntries(Object.entries(entry).map(([name, file]) => [name, join(root, file)]));

/** The build tools every fixture runs on. `build(root, entry, plugins, extra)` resolves to the generated files. */
export const tools = {
	rollup: async (root, entry, plugins, { external, onwarn, resolveFirst, output: outputOptions } = {}) => {
		// Plain Rollup has no TypeScript support: strip it the way Vite does, before the preset's own transform runs.
		const typescript = {
			name: 'test-typescript',
			transform: async (code, id) =>
				id.endsWith('.ts') ? { code: (await transform(code, { loader: 'ts' })).code } : null
		};
		// node-resolve 16 declares `resolveId` with `order: 'post'`, so it always runs after the preset. Dropping the
		// order gives the resolver that does not: any plugin listed before the preset.
		const resolver = nodeResolve();
		if (resolveFirst) resolver.resolveId = resolver.resolveId.handler;
		const bundle = await rollup({
			input: entriesOf(root, entry),
			plugins: resolveFirst ? [resolver, typescript, ...plugins] : [typescript, ...plugins, resolver],
			external,
			onwarn: (warning) => onwarn?.(warning.message)
		});
		const { output } = await bundle.generate({ format: 'es', entryFileNames: '[name].js', ...outputOptions });
		await bundle.close();
		return output;
	},
	vite6: (root, entry, plugins, options) => viteBuildTool(vite6Build, root, entry, plugins, options),
	vite7: (root, entry, plugins, options) => viteBuildTool(viteBuild, root, entry, plugins, options),
	vite8: (root, entry, plugins, options) => viteBuildTool(rolldownViteBuild, root, entry, plugins, options)
};

async function viteBuildTool(build, root, entry, plugins, { external, onwarn, output, define } = {}) {
	const logger = {
		info() {},
		error() {},
		warnOnce() {},
		clearScreen() {},
		hasErrorLogged: () => false,
		hasWarned: false
	};
	const result = await build({
		root,
		configFile: false,
		logLevel: 'silent',
		customLogger: { ...logger, warn: (message) => onwarn?.(message) },
		plugins,
		define,
		build: {
			write: false,
			minify: false,
			lib: {
				entry: entriesOf(root, entry),
				formats: ['es'],
				fileName: typeof entry === 'string' ? 'index' : (_format, name) => `${name}.js`
			},
			rollupOptions: { external, output }
		}
	});
	return [result].flat().flatMap((item) => item.output);
}

export function createProject(files) {
	// realpath: on macOS os.tmpdir() is under /var/folders, a symlink to /private/var/folders, while Node's resolvers
	// and bundlers report real paths; comparing them with paths built from the unresolved root would fail there.
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'vite-plugin-studio-')));
	const write = (name, content) => {
		const file = join(root, name);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
	};
	Object.entries(fakePackages).forEach(([name, content]) => write(`node_modules/${name}`, content));
	Object.entries(files).forEach(([name, content]) => write(name, content));
	return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/**
 * Imports the generated entry chunk with `craftercms.modules` backed by `registry`: an object of specifier to module
 * object, a `Map`-like of your own, or `null` for a Studio that has no `craftercms.modules`.
 */
export async function evaluate(project, output, registry) {
	const entry = output.find((item) => item.type === 'chunk' && item.isEntry);
	const file = join(project.root, 'out', `${Math.random().toString(36).slice(2)}.mjs`);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, entry.code);
	if (registry !== null) {
		globalThis.craftercms = {
			modules: typeof registry.get === 'function' ? registry : new Map(Object.entries(registry))
		};
	}
	try {
		return await import(pathToFileURL(file).href);
	} finally {
		delete globalThis.craftercms;
	}
}

export const codeOf = (output) =>
	output
		.filter((item) => item.type === 'chunk')
		.map((chunk) => chunk.code)
		.join('\n');
