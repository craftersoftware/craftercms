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

import static org.junit.Assert.assertArrayEquals;

/**
 * SunJSSE named groups come from the {@code jdk.tls.namedGroups} system property.
 * The test task sets that property to {@code X25519MLKEM768}, matching the runtime JVMs.
 */
public class SunJsseNamedGroupsTest {

	@Test
	public void sslParametersNamedGroupsContainOnlyX25519MLKEM768() throws Exception {
		SSLParameters parameters = SSLContext.getDefault().getDefaultSSLParameters();
		assertArrayEquals(new String[] { "X25519MLKEM768" }, parameters.getNamedGroups());
	}
}
