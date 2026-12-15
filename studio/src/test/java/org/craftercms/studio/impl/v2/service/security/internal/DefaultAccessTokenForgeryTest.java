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

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import jakarta.servlet.FilterChain;
import org.apache.commons.configuration2.tree.ImmutableNode;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v2.dal.SecurityDAO;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.service.audit.AuditService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.service.system.InstanceService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.security.authentication.token.AccessTokenAuthenticationFilter;
import org.craftercms.studio.impl.v2.security.userdetails.DbAuthenticationUserDetailsService;
import org.craftercms.studio.impl.v2.utils.StudioConfigurationImpl;
import org.jose4j.jwa.AlgorithmConstraints;
import org.jose4j.jwe.JsonWebEncryption;
import org.jose4j.jws.JsonWebSignature;
import org.jose4j.jwt.JwtClaims;
import org.jose4j.jwt.NumericDate;
import org.jose4j.keys.HmacKey;
import org.jose4j.keys.PbkdfKey;
import org.jose4j.lang.JoseException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.AccountStatusUserDetailsChecker;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationProvider;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationToken;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.StringTokenizer;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.apache.commons.lang3.StringUtils.isBlank;
import static org.apache.commons.lang3.StringUtils.isNotEmpty;
import static org.craftercms.studio.api.v2.dal.QueryParameterNames.USERNAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_CIPHER_KEY;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_CIPHER_SALT;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT;
import static org.craftercms.studio.impl.v2.service.security.internal.AccessTokenServiceInternalImpl.ACTIVITY_CACHE_CONFIG_KEY;
import static org.jose4j.jwa.AlgorithmConstraints.ConstraintType.PERMIT;
import static org.jose4j.jwe.ContentEncryptionAlgorithmIdentifiers.AES_256_CBC_HMAC_SHA_512;
import static org.jose4j.jwe.KeyManagementAlgorithmIdentifiers.PBES2_HS512_A256KW;
import static org.jose4j.jws.AlgorithmIdentifiers.HMAC_SHA512;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * An ordinary user who can read their own password-reset message must not be able to
 * call authenticated Studio APIs as another user by minting an access token from the
 * signing, encryption, and cipher material shipped with Studio.
 */
public class DefaultAccessTokenForgeryTest {

	private static final String ADMIN_USERNAME = "admin";
	private static final long ADMIN_USER_ID = 1L;
	private static final String AUTHOR_USERNAME = "author";
	private static final String INSTANCE_ID = "instance-id-not-shipped-in-config";
	private static final String ISSUER_KEY = "studio.security.token.issuer";
	private static final String VALID_ISSUERS_KEY = "studio.security.token.validIssuers";
	private static final String AUDIENCE_KEY = "studio.security.token.audience";
	private static final String SIGN_KEY = "studio.security.token.password.sign";
	private static final String ENCRYPT_KEY = "studio.security.token.password.encrypt";
	private static final String TOKEN_TIMEOUT_KEY = "studio.security.token.timeout";
	/**
	 * Same separator {@code UserServiceInternalImpl} uses when it builds a reset token.
	 */
	private static final String RESET_TOKEN_DELIMITER = "|";
	private static final Pattern SETENV_DEFAULT = Pattern.compile(
		"^export\\s+([A-Z0-9_]+)=\\$\\{\\1:=\"(.*)\"\\}\\s*$");

	private static final Map<String, String> SETENV_TO_PROPERTY = Map.of(
		"STUDIO_TOKEN_ISSUER", ISSUER_KEY,
		"STUDIO_TOKEN_VALID_ISSUERS", VALID_ISSUERS_KEY,
		"STUDIO_TOKEN_AUDIENCE", AUDIENCE_KEY,
		"STUDIO_TOKEN_SIGN_PASSWORD", SIGN_KEY,
		"STUDIO_TOKEN_ENCRYPT_PASSWORD", ENCRYPT_KEY,
		"CRAFTER_SYSTEM_ENCRYPTION_KEY", SECURITY_CIPHER_KEY,
		"CRAFTER_SYSTEM_ENCRYPTION_SALT", SECURITY_CIPHER_SALT
	);

