#!/usr/bin/env node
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
 * Builds, checks and publishes Studio UI's npm packages (`@craftercms/studio-ui`, `@craftercms/experience-builder`,
 * `@craftercms/uppy` and `@craftercms/vite-plugin-studio`).
 *
 * Context
 * - Publishing is a manual release step, run by a maintainer from a clean checkout of the release commit (SDK
 *   versioning strategy, decision 7). This script is that step. It is written so that a GitHub Actions job using npm
 *   trusted publishing (OIDC) can run the same command later with `--publish --provenance`, with no other change; the
 *   workflow sketch is in `docs/npm-release.md`.
 * - npm packages keep their own semver, independent of the product version (strategy decision 1). Product 5.0 pairs
 *   with studio-ui and experience-builder 6.0 (decision 4a). Which npm versions belong to which product release is
 *   recorded in the monorepo's `versions.json` (decision 3); this script refuses a version that file does not list.
 * - Dry run is the default. Nothing is published without `--publish`.
 * - The script never reads or takes a credential. `npm publish` authenticates the usual way: the maintainer's
 *   `npm login` (and 2FA prompt) by hand, `NODE_AUTH_TOKEN` through an `.npmrc` if a CI job sets one up, or the OIDC
 *   token exchange npm does on its own under trusted publishing.
 *
 * Usage (from `studio-ui/`): see `printUsage()` below or `docs/npm-release.md`.
 *
 * Decisions (tracked as D-45 to D-49 in the v5 decision log)
 * - One table, `PACKAGES`, holds everything that differs per package (folder, build script, folder npm publishes).
 *   The checks and steps are the same for every package and never branch on a package name.
 * - Dist-tag: a prerelease goes to `next` (where `6.0.0-alpha.0` already is), a stable version to `latest`. A stable
 *   version lower than the current `latest` (a patch on an older line, e.g. 5.0.5 once 6.0.0 is out) is refused
 *   under `latest` and under `next` (`--tag=next` included) unless `--tag` names a line tag, so neither head moves
 *   backwards. The strategy suggests `product-<major>.<minor>`
 *   for line tags.
 * - Git tags: the strategy wants a git tag per npm publish. The script prints the tag names (`<name>@<version>`, the
 *   changesets/lerna convention) and leaves creating and pushing them to the maintainer.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** `studio-ui/`, the Yarn workspace root every package folder below is relative to. */
const studioUiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The monorepo root, where `versions.json` lives (strategy decision 3: monorepo `versions.json` only). */
const repoRoot = path.resolve(studioUiRoot, '..');
const versionsFile = path.join(repoRoot, 'versions.json');

/**
 * The packages this script releases, in publish order: a package comes after every package of this table it depends
 * on, so a run that releases several publishes the dependency first (studio-ui's published manifest pins the uppy
 * version, experience-builder's pins studio-ui's; see `ui/app/scripts/package.js` and `ui/guest/scripts/package.js`).
 *
 * - `id`: the short name used on the command line.
 * - `dir`: the workspace folder, whose `package.json` holds the source version.
 * - `builds`: the workspace scripts that produce what gets published, in order, as `[workspace, script]`; empty when
 *   the folder is published as is. experience-builder first needs `@craftercms/npm-content`'s build, which writes
 *   the custom jQuery build into `ui/guest/src/jquery` (git-ignored) that `build:npm` compiles against and copies.
 *   A step shared by several packages runs once per run.
 * - `publishDir`: the folder `npm publish` runs in, relative to `dir`. studio-ui and experience-builder publish a
 *   generated `build_tsc/package.json` (their source manifests are `private`); uppy and the preset publish their own.
 * - `requiredFiles`: files, relative to `publishDir`, that a build step can leave out and still exit 0. The
 *   npm-content build (`ui/npm-content/build.sh`) has no `set -e`: when its jQuery clone or build fails it still copies
 *   `jquery/index.d.ts` and succeeds, so the guest compiles and `copy-jquery-npm` copies a folder without
 *   `index.js`, which the published `GuestProxy` imports. The build script is shared with Studio's own build, so the
 *   release checks the output rather than changing how that script fails.
 *
 * The js-sdk packages (`js-sdk/util/publish.sh`) are not here: they build with their own toolchain and lockfile.
 */
