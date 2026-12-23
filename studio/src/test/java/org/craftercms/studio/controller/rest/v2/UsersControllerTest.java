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

package org.craftercms.studio.controller.rest.v2;

import jakarta.servlet.http.HttpServletResponse;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.service.security.UserService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.model.rest.ApiResponse;
import org.craftercms.studio.model.rest.ResultOne;
import org.craftercms.studio.model.rest.SetPasswordRequest;
import org.craftercms.studio.model.rest.UserResponse;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.http.HttpStatus;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.SECURITY_SET_PASSWORD_DELAY;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@RunWith(MockitoJUnitRunner.class)
public class UsersControllerTest {

	@Mock
	private UserService userService;

	@Mock
	private StudioConfiguration studioConfiguration;

	@Mock
	private HttpServletResponse response;

	@InjectMocks
	private UsersController usersController;

	@Before
	public void setup() {
		when(studioConfiguration.getProperty(SECURITY_SET_PASSWORD_DELAY, Integer.class)).thenReturn(0);
	}

	@Test
	public void setPasswordReturnsUnauthorizedWhenServiceReturnsNull() throws Exception {
		SetPasswordRequest request = new SetPasswordRequest();
		request.setToken("invalid-token");
		request.setNewPassword("new-password-123");
		when(userService.setPassword("invalid-token", "new-password-123")).thenReturn(null);

		ResultOne<UserResponse> result = usersController.setPassword(response, request);

		assertNotNull(result);
		assertEquals(ApiResponse.UNAUTHORIZED, result.getResponse());
		assertNull(result.getEntity());
		verify(response).setStatus(HttpStatus.UNAUTHORIZED.value());
	}

	@Test
	public void setPasswordReturnsUserWhenServiceSucceeds() throws Exception {
		SetPasswordRequest request = new SetPasswordRequest();
		request.setToken("valid-token");
		request.setNewPassword("new-password-123");
		User user = new User();
		user.setId(1L);
		user.setUsername("jwick");
		user.setEnabled(true);
		when(userService.setPassword("valid-token", "new-password-123")).thenReturn(new UserResponse(user));

		ResultOne<UserResponse> result = usersController.setPassword(response, request);

		assertNotNull(result);
		assertEquals(ApiResponse.OK, result.getResponse());
		assertNotNull(result.getEntity());
		assertEquals("jwick", result.getEntity().get("user").getUsername());
	}
}
