/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

// Registers Studio's own components and icons in the component registry. MUI icon ids (`@mui/icons-material/...`) are
// not registered here, with the exception of the few that the global menu renders on every page (globalMenuIcons.ts): the
// registry resolves the others on demand from env/iconLoaders.ts (see utils/componentRegistry.ts).

import { components, icons } from './studioUI';
import { components as registry } from '../utils/constants';
import { globalMenuIcons } from './globalMenuIcons';

// To prevent running registration more than once.
let registered = false;

export const registerComponents = () => {
	if (registered) {
		return false;
	}
	registered = true;
	Object.entries(components).forEach(([name, component]) => {
		if (name === 'LegacySiteDashboard') {
			registry.set('craftercms.components.Dashboard', component);
		}
		registry.set(`craftercms.components.${name}`, component);
	});
	Object.entries(icons).forEach(([name, component]) => {
		registry.set(`craftercms.icons.${name}`, component);
	});
	// Registered as plain entries so that the Projects page sidebar does not load the icon table (W11, L180).
	Object.entries(globalMenuIcons).forEach(([id, icon]) => {
		registry.set(id, icon);
	});
	return true;
};
