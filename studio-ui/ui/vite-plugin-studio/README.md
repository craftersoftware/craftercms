# @craftercms/vite-plugin-studio

Builds a CrafterCMS Studio plugin against the libraries Studio already runs. React, MUI, emotion and
`@craftercms/studio-ui` are not bundled into the plugin: the output reads Studio's own copy, so there is one React
in the page and the bundle stays small.

It is a plain Rollup plugin (it only uses Rollup hooks), so it works in Vite 7, Vite 8 (Rolldown) and Rollup 4.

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

## What it does

- **Shared libraries are not bundled.** `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`,
  `@mui/material` (and its subpaths), `@mui/system`, `@mui/utils`, `@emotion/react|styled|css|cache` and every
  `@craftercms/studio-ui` path are replaced by a small module that reads `globalThis.craftercms.modules` when the
  plugin file evaluates.
- **`@mui/icons-material` stays bundled.** Studio holds no icons synchronously.
- **Other dependencies stay bundled**, silently. A `@craftercms/studio-ui` import that is outside the contract Studio
  provides to plugins also stays bundled, and is reported in a warning. There is no contract map yet (it comes with the contract in craftersoftware/craftercms#9655), so today
  nothing is outside it: every studio-ui import is read from Studio, and the preset is silent about it. See "Contract
  map seam".
- **Named exports work on every tool.** Rolldown (Vite 8) has no `syntheticNamedExports`, and `@craftercms/studio-ui`
  cannot be loaded in Node, so the names are read from the modules that import each shared module (`import { a }`,
  `export { a } from`, `ns.a`, `ns['a']`). A namespace that is passed around, `export *` and dynamic `import()` hide
  the names: you get a warning and only the default export.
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
    are what Studio sees. An object that can't take them (frozen, sealed, a read-only `id`) is copied and the copy is
    exported. An export that isn't a plain object (a function, a class), or an entry with neither form (a library), is
    left as it is. Don't write `build` yourself. Only script entries are wrapped: an `index.html` entry of a Vite app
    build is left to Vite.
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
  - A missing `craftercms-plugin.yaml`, a YAML that does not list a release of the studio-ui line, or a missing
    `@craftercms/studio-ui` is a warning. It never fails the build.
- **The descriptor id is the plugin id, and widget ids are checked** (craftersoftware/craftercms#9655). The descriptor
  `id` becomes the `id` of `craftercms-plugin.yaml`. Widget ids should start with `<pluginId>.`
  (`org.example.plugin.Panel`), so a widget's plugin shows in `ui.xml` and two plugins can't collide. The build reads
  the keys of `widgets` and reports the ones that don't, in one list; it never renames them, because `ui.xml` (part of
  the site, not the plugin) references widgets by id and the build can't change it, so a renamed widget would no longer
  match its configuration. See the `widgetIdPrefix` option. A descriptor or `widgets` the build can't read statically
  (computed keys, spreads, values built at runtime) gives a "cannot check" warning instead, also with `'error'`.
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
preset applies the same rule, so the build info and the id go on the descriptor Studio loads. Exporting one object
under both names is fine. Two different objects under the two names is a mistake: Studio loads `plugin` and ignores
the default export. The build warns about it when it can tell from the code, and Studio warns once per plugin file at
runtime.

## Options

- `root`: where the search for `craftercms-plugin.yaml` starts. Defaults to the Vite root, or the current directory.
- `widgetIdPrefix: 'warn' | 'error'` (default `'warn'`): what to do with widget ids that don't start with
  `<pluginId>.`. `'warn'` gives one build warning listing them; `'error'` fails the build with the same list, so a team
  can enforce the convention in CI.
- `contractExports`: replaces the contract map (see "Contract map seam"); the tests use it.

## What fails the build

- A shared import is still in the output (for example `external: ['react']` in the Rollup or Vite config).
- A module of a shared library was bundled anyway (the plugin is not first in line to resolve imports).
- With `widgetIdPrefix: 'error'`, a widget id doesn't start with `<pluginId>.`.

## Runtime contract

The output is an ES module that runs this at the top of the file, once per shared import, before anything else in the
plugin:

```js
const registry = globalThis.craftercms && globalThis.craftercms.modules;
if (!registry) throw new Error('... needs a Studio that provides craftercms.modules (CrafterCMS 5+).');
const module = registry.get(specifier); // 'react', '@mui/material/Button', '@craftercms/studio-ui/services/content', ...
```

A Studio has to provide `craftercms.modules` (a `Map`-like with `get(specifier)` returning the module namespace)
before it imports any plugin, for every specifier above. A banner comment in the bundle is not part of the
contract.

## Contract map seam

`src/contract.mjs` exports `getContractExports(specifier)` (the `contractExports` option replaces it, which the tests
use). For a `@craftercms/studio-ui` specifier it returns:

- the names it exports, when it is in the contract or legacy. They are added to the names found in the importing
  modules.
- `null`, when it is outside the contract: it stays bundled and is reported.
- `undefined`, when there is no map. This is what it returns today: nothing is reported, every studio-ui import is read
  from Studio.

## Tests

```
yarn workspace @craftercms/vite-plugin-studio test
```

Every fixture is built with Rollup 4, Vite 7 and Vite 8.
