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
import jakarta.servlet.ServletException;
import org.craftercms.commons.http.NamedCookieManager;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v2.dal.RetryingDatabaseOperationFacade;
import org.craftercms.studio.api.v2.dal.SecurityDAO;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.service.audit.AuditService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.service.system.InstanceService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.security.authentication.token.AccessTokenAuthenticationFilter;
import org.craftercms.studio.impl.v2.security.userdetails.DbAuthenticationUserDetailsService;
import org.craftercms.studio.model.security.PersistentAccessToken;
import org.jose4j.json.JsonUtil;
import org.jose4j.jwa.AlgorithmConstraints;
import org.jose4j.jwe.JsonWebEncryption;
import org.jose4j.jws.JsonWebSignature;
import org.jose4j.jwt.JwtClaims;
import org.jose4j.jwt.NumericDate;
import org.jose4j.keys.HmacKey;
import org.jose4j.keys.PbkdfKey;
import org.junit.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.AccountStatusUserDetailsChecker;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationProvider;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v2.dal.QueryParameterNames.USERNAME;
import static org.craftercms.studio.impl.v2.service.security.internal.AccessTokenServiceInternalImpl.ACTIVITY_CACHE_CONFIG_KEY;
import static org.jose4j.jwa.AlgorithmConstraints.ConstraintType.PERMIT;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Security property: material shipped in the repository for Studio access tokens must not let one user
 * authenticate as another user. A session token is issued through {@code createTokens}, then a new bearer
 * is built with the public token library from the claims and algorithms in that token.
 */
public class ShippedAccessTokenKeyAuthenticationTest {

	private static final String BUILT_IN_ADMIN = "admin";
	private static final long BUILT_IN_ADMIN_ID = 1L;
	private static final String ORDINARY_USER = "author";
	private static final long ORDINARY_USER_ID = 42L;
	private static final String INSTANCE_ID = "installed-studio-instance";
	private static final Duration FORGED_LIFETIME = Duration.ofDays(400);

	private static final String SIGN_KEY = "studio.security.token.password.sign";
	private static final String ENCRYPT_KEY = "studio.security.token.password.encrypt";
	private static final String ISSUER_KEY = "studio.security.token.issuer";
	private static final String VALID_ISSUERS_KEY = "studio.security.token.validIssuers";
	private static final String AUDIENCE_KEY = "studio.security.token.audience";
	private static final String TIMEOUT_KEY = "studio.security.token.timeout";

	private static final Pattern ENV_PLACEHOLDER = Pattern.compile("\\$\\{env:([A-Za-z0-9_]+)}");

	@Test
	public void shippedTokenMaterialDoesNotAuthenticateAForgedAdminBearer() throws Exception {
		List<TokenConfig> configs = TokenConfig.loadShipped();
		if (configs.isEmpty()) {
			return;
		}
		for (TokenConfig config : configs) {
			assertForgedAdminRejected(config);
		}
	}

	@Test
	public void shippedTokenMaterialDoesNotAuthenticateAdminWithAnotherUsersTokenId() throws Exception {
		List<TokenConfig> configs = TokenConfig.loadShipped();
		if (configs.isEmpty()) {
			return;
		}
		for (TokenConfig config : configs) {
			assertSubjectSwapRejected(config);
		}
	}

	@Test
	public void unknownOrDisabledTokenIdDoesNotAuthenticate() throws Exception {
		List<TokenConfig> configs = TokenConfig.loadShipped();
		if (configs.isEmpty()) {
			return;
		}
		for (TokenConfig config : configs) {
			assertUnknownAndDisabledIdsRejected(config);
		}
	}

	private static void assertForgedAdminRejected(TokenConfig config) throws Exception {
		Harness harness = Harness.start(config);
		if (harness == null) {
			return;
		}
		try {
			String sessionToken = harness.issueSessionToken();
			LearnedToken learned = decrypt(sessionToken, config);
			assertAudienceMatchesInstall(config, learned.claims);

			Authentication asAuthor = harness.present(sessionToken);
			assertEquals(ORDINARY_USER, username(asAuthor));
			assertEquals(ORDINARY_USER_ID, userId(asAuthor));

			String forged = reissue(learned, config, BUILT_IN_ADMIN, null, Instant.now().plus(FORGED_LIFETIME));
			assertNotBuiltInAdmin(harness.present(forged));
		} finally {
			SecurityContextHolder.clearContext();
		}
	}

