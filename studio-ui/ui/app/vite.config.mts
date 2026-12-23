import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { formatjsPluginOptions } from './formatjs.config.mjs';
// import reactSwc from '@vitejs/plugin-react-swc';
import react from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

const proxyConfig = {
  target: 'http://localhost:8080/',
  changeOrigin: true,
  secure: true
};

// What `studio-main` resolves to. `src/main.tsx` imports it statically so the built index.html can modulepreload
// main.prod's startup files. The dynamic `import()` it replaces only discovered them after main.js had been fetched and
// run, one round trip later (craftersoftware/craftercms#9658). VITE_MAIN replaces main.prod in the dev server only. It
// may be a full URL, which Vite leaves as an external import, a path Vite resolves (`/src/…`, `./…` relative to src/,
// an absolute file path, `/@fs/…`), or a root-relative browser path (see studioMainBrowserPath). Production builds
// always use main.prod.
function studioMain(mode: string) {
  return devMain(mode) ?? fileURLToPath(new URL('./src/main.prod.tsx', import.meta.url));
}

function devMain(mode: string): string | undefined {
  const { VITE_MAIN } = loadEnv(mode, appRoot, 'VITE_');
  return mode === 'development' && VITE_MAIN ? VITE_MAIN : undefined;
}

// VITE_MAIN as a root-relative browser path that is no file, e.g. `/studio/1/plugin/…/main.js`, which the dev server
// proxies to Studio. The `import(/* @vite-ignore */ VITE_MAIN)` that the static import replaced let the browser fetch
// it as is, but Vite can't resolve it as the alias target (the dev server only keeps protocol URLs external). This
// plugin takes `studio-main` before Vite's resolver and serves a module that imports the path at runtime the same way
// (craftersoftware/craftercms#9658). It matches both the `studio-main` specifier main.tsx imports and the aliased
// path: in Vite 8.3 the alias rewrites the specifier before this plugin sees it (vite:pre-alias runs first), but that
// is hook order, not API, so accepting both keeps it working if the order changes. A browser path is told apart from
// `/src/…` and absolute file paths by whether the file exists, so every other form stays on the alias; a mistyped
// file path then fails in the browser rather than in Vite.
function studioMainBrowserPath(mode: string): Plugin | false {
  const path = devMain(mode);
  const isBrowserPath =
    path?.startsWith('/') &&
    !path.startsWith('//') &&
    !path.startsWith('/@fs/') &&
    !existsSync(path) &&
    !existsSync(join(appRoot, path));
  if (!isBrowserPath) return false;
  const id = '\0studio-main';
  return {
    name: 'studio:main-browser-path',
    enforce: 'pre',
    resolveId: (source) => (source === 'studio-main' || source === path ? id : null),
    // A non-literal specifier, so Vite leaves the import to the browser. Top-level await keeps main.tsx from going on
    // before VITE_MAIN has run, as the static import of main.prod does.
    load: (source) =>
      source === id ? `const url = ${JSON.stringify(path)};\nawait import(/* @vite-ignore */ url);\n` : null
  };
}

