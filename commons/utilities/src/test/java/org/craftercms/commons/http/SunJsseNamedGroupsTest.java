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

import org.junit.Test;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * JDK 25.0.5 SunJSSE leads its default named groups with {@code X25519MLKEM768}, then the classical groups.
 * {@code jdk.tls.namedGroups} stays unset here so the assertion covers that default.
 */
public class SunJsseNamedGroupsTest {

	@Test
	public void sslParametersNamedGroupsStartWithX25519MLKEM768() throws Exception {
		assertNull(System.getProperty("jdk.tls.namedGroups"));
		SSLParameters parameters = SSLContext.getDefault().getDefaultSSLParameters();
		String[] namedGroups = parameters.getNamedGroups();
		assertNotNull(namedGroups);
		assertTrue(namedGroups.length > 0);
		assertEquals("X25519MLKEM768", namedGroups[0]);
	}
}