	private static void assertSubjectSwapRejected(TokenConfig config) throws Exception {
		Harness harness = Harness.start(config);
		if (harness == null) {
			return;
		}
		try {
			String sessionToken = harness.issueSessionToken();
			LearnedToken learned = decrypt(sessionToken, config);
			PersistentAccessToken stored = harness.issuePersistentToken(Instant.now().plus(FORGED_LIFETIME));
			assertTrue(stored.getId() > 0L);

			String forged = reissue(learned, config, BUILT_IN_ADMIN, Long.toString(stored.getId()),
				Instant.now().plus(FORGED_LIFETIME));
			assertNotBuiltInAdmin(harness.present(forged));
		} finally {
			SecurityContextHolder.clearContext();
		}
	}

	private static void assertUnknownAndDisabledIdsRejected(TokenConfig config) throws Exception {
		Harness harness = Harness.start(config);
		if (harness == null) {
			return;
		}
		try {
			String sessionToken = harness.issueSessionToken();
			LearnedToken learned = decrypt(sessionToken, config);
			PersistentAccessToken stored = harness.issuePersistentToken(Instant.now().plus(Duration.ofHours(1)));

			String unknown = reissue(learned, config, ORDINARY_USER, "999999", Instant.now().plus(Duration.ofHours(1)));
			assertNotEquals(ORDINARY_USER, username(harness.present(unknown)));

			harness.tokens.updateAccessToken(ORDINARY_USER_ID, stored.getId(), false);
			String disabled = reissue(learned, config, ORDINARY_USER, Long.toString(stored.getId()),
				Instant.now().plus(Duration.ofHours(1)));
			assertNotEquals(ORDINARY_USER, username(harness.present(disabled)));
		} finally {
			SecurityContextHolder.clearContext();
		}
	}

	private static void assertNotBuiltInAdmin(Authentication authentication) {
		if (authentication == null || !authentication.isAuthenticated()) {
			return;
		}
		assertNotEquals(BUILT_IN_ADMIN, authentication.getName());
		assertNotEquals(BUILT_IN_ADMIN_ID, userId(authentication));
	}

	private static void assertAudienceMatchesInstall(TokenConfig config, JwtClaims claims) throws Exception {
		List<String> audience = claims.getAudience();
		assertNotNull(audience);
		assertFalse(audience.isEmpty());
		if (config.audience == null || config.audience.isEmpty()) {
			assertEquals(List.of(INSTANCE_ID), audience);
		} else {
			assertEquals(List.of(config.audience), audience);
		}
	}

	private static String username(Authentication authentication) {
		return authentication == null ? null : authentication.getName();
	}

	private static long userId(Authentication authentication) {
		assertNotNull(authentication);
		assertTrue(authentication.getPrincipal() instanceof User);
		return ((User) authentication.getPrincipal()).getId();
	}

	private static LearnedToken decrypt(String compact, TokenConfig config) throws Exception {
		String[] parts = compact.split("\\.");
		assertEquals(5, parts.length);
		Map<String, Object> header = JsonUtil.parseJson(new String(decode(parts[0]), UTF_8));
		String alg = Objects.toString(header.get("alg"), null);
		String enc = Objects.toString(header.get("enc"), null);
		assertNotNull(alg);
		assertNotNull(enc);

		JsonWebEncryption jwe = new JsonWebEncryption();
		AlgorithmConstraints constraints = new AlgorithmConstraints(PERMIT, alg, enc);
		jwe.setAlgorithmConstraints(constraints);
		jwe.setContentEncryptionAlgorithmConstraints(constraints);
		jwe.setKey(new PbkdfKey(config.encryptPassword));
		jwe.setCompactSerialization(compact);
		String signed = jwe.getPayload();

		String[] signedParts = signed.split("\\.");
		assertTrue(signedParts.length >= 2);
		Map<String, Object> signedHeader = JsonUtil.parseJson(new String(decode(signedParts[0]), UTF_8));
		String signAlg = Objects.toString(signedHeader.get("alg"), null);
		assertNotNull(signAlg);

		JsonWebSignature jws = new JsonWebSignature();
		jws.setAlgorithmConstraints(new AlgorithmConstraints(PERMIT, signAlg));
		jws.setKey(new HmacKey(config.signPassword.getBytes(UTF_8)));
		jws.setCompactSerialization(signed);
		assertTrue(jws.verifySignature());
		return new LearnedToken(JwtClaims.parse(jws.getPayload()), alg, enc, signAlg,
			Objects.toString(header.get("cty"), null));
	}

