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
package org.craftercms.commons.crypto.impl;

import org.craftercms.commons.crypto.CryptoException;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class PbkAesTextEncryptorTest {

	private static final String PASSWORD = "configured-encryption-password-0123456789";
	private static final String SALT = "configured-salt-0123";

	@Test
	public void encryptsAndDecryptsWithValidPasswordAndSalt() throws Exception {
		PbkAesTextEncryptor encryptor = new PbkAesTextEncryptor(PASSWORD, SALT);
		String encrypted = encryptor.encrypt("sample-value");

		assertTrue(encrypted.startsWith(PbkAesTextEncryptor.DEFAULT_NO_ENCODE_PREFIX));
		assertEquals("sample-value", encryptor.decrypt(encrypted));
	}

	@Test
	public void rejectsBlankOrUnresolvedPassword() {
		for (String invalid : new String[]{null, "", "   ", "${env:CRAFTER_ENCRYPTION_KEY}", "${CRAFTER_ENCRYPTION_KEY}"}) {
			assertThrows(CryptoException.class, () -> new PbkAesTextEncryptor(invalid, SALT));
		}
	}

	@Test
	public void rejectsBlankOrUnresolvedSalt() {
		for (String invalid : new String[]{null, "", "   ", "${env:CRAFTER_ENCRYPTION_SALT}", "${CRAFTER_ENCRYPTION_SALT}"}) {
			assertThrows(CryptoException.class, () -> new PbkAesTextEncryptor(PASSWORD, invalid));
		}
	}

}
