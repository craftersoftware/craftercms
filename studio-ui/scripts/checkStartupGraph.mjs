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
 * Fails when a package that must stay out of Studio's startup is part of it.
 *
 * Moment and moment-timezone weigh about 800 KB (58 KB gzip, mostly timezone data). They are still used by lazily
 * loaded screens, but nothing that loads with a page may import them, directly or through `utils/datetime`, which
 * plugins also use through the `craftercms.utils.datetime` global (craftersoftware/craftercms#9658, W12). An import
 * that looks harmless, such as one more helper in a startup module, silently brings them back, and only the bundle
 * shows it. Chevrotain, the parser library under `@prettier/plugin-xml` (through `@xml-tools/parser`), which
 * `utils/xml.ts` imports dynamically to format XML, is already out of startup; it is listed so it stays out, as the
 * acceptance criteria of craftersoftware/craftercms#9658 require.
 *
 * The startup set of a page is its module script plus every chunk reachable from it through static imports, which the
 * browser preloads before the page runs. Vite writes exactly that set into each built HTML page, as the page's
 * <script type="module"> and its <link rel="modulepreload"> tags (build.modulePreload is on by default, and
 * vite.config.mts only trims the preload lists of dynamic imports in the icon table, not those of the pages), so the
 * check reads the pages instead of a Vite manifest. Dynamic imports are not followed. The sources inside each chunk
 * come from its source map (build.sourcemap), so the check names the offending package and the chunk that carries it.
 * It does not name the module that imported the package, so search the sources for the import.
 *
 * It runs on the build that ships rather than on a build of its own: Gradle's studio-ui yarnBuild task is finalized by
 * checkStartupGraph (studio-ui/build.gradle), so CI fails when a startup module brings moment back
 * (craftersoftware/craftercms#9658, review L1 on craftersoftware/craftercms#9667). Reading files only, it is
 * deterministic and takes well under a second.
 *
 * Usage (from studio-ui, `yarn check:startup-graph`, after ui/app is built):
 *   node scripts/checkStartupGraph.mjs           checks the build in static-assets/app (ui/app's build.outDir)
 *   node scripts/checkStartupGraph.mjs --dist D  checks a build in D, which must have the HTML pages and source maps
 *
 * Add a package name to `forbidden` to keep another package out of startup.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const forbidden = ['moment', 'moment-timezone', 'chevrotain'];
// ui/app's build.base in vite.config.mts: the pages refer to chunks by URL under it
const base = '/studio/static-assets/app/';

const studioUiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distIndex = process.argv.indexOf('--dist');
const dist = path.resolve(distIndex > -1 ? process.argv[distIndex + 1] : path.join(studioUiDir, 'static-assets/app'));
const forbiddenSource = new RegExp(`node_modules/(${forbidden.join('|')})/`);

// Stops the check when it can't run (no build, an unexpected page), as opposed to a startup that breaks the rule
function abort(message) {
	console.error(`checkStartupGraph: ${message}`);
	process.exit(1);
}

function fail(messages) {
	console.error(`\nStartup must not include ${forbidden.join(', ')}:\n${messages.map((m) => `  ${m}`).join('\n')}`);
	process.exit(1);
}

// Every HTML page of the build except those under assets/, where Vite only writes chunks
function htmlPages(dir) {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(dir, entry.name);
		if (entry.isDirectory()) return file === path.join(dist, 'assets') ? [] : htmlPages(file);
		return entry.name.endsWith('.html') ? [file] : [];
	});
}

// The chunk files (relative to dist) a page loads at startup: its module scripts and modulepreload links
function startupChunks(html) {
	const urls = [];
	for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/g)) {
		const attr = (name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
		if (tag.startsWith('<script') && attr('type') === 'module' && attr('src')) urls.push(attr('src'));
		if (tag.startsWith('<link') && attr('rel') === 'modulepreload' && attr('href')) urls.push(attr('href'));
	}
	return urls.map((url) => {
		if (!url.startsWith(base)) abort(`a startup chunk URL, ${url}, is not under ${base}; update base in this script`);
		return url.slice(base.length);
	});
}

if (!fs.existsSync(path.join(dist, 'index.html'))) {
	abort(`no build found in ${dist}. Build ui/app first (yarn build in ui/app, or Gradle's studio-ui yarnBuild).`);
}

const failures = [];
let entries = 0;
let mapsRead = 0;
for (const page of htmlPages(dist)) {
	const chunks = startupChunks(fs.readFileSync(page, 'utf8'));
	// Pages copied verbatim from ui/app/public have no module scripts
	if (!chunks.length) continue;
	entries++;
	const entry = path.relative(dist, page);
	for (const file of chunks) {
		const mapPath = path.join(dist, `${file}.map`);
		// The build writes no map for a chunk without modules of its own (the runtime, a re-export).
		if (!fs.existsSync(mapPath)) continue;
		mapsRead++;
		const found = new Set(
			JSON.parse(fs.readFileSync(mapPath, 'utf8'))
				.sources.map((source) => source.match(forbiddenSource)?.[1])
				.filter(Boolean)
		);
		found.forEach((name) => failures.push(`${entry}: ${name} is in startup chunk ${file}`));
	}
	console.log(`${entry}: ${chunks.length} startup chunks checked`);
}

if (!entries) failures.push(`No page with a module script found in ${dist}`);
if (!mapsRead) failures.push(`No source maps found in ${dist}, so nothing could be checked`);
if (failures.length) fail(failures);
console.log(`None of ${forbidden.join(', ')} is part of the startup of any entry.`);
