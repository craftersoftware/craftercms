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

import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;

import static org.apache.commons.lang3.StringUtils.isBlank;

/**
 * Builds the encryptor for preview tokens. Anyone who knows the key can mint a token that grants preview
 * access, so a missing, unresolved or short key (such as a well-known default) is refused at startup.
 */
public final class PreviewTokenEncryptorFactory {

	public static final int MIN_KEY_LENGTH = 32;

	private PreviewTokenEncryptorFactory() {
	}

	public static TextEncryptor create(String key, String salt, String prefix) throws CryptoException {
		if (isUnset(key) || key.trim().length() < MIN_KEY_LENGTH) {
			throw new IllegalStateException("crafter.security.preview.token.key must be set to a unique value of at " +
					"least " + MIN_KEY_LENGTH + " characters shared only by Studio and Engine " +
					"(CRAFTER_PREVIEW_TOKEN_KEY)");
		}
		if (isUnset(salt)) {
			throw new IllegalStateException("crafter.security.preview.token.salt must be set to a unique value " +
					"shared only by Studio and Engine (CRAFTER_PREVIEW_TOKEN_SALT)");
		}
		return new PbkAesTextEncryptor(key, salt, prefix);
	}

	private static boolean isUnset(String value) {
		return isBlank(value) || value.contains("${");
	}

}
