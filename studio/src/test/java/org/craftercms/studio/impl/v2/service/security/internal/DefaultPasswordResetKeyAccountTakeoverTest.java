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
import com.nulabinc.zxcvbn.Zxcvbn;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.configuration2.tree.ImmutableNode;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.CryptoUtils;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.security.UserExternallyManagedException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v2.dal.Group;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.dal.UserProperty;
import org.craftercms.studio.api.v2.service.system.InstanceService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.dal.RetryingDatabaseOperationFacadeImpl;
import org.craftercms.studio.impl.v2.security.userdetails.DbUserDetailsService;
import org.craftercms.studio.impl.v2.utils.StudioConfigurationImpl;
import org.junit.Before;
import org.junit.Test;
import org.springframework.context.support.GenericXmlApplicationContext;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.util.matcher.RequestMatcher;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static org.craftercms.studio.api.v2.dal.QueryParameterNames.PASSWORD;
import static org.craftercms.studio.api.v2.dal.QueryParameterNames.USERNAME;
import static org.craftercms.studio.api.v2.dal.QueryParameterNames.USER_ID;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_CIPHER_KEY;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_CIPHER_SALT;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_PASSWORD_REQUIREMENTS_MINIMUM_COMPLEXITY;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * A reset token the server did not issue must not change another user's password, even when the caller can
 * decrypt a token issued for their own account with the cipher material in the shipped Studio configuration.
 */
public class DefaultPasswordResetKeyAccountTakeoverTest {

	private static final String CALLER = "author";
	private static final String ADMIN = "admin";
	private static final String OTHER_LOCAL_USER = "publisher";
	private static final String INSTANCE_ID = "instance-id-stored-only-in-the-database";
	private static final String ATTACKER_CHOSEN_PASSWORD = "placeholder-attacker-password-not-a-secret-Qm7-lemur";
	private static final String SECOND_PASSWORD = "placeholder-second-password-not-a-secret-Qm7-lemur";

	private StudioConfiguration studioConfiguration;
	private PasswordResetUserDao userDao;
	private UserServiceInternalImpl userService;
	private TextEncryptor shippedCipher;
	private PasswordEncoder passwordEncoder;

	@Before
	public void setUp() throws Exception {
		Cache<String, HierarchicalConfiguration<ImmutableNode>> configurationCache = CacheBuilder.newBuilder().build();
		StudioConfigurationImpl configuration = new StudioConfigurationImpl(configurationCache, "crafter/studio/studio-config.yaml");
		configuration.init();
		studioConfiguration = configuration;

		String cipherKey = studioConfiguration.getProperty(SECURITY_CIPHER_KEY);
		String cipherSalt = studioConfiguration.getProperty(SECURITY_CIPHER_SALT);
		assertTrue("shipped cipher key must be configured", cipherKey != null && !cipherKey.isBlank());
		assertTrue("shipped cipher salt must be configured", cipherSalt != null && !cipherSalt.isBlank());

		int minimumScore = Integer.parseInt(studioConfiguration.getProperty(SECURITY_PASSWORD_REQUIREMENTS_MINIMUM_COMPLEXITY));
		Zxcvbn zxcvbn = new Zxcvbn();
		assertTrue(zxcvbn.measure(ATTACKER_CHOSEN_PASSWORD).getScore() >= minimumScore);
		assertTrue(zxcvbn.measure(SECOND_PASSWORD).getScore() >= minimumScore);

		// Same construction as internalTextEncryptor in studio-services-context.xml.
		TextEncryptor serverCipher = new PbkAesTextEncryptor(cipherKey, cipherSalt);
		// Separate instance, built only from the shipped configuration, as a caller who read that file would.
		shippedCipher = new PbkAesTextEncryptor(cipherKey, cipherSalt);

		userDao = new PasswordResetUserDao();
		userDao.addLocalUser(1L, ADMIN);
		userDao.addLocalUser(2L, CALLER);
		userDao.addLocalUser(3L, OTHER_LOCAL_USER);

		InstanceService instanceService = () -> INSTANCE_ID;
		userService = new UserServiceInternalImpl(
			userDao,
			studioConfiguration,
			new RetryingDatabaseOperationFacadeImpl(),
			CacheBuilder.newBuilder().build(),
			zxcvbn,
			null,
			null,
			null,
			null,
			serverCipher,
			instanceService);
		passwordEncoder = new org.craftercms.studio.impl.v2.security.crypto.PasswordEncoder();
	}

	@Test
	public void forgedTokenFromOwnResetDoesNotChangeAdminPassword() throws Exception {
		String issuedForCaller = userService.getForgotPasswordToken(CALLER);
		String forgedForAdmin = forgeTokenForOtherUser(issuedForCaller, ADMIN);
		String passwordBefore = userDao.passwordOf(ADMIN);

		User result = invokeSetPassword(forgedForAdmin, ATTACKER_CHOSEN_PASSWORD);

		assertNull("a token the server did not issue must not set a password", result);
		assertEquals("admin password must be unchanged", passwordBefore, userDao.passwordOf(ADMIN));
		assertFalse("login must not accept the attacker-chosen password for admin",
			loginWouldAccept(ADMIN, ATTACKER_CHOSEN_PASSWORD));
	}

