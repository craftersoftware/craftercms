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
package org.craftercms.commons.http;

import org.craftercms.commons.exceptions.InvalidManagementTokenException;
import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class ManagementTokenUtilsTest {

	private static final String CUSTOM_TOKEN = "per-install-token-0123456789abcdef";

	@Test
	public void matchesValidConfiguredToken() throws Exception {
		assertTrue(ManagementTokenUtils.matches(CUSTOM_TOKEN, CUSTOM_TOKEN));
		ManagementTokenUtils.validateToken(CUSTOM_TOKEN, CUSTOM_TOKEN);
	}

	@Test
	public void rejectsMismatchedOrMissingToken() {
		assertFalse(ManagementTokenUtils.matches(null, CUSTOM_TOKEN));
		assertFalse(ManagementTokenUtils.matches("other-token", CUSTOM_TOKEN));
		assertThrows(InvalidManagementTokenException.class,
			() -> ManagementTokenUtils.validateToken("other-token", CUSTOM_TOKEN));
	}

	@Test
	public void rejectsBlankAndLegacyDefaultConfiguredTokens() {
		for (String unusable : new String[]{null, "", "   ", "defaultManagementToken", "defaultSiteManagementToken"}) {
			assertFalse(ManagementTokenUtils.isUsableConfiguredToken(unusable));
			assertFalse(ManagementTokenUtils.matches(unusable, unusable));
			assertThrows(InvalidManagementTokenException.class,
				() -> ManagementTokenUtils.validateToken(unusable, unusable));
		}
	}
}
