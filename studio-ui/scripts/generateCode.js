/*
 * Copyright (C) 2007-2020 Crafter Software Corporation. All Rights Reserved.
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

const fs = require('fs');
const prettier = require('prettier');
const prettierConfig = require('../prettier.config');
const childProcess = require('child_process');
const rootPath = __dirname.replace('/scripts', '');
const appSrcPath = `${rootPath}/ui/app/src`;
const componentsPath = `${appSrcPath}/components`;
const isDirectoryFilter = (directory) => directory.isDirectory();
const withFileTypes = true;
const copyright = () => fs.readFileSync(`${__dirname}/copyright.js`);
const args = process.argv.slice(2);

function muiIcons(iconSetName) {
	const builder = [
		copyright(),
		'\n',
		`import { lazy } from 'react';`,
		`import { components } from '../utils/constants';`,
		`\n`,
		`export default function register() {`
	];
	const outFile = `${rootPath}/ui/app/src/env/register${iconSetName}Icons.ts`;
	fs.readFile(`${rootPath}/node_modules/@mui/icons-material/esm/index.js`, 'utf8', (error, input) => {
		if (error) {
			return console.log(error);
		}
		let icons = input
			.replace(/\/\*(.|\n)+?\*\/\n?/, '')
			.replace(/export \{.+?\} from '\.\/(.+)';/g, '$1')
			.split('\n')
			.filter((iconName) => iconName.includes(iconSetName))
			.map((iconName) => `@mui/icons-material/${iconName}`)
			.map((iconPath) => `components.set('${iconPath}', lazy(() => import('${iconPath}')));`)
			.join('\n');
		builder.push(icons);
		builder.push('}');
		fs.writeFileSync(outFile, builder.join(''), { encoding: 'utf8' });
		childProcess.exec(`node ${rootPath}/node_modules/.bin/prettier --write ${outFile}`, (error, stdout, stderr) => {
			if (error) {
				console.error(error);
			}
			console.log(`Mui ${iconSetName} icon set created successfully.`);
		});
	});
}

// Files of services/ and utils/ that are not modules of the legacy namespaces: tests, and the ones the exclusion list
// names. The legacy global (src/env/studioUI.ts) is written from what `scanStudioUI` finds, so this is its filter.
const notLegacyUtils = [
	'index.ts',
	'.DS_Store',
	'codebase-bridge.tsx',
	'craftercms.ts',
	'i18n-legacy.ts',
	'registerComponents.ts',
	'registerOutlinedIcons.ts',
	'registerRoundedIcons.ts',
	'studioUI.ts',
	'hljs.ts',
	'encrypt.ts',
	'mui.ts',
	'xml.ts',
	'resource.ts'
];
const moduleName = (file) => file.name.replace(/(\.ts|\.tsx)$/, '');
const isTest = (file) => /\.test\.tsx?$/.test(file.name);

/**
 * The one walk of the folders behind the legacy global (`craftercms.services`, `utils`, `components` and `icons`, i.e.
 * `src/env/studioUI.ts`): services and utils by file, components by folder and sub-folder (the key is the LAST folder's
 * name), icons by file. `studioUI()` writes the file from it, and `ui/app/scripts/contractModules.mjs` can use the same
 * result to say which paths those namespaces serve (craftersoftware/craftercms#9655, owner's decision of 14 Dec 2026).
 *
 * Returns `{ services, utils, components, icons }`, each a list of `{ key, path, kind }` where `path` is the import path
 * inside the package (`components/FormsEngine/lib`) and `kind` is `module` (services, utils) or `component` (components,
 * icons: lazy wrappers). Two folders can share a last name (`FormsEngine/components` and
 * `ContentTypeManagement/components`): in the generated object literal the later key overwrites the earlier one, so the
 * list keeps one entry per key, the one that survives, in object order.
 * @param {string} [srcPath] the app's `src` folder; the tests pass a fixture.
 */
