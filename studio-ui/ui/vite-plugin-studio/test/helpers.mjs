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
// studio-ui, each carrying a marker string) and builds it with Rollup 4, Vite 7 and Vite 8.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import { build as viteBuild } from 'vite7';
import { build as rolldownViteBuild } from 'vite8';

export const markers = {
	react: 'FAKE_REACT_SOURCE_MARKER',
	mui: 'FAKE_MUI_SOURCE_MARKER',
	icons: 'FAKE_ICONS_SOURCE_MARKER',
	studioUi: 'FAKE_STUDIO_UI_SOURCE_MARKER'
};

const fakePackages = {
	'react/package.json': { name: 'react', main: 'index.js' },
	'react/index.js': `export const useState = () => '${markers.react}'; export default { useState };`,
	'react/jsx-runtime.js': `export const jsx = () => '${markers.react}';`,
	'@mui/material/package.json': { name: '@mui/material', main: 'index.js' },
	'@mui/material/index.js': `export const Button = '${markers.mui}';`,
	'@mui/material/Box/index.js': `export default '${markers.mui}';`,
	'@mui/icons-material/package.json': { name: '@mui/icons-material', main: 'index.js' },
	'@mui/icons-material/Add.js': `export default '${markers.icons}';`,
	'@craftercms/studio-ui/package.json': {
		name: '@craftercms/studio-ui',
		version: '6.0.0',
		exports: { './*': './*.js' }
	},
	'@craftercms/studio-ui/services/content.js': `export const fetchAll = '${markers.studioUi}'; export const other = 1;`,
	'@craftercms/studio-ui/hooks/useActiveSiteId.js': `export default '${markers.studioUi}';`,
	'left-pad/package.json': { name: 'left-pad', main: 'index.js' },
	'left-pad/index.js': `export default (s) => s;`
};

/** The build tools every fixture runs on. `build(root, entry, plugins, extra)` resolves to the generated files. */
export const tools = {
	rollup: async (root, entry, plugins, { external, onwarn } = {}) => {
		const bundle = await rollup({
			input: join(root, entry),
			plugins: [...plugins, nodeResolve()],
			external,
			onwarn: (warning) => onwarn?.(warning.message)
		});
		const { output } = await bundle.generate({ format: 'es', entryFileNames: '[name].js' });
		await bundle.close();
		return output;
	},
	vite7: (root, entry, plugins, options) => viteBuildTool(viteBuild, root, entry, plugins, options),
	vite8: (root, entry, plugins, options) => viteBuildTool(rolldownViteBuild, root, entry, plugins, options)
};

async function viteBuildTool(build, root, entry, plugins, { external, onwarn } = {}) {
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
		build: {
			write: false,
			minify: false,
			lib: { entry: join(root, entry), formats: ['es'], fileName: 'index' },
			rollupOptions: { external }
		}
	});
	return [result].flat().flatMap((item) => item.output);
}

export function createProject(files) {
	const root = mkdtempSync(join(tmpdir(), 'vite-plugin-studio-'));
	const write = (name, content) => {
		const file = join(root, name);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
	};
	Object.entries(fakePackages).forEach(([name, content]) => write(`node_modules/${name}`, content));
	Object.entries(files).forEach(([name, content]) => write(name, content));
	return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

export const codeOf = (output) =>
	output
		.filter((item) => item.type === 'chunk')
		.map((chunk) => chunk.code)
		.join('\n');
