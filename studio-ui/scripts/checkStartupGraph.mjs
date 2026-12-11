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
 * The startup set of an entry (an HTML page in the build) is the entry's chunk plus every chunk reachable through
 * static imports, which the browser preloads before the page runs. Dynamic imports are not followed. The sources
 * inside each chunk come from its source map, so the check names the offending package and the chunk that carries it.
 * It does not name the module that imported the package, so search the sources for the import.
 *
 * Usage (from studio-ui, `yarn check:startup-graph`):
 *   node scripts/checkStartupGraph.mjs           builds ui/app with a manifest into a cache folder, then checks it
 *   node scripts/checkStartupGraph.mjs --dist D  checks an existing build in D, which must have `.vite/manifest.json`
 *                                                (`vite build --manifest`) and source maps
 *
 * Add a package name to `forbidden` to keep another package out of startup.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const forbidden = ['moment', 'moment-timezone', 'chevrotain'];

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ui/app');
const distIndex = process.argv.indexOf('--dist');
const dist = path.resolve(
	distIndex > -1 ? process.argv[distIndex + 1] : path.join(appDir, 'node_modules/.cache/startup-graph')
);

if (distIndex === -1) {
	execFileSync('yarn', ['vite', 'build', '--manifest', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
		cwd: appDir,
		stdio: 'inherit'
	});
}

const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
const forbiddenSource = new RegExp(`node_modules/(${forbidden.join('|')})/`);

function startupChunks(entry, seen = new Set()) {
	if (!seen.has(entry)) {
		seen.add(entry);
		(manifest[entry].imports ?? []).forEach((chunk) => startupChunks(chunk, seen));
	}
	return seen;
}

const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
const failures = [];
let mapsRead = 0;
for (const entry of entries) {
	for (const key of startupChunks(entry)) {
		const file = manifest[key].file;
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
	console.log(`${entry}: ${startupChunks(entry).size} startup chunks checked`);
}

if (!entries.length) failures.push(`No entries found in ${path.join(dist, '.vite/manifest.json')}`);
if (!mapsRead) failures.push(`No source maps found in ${dist}, so nothing could be checked`);
if (failures.length) {
	console.error(`\nStartup must not include ${forbidden.join(', ')}:\n${failures.map((f) => `  ${f}`).join('\n')}`);
	process.exit(1);
}
console.log(`None of ${forbidden.join(', ')} is part of the startup of any entry.`);
