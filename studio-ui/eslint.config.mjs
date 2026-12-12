/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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

import prettier from 'eslint-plugin-prettier';
import globals from 'globals';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import { FlatCompat } from '@eslint/eslintrc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all
});

export default [{
  ignores: [
    '.git',
    '**/*.ignore.*',
    '**/build',
    '**/node_modules',
    '**/target',
    'ui/models',
    'ui/utils',
    'ui/services',
    'scripts/*',
    'ui/app/public/*',
    'ui/app/build',
    'ui/app/build_tsc',
    'ui/guest/build',
    'ui/guest/build_tsc',
    'static-assets/libs/ace/*',
    'static-assets/components/cstudio-common/amplify-core.js',
    'static-assets/libs/*',
    'static-assets/js/*',
    'static-assets/modules/*',
    'static-assets/scripts/craftercms-guest.umd.js',
    'static-assets/scripts/craftercms-xb.umd.js',
    'static-assets/scripts/preview-landing.umd.js',
    'static-assets/yui/*',
    'ui/scss/scripts/*',
    'ui/uppy/types/*',
    'ui/uppy/lib/*',
    'ui/uppy/lib/**',
    '**/*.js',
    '**/*.mjs',
    '**/*.d.ts',
    // The plugin preset is plain ESM that runs in Node (and src/runtime.mjs inside plugin bundles), so unlike the
    // rest of the .mjs files it is linted, with the rules below (craftersoftware/craftercms#9655).
    '!ui/vite-plugin-studio/**/*.mjs'
  ]
}, {
  files: ['ui/vite-plugin-studio/**/*.mjs'],
  ...js.configs.recommended,
  plugins: {
    prettier
  },
  languageOptions: {
    globals: {
      ...globals.node
    },
    ecmaVersion: 'latest',
    sourceType: 'module'
  },
  rules: {
    ...js.configs.recommended.rules,
    'prettier/prettier': ['error']
  }
}, ...compat.extends('plugin:prettier/recommended').map((config) => ({
  ...config,
  files: ['**/*.ts', '**/*.tsx']
})), {
  files: ['**/*.ts', '**/*.tsx'],
  plugins: {
    prettier
  },
  languageOptions: {
    globals: {
      ...globals.browser
    },
    ecmaVersion: 2015,
    sourceType: 'script'
  },
  rules: {
    'prettier/prettier': ['error'],
    'spaced-comment': ['error', 'always', {
      line: {
        markers: ['/', '#']
      },
      block: {
        markers: [
          '!',
          '*',
          '#',
          'function',
          'const',
          'if',
          'export',
          'interface',
          '#__PURE__',
          '@__PURE__'
        ],
        exceptions: ['!', '*', '#'],
        balanced: false
      }
    }]
  }
}];
