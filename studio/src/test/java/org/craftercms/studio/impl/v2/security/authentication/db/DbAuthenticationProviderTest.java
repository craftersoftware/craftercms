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

package org.craftercms.studio.impl.v2.security.authentication.db;

import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.impl.v2.security.crypto.PasswordEncoder;
import org.junit.Before;
import org.junit.Test;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.userdetails.UserDetailsService;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

public class DbAuthenticationProviderTest {

	private static final String USERNAME = "admin";

	private UserDetailsService userDetailsService;
	private DbAuthenticationProvider provider;

	@Before
	public void setUp() {
		userDetailsService = mock(UserDetailsService.class);
		provider = new DbAuthenticationProvider(userDetailsService);
		provider.setPasswordEncoder(new PasswordEncoder());
	}

	@Test
	public void emptyStoredPasswordIsRejected() {
		when(userDetailsService.loadUserByUsername(USERNAME)).thenReturn(user(""));

		assertThrows(BadCredentialsException.class, () -> provider.authenticate(token("")));
		assertThrows(BadCredentialsException.class, () -> provider.authenticate(token("some-password")));
	}

	@Test
	public void nullStoredPasswordIsRejected() {
		when(userDetailsService.loadUserByUsername(USERNAME)).thenReturn(user(null));

		assertThrows(BadCredentialsException.class, () -> provider.authenticate(token("")));
	}

	@Test
	public void matchingPasswordIsAccepted() {
		when(userDetailsService.loadUserByUsername(USERNAME))
			.thenReturn(user(new PasswordEncoder().encode("some-password")));

		Authentication authentication = provider.authenticate(token("some-password"));
		assertNotNull(authentication);
		assertTrue(authentication.isAuthenticated());
	}

	@Test
	public void wrongPasswordIsRejected() {
		when(userDetailsService.loadUserByUsername(USERNAME))
			.thenReturn(user(new PasswordEncoder().encode("some-password")));

		assertThrows(BadCredentialsException.class, () -> provider.authenticate(token("other-password")));
	}

	private static UsernamePasswordAuthenticationToken token(String password) {
		return new UsernamePasswordAuthenticationToken(USERNAME, password);
	}

	private static User user(String password) {
		User user = new User();
		user.setId(1);
		user.setUsername(USERNAME);
		user.setPassword(password);
		user.setEnabled(true);
		return user;
	}
}
