import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { formatjsPluginOptions } from './formatjs.config.mjs';
// import reactSwc from '@vitejs/plugin-react-swc';
import react from '@vitejs/plugin-react';
import $monacoEditorPlugin from 'vite-plugin-monaco-editor'
import babel from '@rolldown/plugin-babel';

// @ts-expect-error - TS2339: Property default does not exist on type (options: IMonacoEditorOpts) => Plugin<any>
const monacoEditorPlugin = $monacoEditorPlugin.default ?? $monacoEditorPlugin

const proxyConfig = {
  target: 'http://localhost:8080/',
  changeOrigin: true,
  secure: true
};

// What `studio-main` resolves to. `src/main.tsx` imports it statically so the built index.html can modulepreload
// main.prod's startup files. The dynamic `import()` it replaces only discovered them after main.js had been fetched and
// run, one round trip later (craftersoftware/craftercms#9658). VITE_MAIN replaces main.prod in the dev server only. It
// may be a path or a full URL, which Vite leaves as an external import. Production builds always use main.prod.
function studioMain(mode: string) {
  const { VITE_MAIN } = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_');
  return mode === 'development' && VITE_MAIN
    ? VITE_MAIN
    : fileURLToPath(new URL('./src/main.prod.tsx', import.meta.url));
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
    collectStartupChunks,
    babel({
      plugins: [['formatjs', formatjsPluginOptions]]
    }),
    monacoEditorPlugin({
       languageWorkers: ['editorWorkerService', 'json'],
       customWorkers: [
         {
           label: 'graphql',
           entry: 'monaco-graphql/esm/graphql.worker.js'
       }
     ]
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
    sourcemap: true,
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
        legacy: 'pages/legacy.html',
        'project-tools': 'pages/project-tools.html'
      }
    }
  },
	worker: {
		format: 'es'
	}
}));
