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
 * Media helpers hand the picked or uploaded result back once and close with one closeDialog.
 * They do not pop the stack item; the exit transition does that.
 */

import '../../../../test/registerTsLoader.mjs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { closeDialog, popDialog } = await import('../../../state/actions/dialogStack.ts');
const {
	showBrowseFilesDialog,
	showBrowseExternalAssetDialog,
	showSearchDialog,
	showSingleFileUploadDialog,
	showExternalAssetUploadDialog,
	showImageCropDialog
} = await import('./mediaDialogs.tsx');

type DialogAction = { type: string; payload?: { id?: string; props?: { open?: boolean }; component?: string } };

function recordingDispatch() {
	const actions: DialogAction[] = [];
	const dispatch = (action: DialogAction) => {
		actions.push(action);
		return action;
	};
	return { actions, dispatch };
}

function assertClosedOnce(actions: DialogAction[], handedBack: number) {
	const pushed = actions.filter((action) => action.payload?.component);
	assert.equal(pushed.length, 1);
	const id = pushed[0].payload?.id;
	const closes = actions.filter(
		(action) =>
			action.type === closeDialog({ id: id ?? '' }).type &&
			action.payload?.id === id &&
			action.payload.props?.open === false
	);
	const pops = actions.filter((action) => action.type === popDialog.type);
	assert.equal(closes.length, 1);
	assert.equal(pops.length, 0);
	assert.equal(handedBack, 1);
}

describe('media dialog helpers', () => {
	it('returns a browse selection once and closes once', () => {
		const { actions, dispatch } = recordingDispatch();
		let handedBack = 0;
		showBrowseFilesDialog({
			dispatch,
			path: '/static-assets',
			onSuccess: () => {
				handedBack += 1;
			}
		});
		const props = actions[0].payload as { props?: { onSuccess?: (items: unknown[]) => void } };
		props.props?.onSuccess?.([{ path: '/static-assets/a.png' }]);
		assertClosedOnce(actions, handedBack);
	});

	it('returns an external asset selection once and closes once', () => {
		const { actions, dispatch } = recordingDispatch();
		let handedBack = 0;
		showBrowseExternalAssetDialog({
			dispatch,
			path: '/static-assets',
			profileId: 's3',
			onSuccess: () => {
				handedBack += 1;
			}
		});
		const props = actions[0].payload as { props?: { onSuccess?: (items: unknown[]) => void } };
		props.props?.onSuccess?.([{ path: 'bucket/a.png' }]);
		assertClosedOnce(actions, handedBack);
	});

	it('returns a search selection once and closes once', () => {
		const { actions, dispatch } = recordingDispatch();
		let handedBack = 0;
		showSearchDialog({
			dispatch,
			path: '/site/website',
			onAcceptSelection: () => {
				handedBack += 1;
			}
		});
		const props = actions[0].payload as {
			props?: { onAcceptSelection?: (paths: string[], items: unknown[]) => void };
		};
		props.props?.onAcceptSelection?.(['/site/website/index.xml'], []);
		assertClosedOnce(actions, handedBack);
	});

	it('returns a single-file upload once and closes once', () => {
		const { actions, dispatch } = recordingDispatch();
		let handedBack = 0;
		showSingleFileUploadDialog({
			dispatch,
			siteId: 'editorial',
			path: '/static-assets',
			onUploadComplete: () => {
				handedBack += 1;
			}
		});
		const props = actions[0].payload as { props?: { onUploadComplete?: (result: unknown) => void } };
		props.props?.onUploadComplete?.({ path: '/static-assets/a.png' });
		assertClosedOnce(actions, handedBack);
	});

	it('returns an external upload once and closes once', () => {
		const { actions, dispatch } = recordingDispatch();
		let handedBack = 0;
		showExternalAssetUploadDialog({
			dispatch,
			path: '/static-assets',
			profileId: 's3',
			onUploadComplete: () => {
				handedBack += 1;
			}
		});
		const props = actions[0].payload as { props?: { onUploadComplete?: (result: unknown) => void } };
		props.props?.onUploadComplete?.({ path: 'bucket/a.png' });
		assertClosedOnce(actions, handedBack);
	});

	it('returns a cropped image once and closes once', () => {
		const { actions, dispatch } = recordingDispatch();
		let handedBack = 0;
		showImageCropDialog({
			dispatch,
			path: '/static-assets/a.png',
			onCrop: () => {
				handedBack += 1;
			}
		});
		const props = actions[0].payload as { props?: { onCrop?: (blob: Blob, newPath?: string) => void } };
		props.props?.onCrop?.(new Blob(['image']), '/static-assets/a.png');
		assertClosedOnce(actions, handedBack);
	});
});
