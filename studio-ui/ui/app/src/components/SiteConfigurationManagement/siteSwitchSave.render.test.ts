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
 * Saving writes only the XML loaded for the current site, file and environment. When the project changes while
 * the editor holds another project's XML, Save stays off until the new project's XML loads, and the save command
 * does not write the previous XML to the new project.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

type Listener = (event: unknown) => void;

/** XMLHttpRequest double: every request waits until the test answers it. */
class FakeXHR {
	static requests: FakeXHR[] = [];
	method = '';
	url = '';
	body: unknown = undefined;
	readyState = 0;
	status = 0;
	response: unknown = null;
	responseType = '';
	timeout = 0;
	withCredentials = false;
	aborted = false;
	upload = { addEventListener() {} };
	private listeners: Record<string, Listener[]> = {};
	constructor() {
		FakeXHR.requests.push(this);
	}
	open(method: string, url: string) {
		this.method = method;
		this.url = url;
		this.readyState = 1;
	}
	setRequestHeader() {}
	addEventListener(type: string, listener: Listener) {
		(this.listeners[type] ??= []).push(listener);
	}
	send(body?: unknown) {
		this.body = body;
	}
	abort() {
		this.aborted = true;
	}
	getAllResponseHeaders() {
		return '';
	}
	respond(response: unknown, status = 200) {
		this.readyState = 4;
		this.status = status;
		this.response = response;
		for (const listener of this.listeners.load ?? []) listener({ type: 'load' });
	}
}

/** Ace double, enough for AceEditor and the configuration tool. */
class FakeAceEditor {
	value = '';
	options: Record<string, unknown> = {};
	private changeListeners: Listener[] = [];
	commands = {
		commandKeyBinding: {},
		byName: {} as Record<string, { exec(editor: unknown): void }>,
		addCommand: (command: { name: string; exec(editor: unknown): void }) => {
			this.commands.byName[command.name] = command;
		}
	};
	renderer = {
		$cursorLayer: { element: { style: {} as Record<string, string> } },
		scrollBarV: { isVisible: false, getWidth: () => 0 },
		on() {}
	};
	session = {
		getUndoManager: () => ({ reset() {} }),
		on: (type: string, listener: Listener) => type === 'change' && this.changeListeners.push(listener),
		off: (type: string, listener: Listener) => {
			this.changeListeners = this.changeListeners.filter((item) => item !== listener);
		},
		getAnnotations: () => []
	};
	container: HTMLElement;
	constructor(container: HTMLElement) {
		this.container = container;
	}
	getSession() {
		return this.session;
	}
	setOptions(options: Record<string, unknown>) {
		Object.assign(this.options, options);
	}
	getOption(name: string) {
		return this.options[name];
	}
	focus() {}
	resize() {}
	destroy() {}
	getValue() {
		return this.value;
	}
	setValue(value: string) {
		this.value = value;
		for (const listener of [...this.changeListeners]) listener({});
	}
}

const editors: FakeAceEditor[] = [];
const { window: domWindow } = globalThis as unknown as { window: Window & Record<string, unknown> };
domWindow.ace = {
	require(_deps: string[], callback: (ace: unknown) => void) {
		callback({
			edit(pre: HTMLElement) {
				const editor = new FakeAceEditor(pre);
				editors.push(editor);
				return editor;
			}
		});
	}
};
for (const name of ['DOMParser', 'XMLSerializer', 'sessionStorage', 'localStorage', 'XMLDocument', 'Document']) {
	Object.defineProperty(globalThis, name, { value: domWindow[name], configurable: true, writable: true });
}
Object.defineProperty(globalThis, 'XMLHttpRequest', { value: FakeXHR, configurable: true, writable: true });
domWindow.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { Provider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { ThemeProvider, createTheme } = await import('@mui/material/styles');
const { default: SiteConfigurationManagement } = await import('./SiteConfigurationManagement.tsx');

const SITE_A = 'site-a';
const SITE_B = 'site-b';
const ENVIRONMENT = 'preview';
const siteConfigFile = {
	id: 'studio/site-config.xml',
	module: 'studio',
	path: 'site-config.xml',
	title: 'Project Configuration',
	description: 'Configures the project',
	samplePath: 'sample-site-config.xml'
};
const configList = `<config><files><file><module>studio</module><path>site-config.xml</path><title>Project Configuration</title><description>Configures the project</description><samplePath>sample-site-config.xml</samplePath></file></files></config>`;
const xmlA = '<site-config><project>A</project><unsaved/></site-config>';
const xmlB = '<site-config><project>B</project></site-config>';
const editedXmlB = '<site-config><project>B</project><edited/></site-config>';

const intl = createTestIntl();
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];
afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
	FakeXHR.requests.length = 0;
	editors.length = 0;
	dispatched.length = 0;
	sessionStorage.clear();
});