function scanStudioUI(srcPath = appSrcPath) {
	const filesOf = (folder) =>
		fs
			.readdirSync(`${srcPath}/${folder}`, { withFileTypes })
			.filter((file) => file.isFile() && !['index.ts', '.DS_Store'].includes(file.name) && !isTest(file));
	const directoriesOf = (folder) => fs.readdirSync(`${srcPath}/${folder}`, { withFileTypes }).filter(isDirectoryFilter);
	// A later entry with the same key replaces the earlier one, as in an object literal, and keeps the first one's position.
	const lastWins = (entries) => [...new Map(entries.map((entry) => [entry.key, entry])).values()];
	const byFile = (folder, kind, excluded = []) =>
		filesOf(folder)
			.filter((file) => !excluded.includes(file.name))
			.map((file) => ({ key: moduleName(file), path: `${folder}/${moduleName(file)}`, kind }));
	const components = (folder) =>
		directoriesOf(folder).flatMap((directory) => [
			{ key: directory.name, path: `${folder}/${directory.name}`, kind: 'component' },
			...directoriesOf(`${folder}/${directory.name}`).map((subdirectory) => ({
				key: subdirectory.name,
				path: `${folder}/${directory.name}/${subdirectory.name}`,
				kind: 'component'
			}))
		]);
	return {
		services: lastWins(byFile('services', 'module')),
		utils: lastWins(byFile('utils', 'module', notLegacyUtils)),
		components: lastWins(components('components')),
		icons: lastWins(byFile('icons', 'component'))
	};
}

function studioUI() {
	const { services, utils, components, icons } = scanStudioUI();
	const builder = [];
	const componentEntry = ({ key, path }) => `${key}: lazy(() => import('../${path}')),`;
	builder.push(copyright());
	builder.push(`import { lazy } from 'react';`);
	services.forEach(({ key, path }) => builder.push(`import * as ${key}Service from '../${path}';`));
	utils.forEach(({ key, path }) => builder.push(`import * as ${key}Util from '../${path}';`));
	builder.push(`export const components = {`);
	components.forEach((entry) => builder.push(componentEntry(entry)));
	builder.push('};');
	builder.push(`export const icons = {`);
	icons.forEach((entry) => builder.push(componentEntry(entry)));
	builder.push('};');
	builder.push(`export const services = { ${services.map(({ key }) => `${key}: ${key}Service`).join(',')} };`);
	builder.push(`export const utils = { ${utils.map(({ key }) => `${key}: ${key}Util`).join(',')} };`);
	const outFile = `${rootPath}/ui/app/src/env/studioUI.ts`;
	fs.writeFile(outFile, builder.join(''), 'utf8', () => {
		childProcess.exec(`node ${rootPath}/node_modules/.bin/prettier --write ${outFile}`, (error, stdout, stderr) => {
			if (error) {
				console.error(error);
			}
			console.log('Studio UI export created successfully.');
		});
	});
}

/**
 * Writes `ui/app/src/env/contractModules.generated.ts`, the static imports and table `craftercms.modules` serves
 * (craftersoftware/craftercms#9655), from the plugin contract and the legacy global. Run it with
 * `yarn contract:generate` in ui/app (the same as `node scripts/generateCode.js contract`) after editing
 * `src/env/pluginContract.mjs` or regenerating `studioUI.ts`. See `ui/app/scripts/contractModules.mjs`.
 */
async function contractModules() {
	const { pathToFileURL } = require('url');
	const appScripts = `${rootPath}/ui/app/scripts`;
	const { contract } = await import(pathToFileURL(`${appSrcPath}/env/pluginContract.mjs`).href);
	const { generatedFile, generatedOf } = await import(pathToFileURL(`${appScripts}/contractModules.mjs`).href);
	const { source, legacy } = generatedOf({
		contract,
		studioUISource: fs.readFileSync(`${appSrcPath}/env/studioUI.ts`, 'utf8')
	});
	fs.writeFileSync(`${rootPath}/ui/app/${generatedFile}`, source, 'utf8');
	console.log(`Wrote ${generatedFile}: ${contract.length} contract modules, ${legacy.length} legacy paths.`);
}

function componentsIndex() {
	const builder = [];
	const createExport = (name) => `export * from './${name}';`;

	builder.push(copyright());
	builder.push('\n');

	fs.readdirSync(componentsPath, { withFileTypes })
		.filter(isDirectoryFilter)
		.forEach((directory) => {
			const path = directory.name;
			builder.push(createExport(path));
			fs.readdirSync(`${componentsPath}/${directory.name}`, { withFileTypes })
				.filter(isDirectoryFilter)
				.forEach((subdirectory) => {
					builder.push(createExport(`${path}/${subdirectory.name}`));
				});
		});

	prettier
		.format(builder.join(''), {
			...prettierConfig,
			parser: 'babel'
		})
		.then((formatted) => {
			fs.writeFile(`${componentsPath}/index.ts`, formatted, 'utf8', () => {
				console.log('Components index created successfully.');
			});
		});
}

