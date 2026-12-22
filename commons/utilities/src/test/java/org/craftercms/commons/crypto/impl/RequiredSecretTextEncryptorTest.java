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
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class RequiredSecretTextEncryptorTest {

	private static final String PREFIX = "TEST-V1#";
	private static final String CONFIGURED_KEY = "placeholder-key-placeholder-key-0123";
	private static final String CONFIGURED_SALT = "placeholder-salt-0123";
	private static final String SHORT_KEY = "short-placeholder-key";

	@Test
	public void encryptsAndDecryptsWithConfiguredKeyAndSalt() throws Exception {
		RequiredSecretTextEncryptor encryptor =
			new RequiredSecretTextEncryptor("test", CONFIGURED_KEY, CONFIGURED_SALT, PREFIX);

		assertTrue(encryptor.isConfigured());
		assertEquals("payload", encryptor.decrypt(encryptor.encrypt("payload")));
		assertEquals("payload", new PbkAesTextEncryptor(CONFIGURED_KEY, CONFIGURED_SALT, PREFIX)
			.decrypt(encryptor.encrypt("payload")));
	}

	@Test
	public void refusesMissingKeyOrSalt() throws Exception {
		assertRefused(new RequiredSecretTextEncryptor("test", null, CONFIGURED_SALT, PREFIX));
		assertRefused(new RequiredSecretTextEncryptor("test", CONFIGURED_KEY, "", PREFIX));
		assertRefused(new RequiredSecretTextEncryptor("test", "   ", "  ", PREFIX));
		assertRefused(new RequiredSecretTextEncryptor("test", "", "", PREFIX));
	}

	@Test
	public void refusesUnresolvedPlaceholders() throws Exception {
		assertRefused(new RequiredSecretTextEncryptor("test", "${UNSET_PREVIEW_TOKEN_KEY_PLACEHOLDER_VARIABLE}",
			"${UNSET_PREVIEW_TOKEN_SALT}", PREFIX));
	}

	@Test
	public void refusesShortKey() throws Exception {
		assertRefused(new RequiredSecretTextEncryptor("test", SHORT_KEY, CONFIGURED_SALT, PREFIX));
	}

	@Test
	public void refusesTokensEncryptedWithAShortKey() throws Exception {
		String encryptedWithShortKey = new PbkAesTextEncryptor(SHORT_KEY, CONFIGURED_SALT, PREFIX).encrypt("payload");
		RequiredSecretTextEncryptor encryptor =
			new RequiredSecretTextEncryptor("test", SHORT_KEY, CONFIGURED_SALT, PREFIX);
		try {
			encryptor.decrypt(encryptedWithShortKey);
			fail("decrypt must fail when the configured key is too short");
		} catch (CryptoException expected) {
			// expected
		}
	}

	private static void assertRefused(RequiredSecretTextEncryptor encryptor) {
		assertFalse(encryptor.isConfigured());
		try {
			encryptor.encrypt("payload");
			fail("encrypt must fail without a usable key and salt");
		} catch (CryptoException expected) {
			// expected
		}
		try {
			encryptor.decrypt(PREFIX + "anything");
			fail("decrypt must fail without a usable key and salt");
		} catch (CryptoException expected) {
			// expected
		}
	}

}
