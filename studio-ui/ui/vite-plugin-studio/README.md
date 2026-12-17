# @craftercms/vite-plugin-studio

Builds a CrafterCMS Studio plugin against the libraries Studio already runs. React, MUI, emotion, react-redux,
react-intl, rxjs and `@craftercms/studio-ui` are not bundled into the plugin: the output reads Studio's own copy, so
there is one React in the page and the bundle stays small. The output needs CrafterCMS 5.0 or later (Studio provides
`craftercms.modules` from 5.0).

It is a plain Rollup plugin (it only uses Rollup hooks), so it works in Vite 6, Vite 7, Vite 8 (Rolldown) and Rollup 4.
Vite 6 is accepted for projects that haven't moved yet, but it only gets security fixes now
([Vite releases](https://vite.dev/releases)); use Vite 7 or later for new plugins.

## Use it from Vite

```js
// vite.config.mjs
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import studio from '@craftercms/vite-plugin-studio';

export default defineConfig({
	plugins: [react(), studio()],
	build: {
		lib: { entry: 'src/index.tsx', formats: ['es'], fileName: 'index' }
	}
});
```

`@vitejs/plugin-react` has a release line per Vite major, and the latest one only installs on the latest Vite:

| Vite | `@vitejs/plugin-react` |
| ---- | ---------------------- |
| 6    | `^5`                   |
| 7    | `^5`                   |
| 8    | `^6`                   |

(`yarn add -D vite@^7 @vitejs/plugin-react@^5`. A plain `yarn add @vitejs/plugin-react` on Vite 6 or 7 installs 6.x,
which asks for Vite 8.)

The plugin sets `enforce: 'pre'`. Keep it: without it Vite's own resolver runs first and silently bundles React and
MUI. The build fails if that happens (see "What fails the build").

## Use it from Rollup

```js
// rollup.config.mjs
import { nodeResolve } from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import studio from '@craftercms/vite-plugin-studio';

export default {
	input: 'src/index.tsx',
	output: { dir: 'dist', format: 'es', entryFileNames: '[name].js' },
	plugins: [studio(), typescript(), nodeResolve()]
};
```

List `studio()` before `nodeResolve()` and any other plugin that resolves bare imports; Rollup runs resolvers in
list order and the first one to answer wins. (`@rollup/plugin-node-resolve` 16 asks to run last on its own, but
other resolvers do not.) Plugins that compile TypeScript or JSX can be anywhere: `studio()` reads each module after
all other transforms.

Rollup builds also need `process.env.NODE_ENV` replaced, which only the Vite side of the preset does for you:
dependencies such as `immer` read it, and `process` doesn't exist where Studio runs the plugin. With
`@rollup/plugin-replace`:

```js
replace({ preventAssignment: true, values: { 'process.env.NODE_ENV': JSON.stringify('production') } });
```

The package is an ES module. A CommonJS config (`rollup.config.cjs`, as in the examples repository) takes its default
export, which Node 22.12 and later (the package's minimum, the first 22.x that loads ES modules with `require`) can
`require`:

```js
// rollup.config.cjs
const studio = require('@craftercms/vite-plugin-studio').default;
```

## One build per entry

With several entries in one build, Rollup writes the code they share (a helper, the preset's runtime) once to a shared
chunk, and each entry imports it by relative path (`../../_studio-runtime-<hash>.mjs`). A lazy `import()` becomes a
chunk of its own, imported the same way. Those relative imports resolve only when Studio serves the files from the
plugin's folder, and the chunks are written at the build root, outside the entry's `{type}/{name}` folder. Studio serves
a file there ([craftersoftware/craftercms#9656](https://github.com/craftersoftware/craftercms/issues/9656)) only for a
plugin with an id and the default plugin folder pattern, and it isn't confirmed that the installer copies files outside
the entry's folder. So the preset fails a build whose entries import other files of the build ("Build each entry
separately"), naming the entries and files. The check can be lifted once the installer's behaviour is confirmed.

A plugin with several entry files (a widget library, a form control, a data source) is built once per entry, and each
output file is self-contained:

```js
// vite.config.mjs: `STUDIO_ENTRY=control/apod vite build`, one run per entry (see "build" below)
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import studio from '@craftercms/vite-plugin-studio';

const entries = {
	library: 'src/index.tsx',
	'control/apod': 'src/controls/apodControlPlugin.ts',
	'datasource/apod-image': 'src/dataSources/apodImagePlugin.ts'
};
const name = process.env.STUDIO_ENTRY ?? 'library';

export default defineConfig({
	plugins: [react(), studio()],
	build: {
		// Each entry goes to its own folder: the one Studio installs it from, `<type>/<name>/index.js`.
		outDir: `authoring/static-assets/plugins/org/example/${name}`,
		emptyOutDir: false,
		lib: { entry: entries[name], formats: ['es'], fileName: () => 'index.js' }
	}
});
```

```json
{
	"scripts": {
		"build": "STUDIO_ENTRY=library vite build && STUDIO_ENTRY=control/apod vite build && STUDIO_ENTRY=datasource/apod-image vite build"
	}
}
```

In Rollup, a configuration array is one build per element, so each entry is its own config:

```js
// rollup.config.mjs
import { nodeResolve } from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import studio from '@craftercms/vite-plugin-studio';

const entry = (input, file) => ({
	input,
	output: { file, format: 'es' },
	plugins: [studio(), typescript(), nodeResolve()]
});

export default [
	entry('src/index.tsx', 'dist/library/index.js'),
	entry('src/controls/apodControlPlugin.ts', 'dist/control/apod/index.js'),
	entry('src/dataSources/apodImagePlugin.ts', 'dist/datasource/apod-image/index.js')
];
```

Install each `index.js` together with its `index.js.stamp.json` (see "What it does"): copy both files, or Studio shows
the plugin as Unknown in Plugin Management and loads it with the legacy global.

For an entry that uses `import()`, keep the code in the file with `inlineDynamicImports: true` (in Vite under
`build.rollupOptions.output`; in Rollup under `output`).

## What it does

- **Shared libraries are not bundled.** `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `react-intl`,
  `react-redux`, `rxjs` (and `rxjs/operators`, `rxjs/ajax` and the other subpaths), `@mui/material` (and its subpaths),
  `@mui/system`, `@mui/utils`, `@emotion/react|styled|css|cache` and every `@craftercms/studio-ui` path are replaced by a
  small module that reads `globalThis.craftercms.modules` when the plugin file evaluates. They are the libraries that
  hold React contexts and singletons (`IntlProvider`, the redux store, `Observable`) Studio provides to its plugins: a
  bundled copy would read an empty context. The list is `sharedLibraries` in `src/shared.mjs`; Studio's own
  tests check it against what Studio provides.
- **`@reduxjs/toolkit` stays bundled**, because Studio only provides `createAction` of it.
- **`@mui/icons-material` stays bundled.** Studio holds no icons synchronously.
- **Other dependencies stay bundled**, silently. A `@craftercms/studio-ui` import that is outside the contract Studio
  provides to plugins also stays bundled, and is reported in a warning, except the ones Studio still serves from its
  legacy namespaces (see "Imports outside the contract"). The contract is the `contract.json` of the
  installed `@craftercms/studio-ui` (craftersoftware/craftercms#9655); a studio-ui without one leaves every studio-ui
  import read from Studio, with no warning. See "Contract map".
- **`process.env.NODE_ENV` is defined** (Vite builds; craftersoftware/craftercms#9655). Vite's library mode leaves
  `process.env.NODE_ENV` in the bundled code for the library's consumer to decide, but Studio loads the plugin file in
  the browser as is, where `process` doesn't exist: a dependency that checks it (`immer`, through
  `@reduxjs/toolkit`, for one) would stop the plugin at load with `ReferenceError: process is not defined`. The preset
  defines it the way Vite does in an app build (`"production"` for a build, unless the build's environment sets
  `NODE_ENV`). A `define` of your own for `process.env.NODE_ENV` (or `process.env`) wins. Rollup has no such hook:
  add a replace plugin there ("Use it from Rollup").
- **Named exports work on every tool.** Rolldown (Vite 8) has no `syntheticNamedExports`, and `@craftercms/studio-ui`
  cannot be loaded in Node, so the names are read from the modules that import each shared module (`import { a }`,
  `export { a } from`, `ns.a`, `ns['a']`). A namespace that is passed around, `export *`, dynamic `import()` and
  CommonJS `require()` (a dependency such as `@mui/icons-material` requiring `react/jsx-runtime`) hide the names: the
  module then exports every name of the installed copy of the library (resolved from the build directory). If that copy
  can't be read (the package isn't installed there, or `require()` can't load it) the build fails, naming the module and
  the importer. `@craftercms/studio-ui` is never loaded in Node: a module listed in the contract gets its named exports
  from `contract.json` in any case, and any other shared studio-ui path (a legacy one, or every path when the installed
  package has no `contract.json`) gets a warning and only the default export, which is enough for
  `React.lazy(() => import('@craftercms/studio-ui/...'))`.
- **A build stamp is written** (craftersoftware/craftercms#9655). The plugin's `craftercms-plugin.yaml` (searched upwards from the build root; set
  `studio({ root })` for Rollup builds outside the plugin folder) and the installed `@craftercms/studio-ui` give
  `{ pluginId, pluginVersion, crafterCmsVersions, studioUi, productVersions }`.
  - `productVersions` are the CrafterCMS release lines (`major.minor`) the installed studio-ui belongs to. The
    package declares them in its package.json, as `"craftercms": { "productVersions": ["5.0"] }`. For older packages
    without the field the npm version is mapped: npm 5.0.x is CrafterCMS 4.5, npm 6.x is CrafterCMS 5.x (the npm
    package was numbered ahead of the product).
  - The build info is attached as `build` to the descriptor Studio loads from the entry file (see "The plugin
    descriptor export" below), whether or not you call
    `definePlugin` (from `@craftercms/studio-ui/utils/definePlugin`, a typing helper that does nothing at runtime).
    The properties are set on your own object, so it stays the same object, with its getters, and later changes to it
    are what Studio sees. An object that can't take them (frozen, sealed, or a read-only `id` when the id has to be
    filled in) is copied and the copy is exported. An export that isn't a plain object (a function, a class), or an entry with neither form (a library), is
    left as it is. Don't write `build` yourself. Only script entries are wrapped: an `index.html` entry of a Vite app
    build is left to Vite.
  - `version` in `craftercms-plugin.yaml` becomes `pluginVersion` (`major.minor.patch`). It must be `{ major, minor, patch }`
    with whole numbers (`minor` and `patch` may be left out and count as 0); anything else is a build warning and
    leaves `pluginVersion` out of the stamp.
  - `crafterCmsVersions` in `craftercms-plugin.yaml` is the single source for what the plugin supports. It lists
    releases, as everywhere in CrafterCMS (`4.0.0`, `4.0.1`, ...), but compatibility is decided by release line
    (`major.minor`): a plugin that lists `5.0.0` supports every `5.0.x`, so patch releases never cause a mismatch, and
    you don't have to list each patch release. Studio applies the same rule at runtime. The build warns when none of
    the listed versions is on a release line of the installed studio-ui; `productVersions` is never compared with the
    running Studio.
  - `<entry>.stamp.json` is written beside each entry file (not beside the chunks an entry loads): the stamp and
    `externals`, the shared imports the entry and the chunks it imports statically read at runtime. Its one runtime job is to tell Studio, before it imports the file, that the plugin is not an old
    one that needs the legacy `craftercms.libs` global. Studio fetches it in parallel with the bundle (once per entry
    file and session, and not at all once the legacy global is loaded). A missing manifest means unknown: the plugin
    loads as old plugins do today. Plugin Management also reads it for plugins whose code has not loaded.
  - A missing `craftercms-plugin.yaml`, a YAML that does not list a release of the studio-ui line, a YAML that lists
    releases before 5.0 (the output reads `craftercms.modules`, which Studio provides from 5.0, so on those it fails to
    load), or a missing `@craftercms/studio-ui` is a warning. It never fails the build.
- **Descriptor ids are kept, and widget ids are checked** (craftersoftware/craftercms#9655). One package may ship
  several plugins: each bundle keeps the descriptor `id` you wrote, and `build.pluginId` (the `id` of
  `craftercms-plugin.yaml`) links it to the package it is installed with. A descriptor without an `id` gets the YAML
  id. Widget ids should start with their descriptor's id or the plugin id, followed by a dot
  (`org.example.plugin.Panel`), so a widget's plugin shows in `ui.xml` and two plugins can't collide. The build reads
  the keys of `widgets` and reports the ones that start with neither, in one list (the descriptor's `id` is read when
  it is a string literal, or a top-level `const` holding one; written any other way, such as a call, or when a spread or a computed key may supply it, it may be the very
  prefix the widgets carry, so the widgets that don't start with the plugin id give a "cannot check" warning instead
  of the list, also with `'error'`); it never renames them, because `ui.xml` (part of the site, not the
  plugin) references widgets by id and the build can't change it, so a renamed widget would no longer match its
  configuration. See the `widgetIdPrefix` option. A descriptor or `widgets` the build can't read statically
  (computed keys, spreads, values built at runtime, or a descriptor returned by a call other than `definePlugin`,
  `Object.freeze`, `Object.seal` or `Object.preventExtensions`, or a variable the file assigns to or changes after
  declaring it) gives a "cannot check" warning instead, also with `'error'`. The checked descriptor is the one Studio
  loads: the default export when `plugin` is `null` or `undefined`. A `plugin` an entry re-exports with `export * from`
  is found too, as in ES: the entry's own export wins over the star's, and a name two stars both supply can't be told unless both lead to the same binding (a barrel that imports it and exports the import leads to the same binding as the module that declares it), and a star that leads back to the entry is skipped.
  Without a YAML nothing is checked.

## The plugin descriptor export

Export the descriptor from the entry file as the default export, the form the examples use:

```js
import { definePlugin } from '@craftercms/studio-ui/utils/definePlugin';
export default definePlugin({ id: 'org.example.plugin', widgets: { 'org.example.plugin.Panel': Panel } });
```

A named `plugin` export works too, for codebases that ban default exports (`import/no-default-export`) or prefer
named exports:

```js
export const plugin = definePlugin({ id: 'org.example.plugin', widgets: { 'org.example.plugin.Panel': Panel } });
```

Studio loads `plugin` when it has a value and the default export otherwise. It has done so since Studio 3.2. The
preset applies the same rule, so the build info (and the id, when it is missing) go on the descriptor Studio loads. Exporting one object
under both names is fine. Two different objects under the two names is a mistake: Studio loads `plugin` and ignores
the default export. The build warns about it when it can tell from the code, and Studio warns once per plugin file at
runtime.

## Options

- `root`: where the search for `craftercms-plugin.yaml` starts. Defaults to the Vite root, or the current directory.
  The installed `@craftercms/studio-ui` is looked up from `root` too, and, when it isn't found there, from the directory
  the build runs in.
- `widgetIdPrefix: 'warn' | 'error'` (default `'warn'`): what to do with widget ids that start with neither
  `<descriptor id>.` nor `<pluginId>.`. `'warn'` gives one build warning listing them; `'error'` fails the build with the same list, so a team
  can enforce the convention in CI.
- `contractExports`: replaces the contract map (see "Contract map"); the tests use it.

## What fails the build

- A shared import is still in the output (for example `external: ['react']` in the Rollup or Vite config). Remove it
  from `external`: the preset reads it from Studio itself.
- A module of a shared library was bundled anyway (the plugin is not first in line to resolve imports).
- An import of a shared-library subpath that Studio does not provide (for example `@mui/utils/omitEventHandlers`
  or `@mui/material/zero-styled`, which MUI's root export can't stand in for). The installed studio-ui's
  `contract.json` lists them as `notProvided`.
- An entry file imports another file of the build (a build with several entries, or `import()` split into a chunk).
  See "One build per entry".
- With `widgetIdPrefix: 'error'`, a widget id starts with neither `<descriptor id>.` nor `<pluginId>.`.

## Runtime contract

The output is an ES module that reads each shared import from the registry when the file evaluates, before anything else
in the plugin. The code that does it (`src/registry.mjs`) is in the file once, however many shared imports it has:

```js
const registry = globalThis.craftercms && globalThis.craftercms.modules;
if (!registry) throw new Error('... needs a Studio that provides craftercms.modules (CrafterCMS 5+).');
const module = registry.get(specifier); // 'react', '@mui/material/Button', '@craftercms/studio-ui/hooks/useActiveSiteId', ...
if (!module) throw new Error('This Studio does not provide "<specifier>" to plugins (craftercms.modules).');
```

A Studio has to provide `craftercms.modules` (a `Map`-like with `get(specifier)` returning the module namespace)
before it imports any plugin, for every specifier above (Studio's is `ui/app/src/env/modules.ts`, which a deep MUI import
such as `@mui/material/Button` is answered from the `@mui/material` barrel). Each specifier is looked up once per plugin file. A banner
comment in the bundle is not part of the contract.

## Contract map

At the start of each build the preset reads `contract.json` from the installed `@craftercms/studio-ui` (the one the
build stamp describes; `src/contract.mjs`). Studio generates that file from its contract file
(`ui/app/src/env/pluginContract.mjs`), the same list `craftercms.modules` serves, so the preset needs no list of its
own. The file is watched in Rollup's watch mode; Vite's build watch ignores `node_modules`, so under Vite a change to the
contract takes effect on the next rebuild or a restart. For a `@craftercms/studio-ui` specifier the map gives:

- the names it exports, when it is in the contract. They are added to the names found in the importing modules.
- `null`, when it is outside the contract: it stays bundled and is reported, unless it is in the `legacy` section (see
  "Imports outside the contract").
- `undefined`, when the installed studio-ui has no `contract.json` (published before the contract): nothing is
  reported and every studio-ui import is read from Studio. An unreadable `contract.json` is a warning and counts as
  none.

The file also lists two kinds of shared-library subpath that `craftercms.modules` does not serve:

- `notProvided`: MUI files whose exports its root barrel lacks, such as `@mui/material/zero-styled`. Importing one
  fails the build: it can't be read from Studio, and bundling it would put a second copy of the library's internals in
  the plugin.
- `bundled`: subpaths that are pure data, so a second copy is harmless. Today that is `@mui/material/locale`: its
  translations and `buildFormatNumber` have no React context and no state. The preset bundles them like any other
  dependency, and tree-shaking keeps what you import (`import { esES } from '@mui/material/locale'` adds about 2 kB).
  The build check for a bundled shared library lets these files through and nothing else of `@mui/material`.

Studio owns both lists, and there is no option to add to them: whether a subpath is safe to bundle depends on the
library version Studio ships, and an author option would switch off the check that catches a stateful module bundled
next to Studio's copy.

### Stability and beta exports

Stable contract exports are frozen until CrafterCMS 6.0 (D1). `@craftercms/studio-ui` npm 6.x ships in CrafterCMS 5.x, and
the `since` of the contract is the npm version. An entry of the contract may list `beta` exports (decided 15 Dec 2026,
#9655): they are provided by Studio but may change within CrafterCMS 5.x, with a note in the changelog, and graduate to
stable by CrafterCMS 6.0. `contract.json` carries the list (`beta`, per module). When a plugin imports one, the build
prints a warning, once per export per build:

```
"openContentForm" from "@craftercms/studio-ui/utils/dialogs" is beta: it is provided by Studio but may change within CrafterCMS 5.x. Check the changelog when you update Studio.
```

The warning covers the names the build can see: named imports (`import { openContentForm } from ...`, `export { x } from`)
and members read from a namespace import (`dialogs.openContentForm`). A namespace passed around as a value, a dynamic
`import()` and `export *` hide the names, and a default import is not a named one, so none of them is checked. The build
never fails because of it. The package's
`CONTRACT.md` lists every entry with its `since` version (npm) and marks the beta exports. The full policy is in
`studio-ui/docs/npm-release.md` ("Stability"). `contractBeta` replaces the lists (the tests use it).

The `contractExports` option replaces the map's exported names (not `notProvided` or `bundled`), and `contractLegacy`
the answers of the `legacy` section; the tests use them.

### Imports outside the contract

A `@craftercms/studio-ui` path that is not in the contract and not in the `legacy` section is **bundled into the plugin,
with a warning**. That is safe for pure helpers, but not for anything that holds state: a bundled copy of a service
calls its own `utils/ajax`, and Studio sets the auth headers (`setJwt`, `setRequestForgeryToken` in `utils/auth.ts`)
only on its own instance, so every request answers 401.

So Studio's registry also answers the paths of its legacy `craftercms.services`, `utils` and `components` namespaces
(`env/studioUI.ts`; decided 14 Dec 2026: the "legacy bucket" is available before GA, with no separate legacy chunk).
`contract.json` lists them in `legacy`, by specifier, with the kind of module:

```json
"legacy": {
  "@craftercms/studio-ui/services/contentApi": "module",
  "@craftercms/studio-ui/utils/ajax": "module",
  "@craftercms/studio-ui/components/ConfirmDialog": "component"
}
```

- `module` (services and utils): left external and read from Studio, with the full module. The build warns once per path
  that it is a legacy path, provided by Studio but not promised: it is not part of the stable plugin contract and may
  change in any release. `services/content` and `services/contentUpload` are answered with the `services/contentApi`
  module, which re-exports both.
- `component`: Studio gives a lazy wrapper, as `{ default, [Name] }` where `Name` is the file's name
  (`components/Foo/Bar` has `Bar`). It is left external only when the plugin imports just the default and/or the
  same-named export. With any other name, or a namespace, dynamic import or `export *` (the names can't be told), the
  whole module is bundled, with a warning that says why: the registry has nothing else to give. The wrapper is
  `React.lazy`, as on the `craftercms.components` global, so render it inside a `<Suspense>` boundary like any
  lazy component; the component's code loads on its first render.

A path in neither list keeps the behaviour above. Prefer the contract's modules: legacy paths can change in any release.

## Adding to the contract

The contract is one file, `ui/app/src/env/pluginContract.mjs`. To add a module:

1. Add `{ path, since, exports }` to `contract` (`exports` lists every name, `default` included). A name that is not stable yet also goes in the optional `beta` list.
2. Run `yarn contract:generate` in `ui/app` (the `contract` command of `studio-ui/scripts/generateCode.js`, with the
   other code generators). It rewrites `src/env/contractModules.generated.ts`: the static imports and the table
   `craftercms.modules` serves, and the legacy paths' file-name exceptions and re-exported files, from `studioUI.ts`.
3. Commit both. `env/pluginContract.test.ts` regenerates the file in memory and fails, with that command, when the
   committed one is stale; the npm `exports` map and `contract.json` come from the contract at packaging time.

`lazy: true` on an entry makes it a component-only module: no static import is generated, and each export is a
`React.lazy` wrapper that loads the module on first render, so its code stays out of Studio's startup bundle. Only
components can be lazy (a hook or function is called while the plugin renders): the contract test checks that every
listed export of the real module is a component. `contract.json` marks it `"lazy": true`; the preset needs nothing more.

## Dialogs and the message bus

Two contract modules let a plugin work with Studio without Redux (#9655, spec W5).

`@craftercms/studio-ui/utils/dialogs` opens Studio's dialogs and returns a Promise:

| Helper                                                      | Resolves with                                                               |
| ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| `openContentForm({ path, readonly?, selectedFields? })`     | `{ saved: true, path }` when the form closes after a save, else `undefined` |
| `openConfirmDialog({ title, body })`                        | `true` on OK, `false` otherwise                                             |
| `openErrorDialog(error)`                                    | `undefined`, when the dialog closes                                         |
| `openCodeEditor({ path, mode?, readonly? })`                | `undefined`, when the editor closes                                         |
| `openWidgetDialog({ title, widget })`                       | `undefined`, when the dialog closes                                         |
| `openPublishDialog({ items })`                              | the publish response, or `undefined` on cancel                              |
| `openHistoryDialog({ item })`                               | `undefined`, when the dialog closes                                         |
| `openDependenciesDialog({ item })`                          | `undefined`, when the dialog closes                                         |
| `openPreviewDialog({ type, title, url })`                   | `undefined`, when the dialog closes                                         |
| `openPathSelector({ rootPath })`                            | the selected path, or `undefined` on cancel                                 |
| `openBrowseFilesDialog({ path, multiSelect?, mimeTypes? })` | the picked file (an array with `multiSelect`), or `undefined` on cancel     |

`openBrowseFilesDialog` also takes `contentTypes`, `preselectedPaths` and `allowUpload` (default `false`). Pick
files with it rather than importing `components/BrowseFilesDialog`: that path isn't in the contract, so the preset
bundles a copy of the dialog, and the copy's requests go out without Studio's session and get 401.

Each Promise settles exactly once. It resolves when the dialog leaves: with its result, or `undefined` (`false` for a
confirm) on cancel, close, or anything else that removes it, such as a navigation. It never rejects for a cancel; it
rejects only when the request genuinely fails, as `openContentForm` does (below). Studio keeps one content form or code
editor per path: when one is already open for the path, it comes back up and the call resolves `undefined` at once.

Outcomes the user chooses resolve; real failures reject. `openContentForm` is the first helper that follows this
convention (#9655, decision D-61). Before any form opens, it rejects with a `ContentFormError` (exported by the same module) whose
`code` is one of the following:

- `invalid-options`: includes any option other than `path`, `readonly` and `selectedFields`, such as `site`.
- `not-found`: there is no item at `path`.
- `no-permission`: the user can't read the item, or can't edit it when `readonly` isn't set.
- `locked`: another user holds the lock (`lockOwner`). `readonly` takes no lock.
- `request-failed`: loading the item failed (`cause`).

The form opens only once Studio has loaded and checked the item, and nothing is shown while that runs. If the request
stalls, the promise doesn't settle and no form opens, so on a slow connection a button that calls `openContentForm`
looks dead: show your own progress while you wait for the promise.

The form always opens on the active site, which is the only site Studio's forms engine loads. That is why there is no `site` option.
If the active site is not the one that was checked when the check started, because the user switched sites meanwhile,
the call resolves `undefined` without opening the form, as for any other navigation, even when the check found a problem
on the site that was left. Switching away and back does not count.

With this, a plugin can tell a cancelled form (`undefined`) from one that could never open. The other helpers will
follow the same convention in a later 5.x minor.

```js
import { openConfirmDialog } from '@craftercms/studio-ui/utils/dialogs';

if (await openConfirmDialog({ title: 'Delete the report?' })) {
	// ...
}
```

`@craftercms/studio-ui/utils/subjects` has the message bus getters (`getHostToHostBus`, `getHostToGuestBus`,
`getGuestToHostBus`, `getGuestToGuestBus`). The getters are contract; the types of the actions Studio itself sends on
the buses are not, and may change. Prefix your own message types with your plugin's name, e.g.
`my-plugin/REQUEST_DATA`, so they can't collide with Studio's or another plugin's (nothing checks this). Replacing a
bus's `next` is not supported, though it works in 5.x.

Messages posted to Studio's window (`window.parent.postMessage` from the previewed page) reach `getGuestToHostBus()`
only when they come from the preview's origin, the one Studio loads the preview iframe from. Messages marked as Studio's
(`meta.craftercms`) from any other origin are ignored.

## Tests

```
yarn workspace @craftercms/vite-plugin-studio test
```

Every fixture is built with Rollup 4, Vite 6, Vite 7 and Vite 8.