	@Test
	public void forgedTokenFromOwnResetDoesNotChangeAnotherLocalUserPassword() throws Exception {
		String issuedForCaller = userService.getForgotPasswordToken(CALLER);
		String forged = forgeTokenForOtherUser(issuedForCaller, OTHER_LOCAL_USER);
		String passwordBefore = userDao.passwordOf(OTHER_LOCAL_USER);

		User result = invokeSetPassword(forged, ATTACKER_CHOSEN_PASSWORD);

		assertNull(result);
		assertEquals(passwordBefore, userDao.passwordOf(OTHER_LOCAL_USER));
		assertFalse(loginWouldAccept(OTHER_LOCAL_USER, ATTACKER_CHOSEN_PASSWORD));
	}

	@Test
	public void forgedTokenIsRejectedByValidateToken() throws Exception {
		String issuedForCaller = userService.getForgotPasswordToken(CALLER);
		String forgedForAdmin = forgeTokenForOtherUser(issuedForCaller, ADMIN);

		assertFalse(invokeValidateToken(forgedForAdmin));
	}

	@Test
	public void issuedTokenSetsPasswordOnceAndCannotBeReused() throws Exception {
		String issuedForCaller = userService.getForgotPasswordToken(CALLER);

		User first = invokeSetPassword(issuedForCaller, ATTACKER_CHOSEN_PASSWORD);
		assertNotNull("a token the server just issued must set that user's password", first);
		assertTrue(loginWouldAccept(CALLER, ATTACKER_CHOSEN_PASSWORD));
		String passwordAfterFirstUse = userDao.passwordOf(CALLER);

		User second = invokeSetPassword(issuedForCaller, SECOND_PASSWORD);

		assertNull("a reset token must not be usable again after it changes the password", second);
		assertEquals(passwordAfterFirstUse, userDao.passwordOf(CALLER));
		assertFalse(loginWouldAccept(CALLER, SECOND_PASSWORD));
	}

	@Test
	public void forgotPasswordSetPasswordAndValidateTokenAreReachableWithoutASession() {
		GenericXmlApplicationContext context = new GenericXmlApplicationContext();
		context.load("classpath:crafter/studio/security/public-url-matcher-test-context.xml");
		context.refresh();
		try {
			RequestMatcher publicUrlMatcher = context.getBean("publicUrlMatcher", RequestMatcher.class);
			assertTrue(publicUrlMatcher.matches(requestFor("/api/2/users/forgot_password?username=" + CALLER)));
			assertTrue(publicUrlMatcher.matches(requestFor("/api/2/users/set_password")));
			assertTrue(publicUrlMatcher.matches(requestFor("/api/2/users/validate_token?token=placeholder")));
			assertFalse(publicUrlMatcher.matches(requestFor("/api/2/users/admin/reset_password")));
		} finally {
			context.close();
		}
	}

	/**
	 * Replaces the username in a token issued for the caller and re-encrypts it with the shipped cipher.
	 * The instance id and the rest of the payload come only from that token.
	 */
	private String forgeTokenForOtherUser(String issuedToken, String victimUsername) throws CryptoException {
		String plaintext = decryptWithShippedCipher(issuedToken);
		assertTrue("issued token must carry the caller's username", plaintext.startsWith(CALLER));
		String remainder = plaintext.substring(CALLER.length());
		assertTrue("issued token must carry the database instance id", remainder.contains(INSTANCE_ID));
		return encryptWithShippedCipher(victimUsername + remainder);
	}

	private String decryptWithShippedCipher(String issuedToken) throws CryptoException {
		byte[] outer = Base64.getDecoder().decode(issuedToken.getBytes(StandardCharsets.UTF_8));
		return shippedCipher.decrypt(new String(outer, StandardCharsets.UTF_8));
	}

	private String encryptWithShippedCipher(String plaintext) throws CryptoException {
		String encrypted = shippedCipher.encrypt(plaintext);
		return Base64.getEncoder().encodeToString(encrypted.getBytes(StandardCharsets.UTF_8));
	}

