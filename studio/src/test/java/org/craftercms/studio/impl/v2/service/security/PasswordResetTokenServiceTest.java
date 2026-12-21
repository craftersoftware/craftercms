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

package org.craftercms.studio.impl.v2.service.security;

import org.apache.commons.codec.digest.DigestUtils;
import org.craftercms.studio.api.v1.exception.security.UserExternallyManagedException;
import org.craftercms.studio.api.v2.dal.PasswordResetToken;
import org.craftercms.studio.api.v2.dal.RetryingDatabaseOperationFacade;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.service.security.internal.UserServiceInternalImpl;
import org.craftercms.studio.model.rest.UserResponse;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;

import java.time.Instant;
import java.util.concurrent.Callable;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT;
import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

public class PasswordResetTokenServiceTest {

	private UserDAO userDao;
	private RetryingDatabaseOperationFacade retryingFacade;
	private StudioConfiguration studioConfiguration;
	private UserServiceInternalImpl userServiceInternal;
	private UserServiceImpl userService;

	@Before
	public void setUp() {
		userDao = mock(UserDAO.class);
		retryingFacade = mock(RetryingDatabaseOperationFacade.class);
		studioConfiguration = mock(StudioConfiguration.class);
		when(studioConfiguration.getProperty(SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT)).thenReturn("15");

		doAnswer(inv -> {
			((Runnable) inv.getArgument(0)).run();
			return null;
		}).when(retryingFacade).retry(any(Runnable.class));
		doAnswer(inv -> ((Callable<?>) inv.getArgument(0)).call())
			.when(retryingFacade).retry(any(Callable.class));

		userServiceInternal = spy(new UserServiceInternalImpl(
			null, userDao, studioConfiguration, null, null, retryingFacade, null, null));
		userService = new UserServiceImpl();
		userService.setStudioConfiguration(studioConfiguration);
		userService.setUserServiceInternal(userServiceInternal);
	}

	@Test
	public void createTokenStoresSha256HashAndExpiration() {
		String rawToken = userService.getForgotPasswordToken("jdoe");
		assertNotNull(rawToken);
		assertFalse(rawToken.isEmpty());

		ArgumentCaptor<String> hashCaptor = ArgumentCaptor.forClass(String.class);
		ArgumentCaptor<Instant> expCaptor = ArgumentCaptor.forClass(Instant.class);
		verify(userDao).deleteExpiredPasswordResetTokens(any(Instant.class));
		verify(userDao).insertPasswordResetToken(hashCaptor.capture(), eq("jdoe"), expCaptor.capture());

		assertEquals(DigestUtils.sha256Hex(rawToken), hashCaptor.getValue());
		assertTrue(expCaptor.getValue().isAfter(Instant.now()));
	}

	@Test
	public void setPasswordConsumesTokenOnceAndRejectsReplay() throws Exception {
		String token = "sample-token";
		String hash = DigestUtils.sha256Hex(token);
		PasswordResetToken record = new PasswordResetToken(hash, "jdoe", Instant.now().plusSeconds(300));
		User user = new User();
		user.setUsername("jdoe");
		user.setEnabled(true);
		user.setExternallyManaged(false);

		when(userDao.getPasswordResetToken(hash)).thenReturn(record).thenReturn(null);
		doReturn(true).when(userServiceInternal).verifyPasswordRequirements("StrongPass123!");
		doReturn(user).when(userServiceInternal).getUserByIdOrUsername(-1, "jdoe");
		when(userDao.consumePasswordResetToken(eq(hash), any(Instant.class))).thenReturn(1);
		doReturn(true).when(userServiceInternal).setUserPassword("jdoe", "StrongPass123!");

		UserResponse first = userService.setPassword(token, "StrongPass123!");
		assertNotNull(first);
		assertEquals("jdoe", first.getUsername());

		UserResponse replay = userService.setPassword(token, "StrongPass123!");
		assertNull(replay);
	}

	@Test
	public void expiredTokenIsRejectedAndCleanedUp() throws Exception {
		String token = "expired-token";
		String hash = DigestUtils.sha256Hex(token);
		PasswordResetToken record = new PasswordResetToken(hash, "jdoe", Instant.now().minusSeconds(60));
		when(userDao.getPasswordResetToken(hash)).thenReturn(record);

		assertFalse(userService.validateToken(token));
		verify(userDao).deleteExpiredPasswordResetTokens(any(Instant.class));
	}

	@Test(expected = UserExternallyManagedException.class)
	public void externallyManagedUserIsRejectedOnValidateToken() throws Exception {
		String token = "ext-token";
		String hash = DigestUtils.sha256Hex(token);
		PasswordResetToken record = new PasswordResetToken(hash, "extuser", Instant.now().plusSeconds(300));
		User user = new User();
		user.setUsername("extuser");
		user.setExternallyManaged(true);

		when(userDao.getPasswordResetToken(hash)).thenReturn(record);
		doReturn(user).when(userServiceInternal).getUserByIdOrUsername(-1, "extuser");

		userService.validateToken(token);
	}
}
