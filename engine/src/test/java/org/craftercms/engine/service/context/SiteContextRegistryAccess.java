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
package org.craftercms.engine.service.context;

/**
 * Test-only access to the site registry. Production code keeps the registry protected.
 */
public final class SiteContextRegistryAccess {

	private SiteContextRegistryAccess() {
	}

	public static void register(SiteContextManager manager, String siteName, SiteContext siteContext) {
		manager.contextRegistry.put(siteName, siteContext);
	}

	public static SiteContext registered(SiteContextManager manager, String siteName) {
		return manager.contextRegistry.get(siteName);
	}

	public static void shutdown(SiteContextManager manager) {
		try {
			manager.destroy();
		} finally {
			manager.sitesLock.destroy();
		}
	}
}