/** Every action the test store received. */
const dispatched: Array<{
	type: string;
	payload?: { component?: string; props?: { error?: { code?: number; message?: string } } };
}> = [];

function createStore() {
	return configureStore({
		reducer: {
			sites: (
				state = { active: SITE_A, byId: { [SITE_A]: { id: SITE_A }, [SITE_B]: { id: SITE_B } } },
				action: { type: string; payload?: string }
			) => (action.type === 'test/changeSite' ? { ...state, active: action.payload } : state),
			log: (state = null, action: { type: string }) => {
				dispatched.push(action);
				return state;
			},
			env: (state = { authoringBase: '/studio' }) => state,
			user: (state = { username: 'ann' }) => state,
			uiConfig: (state = { locale: { localeCode: 'en-US' } }) => state
		},
		middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false })
	});
}

const pending = (predicate: (request: FakeXHR) => boolean) =>
	FakeXHR.requests.filter((request) => request.readyState !== 4 && !request.aborted && predicate(request));
const isConfigRead = (site: string, path: string) => (request: FakeXHR) =>
	request.url.includes(`/configuration/${site}/get_configuration`) && request.url.includes(encodeURIComponent(path));
const writes = () => FakeXHR.requests.filter((request) => request.url.includes('/write_configuration'));

async function answer(predicate: (request: FakeXHR) => boolean, response: unknown) {
	const requests = pending(predicate);
	assert.ok(requests.length > 0, 'expected a pending request');
	await act(async () => requests.forEach((request) => request.respond(response)));
}

function saveButton(host: HTMLElement) {
	return [...host.querySelectorAll('button')].find((button) => button.textContent === 'Save') as HTMLButtonElement;
}

async function flush() {
	await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

describe('configuration save after the project changes', () => {
	it('does not write the previous project XML while the new project loads, then saves the new project XML', async () => {
		// Unsaved project A changes restored from the session, as when coming back to the tool.
		sessionStorage.setItem(
			`craftercms.ann.projectToolsConfigurationData.${SITE_A}`,
			JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile })
		);
		const store = createStore();
		const host = document.createElement('div');
		document.body.appendChild(host);
		const root = createRoot(host);
		await act(async () => {
			root.render(
				React.createElement(
					Provider,
					{ store },
					React.createElement(
						RawIntlProvider,
						{ value: intl },
						React.createElement(
							ThemeProvider,
							{ theme: createTheme() },
							React.createElement(SiteConfigurationManagement, { embedded: true })
						)
					)
				)
			);
		});
		mounted.push({ unmount: () => root.unmount(), host });

		await answer((request) => request.url.includes('active_environment'), { environment: ENVIRONMENT });
		await answer(isConfigRead(SITE_A, '/administration/config-list.xml'), { content: configList });
		await flush();
		assert.equal(editors.at(-1)?.getValue(), xmlA);
		assert.equal(saveButton(host)?.disabled, false, 'restored changes can be saved to project A');

		await act(async () => store.dispatch({ type: 'test/changeSite', payload: SITE_B }));
		await flush();
		assert.equal(pending(isConfigRead(SITE_B, 'site-config.xml')).length, 1, 'project B XML is loading');

		// Save while project B loads: the button is off and the Ace save command writes nothing.
		assert.ok(!saveButton(host) || saveButton(host).disabled, 'Save is off while project B loads');
		const previousEditor = editors.at(-1);
		await act(async () => previousEditor.commands.byName.saveToCrafter.exec(previousEditor));
		assert.deepEqual(writes(), [], 'nothing is written while project B loads');

		await answer(isConfigRead(SITE_B, 'site-config.xml'), { content: xmlB });
		await flush();
		const editor = editors.at(-1);
		assert.equal(editor.getValue(), xmlB);
		assert.equal(saveButton(host).disabled, true, 'project B XML has no changes yet');
		assert.deepEqual(writes(), []);

		await act(async () => editor.setValue(editedXmlB));
		assert.equal(saveButton(host).disabled, false);
		await act(async () => saveButton(host).click());

		assert.equal(writes().length, 1);
		const [write] = writes();
		assert.ok(write.url.includes(`/configuration/${SITE_B}/write_configuration`), write.url);
		assert.deepEqual(JSON.parse(String(write.body)), {
			module: 'studio',
			path: 'site-config.xml',
			content: editedXmlB,
			environment: ENVIRONMENT
		});
	});
});

