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
 * Fails when the entry module of a Studio UI page imports a barrel, a module that only re-exports other modules.
 *
 * An import through a barrel, such as `import { A } from './components'`, makes the bundler load every module the
 * barrel re-exports, whatever the import uses, so a page that needs one component ends up with the startup graph of
 * the whole app. checkStartupGraph.mjs catches the damage in the build (a page that loads moment or chevrotain), but
 * only names the package and the chunk, not the import that caused it, and only for the packages it forbids. This
 * check reads the sources instead and names the import, so the fix is in the message: import the module you need
 * directly (`./components/A`), as the entries that work do (craftersoftware/craftercms#9658).
 *
 * Entries are found the way the build finds them: every <script type="module" src="/src/..."> of ui/app/index.html and
 * ui/app/pages/**\/*.html. The check is one level deep by design: it inspects each page entry's own static imports
 * only, so a barrel imported by a module the entry imports is not reported here. checkStartupGraph.mjs catches the
 * forbidden packages at any depth of the built startup graph, and plenty of lazy code imports barrels legitimately.
 * Dynamic imports are lazy and imports that don't start with a dot are packages or aliases, so neither is checked.
 * Only a leading `import type` is skipped (the compiler erases it): an inline `import { type A }`, or a plain named
 * import used only as a type, is still reported, so import types with `import type`.
 *
 * Usage (from studio-ui, `yarn check:startup-graph` runs it before checkStartupGraph.mjs):
 *   node scripts/checkStartupEntries.mjs            checks ui/app
 *   node scripts/checkStartupEntries.mjs --app D    checks the app in D, which has index.html, pages/ and src/
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A module that re-exports from this many different modules is a barrel. Real barrels re-export dozens of modules
// (components/index.ts about 280, models/index.ts about 65, icons/index.ts about 40). A component folder's index.ts
// re-exports its implementation plus a few siblings (ConfirmDialog 2: the dialog and its utils; PathNavigator 8), and
// importing the folder is a direct import, so the threshold sits well above those and well below the real barrels.
export const barrelThreshold = 12;
const extensions = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'];

const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/**
 * The relative module specifiers a source file imports or re-exports statically.
 * @param {string} source
 * @param {{ reexportsOnly?: boolean }} [options] only the `export ... from` ones
 */
export function relativeSpecifiers(source, { reexportsOnly = false } = {}) {
	const statement = reexportsOnly ? 'export' : '(?:import|export)';
	// `import type` and `export type` are erased by the compiler, so they never load the module
	const pattern = new RegExp(
		`^\\s*${statement}\\s+(?!type\\b)(?:[^;'"]*?\\bfrom\\s*|)['"](\\.{1,2}(?:/[^'"]*)?)['"]`,
		'gm'
	);
	return [...stripComments(source).matchAll(pattern)].map((match) => match[1]);
}

/** The file a relative specifier of `fromFile` resolves to: the file with an extension, or the folder's index. */
export function resolveModule(fromFile, specifier) {
	const target = path.resolve(path.dirname(fromFile), specifier);
	const candidates = [
		target,
		...extensions.map((ext) => target + ext),
		...extensions.map((ext) => path.join(target, 'index' + ext))
	];
	return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
}

/**
 * The modules a file re-exports when it is a barrel, otherwise undefined. A file is a barrel when it re-exports at
 * least `barrelThreshold` different modules, or when it re-exports another barrel: a small index such as
 * `export * from './components'` loads the whole components barrel just the same (src/index.tsx does this).
 * @param {string} file
 * @param {Set<string>} [seen] files already visited, so re-export cycles end
 */
export function barrelTargets(file, seen = new Set()) {
	if (seen.has(file)) return undefined;
	seen.add(file);
	const targets = [
		...new Set(
			relativeSpecifiers(fs.readFileSync(file, 'utf8'), { reexportsOnly: true }).map((s) => resolveModule(file, s) ?? s)
		)
	];
	// Specifiers that didn't resolve to a file stay relative, so only absolute ones can be followed
	const reexportsBarrel = targets.some((target) => path.isAbsolute(target) && barrelTargets(target, seen));
	return targets.length >= barrelThreshold || reexportsBarrel ? targets : undefined;
}

/** The entry modules of an app: the module scripts of its HTML pages. */
export function findEntries(appDir) {
	const pages = [path.join(appDir, 'index.html')];
	const walk = (dir) =>
		fs.existsSync(dir) &&
		fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
			const file = path.join(dir, e.name);
			if (e.isDirectory()) walk(file);
			else if (e.name.endsWith('.html')) pages.push(file);
		});
	walk(path.join(appDir, 'pages'));
	return pages
		.filter((page) => fs.existsSync(page))
		.flatMap((page) =>
			[...fs.readFileSync(page, 'utf8').matchAll(/<script\b[^>]*>/g)].flatMap(([tag]) => {
				const src = tag.match(/\stype="module"/) && tag.match(/\ssrc="(\/[^"]+)"/)?.[1];
				return src ? [{ page: path.relative(appDir, page), entry: path.join(appDir, src) }] : [];
			})
		);
}

/** One message per barrel import in the entries of the app in `appDir`. */
export function findBarrelImports(appDir) {
	const problems = [];
	for (const { page, entry } of findEntries(appDir)) {
		if (!fs.existsSync(entry)) {
			problems.push(`${page}: its entry ${path.relative(appDir, entry)} does not exist`);
			continue;
		}
		for (const specifier of relativeSpecifiers(fs.readFileSync(entry, 'utf8'))) {
			const file = resolveModule(entry, specifier);
			const targets = file && barrelTargets(file);
			if (targets) {
				// Below the threshold, the file is a barrel only because it re-exports another barrel
				const why =
					targets.length >= barrelThreshold ? `re-exports ${targets.length} modules` : 're-exports another barrel';
				// '<specifier>/Name' only exists when the import names a folder (resolved to its index), not a file
				// barrel such as './utils' or an explicit './index'
				const folderImport = /^index\./.test(path.basename(file)) && !/(?:^|\/)index(?:\.[^/]+)?$/.test(specifier);
				const hint = folderImport ? `, as in '${specifier}/Name'` : '';
				problems.push(
					`${path.relative(appDir, entry)} imports '${specifier}', a barrel that ${why}: ` +
						`import the module you need directly${hint}`
				);
			}
		}
	}
	return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const studioUiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	const appIndex = process.argv.indexOf('--app');
	const appDir = path.resolve(appIndex > -1 ? process.argv[appIndex + 1] : path.join(studioUiDir, 'ui/app'));
	const entries = findEntries(appDir);
	if (!entries.length) {
		console.error(`checkStartupEntries: no page with a module script found in ${appDir}`);
		process.exit(1);
	}
	const problems = findBarrelImports(appDir);
	if (problems.length) {
		const list = problems.map((problem) => `  ${problem}`).join('\n');
		console.error(`\nThe entry of a page must not import a barrel, which loads everything it re-exports:\n${list}`);
		process.exit(1);
	}
	console.log(`None of the ${entries.length} page entries imports a barrel.`);
}
