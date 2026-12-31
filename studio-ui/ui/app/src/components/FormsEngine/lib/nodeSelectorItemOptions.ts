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

import type { ContentTypeField } from '../../../models/ContentType';
import { getPropertyValue } from './fieldPropertyUtils';

/**
 * The field options written onto the items the field adds or edits. The content type parser stores them in
 * `field.properties`.
 */
export function getNodeSelectorItemOptions(field: ContentTypeField): {
	disableFlattening: boolean;
	useSingleValueFilename: boolean;
	useMVS: boolean;
} {
	return {
		disableFlattening: getPropertyValue(field.properties, 'disableFlattening', false) as boolean,
		useSingleValueFilename: getPropertyValue(field.properties, 'useSingleValueFilename', false) as boolean,
		useMVS: getPropertyValue(field.properties, 'useMVS', false) as boolean
	};
}

export type FileMetadata = {
	fileType_smv?: string;
	fileSize_smv?: number;
	fileType_mvs?: string;
	fileType_s?: string;
	fileSize_s?: number;
};

/**
 * Returns an object with the appropriate file metadata fields based on the configuration.
 * @param fileType {string} - The file type (e.g., 'jpg', 'png').
 * @param fileSize {number} - The file size (e.g., 2048).
 * @param useSingleValueFilename {boolean} - Whether single value filename is used.
 * @param useMVS {boolean} - Whether multi-value support is used.
 * @returns {FileMetadata} An object containing the appropriate file metadata fields.
 * */
export function getFileMetaData({
	fileType,
	fileSize,
	useSingleValueFilename,
	useMVS
}: {
	fileType: string;
	fileSize?: number;
	useSingleValueFilename: boolean;
	useMVS: boolean;
}): FileMetadata {
	const metaData: FileMetadata = {};
	if (!useSingleValueFilename && !useMVS) {
		metaData['fileType_smv'] = fileType;
		if (fileSize) metaData['fileSize_smv'] = fileSize;
	} else if (useMVS) {
		metaData['fileType_mvs'] = fileType;
		if (fileSize) metaData['fileSize_s'] = fileSize;
	} else if (useSingleValueFilename) {
		metaData['fileType_s'] = fileType;
		if (fileSize) metaData['fileSize_s'] = fileSize;
	}
	return metaData;
}
