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
 * Regression test for #9803: multiple mounted SingleFileUpload instances (e.g., an inline
 * AWSFileUpload form beside a default SingleFileUpload dialog) must have unique file-input
 * IDs, isolated form targets (without nested forms), and isolated Uppy progress bars.
 */

import '../../../test/stringListDomSetup.mjs';
import '../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

globalThis.ShadowRoot ??= window.ShadowRoot ?? class ShadowRoot {};

const React = await import('react');
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RawIntlProvider } = await import('react-intl');
const { Provider: ReduxProvider } = await import('react-redux');
const { configureStore } = await import('@reduxjs/toolkit');
const { createTestIntl } = await import('../../../test/createTestIntl.mjs');
const { default: SingleFileUpload } = await import('./SingleFileUpload.tsx');

const intl = createTestIntl();
const mounted: Array<{ unmount(): void; host: HTMLElement }> = [];

afterEach(async () => {
	for (const { unmount, host } of mounted.splice(0)) {
		await act(async () => unmount());
		host.remove();
	}
});

function createTestStore() {
	return configureStore({
		reducer: {
			sites: (state = { active: 'editorial' }) => state,
			uiConfig: (state = { upload: { timeout: 30000 } }) => state
		}
	});
}

async function renderTree(element: React.ReactElement) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const store = createTestStore();
	await act(async () => {
		root.render(
			React.createElement(ReduxProvider, { store }, React.createElement(RawIntlProvider, { value: intl }, element))
		);
	});
	mounted.push({ unmount: () => root.unmount(), host });
	return host;
}

describe('SingleFileUpload multi-instance isolation (#9803)', () => {
	it('isolates file inputs, forms, and progress bars between an external-form instance and a default instance', async () => {
		const host = await renderTree(
			React.createElement(
				'div',
				null,
				React.createElement(
					'div',
					{ 'data-testid': 'aws-wrapper' },
					React.createElement(
						'form',
						{ id: 'aws_test_form' },
						React.createElement('input', { type: 'hidden', name: 'siteId', value: 'editorial' }),
						React.createElement('input', { type: 'hidden', name: 'profileId', value: 's3-default' }),
						React.createElement('input', { type: 'hidden', name: 'path', value: '/' }),
						React.createElement(SingleFileUpload, {
							site: 'editorial',
							formTarget: '#aws_test_form',
							path: '/',
							url: '/studio/api/2/aws/editorial/s3/upload.json',
							method: 'POST'
						})
					)
				),
				React.createElement(
					'div',
					{ 'data-testid': 'default-wrapper' },
					React.createElement(SingleFileUpload, {
						site: 'editorial',
						path: '/static-assets/videos'
					})
				)
			)
		);

		const awsWrapper = host.querySelector('[data-testid="aws-wrapper"]') as HTMLElement;
		const defaultWrapper = host.querySelector('[data-testid="default-wrapper"]') as HTMLElement;

		// File inputs and labels must have unique IDs and resolve to their own input.
		const awsInput = awsWrapper.querySelector('input[type="file"]') as HTMLInputElement;
		const defaultInput = defaultWrapper.querySelector('input[type="file"]') as HTMLInputElement;
		const awsLabel = awsWrapper.querySelector('label') as HTMLLabelElement;
		const defaultLabel = defaultWrapper.querySelector('label') as HTMLLabelElement;

		assert.ok(awsInput?.id, 'AWS SingleFileUpload file input should have an id');
		assert.ok(defaultInput?.id, 'Default SingleFileUpload file input should have an id');
		assert.notEqual(awsInput.id, defaultInput.id, 'File input IDs must be unique across instances');
		assert.equal(awsLabel.htmlFor, awsInput.id);
		assert.equal(defaultLabel.htmlFor, defaultInput.id);
		assert.equal(document.getElementById(awsLabel.htmlFor), awsInput);
		assert.equal(document.getElementById(defaultLabel.htmlFor), defaultInput);

		// External formTarget must not render a nested <form>; default instance renders its own unique <form>.
		const awsForms = awsWrapper.querySelectorAll('form');
		const defaultForms = defaultWrapper.querySelectorAll('form');
		assert.equal(awsForms.length, 1, 'External formTarget instance must not render a nested <form>');
		assert.equal(awsForms[0].id, 'aws_test_form');
		assert.equal(defaultForms.length, 1, 'Default instance must render its own <form>');
		assert.ok(defaultForms[0].id, 'Default instance <form> must have an id');
		assert.notEqual(defaultForms[0].id, 'aws_test_form');

		// Each instance must mount its own Uppy ProgressBar inside its own .uppy-progress-bar container.
		const awsProgressBar = awsWrapper.querySelector('.uppy-progress-bar') as HTMLElement;
		const defaultProgressBar = defaultWrapper.querySelector('.uppy-progress-bar') as HTMLElement;
		assert.ok(awsProgressBar?.querySelector('.uppy-ProgressBar'), 'AWS instance should mount its own Uppy ProgressBar');
		assert.ok(
			defaultProgressBar?.querySelector('.uppy-ProgressBar'),
			'Default instance should mount its own Uppy ProgressBar'
		);
	});

	it('gives two default SingleFileUpload instances unique form and file-input IDs', async () => {
		const host = await renderTree(
			React.createElement(
				'div',
				null,
				React.createElement(SingleFileUpload, { site: 'editorial', path: '/static-assets/images' }),
				React.createElement(SingleFileUpload, { site: 'editorial', path: '/static-assets/videos' })
			)
		);

		const forms = [...host.querySelectorAll('form')] as HTMLFormElement[];
		const inputs = [...host.querySelectorAll('input[type="file"]')] as HTMLInputElement[];
		const labels = [...host.querySelectorAll('label')] as HTMLLabelElement[];
		const progressBars = [...host.querySelectorAll('.uppy-progress-bar')] as HTMLElement[];

		assert.equal(forms.length, 2);
		assert.notEqual(forms[0].id, forms[1].id);
		assert.equal(inputs.length, 2);
		assert.notEqual(inputs[0].id, inputs[1].id);
		assert.equal(labels[0].htmlFor, inputs[0].id);
		assert.equal(labels[1].htmlFor, inputs[1].id);
		assert.equal(progressBars.length, 2);
		assert.ok(progressBars[0].querySelector('.uppy-ProgressBar'));
		assert.ok(progressBars[1].querySelector('.uppy-ProgressBar'));
	});
});
