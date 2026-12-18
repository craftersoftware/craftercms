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

public class PbkAesTextEncryptorTest {

	private static final String KEY = "placeholder-key";
	private static final String SALT = "placeholder-salt";

	@Test
	public void encryptsAndDecryptsWithConfiguredKeyAndSalt() throws CryptoException {
		PbkAesTextEncryptor encryptor = new PbkAesTextEncryptor(KEY, SALT);
		assertEquals("placeholder-value", encryptor.decrypt(encryptor.encrypt("placeholder-value")));
	}

	@Test
	public void refusesToWorkWithoutKeyOrSalt() throws CryptoException {
		assertUnconfigured(new PbkAesTextEncryptor(null, SALT));
		assertUnconfigured(new PbkAesTextEncryptor(KEY, null));
		assertUnconfigured(new PbkAesTextEncryptor("", SALT));
		assertUnconfigured(new PbkAesTextEncryptor(KEY, " "));
	}

	@Test
	public void refusesToWorkWithUnresolvedPlaceholders() throws CryptoException {
		assertUnconfigured(new PbkAesTextEncryptor("${env:CRAFTER_ENCRYPTION_KEY}", SALT));
		assertUnconfigured(new PbkAesTextEncryptor(KEY, "${CRAFTER_ENCRYPTION_SALT}"));
	}

	private static void assertUnconfigured(PbkAesTextEncryptor encryptor) {
		String ciphertext = PbkAesTextEncryptor.DEFAULT_NO_ENCODE_PREFIX + "AAAA";
		assertThrows(CryptoException.class, () -> encryptor.encrypt("placeholder-value"));
		assertThrows(CryptoException.class, () -> encryptor.decrypt(ciphertext));
	}

}
