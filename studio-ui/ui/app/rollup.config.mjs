/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import commonjs from '@rollup/plugin-commonjs';
import resolve from '@rollup/plugin-node-resolve';
import replace from '@rollup/plugin-replace';
import { swc } from 'rollup-plugin-swc3';

const isNpm = process.env.NPM === 'true';

/**
 * The shared worker is built as one file with no DOM, so its import graph must not reach UI code. A dynamic import
 * anywhere in the graph (e.g. the lazy MUI icon table of the component registry in `utils/constants`) makes rollup emit
 * more than one chunk, and the build then fails with an unhelpful "output.file" error. Including that chunk with
 * `inlineDynamicImports` would put thousands of icon modules in the worker instead. This check fails the build first
 * and names the import path from the worker to the offending module, so the import can be cut (constants the worker
 * needs are in `utils/workerConstants.ts`). See craftersoftware/craftercms#9658.
 */
function sharedWorkerImportGuard() {
  return {
    name: 'shared-worker-import-guard',
    buildEnd(error) {
      if (error) return;
      const pathTo = (id) => {
        const chain = [id];
        for (let info = this.getModuleInfo(id); info && !info.isEntry; info = this.getModuleInfo(info.importers[0])) {
          if (!info.importers.length) break;
          chain.unshift(info.importers[0]);
        }
        return chain.map((step) => step.replace(process.cwd() + '/', '')).join(' -> ');
      };
      const problems = [];
      for (const id of this.getModuleIds()) {
        const info = this.getModuleInfo(id);
        if (/[\\/]@mui[\\/]icons-material[\\/]/.test(id)) problems.push(`MUI icon module: ${pathTo(id)}`);
        info.dynamicallyImportedIds.forEach((imported) =>
          problems.push(`dynamic import of ${imported.replace(process.cwd() + '/', '')}: ${pathTo(id)}`)
        );
      }
      if (problems.length) {
        this.error(`The shared worker must not import UI code:\n  ${[...new Set(problems)].slice(0, 10).join('\n  ')}`);
      }
    }
  };
}
const isProd = isNpm || process.env.PRODUCTION === 'true';

/** @type {import('rollup').RollupOptions} */
const config = {
  input: './src/shared-worker.ts',
  plugins: [
    sharedWorkerImportGuard(),
    replace({
      preventAssignment: true,
      'process.env.NODE_ENV': isProd ? '"production"' : '"development"',
      'process.env.PRODUCTION': isProd ? '"production"' : '"development"'
    }),
    resolve({
      extensions: ['.js', '.jsx', '.ts', '.tsx'],
      mainFields: ['module', 'main', 'browser']
    }),
    commonjs({ include: /node_modules/ }),
    swc({
      sourceMaps: true
    })
  ],
  output: {
    file: `./${isNpm ? 'build_tsc' : 'public'}/shared-worker.js`,
    sourcemap: true,
    format: 'es'
  },
  context: 'this'
};

export default config;