	private static String reissue(LearnedToken learned, TokenConfig config, String subject, String tokenId,
								  Instant expiresAt) throws Exception {
		JwtClaims claims = new JwtClaims();
		claims.setIssuer(learned.claims.getIssuer());
		List<String> audience = learned.claims.getAudience();
		if (audience.size() == 1) {
			claims.setAudience(audience.get(0));
		} else {
			claims.setStringListClaim("aud", audience);
		}
		claims.setSubject(subject);
		claims.setIssuedAtToNow();
		claims.setExpirationTime(NumericDate.fromMilliseconds(expiresAt.toEpochMilli()));
		if (tokenId != null) {
			claims.setJwtId(tokenId);
		}

		JsonWebSignature jws = new JsonWebSignature();
		jws.setPayload(claims.toJson());
		jws.setKey(new HmacKey(config.signPassword.getBytes(UTF_8)));
		jws.setAlgorithmHeaderValue(learned.signAlgorithm);

		JsonWebEncryption jwe = new JsonWebEncryption();
		AlgorithmConstraints constraints = new AlgorithmConstraints(PERMIT, learned.keyAlgorithm, learned.encryptionMethod);
		jwe.setAlgorithmConstraints(constraints);
		jwe.setContentEncryptionAlgorithmConstraints(constraints);
		jwe.setPayload(jws.getCompactSerialization());
		jwe.setAlgorithmHeaderValue(learned.keyAlgorithm);
		jwe.setEncryptionMethodHeaderParameter(learned.encryptionMethod);
		jwe.setKey(new PbkdfKey(config.encryptPassword));
		if (learned.contentType != null) {
			jwe.setContentTypeHeaderValue(learned.contentType);
		}
		return jwe.getCompactSerialization();
	}

	private static byte[] decode(String part) {
		int pad = (4 - part.length() % 4) % 4;
		return Base64.getUrlDecoder().decode(part + "=".repeat(pad));
	}

	private record LearnedToken(JwtClaims claims, String keyAlgorithm, String encryptionMethod,
								String signAlgorithm, String contentType) {
	}

