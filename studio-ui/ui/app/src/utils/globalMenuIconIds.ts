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

// The icon ids of the global menu (the Projects page sidebar and the launcher), which Studio itself builds in
// `fetchGlobalMenuItems`. Only ids and no React, so `services/configuration` can import it without pulling the icons
// into whatever imports the service (the shared worker among them). The components for these ids are in
// `env/globalMenuIcons.ts`, typed from this file so that a new id here fails to compile until it has one there.

/** What the server sends as the icon of a global menu item (a Font Awesome class) mapped to the id Studio renders. */
export const legacyToNextMenuIconMap = {
	'fa-sitemap': 'craftercms.icons.Sites',
	'fa-user': '@mui/icons-material/PeopleRounded',
	'fa-users': '@mui/icons-material/SupervisedUserCircleRounded',
	'fa-database': '@mui/icons-material/StorageRounded',
	'fa-bars': '@mui/icons-material/SubjectRounded',
	'fa-level-down': '@mui/icons-material/SettingsApplicationsRounded',
	'fa-align-left': '@mui/icons-material/FormatAlignCenterRounded',
	'fa-globe': '@mui/icons-material/PublicRounded',
	'fa-lock': '@mui/icons-material/LockRounded',
	'fa-key': '@mui/icons-material/VpnKeyRounded'
} as const;

/** The icon of the "Account" item that Studio appends to the menu the server sends. */
export const accountMenuIconId = '@mui/icons-material/AccountCircleRounded';

/** The MUI icon ids of the menu, as in the lazy icon table (`env/iconLoaders.ts`). */
export type GlobalMenuMuiIconId =
	| Extract<(typeof legacyToNextMenuIconMap)[keyof typeof legacyToNextMenuIconMap], `@mui/icons-material/${string}`>
	| typeof accountMenuIconId;