const PACKAGES = [
	{
		id: 'uppy',
		name: '@craftercms/uppy',
		dir: 'ui/uppy',
		builds: [['@craftercms/uppy', 'build']],
		publishDir: '.'
	},
	{
		id: 'vite-plugin-studio',
		name: '@craftercms/vite-plugin-studio',
		dir: 'ui/vite-plugin-studio',
		builds: [],
		publishDir: '.'
	},
	{
		id: 'studio-ui',
		name: '@craftercms/studio-ui',
		dir: 'ui/app',
		builds: [['@craftercms/studio-ui', 'build:npm']],
		publishDir: 'build_tsc'
	},
	{
		id: 'experience-builder',
		name: '@craftercms/experience-builder',
		dir: 'ui/guest',
		builds: [
			['@craftercms/npm-content', 'build'],
			['@craftercms/experience-builder', 'build:npm']
		],
		publishDir: 'build_tsc',
		requiredFiles: ['jquery/index.js']
	}
];

/** Dependency fields whose `@craftercms/*` entries must resolve on npm once the package is published. */
const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];

/**
 * The repository every published package names. npm provenance (and trusted publishing, which adds it on its own) refuses
 * a package whose `repository.url` is not the repository the publishing workflow runs in, compared case-sensitively;
 * this monorepo is where the packages are built and released from, not the archived `craftercms/studio-ui` they used to
 * name. Each package says where in the repository it lives with `repository.directory`.
 */
const REPOSITORY_URL = 'https://github.com/craftersoftware/craftercms';

/**
 * Why a manifest's `repository` isn't the monorepo, or `null` when it is. `repository` may be an object or a string;
 * npm writes the URL as `git+https://...git`, so that prefix and suffix are not part of the comparison.
 */
export function repositoryError(manifest) {
	const repository = manifest.repository;
	const url = typeof repository === 'string' ? repository : repository?.url;
	const normalized = typeof url === 'string' ? url.replace(/^git\+/, '').replace(/\.git$/, '') : url;
	if (normalized === REPOSITORY_URL) return null;
	return `The built manifest's repository is ${url ? `"${url}"` : 'missing'}, expected ${REPOSITORY_URL} (npm provenance needs it to match the repository that publishes, case-sensitively).`;
}

/** Version specifiers that only mean something inside this workspace and break for anyone installing from npm. */
const LOCAL_SPECIFIER = /^(workspace|link|file|portal):/;

// Semver 2.0 (https://semver.org), without build metadata: npm ignores it and never stores two versions differing only
// in it, so a version carrying it is refused as ambiguous.
const SEMVER =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

// ---------------------------------------------------------------------------------------------------------------------
// Command line

function printUsage() {
	console.log(`Usage: node scripts/npm-release.mjs (--all | [--] <package>...) [options]
(after a bare \`--\` every argument is a package, never an option)

Packages: ${PACKAGES.map((p) => p.id).join(', ')}
  --all            every package; one whose version is already on npm is skipped (not bumped since its last release).
                   A package named explicitly is refused instead.

Options:
  --publish        publish for real. Without it the script does everything up to \`npm publish --dry-run\`.
  --tag=<tag>      dist-tag to publish under, instead of \`next\` (prerelease) or \`latest\` (stable).
  --provenance     add npm provenance. Only takes effect in GitHub Actions with \`id-token: write\`; elsewhere it is
                   skipped with a warning.
  --skip-build     use the existing build output instead of building.
  --without-versions-file
                   allow --publish while the repository has no versions.json yet (the product mapping is then not
                   checked). Dry runs only warn about a missing file.
  --help           this text.`);
}

