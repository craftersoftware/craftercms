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
- **Other bare imports stay bundled** and are listed in one warning, so you can see what the plugin carries that
  Studio neither provides nor puts in its contract.
- **Named exports work on every tool.** Rolldown (Vite 8) has no `syntheticNamedExports`, and `@craftercms/studio-ui`
  cannot be loaded in Node, so the names are read from the modules that import each shared module (`import { a }`,
  `export { a } from`, `ns.a`, `ns['a']`). A namespace that is passed around, `export *` and dynamic `import()` hide
  the names: you get a warning and only the default export.
- **A build stamp is written (D2).** The plugin's `craftercms-plugin.yaml` (searched upwards from the build root; set
  `studio({ root })` for Rollup builds outside the plugin folder) and the installed `@craftercms/studio-ui` give
  `{ pluginId, pluginVersion, crafterCmsVersions, studioUi }`.
  - `definePlugin(descriptor)` from `@craftercms/studio-ui/utils/plugin` carries it as `descriptor.build`. Never write
    it yourself.
  - `<file>.stamp.json` is written beside every emitted file: the stamp and `externals`, the shared imports the file
    reads at runtime. Studio fetches it before importing the file. Without it Studio treats the plugin as built
    without the preset, and loads it anyway.
  - A missing `craftercms-plugin.yaml`, or a YAML that does not list the CrafterCMS version of the installed
    `@craftercms/studio-ui` (npm 5.0.x is CrafterCMS 4.5.x; npm 6.x is CrafterCMS 5), is a warning. It never fails the
    build.

## What fails the build

- A shared import is still in the output (for example `external: ['react']` in the Rollup or Vite config).
- A module of a shared library was bundled anyway (the plugin is not first in line to resolve imports).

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

`src/contract.mjs` exports `getContractExports(specifier)`. It returns `undefined` until Studio publishes the list
of names its contract exports; once it does, those names are added to the ones found in the importing modules.

## Tests

```
yarn workspace @craftercms/vite-plugin-studio test
```

Every fixture is built with Rollup 4, Vite 7 and Vite 8.