	private User invokeSetPassword(String token, String newPassword)
		throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		try {
			return userService.setPassword(token, newPassword);
		} catch (RuntimeException ex) {
			if (hasUnsupportedOperation(ex)) {
				throw ex;
			}
			return null;
		}
	}

	private boolean invokeValidateToken(String token)
		throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		try {
			return userService.validateToken(token);
		} catch (RuntimeException ex) {
			if (hasUnsupportedOperation(ex)) {
				throw ex;
			}
			return false;
		}
	}

	private boolean loginWouldAccept(String username, String rawPassword) {
		DbUserDetailsService userDetailsService = new DbUserDetailsService(userDao, new OpenLoginAttemptManager());
		UserDetails user = userDetailsService.loadUserByUsername(username);
		return passwordEncoder.matches(rawPassword, user.getPassword());
	}

	private static boolean hasUnsupportedOperation(Throwable ex) {
		Throwable current = ex;
		while (current != null) {
			if (current instanceof UnsupportedOperationException) {
				return true;
			}
			current = current.getCause();
		}
		return false;
	}

	private static HttpServletRequest requestFor(String url) {
		String path = url;
		String query = null;
		int queryIndex = url.indexOf('?');
		if (queryIndex >= 0) {
			path = url.substring(0, queryIndex);
			query = url.substring(queryIndex + 1);
		}
		MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
		request.setServletPath(path);
		request.setPathInfo(null);
		request.setQueryString(query);
		return request;
	}

	/**
	 * Stores users and password writes the way {@code UserDAO.xml} does for the reset path.
	 * {@code getUserByIdOrUsername} matches {@code id = userId OR username = username}.
	 * {@code setUserPassword} updates {@code password} where {@code username} matches.
	 */
	private static final class PasswordResetUserDao implements UserDAO {

		private final Map<String, User> usersByUsername = new ConcurrentHashMap<>();
		private final Map<Long, User> usersById = new ConcurrentHashMap<>();

		void addLocalUser(long id, String username) {
			User user = new User();
			user.setId(id);
			user.setUsername(username);
			user.setPassword(CryptoUtils.hashPassword("placeholder-original-password-not-a-secret"));
			user.setExternallyManaged(false);
			user.setEnabled(true);
			user.setEmail(username + "@example.com");
			usersByUsername.put(username, user);
			usersById.put(id, user);
		}

		String passwordOf(String username) {
			User user = usersByUsername.get(username);
			return user == null ? null : user.getPassword();
		}

		@Override
		public User getUserByIdOrUsername(Map params) {
			long id = longParam(params.get(USER_ID));
			String username = stringParam(params.get(USERNAME));
			User byId = id >= 0 ? usersById.get(id) : null;
			if (byId != null) {
				return byId;
			}
			if (username == null || username.isEmpty()) {
				return null;
			}
			return usersByUsername.get(username);
		}

		@Override
		public Integer userExists(Map params) {
			return getUserByIdOrUsername(params) == null ? 0 : 1;
		}

		@Override
		public int setUserPassword(Map params) {
			String username = stringParam(params.get(USERNAME));
			User user = usersByUsername.get(username);
			if (user == null) {
				return 0;
			}
			user.setPassword(stringParam(params.get(PASSWORD)));
			return 1;
		}

		@Override
		public List<User> getAllUsersForSite(List<String> groupNames, String keyword, int offset, int limit, String sort, boolean showDisabled) {
			throw new UnsupportedOperationException();
		}

		@Override
		public List<User> getAllUsers(String keyword, int offset, int limit, String sort, boolean showDisabled) {
			throw new UnsupportedOperationException();
		}

		@Override
		public int createUser(Map params) {
			throw new UnsupportedOperationException();
		}

		@Override
		public int updateUser(Map params) {
			throw new UnsupportedOperationException();
		}

		@Override
		public int enableUsers(Map params) {
			throw new UnsupportedOperationException();
		}

		@Override
		public List<Group> getUserGroups(Map params) {
			throw new UnsupportedOperationException();
		}

		@Override
		public int getAllUsersForSiteTotal(List<String> groupNames, String keyword, boolean showDisabled) {
			throw new UnsupportedOperationException();
		}

		@Override
		public int getAllUsersTotal(String keyword, boolean showDisabled) {
			throw new UnsupportedOperationException();
		}

		@Override
		public User getUserByGitName(String gitName) {
			throw new UnsupportedOperationException();
		}

		@Override
		public List<UserProperty> getUserProperties(long userId, long siteId) {
			throw new UnsupportedOperationException();
		}

		@Override
		public void deleteUserProperties(long userId, long siteId, List<String> keys) {
			throw new UnsupportedOperationException();
		}

		@Override
		public void updateUserProperties(long userId, long siteId, Map<String, String> properties) {
			throw new UnsupportedOperationException();
		}

		private static long longParam(Object value) {
			if (value instanceof Number number) {
				return number.longValue();
			}
			return Long.MIN_VALUE;
		}

		private static String stringParam(Object value) {
			return value == null ? null : value.toString();
		}
	}

	private static final class OpenLoginAttemptManager implements org.craftercms.studio.api.v2.security.LoginAttemptManager {

		@Override
		public boolean isUserLocked(String username) {
			return false;
		}

		@Override
		public long getUserLockTimeLeftSeconds(String username) {
			return 0;
		}

		@Override
		public void loginSucceeded(String username) {
		}

		@Override
		public void loginFailed(String username) {
		}
	}
}
