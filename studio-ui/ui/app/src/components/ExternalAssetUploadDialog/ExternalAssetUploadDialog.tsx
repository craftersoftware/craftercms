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

import { EnhancedDialog, EnhancedDialogProps, useEnhancedDialogContext } from '../EnhancedDialog';
import { FormattedMessage } from 'react-intl';
import React, { useCallback, useId } from 'react';
import { DialogBody } from '../DialogBody';
import useActiveSiteId from '../../hooks/useActiveSiteId';
import { SingleFileUpload } from '../SingleFileUpload';
import useEnv from '../../hooks/useEnv';
import type { Uppy } from 'uppy';
import type { UppyFile, Meta, Body } from '@uppy/core';
import { s3UploadUri, videoTranscodeUri, webDAVUploadUri } from '../../utils/constants';

export interface ExternalAssetUploadDialogBaseProps {
	path: string;
	profileId?: string;
	inputProfileId?: string;
	outputProfileId?: string;
	profileType?: 'aws' | 'webdav';
	fileTypes?: string[];
	transcode?: boolean;
	onUploadStart?(): void;
	onUploadComplete?(result: any): void;
	onUploadError?({ file, error, response }): void;
	onFileAdded?: (file: UppyFile<Meta, Body>, uppy: Uppy<Meta, Body>, callback: () => void) => void;
}

export interface ExternalAssetUploadDialogProps extends ExternalAssetUploadDialogBaseProps, EnhancedDialogProps {}

export interface ExternalAssetUploadDialogBodyProps
	extends ExternalAssetUploadDialogBaseProps, Pick<ExternalAssetUploadDialogProps, 'onClose'> {}

function ExternalAssetUploadDialogBody(props: ExternalAssetUploadDialogBodyProps) {
	const {
		path,
		profileId,
		inputProfileId,
		outputProfileId,
		profileType = 'aws',
		fileTypes,
		transcode,
		onUploadStart,
		onUploadComplete,
		onUploadError,
		onFileAdded
	} = props;
	const { updateSubmittingOrHasPendingChanges } = useEnhancedDialogContext();
	const siteId = useActiveSiteId();
	const { authoringBase } = useEnv();

	const url = `${authoringBase}${profileType === 'aws' ? (transcode ? videoTranscodeUri.replace('{siteId}', siteId) : s3UploadUri.replace('{siteId}', siteId)) : webDAVUploadUri.replace('{siteId}', siteId)}`;
	const onStart = useCallback(() => {
		onUploadStart?.();
		updateSubmittingOrHasPendingChanges({ isSubmitting: true });
	}, [onUploadStart, updateSubmittingOrHasPendingChanges]);

	const onError = useCallback(
		({ file, error, response }) => {
			updateSubmittingOrHasPendingChanges({ isSubmitting: false });

			onUploadError?.({ file, error, response });
		},
		[onUploadError, updateSubmittingOrHasPendingChanges]
	);

	const onComplete = useCallback(
		(result) => {
			updateSubmittingOrHasPendingChanges({ isSubmitting: false });
			onUploadComplete?.(result);
		},
		[onUploadComplete, updateSubmittingOrHasPendingChanges]
	);
	const formId = `external_asset_upload_form_${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

	return (
		<>
			<DialogBody sx={{ p: 4 }}>
				<form id={formId}>
					<input type="hidden" name="siteId" value={siteId} />
					{profileId && <input type="hidden" name="profileId" value={profileId} />}
					{inputProfileId && <input type="hidden" name="inputProfileId" value={inputProfileId} />}
					{outputProfileId && <input type="hidden" name="outputProfileId" value={outputProfileId} />}
					<input type="hidden" name="path" value={path} />
					<SingleFileUpload
						site={siteId}
						formTarget={`#${formId}`}
						path={path}
						url={url}
						method="POST"
						fileTypes={fileTypes}
						onUploadStart={onStart}
						onComplete={onComplete}
						onError={onError}
						onFileAdded={onFileAdded}
					/>
				</form>
			</DialogBody>
		</>
	);
}

export function ExternalAssetUploadDialog(props: ExternalAssetUploadDialogProps) {
	const {
		path,
		profileId,
		inputProfileId,
		outputProfileId,
		profileType,
		fileTypes,
		transcode,
		onClose,
		onUploadStart,
		onUploadComplete,
		onUploadError,
		onFileAdded,
		...rest
	} = props;
	return (
		<EnhancedDialog
			title={<FormattedMessage id="words.upload" defaultMessage="Upload" />}
			maxWidth="xs"
			onClose={onClose}
			{...rest}
		>
			<ExternalAssetUploadDialogBody
				path={path}
				profileId={profileId}
				inputProfileId={inputProfileId}
				outputProfileId={outputProfileId}
				profileType={profileType}
				fileTypes={fileTypes}
				transcode={transcode}
				onClose={onClose}
				onUploadStart={onUploadStart}
				onUploadComplete={onUploadComplete}
				onUploadError={onUploadError}
				onFileAdded={onFileAdded}
			/>
		</EnhancedDialog>
	);
}

export default ExternalAssetUploadDialog;