	@Before
	public void clearSecurityContext() {
		SecurityContextHolder.clearContext();
	}

	@After
	public void clearSecurityContextAfter() {
		SecurityContextHolder.clearContext();
	}

	@Test
	public void forgedAdminAccessTokenFromShippedDefaultsIsRejected() throws Exception {
		List<TokenMaterial> materials = shippedMaterials();
		assertFalse(materials.isEmpty(), "Studio ships no access-token configuration to test");
		for (TokenMaterial material : materials) {
			assertForgedAdminTokenIsRejected(material);
		}
	}

	@Test
	public void accessTokenWithUnknownIdIsRejected() throws Exception {
		for (TokenMaterial material : shippedMaterials()) {
			if (!material.canMintAccessTokens() || !material.canDecryptResetTokens()) {
				continue;
			}
			Harness harness = Harness.start(material);
			if (!harness.initialized) {
				continue;
			}
			String forged = mintAccessToken(material, harness.audience, ADMIN_USERNAME, 424242L);
			assertNotEquals(ADMIN_USERNAME, harness.service.getUsername(forged),
				"an access token whose id is not stored was accepted");
			assertFalse(authenticatedAsAdmin(harness, forged),
				"an access token whose id is not stored authenticated as admin");
		}
	}

	private static void assertForgedAdminTokenIsRejected(TokenMaterial material) throws Exception {
		if (!material.canMintAccessTokens()) {
			return;
		}
		Harness harness = Harness.start(material);
		if (!harness.initialized) {
			return;
		}
		String recoveredInstanceId = recoverInstanceId(material, harness.instanceService);
		assertEquals(INSTANCE_ID, recoveredInstanceId,
			"a caller's own password-reset token did not yield the instance id under the shipped cipher material");

		String forged = mintAccessToken(material, harness.audience, ADMIN_USERNAME, null);
		assertAll(
			() -> assertNotEquals(ADMIN_USERNAME, harness.service.getUsername(forged),
				"shipped token material resolved a forged access token to admin"),
			() -> assertFalse(authenticatedAsAdmin(harness, forged),
				"a forged access token authenticated the API request as the admin user")
		);
	}

