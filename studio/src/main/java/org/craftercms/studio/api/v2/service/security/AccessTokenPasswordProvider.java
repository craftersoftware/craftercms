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

package org.craftercms.studio.api.v2.service.security;

/**
 * Provides the signing and encryption passwords used for Studio access tokens.
 * Cluster profiles can replace the default bean with a shared provider.
 */
public interface AccessTokenPasswordProvider {

	/**
	 * Returns the password used to sign access tokens.
	 *
	 * @return the signing password
	 */
	String getSignPassword();

	/**
	 * Returns the password used to encrypt access tokens.
	 *
	 * @return the encryption password
	 */
	String getEncryptPassword();

}
