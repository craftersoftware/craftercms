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
import com.nulabinc.zxcvbn.Strength;
import com.nulabinc.zxcvbn.Zxcvbn;
import org.craftercms.commons.crypto.CryptoUtils;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.security.AuthenticationException;
import org.craftercms.studio.api.v1.exception.security.PasswordDoesNotMatchException;
import org.craftercms.studio.api.v1.exception.security.UserExternallyManagedException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v2.dal.PasswordResetToken;
import org.craftercms.studio.api.v2.dal.RetryingDatabaseOperationFacade;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.model.AuthenticatedUser;
import org.craftercms.studio.model.rest.UserResponse;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

import static org.craftercms.studio.api.v2.dal.QueryParameterNames.USERNAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_PASSWORD_REQUIREMENTS_MINIMUM_COMPLEXITY;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

@RunWith(MockitoJUnitRunner.class)
public class UserServiceInternalImplTest {

	private static final String EXTERNALLY_MANAGED_USERNAME = "jwickex";
	private static final String STUDIO_MANAGED_USERNAME = "jwick";
	private static final String DISABLED_USERNAME = "jwickdisabled";
	private static final String NON_EXISTENT_USERNAME = "nonjwick";
	private static final String CURRENT_PASSWORD = "current-valid-password-123";
	private static final String NEW_PASSWORD = "placeholder-new-password-456";

	@Mock
	private UserDAO userDAO;

	@Mock
	private StudioConfiguration studioConfiguration;

	@Mock
	private RetryingDatabaseOperationFacade retryingDatabaseOperationFacade;

	@Mock
	private Cache<String, User> userCache;

	@Mock
	private Zxcvbn zxcvbn;

	@InjectMocks
	private UserServiceInternalImpl userService;

	private Map<String, PasswordResetToken> tokenStore;
	private User managedUser;
	private User disabledUser;
	private User externallyManagedUser;

	@Before
	public void setup() {
		tokenStore = new ConcurrentHashMap<>();

		lenient().when(studioConfiguration.getProperty(SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT)).thenReturn("60");
		lenient().when(studioConfiguration.getProperty(SECURITY_PASSWORD_REQUIREMENTS_MINIMUM_COMPLEXITY)).thenReturn("3");

		Strength strongPassword = mock(Strength.class);
		lenient().when(strongPassword.getScore()).thenReturn(4);
		lenient().when(zxcvbn.measure(anyString())).thenReturn(strongPassword);

		lenient().doAnswer(invocation -> {
			((Runnable) invocation.getArgument(0)).run();
			return null;
		}).when(retryingDatabaseOperationFacade).retry(any(Runnable.class));
		lenient().when(retryingDatabaseOperationFacade.retry(any(Supplier.class))).thenAnswer(invocation ->
			((Supplier<?>) invocation.getArgument(0)).get());

		managedUser = new User();
		managedUser.setId(1L);
		managedUser.setUsername(STUDIO_MANAGED_USERNAME);
		managedUser.setPassword(CryptoUtils.hashPassword(CURRENT_PASSWORD));
		managedUser.setExternallyManaged(false);
		managedUser.setEnabled(true);

		disabledUser = new User();
		disabledUser.setId(2L);
		disabledUser.setUsername(DISABLED_USERNAME);
		disabledUser.setExternallyManaged(false);
		disabledUser.setEnabled(false);

		externallyManagedUser = new User();
		externallyManagedUser.setId(3L);
		externallyManagedUser.setUsername(EXTERNALLY_MANAGED_USERNAME);
		externallyManagedUser.setExternallyManaged(true);
		externallyManagedUser.setEnabled(true);

		lenient().when(userDAO.getUserByIdOrUsername(any()))
			.thenAnswer(invocation -> {
				Map<String, Object> map = invocation.getArgument(0);
				Object username = map.get(USERNAME);
				if (STUDIO_MANAGED_USERNAME.equals(username)) {
					return managedUser;
				}
				if (DISABLED_USERNAME.equals(username)) {
					return disabledUser;
				}
				if (EXTERNALLY_MANAGED_USERNAME.equals(username)) {
					return externallyManagedUser;
				}
				return null;
			});

		lenient().when(userDAO.userExists(any()))
			.thenAnswer(invocation -> {
				Map<String, Object> map = invocation.getArgument(0);
				Object username = map.get(USERNAME);
				return (STUDIO_MANAGED_USERNAME.equals(username)
					|| DISABLED_USERNAME.equals(username)
					|| EXTERNALLY_MANAGED_USERNAME.equals(username)) ? 1 : 0;
			});

		lenient().doAnswer(invocation -> {
			String hash = invocation.getArgument(0);
			String username = invocation.getArgument(1);
			Instant expiresAt = invocation.getArgument(2);
			tokenStore.put(hash, new PasswordResetToken(hash, username, expiresAt));
			return null;
		}).when(userDAO).insertPasswordResetToken(anyString(), anyString(), any(Instant.class));

		lenient().when(userDAO.getPasswordResetToken(anyString()))
			.thenAnswer(invocation -> tokenStore.get(invocation.getArgument(0)));

		lenient().when(userDAO.consumePasswordResetToken(anyString(), any(Instant.class)))
			.thenAnswer(invocation -> {
				String hash = invocation.getArgument(0);
				Instant now = invocation.getArgument(1);
				PasswordResetToken existing = tokenStore.get(hash);
				if (existing == null || existing.isExpired(now)) {
					return 0;
				}
				return tokenStore.remove(hash, existing) ? 1 : 0;
			});

		lenient().doAnswer(invocation -> {
			String username = invocation.getArgument(0);
			tokenStore.values().removeIf(t -> username.equals(t.getUsername()));
			return null;
		}).when(userDAO).deletePasswordResetTokensByUsername(anyString());

		lenient().doAnswer(invocation -> {
			Instant now = invocation.getArgument(0);
			tokenStore.values().removeIf(t -> t.isExpired(now));
			return null;
		}).when(userDAO).deleteExpiredPasswordResetTokens(any(Instant.class));
	}