/** Parses `argv` into `{ ids, all, publish, tag, provenance, skipBuild, withoutVersionsFile }`; exits on a bad flag. */
function parseArgs(argv) {
	const options = {
		ids: [],
		all: false,
		publish: false,
		tag: null,
		provenance: false,
		skipBuild: false,
		withoutVersionsFile: false
	};
	const flags = {
		'--all': () => (options.all = true),
		'--publish': () => (options.publish = true),
		'--provenance': () => (options.provenance = true),
		'--skip-build': () => (options.skipBuild = true),
		'--without-versions-file': () => (options.withoutVersionsFile = true)
	};
	// After a bare `--` every argument is a package id, even one that starts with `-` (which is then refused as an unknown
	// package, never read as a flag): a caller that passes untrusted package names puts them after it (#9661, review).
	const end = argv.indexOf('--');
	const names = end === -1 ? [] : argv.slice(end + 1);
	for (const arg of end === -1 ? argv : argv.slice(0, end)) {
		if (arg === '--help' || arg === '-h') {
			printUsage();
			process.exit(0);
		} else if (arg.startsWith('--tag=')) {
			options.tag = arg.slice('--tag='.length);
		} else if (flags[arg]) {
			flags[arg]();
		} else if (arg.startsWith('-')) {
			fail(`Unknown option "${arg}". Run with --help.`);
		} else {
			options.ids.push(arg);
		}
	}
	options.ids.push(...names);
	if (options.all === options.ids.length > 0) fail('Name the packages to release, or pass --all (not both).');
	const unknown = options.ids.filter((id) => !PACKAGES.some((p) => p.id === id));
	if (unknown.length)
		fail(`Unknown package(s): ${unknown.join(', ')}. Known: ${PACKAGES.map((p) => p.id).join(', ')}.`);
	// Validated as npm does (`npm dist-tag` refuses a tag that parses as a semver range), plus "no whitespace".
	if (options.tag !== null && (!/^[A-Za-z][\w.\-/]*$/.test(options.tag) || SEMVER.test(options.tag))) {
		fail(`"--tag=${options.tag}" is not a usable dist-tag (start with a letter, no spaces, not a version).`);
	}
	return options;
}

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

function fail(message) {
	console.error(`\nnpm-release: ${message}`);
	process.exit(1);
}

function readJson(file) {
	return JSON.parse(readFileSync(file, 'utf8'));
}

/** Runs a command and returns `{ status, stdout, stderr }` with output captured. Never throws. */
function capture(command, args, cwd = studioUiRoot) {
	const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
	return {
		status: result.status ?? 1,
		stdout: result.stdout ?? '',
		stderr: (result.stderr ?? '') + (result.error ? String(result.error) : '')
	};
}

/** Runs a command with the terminal attached (builds, the real publish and its 2FA prompt); returns the exit code. */
function run(command, args, cwd = studioUiRoot) {
	console.log(`\n$ ${[command, ...args].join(' ')}   (in ${path.relative(repoRoot, cwd) || '.'})`);
	return spawnSync(command, args, { cwd, stdio: 'inherit' }).status ?? 1;
}

/**
 * Yarn as the repository pins it. `.yarnrc.yml`'s `yarnPath` points at the checked-in release, so the build uses the
 * same Yarn with or without a global install or Corepack, here and in CI.
 */
function yarnCommand() {
	const match = readFileSync(path.join(studioUiRoot, '.yarnrc.yml'), 'utf8').match(/^yarnPath:\s*(.+)$/m);
	return match ? [process.execPath, path.resolve(studioUiRoot, match[1].trim())] : ['yarn'];
}

