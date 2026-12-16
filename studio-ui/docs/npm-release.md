# Publishing Studio UI's npm packages

`scripts/npm-release.mjs` builds, checks and publishes the npm packages that live in `studio-ui/`:

| Id                   | Package                          | Folder                  | Published from |
| -------------------- | -------------------------------- | ----------------------- | -------------- |
| `uppy`               | `@craftercms/uppy`               | `ui/uppy`               | the folder     |
| `vite-plugin-studio` | `@craftercms/vite-plugin-studio` | `ui/vite-plugin-studio` | the folder     |
| `studio-ui`          | `@craftercms/studio-ui`          | `ui/app`                | `build_tsc/`   |
| `experience-builder` | `@craftercms/experience-builder` | `ui/guest`              | `build_tsc/`   |

The js-sdk packages are published separately (`js-sdk/util/publish.sh`).

Publishing is a manual step a maintainer runs (SDK versioning strategy, decision 7). The script is the same one a
GitHub Actions job can run later, so moving to CI is adding the workflow below, not rewriting the release.

## Rules the script enforces

- **Dry run by default.** Nothing is published without `--publish`.
- **Versions.** Each package keeps its own semver (product 5.0 ships studio-ui and experience-builder 6.0). A version
  already on npm is refused (or skipped with `--all`, meaning "not bumped"). The monorepo's `versions.json` must list
  the version under a product release; a package that declares `craftercms.productVersions` must declare that
  release's line. Until `versions.json` exists a dry run only warns, and `--publish` needs `--without-versions-file`.
- **Dist-tags.** A prerelease goes to `next`, a stable version to `latest`. A stable version lower than the current
  `latest` (a patch on an older line) is refused under `latest` and under `next` unless `--tag` names a line tag such as
  `product-4.7`. A prerelease
  is never published as `latest`.
- **What gets published.** The built manifest must carry the source version, must not be private, must name this
  repository (`repository.url` is `https://github.com/craftersoftware/craftercms`, with `directory` the package's folder; npm
  provenance compares it case-sensitively with the repository that publishes), and must not use
  `workspace:`/`file:` specifiers; a pinned `@craftercms/*` dependency must already be on npm or be released in the
  same run (the script publishes in dependency order: uppy, the preset, studio-ui, experience-builder). The file its
  `main` names must exist too: uppy's `lib/index.js` is generated and git-ignored, so `--skip-build` over a checkout
  that was never built is refused instead of publishing a package without its entry.
- **Stops at the first problem.** A package refused by the version or dist-tag checks stops the run before anything
  is built; a failed build or a refused built package (including a missing required file, such as experience-builder's
  `jquery/index.js`, or a missing `main` file) stops it before anything is published. A failed `npm publish` stops the run too, but the packages
  published before it stay on npm. Retry the way the release was started: a run started with `--all` is run again
  with `--all`, which skips versions already on npm; a run that named packages is run again naming only the ones that
  weren't published (naming a published one is refused). `--all` after a named release would also select packages
  that were not part of it, such as a `@craftercms/vite-plugin-studio` whose version is new.
- **No secrets.** The script never reads a token. npm authenticates as usual: `npm login` by hand, or trusted
  publishing (OIDC) in CI.

## Stability

What a plugin may import from `@craftercms/studio-ui` is the plugin contract (`ui/app/src/env/pluginContract.mjs`,
listed in the package's `contract.json` and `CONTRACT.md`). Its stability policy (decided 15 Dec 2026, #9655, from a
comparison with Backstage, VS Code, WordPress, Directus and Contentful):

- **Stable** contract exports are frozen until CrafterCMS 6.0 (decision D1): no breaking change in any CrafterCMS 5.x
  release. (`@craftercms/studio-ui` npm 6.x ships in CrafterCMS 5.x; `since` in the contract is the npm version.)
- **Beta** exports (the `beta` list of an entry, marked `@beta` in the source and `(beta)` in `CONTRACT.md`) may change
  within CrafterCMS 5.x, with a note in the changelog. `@craftercms/vite-plugin-studio` prints a build warning, once per export,
  when a plugin imports one; it never fails the build. Beta exports graduate to stable by CrafterCMS 6.0.
- A breaking change to anything in the contract is marked **BREAKING** in the changelog.
- An API scheduled for removal in CrafterCMS 6.0 logs one uniform console warning per page session
  (`deprecated()` in `ui/app/src/utils/deprecated.ts`). The `craftercms` global and the legacy `services`, `utils` and
  `components` paths do not warn at runtime (D17); the preset warns about legacy imports at build time.

## Before the first release

- **`versions.json`** (strategy decision 3) isn't in the repository yet. Until it is, a dry run only warns, and a real
  publish needs `--without-versions-file`.