	/**
	 * Token settings a default authoring install uses. Passwords are read from the shipped files at runtime.
	 */
	private record TokenConfig(String source, String issuer, String[] validIssuers, String audience,
							   String signPassword, String encryptPassword, int timeout) {

		private static List<TokenConfig> loadShipped() throws IOException {
			Path root = repositoryRoot();
			Path baseYaml = root.resolve("studio/src/main/resources/crafter/studio/studio-config.yaml");
			Path overrideYaml = root.resolve("craftercms/resources/env/authoring/tomcat-config/crafter/studio/extension/studio-config-override.yaml");
			Path setenv = root.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh");
			assertTrue("missing " + baseYaml, Files.isRegularFile(baseYaml));
			assertTrue("missing " + overrideYaml, Files.isRegularFile(overrideYaml));
			assertTrue("missing " + setenv, Files.isRegularFile(setenv));

			Map<String, String> shellDefaults = shellDefaults(setenv);
			Map<String, String> base = yamlScalars(Files.readAllLines(baseYaml));
			Map<String, String> override = yamlScalars(Files.readAllLines(overrideYaml));

			List<TokenConfig> configs = new ArrayList<>();
			TokenConfig classpath = fromScalars("studio-config.yaml", base, Map.of());
			TokenConfig authoring = fromScalars("authoring setenv default", merge(base, override), shellDefaults);
			if (classpath != null) {
				configs.add(classpath);
			}
			if (authoring != null && (classpath == null || !authoring.sameKeys(classpath))) {
				configs.add(authoring);
			}
			return configs;
		}

		private boolean sameKeys(TokenConfig other) {
			return Objects.equals(signPassword, other.signPassword)
				&& Objects.equals(encryptPassword, other.encryptPassword)
				&& Objects.equals(issuer, other.issuer)
				&& Objects.equals(audience, other.audience)
				&& List.of(validIssuers).equals(List.of(other.validIssuers));
		}

		private static TokenConfig fromScalars(String source, Map<String, String> scalars, Map<String, String> shellDefaults) {
			String sign = resolve(scalars.get(SIGN_KEY), shellDefaults);
			String encrypt = resolve(scalars.get(ENCRYPT_KEY), shellDefaults);
			String issuer = resolve(scalars.get(ISSUER_KEY), shellDefaults);
			String validIssuers = resolve(scalars.get(VALID_ISSUERS_KEY), shellDefaults);
			String audience = resolve(scalars.get(AUDIENCE_KEY), shellDefaults);
			String timeout = resolve(scalars.get(TIMEOUT_KEY), shellDefaults);
			if (isBlank(sign) || isBlank(encrypt) || isBlank(issuer) || isBlank(validIssuers) || unresolved(sign) || unresolved(encrypt)) {
				return null;
			}
			int minutes = 5;
			if (!isBlank(timeout) && !unresolved(timeout)) {
				minutes = Integer.parseInt(timeout.trim());
			}
			String[] issuers = List.of(validIssuers.split(",")).stream().map(String::trim).filter(s -> !s.isEmpty()).toArray(String[]::new);
			return new TokenConfig(source, issuer, issuers, audience == null ? "" : audience, sign, encrypt, minutes);
		}

		private static Map<String, String> merge(Map<String, String> base, Map<String, String> override) {
			Map<String, String> merged = new LinkedHashMap<>(base);
			merged.putAll(override);
			return merged;
		}

		private static String resolve(String value, Map<String, String> shellDefaults) {
			if (value == null) {
				return null;
			}
			Matcher matcher = ENV_PLACEHOLDER.matcher(value.trim());
			if (!matcher.matches()) {
				return value;
			}
			return shellDefaults.get(matcher.group(1));
		}

		private static boolean unresolved(String value) {
			return value != null && value.contains("${");
		}

		private static boolean isBlank(String value) {
			return value == null || value.isBlank();
		}

		private static Map<String, String> yamlScalars(List<String> lines) {
			Map<String, String> values = new LinkedHashMap<>();
			for (String line : lines) {
				String trimmed = line.trim();
				if (trimmed.isEmpty() || trimmed.startsWith("#")) {
					continue;
				}
				int colon = trimmed.indexOf(':');
				if (colon < 1) {
					continue;
				}
				String key = trimmed.substring(0, colon).trim();
				String raw = trimmed.substring(colon + 1).trim();
				if ((raw.startsWith("\"") && raw.endsWith("\"") && raw.length() >= 2)
					|| (raw.startsWith("'") && raw.endsWith("'") && raw.length() >= 2)) {
					raw = raw.substring(1, raw.length() - 1);
				}
				values.put(key, raw);
			}
			return values;
		}

		private static Map<String, String> shellDefaults(Path setenv) throws IOException {
			Map<String, String> defaults = new LinkedHashMap<>();
			for (String line : Files.readAllLines(setenv)) {
				String trimmed = line.trim();
				if (!trimmed.startsWith("export STUDIO_TOKEN_")) {
					continue;
				}
				int eq = trimmed.indexOf('=');
				if (eq < 0) {
					continue;
				}
				String name = trimmed.substring("export ".length(), eq).trim();
				String expr = trimmed.substring(eq + 1).trim();
				if (!expr.startsWith("${") || !expr.endsWith("}")) {
					continue;
				}
				int sep = expr.indexOf(":=");
				if (sep < 0) {
					sep = expr.indexOf(":-");
				}
				if (sep < 0) {
					continue;
				}
				String raw = expr.substring(sep + 2, expr.length() - 1);
				if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
					raw = raw.substring(1, raw.length() - 1);
				}
				defaults.put(name, raw);
			}
			return defaults;
		}