function iconsIndex() {
	const iconsPath = `${appSrcPath}/icons`;
	const builder = [];
	const createExport = (name) => `export { default as ${name} } from './${name}';`;

	builder.push(copyright());
	builder.push('\n');

	fs.readdirSync(iconsPath).forEach((file) => {
		if (!['index.ts', '.DS_Store'].includes(file)) {
			builder.push(createExport(file.replace(/(\.ts|\.tsx)$/, '')));
		}
	});

	prettier
		.format(builder.join(''), {
			...prettierConfig,
			parser: 'babel'
		})
		.then((formatted) => {
			fs.writeFile(`${iconsPath}/index.ts`, formatted, 'utf8', () => {
				console.log('Icons index created successfully.');
			});
		});
}

function modelsIndex() {
	const modelsPath = `${appSrcPath}/models`;
	const builder = [];
	const createExport = (name) => `export * from './${name}';`;

	builder.push(copyright());
	builder.push('\n');

	fs.readdirSync(modelsPath, { withFileTypes }).forEach((file) => {
		if (file.isDirectory()) {
			fs.readdirSync(`${modelsPath}/${file.name}`, { withFileTypes }).forEach((subFile) => {
				if (!subFile.isDirectory() && !['index.ts', '.DS_Store'].includes(subFile.name)) {
					builder.push(createExport(`${file.name}/${subFile.name.replace(/(\.ts|\.tsx)$/, '')}`));
				}
			});
		} else if (!['index.ts', '.DS_Store'].includes(file.name)) {
			builder.push(createExport(file.name.replace(/(\.ts|\.tsx)$/, '')));
		}
	});

	prettier
		.format(builder.join(''), {
			...prettierConfig,
			parser: 'babel'
		})
		.then((formatted) => {
			fs.writeFile(`${modelsPath}/index.ts`, formatted, 'utf8', () => {
				console.log('Models index created successfully.');
			});
		});
}

function xbReactIndex() {
	const path = `${rootPath}/ui/guest/src/react`;
	const builder = [];
	const createExport = (name) => `export * from './${name}';`;

	builder.push(copyright());
	builder.push('\n');

	fs.readdirSync(path).forEach((file) => {
		if (!['index.ts', '.DS_Store', 'package.json'].includes(file)) {
			builder.push(createExport(file.replace(/(\.ts|\.tsx)$/, '')));
		}
	});

	prettier
		.format(builder.join(''), {
			...prettierConfig,
			parser: 'babel'
		})
		.then((formatted) => {
			fs.writeFile(`${path}/index.ts`, formatted, 'utf8', () => {
				console.log('xb/react index created successfully.');
			});
		});
}

function muiExport() {
	const mui = require('@mui/material');
	const builder = [];
	const components = [];
	const utilities = [];
	const muiExports = Object.keys(mui);

	muiExports.forEach((name) => {
		if (/^[A-Z]/.test(name)) {
			components.push(name);
		} else {
			utilities.push(name);
		}
	});

	builder.push(copyright());
	builder.push(`import { lazy } from 'react';`);
	builder.push(`import { ${utilities.join(', ')} } from '@mui/material';\n\n`);
	builder.push(`// region Components\n`);
	components.forEach((name) =>
		builder.push(
			`const ${name} = lazy(() => import('${name.includes('Unstyled') ? `@mui/base` : `@mui/material`}/${name}'));\n`
		)
	);
	builder.push(`// endregion\n`);
	builder.push('\n\n');
	builder.push(`// region Exports\n`);
	builder.push(`export { ${muiExports.join(', ')} }`);
	builder.push(`// endregion\n`);

	prettier
		.format(builder.join(''), {
			...prettierConfig,
			parser: 'babel'
		})
		.then((formatted) => {
			fs.writeFile('../ui/app/src/env/mui.ts', formatted, 'utf8', () => {
				console.log('MUI export created successfully.');
			});
		});
}

function main(...args) {
	switch (args[0]) {
		case 'mui-icons': {
			if (args[1]) {
				muiIcons(args[1]);
			} else {
				muiIcons('Rounded');
				muiIcons('Outlined');
			}
			break;
		}
		case 'mui-export': {
			muiExport();
			break;
		}
		case 'studio-ui': {
			studioUI();
			break;
		}
		case 'contract': {
			contractModules();
			break;
		}
		case 'components-index': {
			componentsIndex();
			break;
		}
		case 'icons-index': {
			iconsIndex();
			break;
		}
		case 'models-index': {
			modelsIndex();
			break;
		}
		case 'xb-react-index': {
			xbReactIndex();
			break;
		}
		case 'all': {
			main('mui-icons');
			// muiExport();
			studioUI();
			componentsIndex();
			iconsIndex();
			modelsIndex();
			xbReactIndex();
			break;
		}
	}
}

if (require.main === module) {
	process.chdir(__dirname);
	main(...args);
}

module.exports = { scanStudioUI };