/** Compares two semver strings by precedence (semver.org §11). Negative when `a` < `b`. */
export function compareVersions(a, b) {
	const [, aMaj, aMin, aPat, aPre] = a.match(SEMVER);
	const [, bMaj, bMin, bPat, bPre] = b.match(SEMVER);
	for (const [x, y] of [
		[aMaj, bMaj],
		[aMin, bMin],
		[aPat, bPat]
	])
		if (Number(x) !== Number(y)) return Number(x) - Number(y);
	if (!aPre || !bPre) return aPre ? -1 : bPre ? 1 : 0;
	const aIds = aPre.split('.');
	const bIds = bPre.split('.');
	for (let i = 0; i < Math.max(aIds.length, bIds.length); i++) {
		if (aIds[i] === undefined) return -1;
		if (bIds[i] === undefined) return 1;
		const aNum = /^\d+$/.test(aIds[i]);
		const bNum = /^\d+$/.test(bIds[i]);
		if (aNum && bNum && Number(aIds[i]) !== Number(bIds[i])) return Number(aIds[i]) - Number(bIds[i]);
		if (aNum !== bNum) return aNum ? -1 : 1;
		if (!aNum && aIds[i] !== bIds[i]) return aIds[i] < bIds[i] ? -1 : 1;
	}
	return 0;
}

/**
 * What the registry knows about a package: `{ exists, versions, distTags }`. A 404 means a package never published
 * (the preset before its first release). Any other failure (network, auth) stops the run: deciding "not published"
 * from a failed lookup could republish or mis-tag.
 */
function registryInfo(name) {
	const result = capture('npm', ['view', name, 'versions', 'dist-tags', '--json']);
	if (result.status !== 0) {
		if (/E404|404 Not Found/.test(result.stdout + result.stderr)) return { exists: false, versions: [], distTags: {} };
		fail(`"npm view ${name}" failed:\n${result.stderr.trim()}`);
	}
	const data = JSON.parse(result.stdout);
	return { exists: true, versions: [data.versions ?? []].flat(), distTags: data['dist-tags'] ?? {} };
}

/**
 * Reads `versions.json` (strategy decision 3; section 4 has the shape): top-level keys are product releases, each
 * `{ npm: { "<package>": "<version>" }, ... }`; keys whose value has no `npm` object (the `lines` section) are not
 * releases. Returns `null` when the file does not exist yet.
 */
function readProductReleases() {
	if (!existsSync(versionsFile)) return null;
	return Object.entries(readJson(versionsFile))
		.filter(([, entry]) => entry && typeof entry.npm === 'object')
		.map(([product, entry]) => ({ product, npm: entry.npm }));
}

/** True when the working tree has changes under `studio-ui/` or to `versions.json` (what a release is built from). */
function isTreeDirty() {
	const result = capture('git', ['status', '--porcelain', '--', studioUiRoot, versionsFile]);
	return result.status !== 0 || result.stdout.trim() !== '';
}

// ---------------------------------------------------------------------------------------------------------------------
// Release steps

/**
 * The dist-tag a version is published under (D-46): `requested` (`--tag`) when given, else `next` for a prerelease
 * and `latest` for a stable version. Returns `{ tag, error }`; `error` is set when the result would put a prerelease
 * on `latest`, or put a stable version lower than the current `latest` (`currentLatest`, a patch on an older line) under
 * `latest` or `next`. Those two tags are the moving heads of the newest line (the newest stable and the newest
 * prerelease), so an older stable version needs a line tag of its own, e.g. `product-4.7`.
 */
export function distTagFor(version, requested, currentLatest) {
	const prerelease = version.includes('-');
	const tag = requested ?? (prerelease ? 'next' : 'latest');
	if (prerelease && tag === 'latest')
		return { tag, error: `A prerelease (${version}) can't be published as "latest".` };
	const olderStable =
		!prerelease && currentLatest && SEMVER.test(currentLatest) && compareVersions(version, currentLatest) < 0;
	if (olderStable && (tag === 'latest' || tag === 'next')) {
		return {
			tag,
			error: `${version} is lower than the current latest (${currentLatest}), so it can't be published as "${tag}". Publish it under a line tag, e.g. --tag=product-<major>.<minor>.`
		};
	}
	return { tag, error: null };
}