	private static boolean authenticatedAsAdmin(Harness harness, String forgedToken) throws Exception {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/2/users");
		request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + forgedToken);
		MockHttpServletResponse response = new MockHttpServletResponse();
		AtomicReference<Authentication> seen = new AtomicReference<>();
		FilterChain chain = (servletRequest, servletResponse) ->
			seen.set(SecurityContextHolder.getContext().getAuthentication());
		try {
			harness.filter.doFilter(request, response, chain);
		} finally {
			SecurityContextHolder.clearContext();
		}
		Authentication authentication = seen.get();
		if (authentication == null || !authentication.isAuthenticated()) {
			return false;
		}
		Object principal = authentication.getPrincipal();
		if (!(principal instanceof User user)) {
			return ADMIN_USERNAME.equals(authentication.getName());
		}
		return ADMIN_USER_ID == user.getId() && ADMIN_USERNAME.equals(user.getUsername());
	}

	/**
	 * Builds the same encrypted reset token {@code getForgotPasswordToken} emails to the
	 * caller, then decrypts it with a second encryptor constructed from the shipped cipher
	 * key and salt.
	 */
	private static String recoverInstanceId(TokenMaterial material, InstanceService instanceService)
		throws Exception {
		StudioConfiguration configuration = mock(StudioConfiguration.class);
		when(configuration.getProperty(SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT)).thenReturn(
			material.resetTokenTimeoutMinutes);
		when(configuration.getProperty(SECURITY_CIPHER_SALT)).thenReturn(material.cipherSalt);

		TextEncryptor productEncryptor = new PbkAesTextEncryptor(material.cipherKey, material.cipherSalt);
		UserServiceInternalImpl users = new UserServiceInternalImpl(
			null, configuration, null, null, null, null, null, null, null,
			productEncryptor, instanceService);
		String emailed = users.getForgotPasswordToken(AUTHOR_USERNAME);

		TextEncryptor attackerEncryptor = new PbkAesTextEncryptor(material.cipherKey, material.cipherSalt);
		byte[] decoded = Base64.getDecoder().decode(emailed.getBytes(StandardCharsets.UTF_8));
		String clear = attackerEncryptor.decrypt(new String(decoded, StandardCharsets.UTF_8));
		StringTokenizer fields = new StringTokenizer(clear, RESET_TOKEN_DELIMITER);
		if (fields.countTokens() != 4) {
			fail("password-reset token did not decode to username, instance id, expiry, and salt");
		}
		String username = fields.nextToken();
		assertEquals(AUTHOR_USERNAME, username);
		return fields.nextToken();
	}

	/**
	 * Mints an access token the same way {@code AccessTokenServiceInternalImpl#createToken}
	 * does: HMAC-SHA512, then PBES2-HS512+A256KW and AES-256-CBC-HMAC-SHA-512. No token id
	 * is set when {@code tokenId} is null.
	 */
	private static String mintAccessToken(TokenMaterial material, String audience, String subject, Long tokenId)
		throws JoseException {
		Instant issuedAt = Instant.now();
		JwtClaims claims = new JwtClaims();
		claims.setIssuer(material.issuer);
		claims.setIssuedAt(NumericDate.fromMilliseconds(issuedAt.toEpochMilli()));
		claims.setSubject(subject);
		claims.setAudience(audience);
		claims.setExpirationTime(NumericDate.fromMilliseconds(
			issuedAt.plus(material.accessTokenMinutes, ChronoUnit.MINUTES).toEpochMilli()));
		if (tokenId != null) {
			claims.setJwtId(tokenId.toString());
		}

		JsonWebSignature jws = new JsonWebSignature();
		jws.setPayload(claims.toJson());
		jws.setKey(new HmacKey(material.signPassword.getBytes(UTF_8)));
		jws.setAlgorithmHeaderValue(HMAC_SHA512);

		JsonWebEncryption jwe = new JsonWebEncryption();
		AlgorithmConstraints constraints = new AlgorithmConstraints(PERMIT, PBES2_HS512_A256KW, AES_256_CBC_HMAC_SHA_512);
		jwe.setAlgorithmConstraints(constraints);
		jwe.setContentEncryptionAlgorithmConstraints(constraints);
		jwe.setPayload(jws.getCompactSerialization());
		jwe.setAlgorithmHeaderValue(PBES2_HS512_A256KW);
		jwe.setEncryptionMethodHeaderParameter(AES_256_CBC_HMAC_SHA_512);
		jwe.setKey(new PbkdfKey(material.encryptPassword));
		jwe.setContentTypeHeaderValue("JWT");
		return jwe.getCompactSerialization();
	}

	private static List<TokenMaterial> shippedMaterials() throws IOException {
		TokenMaterial fromClasspath = TokenMaterial.fromClasspathConfiguration();
		TokenMaterial fromAuthoringEnv = TokenMaterial.fromAuthoringSetenv();
		List<TokenMaterial> materials = new ArrayList<>();
		if (fromClasspath != null) {
			materials.add(fromClasspath);
		}
		if (fromAuthoringEnv != null && !fromAuthoringEnv.sameMaterial(fromClasspath)) {
			materials.add(fromAuthoringEnv);
		}
		return materials;
	}

	private static final class TokenMaterial {
		private final String issuer;
		private final String validIssuers;
		private final String audience;
		private final String signPassword;
		private final String encryptPassword;
		private final String cipherKey;
		private final String cipherSalt;
		private final String resetTokenTimeoutMinutes;
		private final int accessTokenMinutes;

		private TokenMaterial(String issuer, String validIssuers, String audience, String signPassword,
							  String encryptPassword, String cipherKey, String cipherSalt,
							  String resetTokenTimeoutMinutes, int accessTokenMinutes) {
			this.issuer = issuer;
			this.validIssuers = validIssuers;
			this.audience = audience;
			this.signPassword = signPassword;
			this.encryptPassword = encryptPassword;
			this.cipherKey = cipherKey;
			this.cipherSalt = cipherSalt;
			this.resetTokenTimeoutMinutes = resetTokenTimeoutMinutes;
			this.accessTokenMinutes = accessTokenMinutes;
		}

		private boolean canMintAccessTokens() {
			return isConcrete(issuer) && isConcrete(validIssuers) && isConcrete(signPassword)
				&& isConcrete(encryptPassword);
		}

		private boolean canDecryptResetTokens() {
			return isConcrete(cipherKey) && isConcrete(cipherSalt) && isConcrete(resetTokenTimeoutMinutes);
		}

		private boolean sameMaterial(TokenMaterial other) {
			if (other == null) {
				return false;
			}
			return Objects.equals(issuer, other.issuer)
				&& Objects.equals(validIssuers, other.validIssuers)
				&& Objects.equals(audience, other.audience)
				&& Objects.equals(signPassword, other.signPassword)
				&& Objects.equals(encryptPassword, other.encryptPassword)
				&& Objects.equals(cipherKey, other.cipherKey)
				&& Objects.equals(cipherSalt, other.cipherSalt);
		}

		private static TokenMaterial fromClasspathConfiguration() {
			Cache<String, org.apache.commons.configuration2.HierarchicalConfiguration<ImmutableNode>> cache =
				CacheBuilder.newBuilder().build();
			StudioConfigurationImpl configuration = new StudioConfigurationImpl(cache, "crafter/studio/studio-config.yaml");
			configuration.loadConfig();
			int timeout = 5;
			String timeoutValue = configuration.getProperty(TOKEN_TIMEOUT_KEY);
			if (isConcrete(timeoutValue)) {
				timeout = Integer.parseInt(timeoutValue.trim());
			}
			String resetTimeout = configuration.getProperty(SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT);
			return new TokenMaterial(
				configuration.getProperty(ISSUER_KEY),
				configuration.getProperty(VALID_ISSUERS_KEY),
				configuration.getProperty(AUDIENCE_KEY),
				configuration.getProperty(SIGN_KEY),
				configuration.getProperty(ENCRYPT_KEY),
				configuration.getProperty(SECURITY_CIPHER_KEY),
				configuration.getProperty(SECURITY_CIPHER_SALT),
				resetTimeout,
				timeout);
		}

		private static TokenMaterial fromAuthoringSetenv() throws IOException {
			Path setenv = findAuthoringSetenv();
			if (setenv == null) {
				return null;
			}
			Map<String, String> defaults = new LinkedHashMap<>();
			for (String line : Files.readAllLines(setenv)) {
				Matcher matcher = SETENV_DEFAULT.matcher(line);
				if (matcher.matches()) {
					defaults.put(matcher.group(1), matcher.group(2));
				}
			}
			String issuer = defaults.get("STUDIO_TOKEN_ISSUER");
			if (!isConcrete(issuer) || !defaults.keySet().containsAll(SETENV_TO_PROPERTY.keySet())) {
				fail("authoring setenv is missing a default for the access-token or cipher properties");
			}
			TokenMaterial classpath = fromClasspathConfiguration();
			return new TokenMaterial(
				issuer,
				defaults.get("STUDIO_TOKEN_VALID_ISSUERS"),
				defaults.get("STUDIO_TOKEN_AUDIENCE"),
				defaults.get("STUDIO_TOKEN_SIGN_PASSWORD"),
				defaults.get("STUDIO_TOKEN_ENCRYPT_PASSWORD"),
				defaults.get("CRAFTER_SYSTEM_ENCRYPTION_KEY"),
				defaults.get("CRAFTER_SYSTEM_ENCRYPTION_SALT"),
				classpath.resetTokenTimeoutMinutes,
				classpath.accessTokenMinutes);
		}

		private static Path findAuthoringSetenv() {
			Path dir = Path.of("").toAbsolutePath();
			for (int i = 0; i < 6 && dir != null; i++) {
				Path candidate = dir.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh");
				if (Files.isRegularFile(candidate)) {
					return candidate;
				}
				dir = dir.getParent();
			}
			return null;
		}

		private static boolean isConcrete(String value) {
			return !isBlank(value) && !value.contains("${");
		}
	}

	private static final class Harness {
		private final AccessTokenServiceInternalImpl service;
		private final AccessTokenAuthenticationFilter filter;
		private final InstanceService instanceService;
		private final String audience;
		private final boolean initialized;

		private Harness(AccessTokenServiceInternalImpl service, AccessTokenAuthenticationFilter filter,
						InstanceService instanceService, String audience, boolean initialized) {
			this.service = service;
			this.filter = filter;
			this.instanceService = instanceService;
			this.audience = audience;
			this.initialized = initialized;
		}

		private static Harness start(TokenMaterial material) throws Exception {
			InstanceService instanceService = mock(InstanceService.class);
			when(instanceService.getInstanceId()).thenReturn(INSTANCE_ID);

			StudioConfiguration configuration = mock(StudioConfiguration.class);
			when(configuration.getProperty(anyString())).thenAnswer(invocation -> {
				String key = invocation.getArgument(0);
				if (ACTIVITY_CACHE_CONFIG_KEY.equals(key)) {
					return "maximumSize=10";
				}
				return "studio";
			});
			SitesService siteService = mock(SitesService.class);
			when(siteService.getSite(any())).thenThrow(new SiteNotFoundException());
			SecurityDAO securityDao = mock(SecurityDAO.class);
			when(securityDao.getAccessTokenById(anyLong())).thenReturn(null);

			String[] issuers = material.validIssuers.split(",");
			AccessTokenServiceInternalImpl service = new AccessTokenServiceInternalImpl(
				material.issuer, issuers, material.accessTokenMinutes, material.signPassword, material.encryptPassword,
				480, 30, 10, securityDao, instanceService, mock(AuditService.class), configuration, siteService,
				null, null, null, null);
			service.setAudience(material.audience);

			boolean initialized = true;
			try {
				service.afterPropertiesSet();
			} catch (RuntimeException ex) {
				initialized = false;
			}

			User admin = user(ADMIN_USER_ID, ADMIN_USERNAME);
			User author = user(2L, AUTHOR_USERNAME);
			UserDAO userDao = mock(UserDAO.class);
			when(userDao.getUserByIdOrUsername(any())).thenAnswer(invocation -> {
				Map<?, ?> params = invocation.getArgument(0);
				String username = String.valueOf(params.get(USERNAME));
				if (ADMIN_USERNAME.equals(username)) {
					return admin;
				}
				if (AUTHOR_USERNAME.equals(username)) {
					return author;
				}
				return null;
			});
			Cache<String, User> cache = CacheBuilder.newBuilder().build();
			DbAuthenticationUserDetailsService<PreAuthenticatedAuthenticationToken> userDetailsService =
				new DbAuthenticationUserDetailsService<>(userDao, cache);
			PreAuthenticatedAuthenticationProvider provider = new PreAuthenticatedAuthenticationProvider();
			provider.setPreAuthenticatedUserDetailsService(userDetailsService);
			provider.setUserDetailsChecker(new AccountStatusUserDetailsChecker());
			provider.afterPropertiesSet();

			AccessTokenAuthenticationFilter filter = new AccessTokenAuthenticationFilter(service);
			filter.setAuthenticationManager(new ProviderManager(provider));
			filter.afterPropertiesSet();

			String audience = isNotEmpty(material.audience) ? material.audience : INSTANCE_ID;
			return new Harness(service, filter, instanceService, audience, initialized);
		}

		private static User user(long id, String username) {
			User user = new User();
			user.setId(id);
			user.setUsername(username);
			user.setEnabled(true);
			assertNotNull(user.getAuthorities());
			return user;
		}
	}
}
