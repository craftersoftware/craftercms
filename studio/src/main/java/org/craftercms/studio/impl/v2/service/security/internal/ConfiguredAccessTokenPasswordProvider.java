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

import org.craftercms.studio.api.v2.service.security.AccessTokenPasswordProvider;

import java.beans.ConstructorProperties;

import static java.lang.String.format;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.apache.commons.lang3.StringUtils.isBlank;

/**
 * Default {@link AccessTokenPasswordProvider} backed by configured Studio properties.
 */
public class ConfiguredAccessTokenPasswordProvider implements AccessTokenPasswordProvider {

	/**
	 * HMAC-SHA512 requires a key of at least 512 bits.
	 */
	public static final int MIN_SIGN_PASSWORD_BYTES = 64;

	public static final String SIGN_PASSWORD_PROPERTY = "studio.security.token.password.sign";
	public static final String ENCRYPT_PASSWORD_PROPERTY = "studio.security.token.password.encrypt";

	private final String signPassword;
	private final String encryptPassword;

	@ConstructorProperties({"signPassword", "encryptPassword"})
	public ConfiguredAccessTokenPasswordProvider(String signPassword, String encryptPassword) {
		this.signPassword = signPassword;
		this.encryptPassword = encryptPassword;
	}

	@Override
	public String getSignPassword() {
		if (isBlank(signPassword) || signPassword.contains("${")
			|| signPassword.getBytes(UTF_8).length < MIN_SIGN_PASSWORD_BYTES) {
			throw new IllegalStateException(format(
				"%s must be configured (not blank or an unresolved placeholder) and at least %d bytes long",
				SIGN_PASSWORD_PROPERTY, MIN_SIGN_PASSWORD_BYTES));
		}
		return signPassword;
	}

	@Override
	public String getEncryptPassword() {
		if (isBlank(encryptPassword) || encryptPassword.contains("${")) {
			throw new IllegalStateException(format(
				"%s must be configured (not blank or an unresolved placeholder)",
				ENCRYPT_PASSWORD_PROPERTY));
		}
		return encryptPassword;
	}

}