/**
 * Checks one package before it is built: a valid version, not on npm yet, listed in `versions.json`, and a dist-tag
 * that keeps `latest` and `next` meaningful. Returns `{ errors, warnings, skip, tag }`.
 */
function preflight(pkg, options, releases) {
	const errors = [];
	const warnings = [];
	const source = readJson(path.join(studioUiRoot, pkg.dir, 'package.json'));
	const version = source.version;
	if (source.name !== pkg.name) errors.push(`${pkg.dir}/package.json is "${source.name}", expected "${pkg.name}".`);
	if (!SEMVER.test(version ?? ''))
		return { errors: [...errors, `"${version}" is not a semver version.`], warnings, version };

	const registry = registryInfo(pkg.name);
	if (registry.versions.includes(version)) {
		// npm never accepts the same version twice, so "already there" means "not bumped since the last release".
		if (options.all) return { errors, warnings, version, skip: 'already on npm, not bumped' };
		errors.push(`${pkg.name}@${version} is already published. Bump the version in ${pkg.dir}/package.json.`);
	}

	// The product release that ships this version (decision 3). A missing file is tolerated until it exists (see
	// --without-versions-file); a file that does not list the version is an error, since publishing it would leave
	// the product mapping wrong.
	if (releases === null) {
		const message = `versions.json does not exist yet, so the product release for ${pkg.name}@${version} is not checked.`;
		if (options.publish && !options.withoutVersionsFile)
			errors.push(`${message} Add it, or pass --without-versions-file.`);
		else warnings.push(message);
	} else {
		const products = releases.filter((release) => release.npm[pkg.name] === version).map((release) => release.product);
		if (!products.length) errors.push(`versions.json lists no product release with ${pkg.name} ${version}.`);
		// A package may declare the product lines it belongs to (D2: `craftercms.productVersions`, major.minor). When it
		// does, the product release versions.json names must be one of them.
		const declared = source.craftercms?.productVersions;
		if (Array.isArray(declared)) {
			const outside = products.filter((product) => !declared.includes(product.split('.').slice(0, 2).join('.')));
			if (outside.length)
				errors.push(
					`versions.json puts ${version} in ${outside.join(', ')}, but package.json declares product lines ${declared.join(', ')}.`
				);
		}
	}

	const { tag, error } = distTagFor(version, options.tag, registry.distTags.latest);
	if (error) errors.push(error);
	return { errors, warnings, version, tag, skip: null };
}

/**
 * The `main` entry of a manifest when the file it names is missing from `dir`, else `null` (also when the manifest has no
 * `main`: npm and Node then use `index.js`, which `requiredFiles` can name when a package needs it checked). Resolved
 * as Node resolves a `main`: the path itself, with `.js`, or a folder with an `index.js`.
 */
export function missingMainFile(manifest, dir) {
	if (typeof manifest.main !== 'string' || !manifest.main) return null;
	const entry = path.resolve(dir, manifest.main);
	const found = [entry, `${entry}.js`, path.join(entry, 'index.js')].some(
		(file) => existsSync(file) && statSync(file).isFile()
	);
	return found ? null : manifest.main;
}

/**
 * Checks the manifest npm will publish, after the build: the version is the source version (a stale `build_tsc` from
 * another checkout fails here), it is not private, it names this repository (see `REPOSITORY_URL`), and every `@craftercms/*` dependency is either released in this run
 * at that version or already on npm (so the published package installs).
 */
