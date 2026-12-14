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

// Writes src/env/contractModules.generated.ts (craftersoftware/craftercms#9655). Run it from ui/app with
// `yarn contract:generate` after editing src/env/pluginContract.mjs or the legacy namespaces in src/env/studioUI.ts; see
// scripts/contractModules.mjs for what it derives and why.
import { readFile, writeFile } from 'node:fs/promises';
import { contract } from '../src/env/pluginContract.mjs';
import { generatedFile, generatedOf } from './contractModules.mjs';

const root = new URL('../', import.meta.url);
const studioUISource = await readFile(new URL('src/env/studioUI.ts', root), 'utf8');
const { source, legacy } = generatedOf({ contract, studioUISource });
await writeFile(new URL(generatedFile, root), source, 'utf8');
console.log(`Wrote ${generatedFile}: ${contract.length} contract modules, ${legacy.length} legacy paths.`);
