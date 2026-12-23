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
package org.craftercms.studio.impl.v2.service.security.internal;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class ConfiguredAccessTokenPasswordProviderTest {

	private static final String VALID_SIGN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
	private static final String VALID_ENCRYPT = "fedcba9876543210fedcba9876543210";

	@Test
	public void returnsConfiguredPasswordsWhenValid() {
		ConfiguredAccessTokenPasswordProvider provider =
			new ConfiguredAccessTokenPasswordProvider(VALID_SIGN, VALID_ENCRYPT);
		assertEquals(VALID_SIGN, provider.getSignPassword());
		assertEquals(VALID_ENCRYPT, provider.getEncryptPassword());
	}

	@Test
	public void rejectsBlankShortOrUnresolvedSignPassword() {
		for (String invalid : new String[]{null, "", "   ", "short", "${env:STUDIO_JWT_SIGN_PASSWORD}"}) {
			ConfiguredAccessTokenPasswordProvider badSign =
				new ConfiguredAccessTokenPasswordProvider(invalid, VALID_ENCRYPT);
			assertThrows(IllegalStateException.class, badSign::getSignPassword);
		}
	}

	@Test
	public void rejectsBlankOrUnresolvedEncryptPassword() {
		for (String invalid : new String[]{null, "", "   ", "${env:STUDIO_JWT_ENCRYPT_PASSWORD}"}) {
			ConfiguredAccessTokenPasswordProvider badEnc =
				new ConfiguredAccessTokenPasswordProvider(VALID_SIGN, invalid);
			assertThrows(IllegalStateException.class, badEnc::getEncryptPassword);
		}
	}
}