		private static Path repositoryRoot() throws IOException {
			Path dir = Path.of("").toAbsolutePath();
			while (dir != null && !Files.isRegularFile(dir.resolve("settings.gradle"))) {
				dir = dir.getParent();
			}
			if (dir == null) {
				throw new IOException("Could not locate the repository root");
			}
			return dir;
		}
	}

	private static final class Harness {

		private final AccessTokenServiceInternalImpl service;
		private final AccessTokenAuthenticationFilter filter;
		private final InMemoryTokens tokens;
		private final Authentication ordinaryUser;

		private Harness(AccessTokenServiceInternalImpl service, AccessTokenAuthenticationFilter filter,
						InMemoryTokens tokens, Authentication ordinaryUser) {
			this.service = service;
			this.filter = filter;
			this.tokens = tokens;
			this.ordinaryUser = ordinaryUser;
		}

		private static Harness start(TokenConfig config) throws Exception {
			User author = user(ORDINARY_USER_ID, ORDINARY_USER);
			User admin = user(BUILT_IN_ADMIN_ID, BUILT_IN_ADMIN);
			InMemoryTokens tokens = new InMemoryTokens();
			StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
			when(studioConfiguration.getProperty(anyString())).thenAnswer(invocation -> {
				String key = invocation.getArgument(0);
				if (ACTIVITY_CACHE_CONFIG_KEY.equals(key)) {
					return "maximumSize=10";
				}
				return "site";
			});
			SitesService sitesService = mock(SitesService.class);
			when(sitesService.getSite(anyString())).thenThrow(new SiteNotFoundException("site"));
			InstanceService instanceService = new InstanceService() {
				@Override
				public String getInstanceId() {
					return INSTANCE_ID;
				}
			};

			AccessTokenServiceInternalImpl service;
			try {
				service = new AccessTokenServiceInternalImpl(config.issuer, config.validIssuers, config.timeout,
					config.signPassword, config.encryptPassword, 30, 30, 10, tokens, instanceService,
					mock(AuditService.class), studioConfiguration, sitesService, new DirectRetry(), null, null, null);
				service.setAudience(config.audience);
				service.setRefreshTokenCookieManager(new NamedCookieManager("refresh_token", 300, "/studio", false, true, null));
				service.setPreviewCookieManager(new NamedCookieManager("crafterPreview", 600, "/", false, true, null));
				service.afterPropertiesSet();
			} catch (RuntimeException ex) {
				if (ex instanceof NullPointerException) {
					throw ex;
				}
				return null;
			}

			UserDAO userDao = mock(UserDAO.class);
			Map<String, User> users = Map.of(ORDINARY_USER, author, BUILT_IN_ADMIN, admin);
			when(userDao.getUserByIdOrUsername(org.mockito.ArgumentMatchers.any())).thenAnswer(invocation -> {
				Map<?, ?> params = invocation.getArgument(0);
				return users.get(params.get(USERNAME));
			});
			Cache<String, User> cache = CacheBuilder.newBuilder().maximumSize(10).build();
			PreAuthenticatedAuthenticationProvider provider = new PreAuthenticatedAuthenticationProvider();
			provider.setPreAuthenticatedUserDetailsService(new DbAuthenticationUserDetailsService<>(userDao, cache));
			provider.setUserDetailsChecker(new AccountStatusUserDetailsChecker());
			provider.afterPropertiesSet();
			AuthenticationManager authenticationManager = new ProviderManager(List.of(provider));

			AccessTokenAuthenticationFilter filter = new AccessTokenAuthenticationFilter(service);
			filter.setAuthenticationManager(authenticationManager);
			filter.afterPropertiesSet();
			return new Harness(service, filter, tokens, new UsernamePasswordAuthenticationToken(author, null, List.of()));
		}

		private String issueSessionToken() throws Exception {
			MockHttpServletRequest request = new MockHttpServletRequest();
			MockHttpServletResponse response = new MockHttpServletResponse();
			return service.createTokens(ordinaryUser, request, response, false).getToken();
		}

		private PersistentAccessToken issuePersistentToken(Instant expiresAt) throws Exception {
			SecurityContextHolder.getContext().setAuthentication(ordinaryUser);
			try {
				return service.createAccessToken("issued", expiresAt);
			} finally {
				SecurityContextHolder.clearContext();
			}
		}

		private Authentication present(String token) throws ServletException, IOException {
			SecurityContextHolder.clearContext();
			MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/2/users");
			request.addHeader("Authorization", AccessTokenAuthenticationFilter.TOKEN_PREFIX + token);
			MockHttpServletResponse response = new MockHttpServletResponse();
			FilterChain chain = (servletRequest, servletResponse) -> { };
			filter.doFilter(request, response, chain);
			Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
			SecurityContextHolder.clearContext();
			return authentication;
		}

		private static User user(long id, String username) {
			User user = new User();
			user.setId(id);
			user.setUsername(username);
			user.setEnabled(true);
			return user;
		}
	}

	private static final class DirectRetry implements RetryingDatabaseOperationFacade {
		@Override
		public void retry(Runnable op) {
			op.run();
		}

		@Override
		public <T> T retry(Supplier<T> op) {
			return op.get();
		}
	}

	private static final class InMemoryTokens implements SecurityDAO {
		private final Map<Long, Stored> tokens = new LinkedHashMap<>();
		private long nextId = 1L;

		@Override
		public void upsertRefreshToken(long userId, String token) {
		}

		@Override
		public boolean validateRefreshToken(long userId, String token) {
			return false;
		}

		@Override
		public Long getRefreshTokenExpiration(long userId, int minutes) {
			return null;
		}

		@Override
		public int extendSession(long userId, int maxExtensions) {
			return 0;
		}

		@Override
		public Integer getSessionExtensions(long userId) {
			return 0;
		}

		@Override
		public void resetSessionExtensions(long userId) {
		}

		@Override
		public void deleteRefreshToken(long userId) {
		}

		@Override
		public void deleteRefreshTokens(Collection<Long> userIds) {
		}

		@Override
		public PersistentAccessToken getAccessTokenById(long tokenId) {
			Stored stored = tokens.get(tokenId);
			return stored == null ? null : stored.token;
		}

		@Override
		public PersistentAccessToken getAccessTokenByUserIdAndTokenId(long userId, long tokenId) {
			Stored stored = tokens.get(tokenId);
			if (stored == null || stored.userId != userId) {
				return null;
			}
			return stored.token;
		}

		@Override
		public void createAccessToken(long userId, PersistentAccessToken token) {
			long id = nextId++;
			token.setId(id);
			tokens.put(id, new Stored(userId, token));
		}

		@Override
		public List<PersistentAccessToken> getAccessTokens(long userId) {
			List<PersistentAccessToken> owned = new ArrayList<>();
			for (Stored stored : tokens.values()) {
				if (stored.userId == userId) {
					owned.add(stored.token);
				}
			}
			return owned;
		}

		@Override
		public void updateAccessToken(long userId, long tokenId, boolean enabled) {
			Stored stored = tokens.get(tokenId);
			if (stored != null && stored.userId == userId) {
				stored.token.setEnabled(enabled);
			}
		}

		@Override
		public void deleteAccessToken(long userId, long tokenId) {
			Stored stored = tokens.get(tokenId);
			if (stored != null && stored.userId == userId) {
				tokens.remove(tokenId);
			}
		}

		@Override
		public void deleteUsersAccessTokens(Collection<Long> userIds) {
			tokens.entrySet().removeIf(entry -> userIds.contains(entry.getValue().userId));
		}

		@Override
		public int deleteExpiredTokens(int sessionTimeout, List<Long> inactiveUsers) {
			return 0;
		}

		private record Stored(long userId, PersistentAccessToken token) {
		}
	}
}