describe('configuration save completion', () => {
	async function mountTool(store: ReturnType<typeof createStore>, props: Record<string, unknown> = {}) {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const root = createRoot(host);
		await act(async () => {
			root.render(
				React.createElement(
					Provider,
					{ store },
					React.createElement(
						RawIntlProvider,
						{ value: intl },
						React.createElement(
							ThemeProvider,
							{ theme: createTheme() },
							React.createElement(SiteConfigurationManagement, { embedded: true, ...props })
						)
					)
				)
			);
		});
		mounted.push({ unmount: () => root.unmount(), host });
		await answer((request) => request.url.includes('active_environment'), { environment: ENVIRONMENT });
		await answer(isConfigRead(SITE_A, '/administration/config-list.xml'), { content: configList });
		await flush();
		return host;
	}

	const sessionKey = (site: string) => `craftercms.ann.projectToolsConfigurationData.${site}`;
	const savedXml = '<site-config><project>A</project><saved/></site-config>';
	const newerXml = '<site-config><project>A</project><newer/></site-config>';

	it('keeps edits made while the write is pending, and keeps them pending', async () => {
		sessionStorage.setItem(
			sessionKey(SITE_A),
			JSON.stringify({ content: savedXml, selectedConfigFile: siteConfigFile })
		);
		const host = await mountTool(createStore());
		const editor = editors.at(-1);
		assert.equal(editor.getValue(), savedXml);

		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 1);

		// The author keeps typing while the write is in flight.
		await act(async () => editor.setValue(newerXml));
		await answer((request) => request.url.includes('/write_configuration'), {});
		await flush();

		assert.equal(editors.at(-1)?.getValue(), newerXml, 'the newer edit is not replaced by the saved content');
		assert.equal(saveButton(host).disabled, false, 'the newer edit is still unsaved');
	});

	it('treats a return to the pre-save text as a change when edits were made while the write was pending', async () => {
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const host = await mountTool(createStore());
		const editor = editors.at(-1);
		assert.equal(editor.getValue(), xmlA);

		await act(async () => editor.setValue(savedXml));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 1);
		await act(async () => editor.setValue(newerXml));
		await answer((request) => request.url.includes('/write_configuration'), {});
		await flush();
		assert.equal(editors.at(-1)?.getValue(), newerXml);

		// Back to the text from before the save. The server holds `savedXml`, so this is a change to save.
		await act(async () => editors.at(-1).setValue(xmlA));
		assert.equal(saveButton(host).disabled, false, 'the pre-save text differs from what the server holds');
	});

	it('stays pending when the editor matched the previous baseline while the next write was pending', async () => {
		const textC = '<site-config><project>A</project><c/></site-config>';
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const host = await mountTool(createStore());
		const editor = editors.at(-1);

		// Save B, type D during the write, then B completes: the server holds B.
		await act(async () => editor.setValue(savedXml));
		await act(async () => saveButton(host).click());
		await act(async () => editor.setValue(newerXml));
		await answer((request) => request.url.includes('/write_configuration'), {});
		await flush();

		// Save C, go back to B while C is pending (B is the baseline then, so Save turns off), then C completes.
		await act(async () => editors.at(-1).setValue(textC));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 2);
		await act(async () => editors.at(-1).setValue(savedXml));
		await answer((request) => request.url.includes('/write_configuration'), {});
		await flush();

		// The server holds C and the editor holds B.
		assert.equal(editors.at(-1)?.getValue(), savedXml);
		assert.equal(saveButton(host).disabled, false, 'B differs from what the server holds');
	});

	it('ignores the keyboard save while a write is pending, so an older response cannot replace the baseline', async () => {
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const host = await mountTool(createStore());
		const editor = editors.at(-1);

		await act(async () => editor.setValue(savedXml));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 1);

		// Ctrl-S bypasses the button, which does not look at a pending write.
		await act(async () => editor.setValue(newerXml));
		await act(async () => editor.commands.byName.saveToCrafter.exec(editor));
		assert.equal(writes().length, 1, 'no second write while the first is pending');

		await answer((request) => request.url.includes('/write_configuration'), {});
		await flush();
		assert.equal(saveButton(host).disabled, false, 'the newer text is still unsaved');
		await act(async () => editors.at(-1).commands.byName.saveToCrafter.exec(editors.at(-1)));
		assert.equal(writes().length, 2, 'the newer text saves once the first write is done');
		assert.deepEqual(JSON.parse(String(writes()[1].body)).content, newerXml);
	});

	it('keeps restored unsaved text pending after editing and returning to it', async () => {
		const restored = '<site-config><project>A</project><restored/></site-config>';
		sessionStorage.setItem(
			sessionKey(SITE_A),
			JSON.stringify({ content: restored, selectedConfigFile: siteConfigFile })
		);
		const host = await mountTool(createStore());
		const editor = editors.at(-1);
		assert.equal(editor.getValue(), restored);
		// The server still holds the old file.
		await answer(isConfigRead(SITE_A, 'site-config.xml'), { content: xmlA });
		await flush();

		await act(async () => editor.setValue(newerXml));
		await act(async () => editors.at(-1).setValue(restored));
		assert.equal(saveButton(host).disabled, false, 'the restored text still differs from the server file');
	});

	/** Answers the pending requests that match with an error status, as a gateway or the API would. */
	async function fail(predicate: (request: FakeXHR) => boolean, response: unknown, status: number) {
		const requests = pending(predicate);
		assert.ok(requests.length > 0, 'expected a pending request');
		await act(async () => requests.forEach((request) => request.respond(response, status)));
	}
	const restoredText = '<site-config><project>A</project><restored/></site-config>';
	const restoreSession = () =>
		sessionStorage.setItem(
			sessionKey(SITE_A),
			JSON.stringify({ content: restoredText, selectedConfigFile: siteConfigFile })
		);
	const isWrite = (request: FakeXHR) => request.url.includes('/write_configuration');

	it('saves again after a write fails without a response body', async () => {
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const host = await mountTool(createStore());
		const editor = editors.at(-1);
		await act(async () => editor.setValue(savedXml));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 1);

		// A gateway timeout or a dropped connection has no parsed body.
		await fail(isWrite, null, 502);
		await flush();

		await act(async () => editors.at(-1).commands.byName.saveToCrafter.exec(editors.at(-1)));
		assert.equal(writes().length, 2, 'the failed write does not block the next save');
	});

	it('saves another file while a write of the previous one is still pending', async () => {
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const store = createStore();
		const host = await mountTool(store);
		await act(async () => editors.at(-1).setValue(savedXml));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 1);

		// Project B loads while project A's write is pending, and its own save is not held back by it.
		await act(async () => store.dispatch({ type: 'test/changeSite', payload: SITE_B }));
		await flush();
		await answer(isConfigRead(SITE_B, 'site-config.xml'), { content: xmlB });
		await flush();
		await act(async () => editors.at(-1).setValue(editedXmlB));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 2);
		assert.ok(writes()[1].url.includes(`/configuration/${SITE_B}/write_configuration`));
	});

	it('recomputes the pending state when the server text arrives after the author returned to the restored text', async () => {
		restoreSession();
		const host = await mountTool(createStore());
		const editor = editors.at(-1);
		await act(async () => editor.setValue(newerXml));
		await act(async () => editors.at(-1).setValue(restoredText));
		assert.equal(saveButton(host).disabled, true, 'against the restored text there is nothing to save yet');

		await answer(isConfigRead(SITE_A, 'site-config.xml'), { content: xmlA });
		await flush();
		assert.equal(saveButton(host).disabled, false, 'the restored text differs from the server file');
	});

	it('turns Save off when the author reaches the server text before it arrives', async () => {
		restoreSession();
		const host = await mountTool(createStore());
		assert.equal(saveButton(host).disabled, false);
		await act(async () => editors.at(-1).setValue(xmlA));

		await answer(isConfigRead(SITE_A, 'site-config.xml'), { content: xmlA });
		await flush();
		assert.equal(saveButton(host).disabled, true, 'the editor already holds the server text');
	});

	it('uses an empty baseline when the restored file does not exist on the server', async () => {
		restoreSession();
		const host = await mountTool(createStore());
		await fail(isConfigRead(SITE_A, 'site-config.xml'), { response: { code: 7000, message: 'File not found' } }, 404);
		await flush();
		await act(async () => editors.at(-1).setValue(newerXml));
		await act(async () => editors.at(-1).setValue(restoredText));
		assert.equal(saveButton(host).disabled, false, 'the restored text differs from a missing file');
	});

	it('keeps the restored text as the baseline when the server text cannot be read', async () => {
		restoreSession();
		const host = await mountTool(createStore());
		await fail(isConfigRead(SITE_A, 'site-config.xml'), { response: { code: 1, message: 'Unavailable' } }, 500);
		await flush();
		await act(async () => editors.at(-1).setValue(newerXml));
		assert.equal(saveButton(host).disabled, false);
		await act(async () => editors.at(-1).setValue(restoredText));
		assert.equal(saveButton(host).disabled, true, 'back to the restored text, which is the baseline');
	});

	it('opens the error dialog with the status when a write fails without a response body', async () => {
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const host = await mountTool(createStore());
		await act(async () => editors.at(-1).setValue(savedXml));
		await act(async () => saveButton(host).click());
		await fail(isWrite, null, 502);
		await flush();

		const dialog = dispatched.find((action) => String(action.payload?.component).endsWith('ErrorDialog'));
		assert.ok(dialog, 'an error dialog opens');
		assert.equal(dialog.payload?.props?.error?.code, 502);
		assert.ok(dialog.payload?.props?.error?.message, 'the dialog says that something went wrong');
	});

	it('keeps reporting a write in flight until the last write of any session is done', async () => {
		sessionStorage.setItem(sessionKey(SITE_A), JSON.stringify({ content: xmlA, selectedConfigFile: siteConfigFile }));
		const store = createStore();
		const states: Array<{ isSubmitting?: boolean }> = [];
		const host = await mountTool(store, { onSubmittingAndOrPendingChange: (state) => states.push(state) });
		await act(async () => editors.at(-1).setValue(savedXml));
		await act(async () => saveButton(host).click());

		// Project B loads and saves while project A's write is pending.
		await act(async () => store.dispatch({ type: 'test/changeSite', payload: SITE_B }));
		await flush();
		await answer(isConfigRead(SITE_B, 'site-config.xml'), { content: xmlB });
		await flush();
		await act(async () => editors.at(-1).setValue(editedXmlB));
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 2);

		states.length = 0;
		await answer((request) => isWrite(request) && request.url.includes(`/${SITE_A}/`), {});
		await flush();
		assert.ok(
			!states.some((state) => state.isSubmitting === false),
			"project A's write completing does not end the submitting state while project B's write is pending"
		);

		await answer((request) => isWrite(request) && request.url.includes(`/${SITE_B}/`), {});
		await flush();
		assert.ok(
			states.some((state) => state.isSubmitting === false),
			'the last write reports it is done'
		);
	});

	it('does not apply a completion to an editing session that was reloaded while the write was pending', async () => {
		sessionStorage.setItem(
			sessionKey(SITE_A),
			JSON.stringify({ content: savedXml, selectedConfigFile: siteConfigFile })
		);
		const store = createStore();
		const host = await mountTool(store);
		await act(async () => saveButton(host).click());
		assert.equal(writes().length, 1);

		// Away to project B and back to project A before the write completes.
		await act(async () => store.dispatch({ type: 'test/changeSite', payload: SITE_B }));
		await flush();
		await act(async () => store.dispatch({ type: 'test/changeSite', payload: SITE_A }));
		await flush();
		await answer(isConfigRead(SITE_A, 'site-config.xml'), { content: xmlA });
		await flush();
		const editor = editors.at(-1);
		assert.equal(editor.getValue(), xmlA);
		await act(async () => editor.setValue(newerXml));
		assert.equal(saveButton(host).disabled, false);

		await answer((request) => request.url.includes('/write_configuration'), {});
		await flush();

		assert.equal(editors.at(-1)?.getValue(), newerXml, 'the newer edit is not replaced by the earlier save');
		assert.equal(saveButton(host).disabled, false, 'the newer edit is still unsaved');
	});
});