- **`@craftercms/vite-plugin-studio`** has never been published (`npm view` answers 404, which the script reads as
  "new"). Its first version is `1.0.0-alpha.0` (craftersoftware/craftercms#9655): npm gives the first version of a new
  package the `latest` tag whatever tag it is published under (there is nothing else for `latest` to point at), so a
  first version of `1.0.0` would make an unfinished preset the `latest` everyone installs. As a prerelease it goes to
  `next` by the script's rule above; `latest` names the alpha until the first stable version moves it. Being scoped, it
  publishes with `--access public`, which the script passes. Trusted publishing can be configured on npmjs.com only for a
  package that exists, so its first publish is by hand.
- **`@craftercms/uppy`**: the source version (`ui/uppy/package.json`, 4.2.0) is behind npm, which has 4.2.1, 4.2.2 and
  4.3.0. `--all` skips it as "already on npm", and naming it explicitly is refused. `@craftercms/studio-ui`'s build pins
  uppy to the source version, so a studio-ui published today depends on `@craftercms/uppy@4.2.0`, not 4.3.0. Setting
  uppy's version is a release decision (the `versions.json` backfill); the script doesn't change versions.
- **`@craftercms/studio-ui`** is at `6.0.0-alpha.1` in source: `6.0.0-alpha.0` is on npm already and predates the plugin
  contract and `definePlugin`, which the preset needs (it reads `craftercms.modules` and imports `definePlugin`), so the
  preset is released together with studio-ui `6.0.0-alpha.1`.
- **`@craftercms/experience-builder`** is at `6.0.0-alpha.0` in source, which is on npm already, so a release of it
  starts with bumping it. Nothing here needs it: the plugin preset and studio-ui don't depend on it.

## Releasing by hand

From a clean checkout of the release commit, with the versions bumped and `versions.json` updated and committed:

```sh
cd studio-ui
node .yarn/releases/yarn-4.2.2.cjs install --immutable         # a fresh checkout has no workspace dependencies to build with
npm login                                              # once; the account must be able to publish @craftercms
node scripts/npm-release.mjs studio-ui experience-builder           # dry run: builds, checks, packs
node scripts/npm-release.mjs studio-ui experience-builder --publish # same, then publishes (npm asks for the 2FA code)
```

`yarn release:npm ...` is the same command. Other forms:

```sh
node scripts/npm-release.mjs --all                          # every package whose version is new
node scripts/npm-release.mjs uppy --tag=product-4.7         # a patch for an older line
node scripts/npm-release.mjs studio-ui --skip-build         # reuse the build from the dry run
```

After a publish the summary prints one `git tag <package>@<version> <commit>` line per package. Create the tags and
push them; they record which commit each npm version was built from.

## Running it from CI later (sketch, not active)

npm trusted publishing lets a GitHub Actions workflow publish without a stored token: on npmjs.com, each package's
settings name the repository and workflow file allowed to publish it. A package has to exist on npm before it can be
configured, so a new package (the preset) is published once by hand first. Trusted publishing needs npm 11.5.1 or
later; it adds provenance on its own, and `--provenance` makes that explicit.
Provenance needs each package's `repository.url` to be the repository the workflow runs in, which is
`craftersoftware/craftercms` (the packages no longer name the archived `craftercms/studio-ui`); the script refuses a
built manifest that names another.

Trusted publishers created after 3 September 2026 allow only `npm stage publish` by default. The script runs
`npm publish`, so the publisher configured on npmjs.com must have the "npm publish" action enabled under Allowed
actions; otherwise the workflow has to use `npm stage publish`, and a maintainer approves each staged version.

```yaml
# .github/workflows/npm-release.yml (sketch; not added to the repository)
# name: npm release
# on:
#   workflow_dispatch:
#     inputs:
#       packages: { description: 'Package ids, or --all', required: true, default: '--all' }
#       publish: { description: 'Publish (otherwise dry run)', type: boolean, default: false }
# permissions:
#   contents: read
#   id-token: write          # the OIDC token npm exchanges for a short-lived publish token
# jobs:
#   release:
#     runs-on: ubuntu-latest
#     environment: npm       # optional: require a reviewer before the job runs
#     defaults: { run: { working-directory: studio-ui } }
#     steps:
#       - uses: actions/checkout@v4
#       - uses: actions/setup-node@v4
#         with: { node-version: 24, registry-url: 'https://registry.npmjs.org' }
#       - run: npm install -g npm@^11.5.1
#       - run: node .yarn/releases/yarn-4.2.2.cjs install --immutable
#       # Inputs go through env, not ${{ }} in the command, so a crafted input can't inject shell. The shell still splits
#       # an unquoted $PACKAGES into arguments, so `studio-ui --publish` would publish on a dry run: only `--all` or
#       # package ids (no token may start with `-`) get through (#9661, review).
#       - env: { PACKAGES: '${{ inputs.packages }}', PUBLISH: "${{ inputs.publish && '--publish' || '' }}" }
#         run: |
#           [[ "$PACKAGES" =~ ^(--all|[a-z0-9][a-z0-9-]*( [a-z0-9][a-z0-9-]*)*)$ ]] || { echo "::error::packages must be --all or package ids"; exit 1; }
#           # The ids go after `--`, so the script never reads one as an option; `--all` is its own case.
#           if [ "$PACKAGES" = --all ]; then set -- --all; else set -- -- $PACKAGES; fi
#           node scripts/npm-release.mjs $PUBLISH --provenance "$@"
```
