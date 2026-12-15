/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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

import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.security.UserExternallyManagedException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.service.system.InstanceService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import java.util.Map;

import static org.craftercms.studio.api.v2.dal.QueryParameterNames.USERNAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

@RunWith(MockitoJUnitRunner.class)
public class UserServiceInternalImplTest {

	private static final String INSTANCE_ID = "TEST INSTANCE ID";
	private static final String EXTERNALLY_MANAGED_USERNAME = "jwickex";
	private static final String STUDIO_MANAGED_USERNAME = "jwick";
	private static final String NON_EXISTENT_USERNAME = "nonjwick";
	private static final String NEW_PASSWORD = "placeholder-new-password";

	@Mock
	private InstanceService instanceService;

	@Mock
	private UserDAO userDAO;

	@Mock
	private StudioConfiguration studioConfiguration;

	@Mock
	private TextEncryptor encryptor;

	@InjectMocks
	private UserServiceInternalImpl userService;

	@Before
	public void setup() throws CryptoException {
		lenient().when(instanceService.getInstanceId()).thenReturn(INSTANCE_ID);
		lenient().when(studioConfiguration.getProperty(SECURITY_FORGOT_PASSWORD_TOKEN_TIMEOUT)).thenReturn("60");
		lenient().when(encryptor.encrypt(anyString())).thenAnswer(invocation -> "encrypted:" + invocation.getArgument(0));

		User managedUser = new User();
		managedUser.setExternallyManaged(false);
		User externallyManagedUser = new User();
		externallyManagedUser.setExternallyManaged(true);
		lenient().when(userDAO.getUserByIdOrUsername(any()))
			.thenAnswer(invocation -> {
				Map<String, Object> map = invocation.getArgument(0);
				if (STUDIO_MANAGED_USERNAME.equals(map.get(USERNAME))) {
					return managedUser;
				}
				if (EXTERNALLY_MANAGED_USERNAME.equals(map.get(USERNAME))) {
					return externallyManagedUser;
				}
				return null;
			});
	}

	@Test
	public void emptyTokenIsInvalidTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		assertFalse(userService.validateToken(""));
		assertFalse(userService.validateToken(null));
	}

	@Test
	public void tokenNotIssuedByServerIsInvalidTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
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
	public void newTokenReplacesPreviousTokenForSameUserTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		String first = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		String second = userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertFalse(userService.validateToken(first));
		assertTrue(userService.validateToken(second));
	}

	@Test
	public void setPasswordRejectsTokenNotIssuedByServerTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
		userService.getForgotPasswordToken(STUDIO_MANAGED_USERNAME);
		assertNull(userService.setPassword("bm90LWlzc3VlZA==", NEW_PASSWORD));
		verify(userDAO, never()).setUserPassword(any());
	}
}