function checkBuiltManifest(pkg, version, releasedInRun) {
	const errors = [];
	const manifestPath = path.join(studioUiRoot, pkg.dir, pkg.publishDir, 'package.json');
	if (!existsSync(manifestPath))
		return [`${path.relative(repoRoot, manifestPath)} is missing. Build first (or drop --skip-build).`];
	const manifest = readJson(manifestPath);
	if (manifest.name !== pkg.name) errors.push(`The built manifest is "${manifest.name}", expected "${pkg.name}".`);
	if (manifest.version !== version)
		errors.push(`The built manifest says ${manifest.version}, the source says ${version}. Rebuild.`);
	if (manifest.private) errors.push('The built manifest is private.');
	const repositoryProblem = repositoryError(manifest);
	if (repositoryProblem) errors.push(repositoryProblem);
	for (const file of pkg.requiredFiles ?? []) {
		if (!existsSync(path.join(path.dirname(manifestPath), file))) errors.push(`The build has no ${file}.`);
	}
	// The entry the package is imported by. A reused build (--skip-build) passes the manifest checks above when only its
	// source `package.json` exists, and an entry that a build step generates (uppy's `lib/index.js` is git-ignored) would
	// be published missing: npm doesn't run the `build` script of a package on its own (#9655).
	const missingMain = missingMainFile(manifest, path.dirname(manifestPath));
	if (missingMain) errors.push(`The build has no ${missingMain}, the "main" entry of the manifest.`);
	for (const field of DEPENDENCY_FIELDS) {
		for (const [dep, spec] of Object.entries(manifest[field] ?? {})) {
			if (LOCAL_SPECIFIER.test(spec))
				errors.push(`${field}.${dep} is "${spec}", which only resolves inside this repository.`);
			else if (
				dep.startsWith('@craftercms/') &&
				SEMVER.test(spec) &&
				releasedInRun.get(dep) !== spec &&
				!registryInfo(dep).versions.includes(spec)
			) {
				// Only exact pins are checked: package.js pins the sibling packages it generates, and a range is the author's call.
				errors.push(`${field}.${dep} is ${spec}, which is neither on npm nor released in this run.`);
			}
		}
	}
	return errors;
}

/**
 * `npm publish` for one package. Dry run: `--dry-run --json` returns the tarball summary. Real run: terminal attached
 * so npm can ask for the 2FA code or open web login. `--access public` because a scoped package defaults to
 * restricted on its first publish (the preset's case).
 */
