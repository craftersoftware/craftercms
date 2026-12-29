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

import jakarta.servlet.http.HttpServletRequest;
import org.craftercms.commons.exceptions.InvalidManagementTokenException;
import org.craftercms.commons.rest.ManagementTokenResolver;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Shared checks for the Crafter management token.
 */
public final class ManagementTokenUtils {

	private static final Logger logger = LoggerFactory.getLogger(ManagementTokenUtils.class);

	public static final String INVALID_MANAGEMENT_TOKEN_MESSAGE = "Management authorization failed, invalid token.";

	/**
	 * SHA-256 digests of the legacy default management tokens previously shipped in bundle scripts and
	 * configuration files. A configured token equal to one of these values never authorizes a request.
	 */
	private static final Set<String> SHIPPED_DEFAULT_TOKEN_DIGESTS = Set.of(
		"aac3d0db77f023d2feed63ccd8adad57fa44dcd7d1fee4a690e0f257d1bf2ef2",
		"a9240b40a885e680a1d32481a5eb9ac6b185fe4bd4d81c6c609e13944670626d");

	private static final AtomicBoolean UNUSABLE_TOKEN_WARNED = new AtomicBoolean(false);

	private ManagementTokenUtils() {
	}

	/**
	 * Requires a management token on the request that matches {@code configuredToken}.
	 * The {@code X-Crafter-Management-Token} header is used when present; the {@code token} query parameter is used
	 * only when the header is absent. A blank or wrong header does not fall back to the query value.
	 *
	 * @param request         the current request
	 * @param configuredToken the expected token
	 * @throws InvalidManagementTokenException if the token is missing, blank, or does not match
	 */
	public static void validateToken(HttpServletRequest request, String configuredToken)
		throws InvalidManagementTokenException {
		validateToken(ManagementTokenResolver.resolve(request), configuredToken);
	}

	/**
	 * Requires {@code token} to be present and equal to {@code configuredToken}.
	 *
	 * @param token           the supplied token
	 * @param configuredToken the expected token
	 * @throws InvalidManagementTokenException if the token is missing, blank, or does not match
	 */
	public static void validateToken(String token, String configuredToken) throws InvalidManagementTokenException {

		if (token == null || token.isEmpty() || !matches(token, configuredToken)) {
			throw new InvalidManagementTokenException(INVALID_MANAGEMENT_TOKEN_MESSAGE);
		}
	}

	/**
	 * Compares a supplied token with the configured token using UTF-8 bytes.
	 * A missing token does not match, and nothing matches a configured token that is not usable
	 * (see {@link #isUsableConfiguredToken(String)}).
	 *
	 * @param token           the supplied token
	 * @param configuredToken the expected token
	 * @return true when both values are present, the configured token is usable and their UTF-8 bytes are equal
	 */
	public static boolean matches(String token, String configuredToken) {
		if (token == null || !isUsableConfiguredToken(configuredToken)) {
			return false;
		}
		return MessageDigest.isEqual(
			token.getBytes(StandardCharsets.UTF_8),
			configuredToken.getBytes(StandardCharsets.UTF_8));
	}

	/**
	 * Indicates if {@code configuredToken} may authorize management requests: it must not be blank and must not be
	 * one of the legacy defaults previously shipped with CrafterCMS.
	 *
	 * @param configuredToken the configured token
	 * @return true if the configured token can be used to authorize requests
	 */
	public static boolean isUsableConfiguredToken(String configuredToken) {
		boolean usable = configuredToken != null
			&& !configuredToken.isBlank()
			&& !SHIPPED_DEFAULT_TOKEN_DIGESTS.contains(sha256(configuredToken.trim()));
		if (!usable && UNUSABLE_TOKEN_WARNED.compareAndSet(false, true)) {
			logger.warn("Management token is blank or uses a legacy default value and will not authorize requests. " +
				"Configure a per-installation token via the corresponding management authorizationToken property " +
				"or environment variable (STUDIO_MANAGEMENT_TOKEN, STUDIO_SITE_MANAGEMENT_TOKEN, " +
				"ENGINE_MANAGEMENT_TOKEN, or DEPLOYER_MANAGEMENT_TOKEN).");
		}
		return usable;
	}

	private static String sha256(String value) {
		try {
			MessageDigest digest = MessageDigest.getInstance("SHA-256");
			return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
		} catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException("SHA-256 is not available", e);
		}
	}

}
