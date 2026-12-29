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

import java.beans.ConstructorProperties;

import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import static org.apache.commons.lang3.StringUtils.isBlank;
import static org.apache.commons.lang3.StringUtils.trimToEmpty;

/**
 * {@link PbkAesTextEncryptor} wrapper for keys that must be configured per installation. When the password or salt is
 * missing, unresolved, or shorter than the required length, encrypt and decrypt calls fail instead of proceeding with
 * an unconfigured or short value. The application still starts so components that do not use this encryptor continue
 * working.
 */
public class RequiredSecretTextEncryptor implements TextEncryptor {

	private static final Logger logger = LoggerFactory.getLogger(RequiredSecretTextEncryptor.class);

	public static final int DEFAULT_MIN_PASSWORD_LENGTH = 32;
	public static final int DEFAULT_MIN_SALT_LENGTH = 16;

	private final String name;
	private final TextEncryptor actualTextEncryptor;

	@ConstructorProperties({"name", "password", "salt", "noEncodePrefix"})
	public RequiredSecretTextEncryptor(String name, String password, String salt, String noEncodePrefix)
			throws CryptoException {
		this(name, password, salt, noEncodePrefix, DEFAULT_MIN_PASSWORD_LENGTH, DEFAULT_MIN_SALT_LENGTH);
	}

	@ConstructorProperties({"name", "password", "salt", "noEncodePrefix", "minPasswordLength", "minSaltLength"})
	public RequiredSecretTextEncryptor(String name, String password, String salt, String noEncodePrefix,
									   int minPasswordLength, int minSaltLength) throws CryptoException {
		this.name = name;
		String trimmedPassword = trimToEmpty(password);
		String trimmedSalt = trimToEmpty(salt);
		if (isUnresolved(trimmedPassword) || trimmedPassword.length() < minPasswordLength ||
				isUnresolved(trimmedSalt) || trimmedSalt.length() < minSaltLength) {
			boolean unused = isBlank(trimmedPassword) && isBlank(trimmedSalt);
			String message = "The {} key and salt are not configured or are too short (the key needs at least {} " +
					"characters and the salt at least {}). Set a unique random key and salt for this installation; " +
					"until then every {} operation will be refused.";
			if (unused) {
				logger.warn(message, name, minPasswordLength, minSaltLength, name);
			} else {
				logger.error(message, name, minPasswordLength, minSaltLength, name);
			}
			actualTextEncryptor = null;
		} else {
			actualTextEncryptor = new PbkAesTextEncryptor(trimmedPassword, trimmedSalt, noEncodePrefix);
		}
	}

	private static boolean isUnresolved(String value) {
		return isBlank(value) || value.contains("${");
	}

	/**
	 * @return true if a usable key and salt were configured
	 */
	public boolean isConfigured() {
		return actualTextEncryptor != null;
	}

	@Override
	public String encrypt(String clear) throws CryptoException {
		return getActualTextEncryptor().encrypt(clear);
	}

	@Override
	public String decrypt(String encrypted) throws CryptoException {
		return getActualTextEncryptor().decrypt(encrypted);
	}

	private TextEncryptor getActualTextEncryptor() throws CryptoException {
		if (actualTextEncryptor == null) {
			throw new CryptoException("The " + name + " key and salt are not configured for this installation");
		}
		return actualTextEncryptor;
	}

}
