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

// Configures `MonacoEnvironment.getWorker` for the Monaco copy bundled by GraphiQL (json & graphql workers). Vite needs
// to know about workers ahead of time, hence the `?worker` imports. This replaces `@graphiql/react/setup-workers/vite`,
// which overwrites `globalThis.MonacoEnvironment` and would discard the factory installed by
// `npm-content/src/monaco/setupMonacoEnvironment.js` for `window.monaco`. Here, labels GraphiQL doesn't own are
// delegated to the previous factory.
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker';
import GraphQLWorker from 'monaco-graphql/esm/graphql.worker.js?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

const previousGetWorker = globalThis.MonacoEnvironment?.getWorker;

globalThis.MonacoEnvironment = {
	getWorker(workerId, label) {
		if (label === 'json') return new JsonWorker();
		if (label === 'graphql') return new GraphQLWorker();
		return previousGetWorker?.(workerId, label) ?? new EditorWorker();
	}
};
