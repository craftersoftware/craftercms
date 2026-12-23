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

// Covers: shared imports (React, MUI, emotion, studio-ui) are rewritten to Studio's runtime copy through
// `craftercms.modules`, nothing of them is bundled, and `@mui/icons-material` stays bundled. Runs the same plugin on
// Rollup 4, Vite 6, Vite 7 and Vite 8 because the preset must behave identically on all of them. Also covers
// `installedExportNames`, the names a stub exports when its importers hide them: read from the installed copy, never
// from studio-ui, and a failure isn't cached (installing the package fixes the next build of a watch session).
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioPlugin from '../index.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultShared, installedExportNames, sharedLibraries, specifierOfInstalledModule } from '../src/shared.mjs';
import { codeOf, createProject, markers, tools } from './helpers.mjs';

const project = createProject({
	'src/context.js': `
		import { useIntl } from 'react-intl';
		import { useDispatch } from 'react-redux';
		import { of } from 'rxjs';
		import { map } from 'rxjs/operators';
		import { ajax } from 'rxjs/ajax';
		export default { id: 'test', ui: [useIntl, useDispatch, of, map, ajax] };
	`,
	'src/index.js': `
		import { useState } from 'react';
		import { jsx } from 'react/jsx-runtime';
		import { Button } from '@mui/material';
		import Box from '@mui/material/Box';
		import Add from '@mui/icons-material/Add';
		export default { id: 'test', ui: [useState, jsx, Button, Box, Add] };
	`
});
after(() => project.dispose());

describe('installedExportNames', () => {
	it('reads the named exports of the copy installed beside the directory, without the default', () => {
		assert.deepEqual(installedExportNames('react', project.root), ['useState']);
	});

	it('never loads studio-ui, even when its files could be loaded', () => {
		assert.equal(installedExportNames('@craftercms/studio-ui/services/content', project.root), null);
	});

	it('does not cache a failure, so a package installed later is read', () => {
		assert.equal(installedExportNames('late-package', project.root), null);
		mkdirSync(join(project.root, 'node_modules/late-package'), { recursive: true });
		writeFileSync(
			join(project.root, 'node_modules/late-package/package.json'),
			'{"name":"late-package","main":"index.js"}'
		);
		writeFileSync(join(project.root, 'node_modules/late-package/index.js'), 'exports.late = 1;');
		assert.deepEqual(installedExportNames('late-package', project.root), ['late']);
	});
});

describe('specifierOfInstalledModule', () => {
	it('reads the package after the last node_modules of the path', () => {
		for (const [id, specifier] of [
			['/p/node_modules/react/index.js', 'react/index.js'],
			['/p/node_modules/widget/node_modules/react/index.js', 'react/index.js'],
			['/p/node_modules/.pnpm/react@19.0.0/node_modules/react/index.js', 'react/index.js'],
			[
				'/p/node_modules/.pnpm/@mui+material@9.5.0/node_modules/@mui/material/Box/index.js',
				'@mui/material/Box/index.js'
			],
			['C:\\p\\node_modules\\widget\\node_modules\\@mui\\material\\index.js', '@mui/material/index.js'],
			['/p/node_modules/react', 'react'],
			['/p/src/index.js', null]
		]) {
			assert.equal(specifierOfInstalledModule(id), specifier, id);
		}
	});
});

for (const [name, build] of Object.entries(tools)) {
	describe(`shared imports on ${name}`, () => {
		it('reads shared libraries from craftercms.modules and bundles none of their code', async () => {
			const code = codeOf(await build(project.root, 'src/index.js', [studioPlugin()]));
			assert.match(code, /globalThis\.craftercms/);
			for (const specifier of ['react', 'react/jsx-runtime', '@mui/material', '@mui/material/Box']) {
				assert.ok(code.includes(`("${specifier}")`), `${specifier} is read from the registry`);
			}
			assert.ok(!code.includes(markers.react), 'no React code');
			assert.ok(!code.includes(markers.mui), 'no MUI code');
			assert.doesNotMatch(code, /^\s*import .* from ['"](react|@mui\/material)/m, 'no bare shared import survives');
		});

		it('does not warn about the "use client" directive of the bundled icons', async () => {
			const warnings = [];
			await build(project.root, 'src/index.js', [studioPlugin()], { onwarn: (message) => warnings.push(message) });
			assert.deepEqual(
				warnings.filter((message) => /use client|directive/i.test(message)),
				[]
			);
		});

		it('keeps @mui/icons-material bundled', async () => {
			const code = codeOf(await build(project.root, 'src/index.js', [studioPlugin()]));
			assert.ok(code.includes(markers.icons));
		});
	});
}

// react-intl, react-redux and rxjs carry React contexts and singletons Studio provides (IntlProvider, the redux store,
// Observable): a plugin that bundled its own copy found no `intl` object under Studio's provider. They are shared like
// React and MUI (found building craftercms/authoring-ui-plugin-examples#7, whose widgets use useIntl and useDispatch).
describe('the shared library list', () => {
	const matches = (specifier) => defaultShared.some((matcher) => matcher.test(specifier));

	it('covers what 4.x plugins got from craftercms.libs, the @mui and @emotion entry points, and studio-ui', () => {
		for (const specifier of [
			'react',
			'react/jsx-runtime',
			'react-dom',
			'react-dom/client',
			'react-intl',
			'react-redux',
			'rxjs',
			'rxjs/operators',
			'rxjs/ajax',
			'@mui/material',
			'@mui/material/Button',
			'@mui/system',
			'@mui/utils',
			'@emotion/react',
			'@emotion/css/create-instance',
			'@craftercms/studio-ui/services/content'
		]) {
			assert.ok(matches(specifier), `${specifier} is shared`);
		}
	});

	it('leaves icons, @reduxjs/toolkit and look-alike names bundled', () => {
		for (const specifier of [
			'@mui/icons-material/Add',
			'@reduxjs/toolkit',
			'react-intl/src/x',
			'rxjs-compat',
			'reactive'
		]) {
			assert.ok(!matches(specifier), `${specifier} is bundled`);
		}
	});

	it('is the table the matchers come from, with no duplicates', () => {
		const specifiers = sharedLibraries.map(({ specifier }) => specifier);
		assert.equal(new Set(specifiers).size, specifiers.length);
		assert.equal(defaultShared.length, specifiers.length + 1, 'one matcher per entry, and studio-ui');
	});
});

for (const [name, build] of Object.entries(tools)) {
	describe(`react-intl, react-redux and rxjs on ${name}`, () => {
		it('are read from Studio and their code is not bundled', async () => {
			const code = codeOf(await build(project.root, 'src/context.js', [studioPlugin()]));
			for (const specifier of ['react-intl', 'react-redux', 'rxjs', 'rxjs/operators', 'rxjs/ajax']) {
				assert.ok(code.includes(`("${specifier}")`), `${specifier} is read from the registry`);
			}
			for (const marker of [markers.intl, markers.redux, markers.rxjs]) assert.ok(!code.includes(marker), marker);
		});
	});
}
