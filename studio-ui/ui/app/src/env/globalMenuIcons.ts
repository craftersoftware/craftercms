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

// The MUI icons of the global menu, registered in the component registry when Studio starts (see registerComponents.ts).
//
// MUI icon ids resolve through the lazy icon table (utils/componentRegistry.ts), a 424 KB chunk that W11 keeps off the
// startup path (craftersoftware/craftercms#9658). The first icon id read loads it, and the Projects page sidebar reads
// these ten as soon as the menu arrives, so every visit to the page downloaded the whole table right after the first
// API call (ledger L180). They are a small, fixed set that Studio builds itself, so they are registered as ordinary
// entries, which the registry returns before it looks at the table. The ids, components and rendering are the ones the
// table would give. Cost: the ten icons (about 4 KB raw) are part of startup.
//
// Rejected: a bigger "shell icons" list for other screens. Only the icons a page renders before the user does
// anything belong here; the rest of the app keeps the lazy table.
//
// Typed from `utils/globalMenuIconIds.ts`: a new MUI id there does not compile until it has its component here.

import type { ComponentType } from 'react';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import AccountCircleRounded from '@mui/icons-material/AccountCircleRounded';
import FormatAlignCenterRounded from '@mui/icons-material/FormatAlignCenterRounded';
import LockRounded from '@mui/icons-material/LockRounded';
import PeopleRounded from '@mui/icons-material/PeopleRounded';
import PublicRounded from '@mui/icons-material/PublicRounded';
import SettingsApplicationsRounded from '@mui/icons-material/SettingsApplicationsRounded';
import StorageRounded from '@mui/icons-material/StorageRounded';
import SubjectRounded from '@mui/icons-material/SubjectRounded';
import SupervisedUserCircleRounded from '@mui/icons-material/SupervisedUserCircleRounded';
import VpnKeyRounded from '@mui/icons-material/VpnKeyRounded';
import type { GlobalMenuMuiIconId } from '../utils/globalMenuIconIds';

export const globalMenuIcons: Record<GlobalMenuMuiIconId, ComponentType<SvgIconProps>> = {
	'@mui/icons-material/AccountCircleRounded': AccountCircleRounded,
	'@mui/icons-material/FormatAlignCenterRounded': FormatAlignCenterRounded,
	'@mui/icons-material/LockRounded': LockRounded,
	'@mui/icons-material/PeopleRounded': PeopleRounded,
	'@mui/icons-material/PublicRounded': PublicRounded,
	'@mui/icons-material/SettingsApplicationsRounded': SettingsApplicationsRounded,
	'@mui/icons-material/StorageRounded': StorageRounded,
	'@mui/icons-material/SubjectRounded': SubjectRounded,
	'@mui/icons-material/SupervisedUserCircleRounded': SupervisedUserCircleRounded,
	'@mui/icons-material/VpnKeyRounded': VpnKeyRounded
};
