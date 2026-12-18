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
package org.craftercms.engine.util.spring.security.preview;

import org.craftercms.commons.crypto.TextEncryptor;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class PreviewTokenEncryptorFactoryTest {

	private static final String STRONG_KEY = "placeholder-preview-key-0123456789abcdef";
	private static final String SALT = "placeholder-preview-salt";
	private static final String PREFIX = "CPT-V1#";

	@Test
	public void shortKeyIsRefused() {
		assertThrows(IllegalStateException.class,
				() -> PreviewTokenEncryptorFactory.create("placeholder_short_key", SALT, PREFIX));
	}

	@Test
	public void missingOrUnresolvedKeyIsRefused() {
		assertThrows(IllegalStateException.class, () -> PreviewTokenEncryptorFactory.create(null, SALT, PREFIX));
		assertThrows(IllegalStateException.class, () -> PreviewTokenEncryptorFactory.create(" ", SALT, PREFIX));
		assertThrows(IllegalStateException.class,
				() -> PreviewTokenEncryptorFactory.create("${CRAFTER_PREVIEW_TOKEN_KEY}-padding-to-length", SALT, PREFIX));
	}

	@Test
	public void missingOrUnresolvedSaltIsRefused() {
		assertThrows(IllegalStateException.class, () -> PreviewTokenEncryptorFactory.create(STRONG_KEY, "", PREFIX));
		assertThrows(IllegalStateException.class,
				() -> PreviewTokenEncryptorFactory.create(STRONG_KEY, "${CRAFTER_PREVIEW_TOKEN_SALT}", PREFIX));
	}

	@Test
	public void uniqueKeyRoundTrips() throws Exception {
		TextEncryptor encryptor = PreviewTokenEncryptorFactory.create(STRONG_KEY, SALT, PREFIX);
		assertEquals("user|1|site|2", encryptor.decrypt(encryptor.encrypt("user|1|site|2")));
	}

}