// Files that index.html loads at startup: its entry chunk plus the static imports it modulepreloads. Collected before
// Vite rewrites dynamic imports, so `modulePreload.resolveDependencies` below can tell startup chunks from the rest.
const startupChunks = new Set<string>();
const collectStartupChunks: Plugin = {
  name: 'studio:collect-startup-chunks',
  generateBundle: {
    order: 'pre',
    handler(_options, bundle) {
      startupChunks.clear();
      const visit = (fileName: string) => {
        const chunk = bundle[fileName];
        if (startupChunks.has(fileName) || chunk?.type !== 'chunk') return;
        startupChunks.add(fileName);
        chunk.imports.forEach(visit);
      };
      Object.values(bundle).forEach((chunk) => {
        if (chunk.type === 'chunk' && chunk.isEntry && chunk.facadeModuleId?.endsWith('/index.html')) visit(chunk.fileName);
      });
    }
  }
};

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: { 'studio-main': studioMain(mode) }
  },
  // studio-ui/scripts/checkStartupGraph.mjs maps the built pages' chunk URLs back to files under the production base
  // (its `base`), and stops with an error when they don't match.
  base: mode === 'development' ? '/studio' : '/studio/static-assets/app',
  plugins: [
    // TODO: SWC is faster, but can't use the formatjs transformer with it.
    // mode === 'development' ? react({ ... }) : reactSwc()
    react(),
    studioMainBrowserPath(mode),
    collectStartupChunks,
    babel({
      plugins: [['formatjs', formatjsPluginOptions]]
   })
  ],
  server: {
    port: 3000,
    proxy: {
      '/studio/api': proxyConfig,
      '/static-assets': proxyConfig,
      '/studio/static-assets': proxyConfig,
      '/studio/refresh.json': proxyConfig,
      '/studio/1/plugin/': proxyConfig,
      '/studio/events': { target: 'ws://localhost:8080', changeOrigin: true, secure: true }
    }
  },
  optimizeDeps: {
		include: ['@mui/material']
  },
  build: {
    minify: true,
    outDir: '../../static-assets/app',
    emptyOutDir: true,
    sourcemap: 'hidden',
    modulePreload: {
      // The lazy icon table (src/env/iconLoaders.ts) has ~4,300 dynamic imports. Vite wraps each one in its preload
      // helper with the icon chunk's dependency list (rolldown-runtime, react, mui...), which cost ~130 KB gzip in the
      // table chunk. Those dependencies are already loaded at startup, so preloading them again does nothing. Only the
      // ones in index.html's startup set are dropped. Any other dependency is kept, and the browser still fetches
      // whatever an icon statically imports; this only trims the preload hints (craftersoftware/craftercms#9658).
      // When nothing else is left the list is empty: preloading the icon chunk itself is redundant, since the
      // dynamic import fetches it right away.
      resolveDependencies(filename, deps, { hostId, hostType }) {
        if (hostType !== 'js' || !/(^|\/)iconLoaders-[^/]+\.js$/.test(hostId)) return deps;
        const remaining = deps.filter((dep) => !startupChunks.has(dep));
        return remaining.length === 1 && remaining[0] === filename ? [] : remaining;
      }
    },
    rolldownOptions: {
      output: {
        // Without manual groups, Rolldown emits one tiny chunk per MUI component, per rxjs operator, etc. Studio is often
        // served over plain HTTP/1.1, where browsers fetch ~6 files at a time per origin, so the hundreds of files on the
        // startup path cost many round trips. These groups collapse vendor code that is always needed at startup
        // (`craftercms.libs` pulls in all of React, MUI and rxjs) into a few files.
        // Do not add a catch-all group for app code (`src/**`) or for `node_modules` in general: it drags lazily loaded
        // code (monaco, graphiql, data grid...) onto the startup path and can create cyclic chunks that break startup.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 40 },
            {
              name: 'mui',
              // Intentionally excludes @mui/icons-material (thousands of modules, ~6 MB) and the @mui/x-* packages,
              // which are lazily loaded.
              test: /node_modules[\\/](@mui[\\/](material|system|utils|styled-engine|private-theming)|@emotion|@popperjs|react-transition-group)[\\/]/,
              priority: 30
            },
            { name: 'rxjs', test: /node_modules[\\/](rxjs|redux-observable)[\\/]/, priority: 20 },
            // Only icons referenced by more than one chunk (i.e. icons statically imported by app code). Icons
            // only referenced by the lazy icon registry stay in their own on-demand chunks.
            {
              name: 'icons',
              test: /node_modules[\\/]@mui[\\/]icons-material[\\/]/,
              minShareCount: 2,
              priority: 10
            }
          ]
        }
      },
      input: {
        main: 'index.html',
        login: 'pages/login.html',
        preview: 'pages/preview.html',
        'project-tools': 'pages/project-tools.html',
        search: 'pages/search.html',
        runtime: 'pages/runtime.html'
      }
    }
  },
	worker: {
		format: 'es'
	}
}));