	@After
	public void tearDown() {
		SecurityContextHolder.clearContext();
	}

	@Test
	public void emptyTokenIsInvalidTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		assertFalse(userService.validateToken(""));
		assertFalse(userService.validateToken(null));
	}

	@Test
	public void unknownTokenIsInvalidTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertFalse(userService.validateToken("bm90LWlzc3VlZA=="));
	}

	@Test
	public void tokenIsInvalidIfUserDoesNotExistTest() throws ServiceLayerException {
		String token = userService.getForgotPasswordToken(NON_EXISTENT_USERNAME);
		assertThrows(UserNotFoundException.class, () -> userService.validateToken(token));
	}

	@Test
	public void tokenIsInvalidIfUserIsExternallyManagedTest() throws ServiceLayerException {
		String token = userService.getForgotPasswordToken(EXTERNALLY_MANAGED_USERNAME);
		assertThrows(UserExternallyManagedException.class, () -> userService.validateToken(token));
	}

	@Test
	public void tokenIsInvalidIfExpiredTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		lenient().when(studioConfiguration.getProperty(SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT)).thenReturn("-1");
		String token = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertFalse(userService.validateToken(token));
		assertNull(userService.setPassword(token, NEW_PASSWORD));
		verify(userDAO, never()).setUserPassword(any());
	}

	@Test
	public void validTokenTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		String token = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertTrue(userService.validateToken(token));
	}

	@Test
	public void tokensAreUniqueTest() throws ServiceLayerException {
		assertNotEquals(userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME),
			userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME));
	}

	@Test
	public void repeatedForgotPasswordPreservesValidPendingTokenTest()
		throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		String first = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		String second = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertTrue(userService.validateToken(first));
		assertTrue(userService.validateToken(second));
	}

	@Test
	public void setPasswordRejectsUnknownTokenTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertNull(userService.setPassword("bm90LWlzc3VlZA==", NEW_PASSWORD));
		verify(userDAO, never()).setUserPassword(any());
	}

	@Test
	public void setPasswordConsumesTokenSingleUseTest()
		throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		String first = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		String second = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);

		UserResponse result = userService.setPassword(first, NEW_PASSWORD);
		assertNotNull(result);
		assertEquals(STUDIO_MANAGED_USERNAME, result.getUsername());
		verify(userDAO, times(1)).setUserPassword(any());

		// Second use of the same token and any other pending token for the user are rejected
		assertNull(userService.setPassword(first, NEW_PASSWORD));
		assertFalse(userService.validateToken(first));
		assertFalse(userService.validateToken(second));
		verify(userDAO, times(1)).setUserPassword(any());
	}

	@Test
	public void resetPasswordInvalidatesPendingTokensTest()
		throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		String token = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertTrue(userService.validateToken(token));

		assertTrue(userService.resetPassword(STUDIO_MANAGED_USERNAME, NEW_PASSWORD));
		assertFalse(userService.validateToken(token));
		assertNull(userService.setPassword(token, NEW_PASSWORD));
	}

	@Test
	public void changePasswordInvalidatesPendingTokensTest()
		throws PasswordDoesNotMatchException, UserExternallyManagedException,
		ServiceLayerException, AuthenticationException, UserNotFoundException {
		String token = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertTrue(userService.validateToken(token));

		AuthenticatedUser authUser = new AuthenticatedUser(managedUser);
		SecurityContextHolder.getContext().setAuthentication(
			new UsernamePasswordAuthenticationToken(authUser, null));

		UserResponse updated = userService.changePassword(STUDIO_MANAGED_USERNAME, CURRENT_PASSWORD, NEW_PASSWORD);
		assertNotNull(updated);
		assertFalse(userService.validateToken(token));
		assertNull(userService.setPassword(token, NEW_PASSWORD));
	}

	@Test
	public void setPasswordDisabledUserDoesNotConsumeTokenTest()
		throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		String token = userService.getForgotPasswordToken(DISABLED_USERNAME);

		assertNull(userService.setPassword(token, NEW_PASSWORD));
		verify(userDAO, never()).consumePasswordResetToken(anyString(), any(Instant.class));
		verify(userDAO, never()).setUserPassword(any());
		assertTrue(userService.validateToken(token));

		// Re-enabling the user allows the unconsumed token to succeed
		disabledUser.setEnabled(true);
		UserResponse result = userService.setPassword(token, NEW_PASSWORD);
		assertNotNull(result);
		assertEquals(DISABLED_USERNAME, result.getUsername());
	}

	@Test
	public void setPasswordMissingUserDoesNotConsumeTokenTest() throws ServiceLayerException {
		String token = userService.getForgotPasswordToken(NON_EXISTENT_USERNAME);

		assertThrows(UserNotFoundException.class, () -> userService.setPassword(token, NEW_PASSWORD));
		verify(userDAO, never()).consumePasswordResetToken(anyString(), any(Instant.class));
		verify(userDAO, never()).setUserPassword(any());
	}

	@Test
	public void setPasswordExternallyManagedUserDoesNotConsumeTokenTest() throws ServiceLayerException {
		String token = userService.getForgotPasswordToken(EXTERNALLY_MANAGED_USERNAME);

		assertThrows(UserExternallyManagedException.class, () -> userService.setPassword(token, NEW_PASSWORD));
		verify(userDAO, never()).consumePasswordResetToken(anyString(), any(Instant.class));
		verify(userDAO, never()).setUserPassword(any());
	}
}