function publish(pkg, tag, options, provenance) {
	const cwd = path.join(studioUiRoot, pkg.dir, pkg.publishDir);
	const args = ['publish', '--access', 'public', '--tag', tag, ...(provenance ? ['--provenance'] : [])];
	if (!options.publish) {
		const result = capture('npm', [...args, '--dry-run', '--json'], cwd);
		if (result.status !== 0) return { ok: false, detail: result.stderr.trim().split('\n').slice(-5).join('\n') };
		// npm 11 keys the JSON by package name; older npm printed the object itself.
		const json = JSON.parse(result.stdout);
		const summary = json[pkg.name] ?? json;
		return {
			ok: true,
			detail: `${summary.entryCount} files, ${kb(summary.size)} packed, ${kb(summary.unpackedSize)} unpacked`
		};
	}
	return { ok: run('npm', args, cwd) === 0, detail: '' };
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;

// ---------------------------------------------------------------------------------------------------------------------
// Main

function main() {
	const options = parseArgs(process.argv.slice(2));
	const selected = PACKAGES.filter((p) => options.all || options.ids.includes(p.id));
	const missing = selected.filter((p) => !existsSync(path.join(studioUiRoot, p.dir, 'package.json')));
	if (missing.length) fail(`No package folder for ${missing.map((p) => p.dir).join(', ')} in this checkout.`);

	// Provenance needs the OIDC token GitHub Actions provides with `id-token: write`; npm fails without it, so the flag
	// is dropped (with a warning) outside that environment instead of failing a manual run.
	const oidc = Boolean(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
	const provenance = options.provenance && oidc;
	if (options.provenance && !oidc)
		console.warn('npm-release: --provenance needs GitHub Actions OIDC (id-token: write); skipping it.');

	// A real publish must come from committed sources, so the git tag printed at the end names exactly what was
	// published. Checked before the build, which writes untracked output (build_tsc, lib).
	const head = capture('git', ['rev-parse', '--short', 'HEAD']).stdout.trim() || 'unknown';
	if (options.publish && isTreeDirty())
		fail('studio-ui/ or versions.json has uncommitted changes. Publish from a clean checkout of the release commit.');

	// Who publishes. By hand that is the `npm login` user; under trusted publishing there is no token before
	// `npm publish` exchanges the OIDC one, so the lookup is skipped. Never reads a token itself.
	let publisher = 'not checked (dry run)';
	if (options.publish && !oidc) {
		const whoami = capture('npm', ['whoami']);
		if (whoami.status !== 0) fail('Not logged in to npm. Run `npm login` first.');
		publisher = whoami.stdout.trim();
	} else if (options.publish) {
		publisher = 'GitHub Actions trusted publishing (OIDC)';
	}

	const releases = readProductReleases();
	const rows = [];
	for (const pkg of selected) {
		const check = preflight(pkg, options, releases);
		rows.push({ pkg, ...check, status: check.skip ? 'skipped' : check.errors.length ? 'refused' : 'pending' });
	}
	const toRelease = rows.filter((row) => row.status === 'pending');
	// Refuse the whole run when any package is refused, so a release never goes out half done.
	const blocked = rows.some((row) => row.status === 'refused');

	if (!blocked && !options.skipBuild) {
		const yarn = yarnCommand();
		const done = new Set();
		build: for (const row of toRelease) {
			for (const [workspace, script] of row.pkg.builds) {
				const step = `${workspace} ${script}`;
				if (done.has(step)) continue;
				done.add(step);
				if (run(yarn[0], [...yarn.slice(1), 'workspace', workspace, 'run', script]) !== 0) {
					row.status = 'refused';
					row.errors.push(`"yarn workspace ${step}" failed.`);
					break build;
				}
			}
		}
	}

	const releasedInRun = new Map(toRelease.map((row) => [row.pkg.name, row.version]));
	if (!rows.some((row) => row.status === 'refused')) {
		for (const row of toRelease) row.errors.push(...checkBuiltManifest(row.pkg, row.version, releasedInRun));
		for (const row of toRelease.filter((r) => r.errors.length)) row.status = 'refused';
	}

	if (!rows.some((row) => row.status === 'refused')) {
		for (const row of toRelease) {
			const result = publish(row.pkg, row.tag, options, provenance);
			row.status = result.ok ? (options.publish ? 'published' : 'dry run ok') : 'failed';
			row.detail = result.detail;
			if (!result.ok) break; // Stop: later packages may depend on this one.
		}
	}

	// Summary. A package still pending was never reached: the run stopped at an earlier one.
	for (const row of rows) if (row.status === 'pending') row.status = 'not run';
	console.log(`\nnpm release ${options.publish ? '(PUBLISH)' : '(dry run)'} at ${head}`);
	console.log(
		`  publisher: ${publisher}; provenance: ${provenance ? 'yes' : 'no'}; versions.json: ${releases ? 'checked' : 'missing'}`
	);
	for (const row of rows) {
		const target = row.tag ? `${row.version} -> ${row.tag}` : row.version;
		console.log(
			`  ${row.status.padEnd(10)} ${row.pkg.name} ${target}${row.skip ? ` (${row.skip})` : ''}${row.detail ? `\n             ${row.detail}` : ''}`
		);
		for (const error of row.errors ?? []) console.log(`             error: ${error}`);
		for (const warning of row.warnings ?? []) console.log(`             warning: ${warning}`);
	}
	const published = rows.filter((row) => row.status === 'published');
	if (published.length) {
		console.log('\n  Tag the release commit (D-47):');
		for (const row of published) console.log(`    git tag ${row.pkg.name}@${row.version} ${head}`);
	}
	if (rows.some((row) => ['refused', 'failed'].includes(row.status))) process.exit(1);
}

// Run only when executed, not when `npm-release.test.mjs` imports the pure helpers above.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
