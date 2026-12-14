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
 * Every message the Account page asks for must already be in es, de and ko.
 * Ids come from the same formatjs pass the test loader uses.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { transformSync } from '@babel/core';
import { formatjsPluginOptions } from '../../../formatjs.config.mjs';

const require = createRequire(import.meta.url);
const formatjsPlugin = require.resolve('babel-plugin-formatjs');
const pageDir = fileURLToPath(new URL('.', import.meta.url));

function accountMessageIds(): string[] {
	const ids = new Set<string>();
	for (const name of readdirSync(pageDir)) {
		if (!name.endsWith('.tsx')) continue;
		const filename = path.join(pageDir, name);
		transformSync(readFileSync(filename, 'utf8'), {
			filename,
			babelrc: false,
			configFile: false,
			parserOpts: { sourceType: 'module', plugins: ['typescript', 'jsx'] },
			plugins: [
				[
					formatjsPlugin,
					{
						...formatjsPluginOptions,
						onMsgExtracted(_filename: string, messages: { id?: string }[]) {
							for (const message of messages) {
								if (message.id) ids.add(message.id);
							}
						}
					}
				]
			]
		});
	}
	return [...ids];
}

// words.clear and words.git are the shared verb and product name. They are explicit ids, so the page extract does not see them.
const ids = [...new Set([...accountMessageIds(), 'words.clear', 'words.git'])];

describe('Account page message catalogs', () => {
	it('extracts the page messages', () => {
		assert.ok(ids.length > 0);
	});

	for (const locale of ['es', 'de', 'ko'] as const) {
		it(`${locale} has every Account page message`, () => {
			const catalog = JSON.parse(
				readFileSync(new URL(`../../translations/${locale}.json`, import.meta.url), 'utf8')
			) as Record<string, string>;
			const missing = ids.filter((id) => !(id in catalog));
			assert.deepEqual(missing, []);
		});
	}
});
