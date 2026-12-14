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

// DO NOT EDIT: generated from src/env/pluginContract.mjs (the contract) and src/env/studioUI.ts (the legacy global)
// by scripts/contractModules.mjs.
// Regenerate with `yarn contract:generate` (ui/app) after changing either file; env/pluginContract.test.ts fails while
// this file is stale. See the "Adding to the contract" section of ui/vite-plugin-studio/README.md.

import * as hooks_useActiveSiteId from '../hooks/useActiveSiteId';
import * as hooks_useActiveSite from '../hooks/useActiveSite';
import * as hooks_useActiveUser from '../hooks/useActiveUser';
import * as hooks_useEnv from '../hooks/useEnv';
import * as hooks_useCurrentPreviewItem from '../hooks/useCurrentPreviewItem';
import * as hooks_usePreviewGuest from '../hooks/usePreviewGuest';
import * as hooks_useContentTypes from '../hooks/useContentTypes';
import * as hooks_useContentTypeList from '../hooks/useContentTypeList';
import * as hooks_useContentItem from '../hooks/useContentItem';
import * as hooks_useRoles from '../hooks/useRoles';
import * as hooks_usePermissionsBySite from '../hooks/usePermissionsBySite';
import * as hooks_useSiteList from '../hooks/useSiteList';
import * as utils_subjects from '../utils/subjects';
import * as utils_dialogs from '../utils/dialogs';
import * as utils_definePlugin from '../utils/definePlugin';
import type { PluginModule } from './modules';

/**
 * The module of each contract path (spec D1). Eager entries are static imports, so they are in the main bundle and
 * a plugin reads them synchronously; `lazy` entries are `React.lazy` wrappers (see the generator).
 */
export const contractModules: Readonly<Record<string, PluginModule>> = {
	'hooks/useActiveSiteId': hooks_useActiveSiteId,
	'hooks/useActiveSite': hooks_useActiveSite,
	'hooks/useActiveUser': hooks_useActiveUser,
	'hooks/useEnv': hooks_useEnv,
	'hooks/useCurrentPreviewItem': hooks_useCurrentPreviewItem,
	'hooks/usePreviewGuest': hooks_usePreviewGuest,
	'hooks/useContentTypes': hooks_useContentTypes,
	'hooks/useContentTypeList': hooks_useContentTypeList,
	'hooks/useContentItem': hooks_useContentItem,
	'hooks/useRoles': hooks_useRoles,
	'hooks/usePermissionsBySite': hooks_usePermissionsBySite,
	'hooks/useSiteList': hooks_useSiteList,
	'utils/subjects': utils_subjects,
	'utils/dialogs': utils_dialogs,
	'utils/definePlugin': utils_definePlugin
};

/**
 * The legacy members (`craftercms.services`, `utils` and `components`, src/env/studioUI.ts) whose file is not the
 * one their key says: `<namespace>/<key>` maps to the path a plugin imports (`services/content` is the file
 * `services/contentApi`). Every other member is at `<namespace>/<key>`, which the registry derives from the global
 * itself, so the main bundle carries only these exceptions. Decision of 14 Dec 2026 (D15 pulled forward from W8).
 */
export const legacyFiles: Readonly<Record<string, string>> = {
	'services/content': 'services/contentApi',
	'components/BrowseExternalAssetDialog': 'components/BrowseS3Dialog',
	'components/FieldInformationDialog': 'components/FieldInformationDialog/FieldInformationDialog',
	'components/FormsEngine': 'components/FormsEngine/FormsEngine',
	'components/FormsEngineDialog': 'components/FormsEngine/FormsEngineDialog',
	'components/PublishCommitDialog': 'components/GitManagement/PublishCommitDialog',
	'components/PullDialog': 'components/GitManagement/PullDialog',
	'components/PushDialog': 'components/GitManagement/PushDialog',
	'components/RepoGrid': 'components/GitManagement/RepoGrid',
	'components/RepoStatus': 'components/GitManagement/RepoStatus',
	'components/RepoStatusConflictDialog': 'components/GitManagement/RepoStatusConflictDialog',
	'components/ImageEditorDialog': 'components/ImageEditorDialog/ImageEditorDialog',
	'components/LogLevelGrid': 'components/LogLevelManagement/LogLevelGrid',
	'components/SiteCardSkeleton': 'components/SiteCard/SiteCardSkeleton',
	'components/SkipToMainContent': 'components/SkipToMainContent/SkipToMainContent',
	'components/StudioMainContent': 'components/SkipToMainContent/StudioMainContent',
	'components/EmbeddedSiteTools': 'components/SiteTools/EmbeddedSiteTools',
	'components/UrlDrivenSiteTools': 'components/SiteTools/UrlDrivenSiteTools',
	'components/SitesGridSkeleton': 'components/SitesGrid/SitesGridSkeleton'
};

/**
 * Files that a legacy member re-exports (`services/content` is part of `services/contentApi`): alias path to the path
 * of that member. The registry serves the member for each alias; see `legacyReexports` in scripts/contractModules.mjs.
 */
export const legacyAliases: Readonly<Record<string, string>> = {
	'services/content': 'services/contentApi',
	'services/contentUpload': 'services/contentApi'
};
