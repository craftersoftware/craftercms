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

package org.craftercms.studio.impl.v2.dal;

import ch.vorburger.mariadb4j.DB;
import ch.vorburger.mariadb4j.DBConfigurationBuilder;
import org.apache.commons.io.IOUtils;
import org.craftercms.commons.entitlements.validator.impl.DefaultDbIntegrityValidatorImpl;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.security.crypto.PasswordEncoder;
import org.junit.Test;

import java.io.InputStream;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.*;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

public class AdminPasswordInitializationTest {

	private static final String SCHEMA_NAME = "crafter";
	private static final Pattern ADMIN_SEED =
		Pattern.compile("VALUES\\s*\\(\\s*1\\s*,\\s*CURRENT_TIMESTAMP\\s*,\\s*'admin'\\s*,\\s*'([^']*)'");

	@Test
	public void seedScriptDoesNotShipAnAdminPassword() throws Exception {
		try (InputStream in = getClass().getClassLoader()
			.getResourceAsStream("crafter/studio/database/createDDL.sql")) {
			assertNotNull(in);
			Matcher matcher = ADMIN_SEED.matcher(IOUtils.toString(in, UTF_8));
			assertTrue("admin seed row not found", matcher.find());
			assertEquals("", matcher.group(1));
		}
	}

	@Test
	public void emptyPasswordsNeverMatch() {
		PasswordEncoder encoder = new PasswordEncoder();
		assertFalse(encoder.matches("", ""));
		assertFalse(encoder.matches("placeholder-password", ""));
		assertFalse(encoder.matches("", encoder.encode("placeholder-password")));
		assertTrue(encoder.matches("placeholder-password", encoder.encode("placeholder-password")));
	}

	@Test
	public void initializerGeneratesAdminPasswordWhenRandomPasswordIsEnabled() throws Exception {
		String rootPassword = UUID.randomUUID().toString().replace("-", "");
		DBConfigurationBuilder builder = DBConfigurationBuilder.newBuilder();
		builder.setPort(0);
		builder.setSecurityDisabled(false);
		builder.setDefaultRootPassword(rootPassword);
		DB database = DB.newEmbeddedDB(builder.build());
		database.start();
		try {
			String url = "jdbc:mariadb://127.0.0.1:" + database.getConfiguration().getPort() +
				"?user=root&password=" + rootPassword + "&sslMode=disable";
			DataSourceInitializerImpl initializer = new DataSourceInitializerImpl();
			initializer.setDelimiter(" ;");
			initializer.setStudioConfiguration(configuration(url, rootPassword, true));
			initializer.setIntegrityValidator(new DefaultDbIntegrityValidatorImpl());

			initializer.initDataSource();
			String generated = adminPassword(url);
			assertFalse("admin password left empty", generated == null || generated.isEmpty());
			PasswordEncoder encoder = new PasswordEncoder();
			assertFalse(encoder.matches("", generated));
			assertFalse(encoder.matches("placeholder-password", generated));

			initializer.initDataSource();
			assertEquals("a later startup replaced the admin password", generated, adminPassword(url));
		} finally {
			database.stop();
		}
	}

	@Test
	public void initializerLeavesAdminPasswordEmptyWhenRandomPasswordIsDisabled() throws Exception {
		String rootPassword = UUID.randomUUID().toString().replace("-", "");
		DBConfigurationBuilder builder = DBConfigurationBuilder.newBuilder();
		builder.setPort(0);
		builder.setSecurityDisabled(false);
		builder.setDefaultRootPassword(rootPassword);
		DB database = DB.newEmbeddedDB(builder.build());
		database.start();
		try {
			String url = "jdbc:mariadb://127.0.0.1:" + database.getConfiguration().getPort() +
				"?user=root&password=" + rootPassword + "&sslMode=disable";
			DataSourceInitializerImpl initializer = new DataSourceInitializerImpl();
			initializer.setDelimiter(" ;");
			initializer.setStudioConfiguration(configuration(url, rootPassword, false));
			initializer.setIntegrityValidator(new DefaultDbIntegrityValidatorImpl());

			// Startup continues without failing
			initializer.initDataSource();
			String stored = adminPassword(url);
			assertTrue("admin password was generated although generation is disabled", stored == null || stored.isEmpty());

			// An empty login password is rejected for the account left without a password
			PasswordEncoder encoder = new PasswordEncoder();
			assertFalse(encoder.matches("", stored == null ? "" : stored));

			initializer.initDataSource();
			assertEquals("a later startup set the admin password although generation is disabled", stored, adminPassword(url));
		} finally {
			database.stop();
		}
	}

	@Test
	public void initializerKeepsPreExistingAdminPassword() throws Exception {
		String rootPassword = UUID.randomUUID().toString().replace("-", "");
		DBConfigurationBuilder builder = DBConfigurationBuilder.newBuilder();
		builder.setPort(0);
		builder.setSecurityDisabled(false);
		builder.setDefaultRootPassword(rootPassword);
		DB database = DB.newEmbeddedDB(builder.build());
		database.start();
		try {
			String url = "jdbc:mariadb://127.0.0.1:" + database.getConfiguration().getPort() +
				"?user=root&password=" + rootPassword + "&sslMode=disable";
			DataSourceInitializerImpl initializer = new DataSourceInitializerImpl();
			initializer.setDelimiter(" ;");
			initializer.setStudioConfiguration(configuration(url, rootPassword, false));
			initializer.setIntegrityValidator(new DefaultDbIntegrityValidatorImpl());

			// Create the tables, then give the admin account an existing password, as on an upgraded install
			initializer.initDataSource();
			String existing = new PasswordEncoder().encode("existing-admin-password");
			setAdminPassword(url, existing);
			assertEquals(existing, adminPassword(url));

			initializer.setStudioConfiguration(configuration(url, rootPassword, true));
			initializer.initDataSource();
			assertEquals("startup replaced the existing admin password", existing, adminPassword(url));
		} finally {
			database.stop();
		}
	}

	private static void setAdminPassword(String url, String password) throws Exception {
		try (Connection connection = DriverManager.getConnection(url);
		     Statement statement = connection.createStatement()) {
			statement.executeUpdate("UPDATE " + SCHEMA_NAME + ".user SET password = '" + password +
				"' WHERE username = 'admin'");
		}
	}

	private static String adminPassword(String url) throws Exception {
		try (Connection connection = DriverManager.getConnection(url);
		     Statement statement = connection.createStatement();
		     ResultSet rs = statement.executeQuery(
			     "SELECT password FROM " + SCHEMA_NAME + ".user WHERE username = 'admin'")) {
			assertTrue("admin account not seeded", rs.next());
			return rs.getString(1);
		}
	}

	private static StudioConfiguration configuration(String url, String dbPassword, boolean randomPasswordEnabled) {
		Map<String, String> values = new HashMap<>();
		values.put(DB_INITIALIZER_ENABLED, "true");
		values.put(DB_DRIVER, "org.mariadb.jdbc.Driver");
		values.put(DB_INITIALIZER_URL, url);
		values.put(DB_SCHEMA, SCHEMA_NAME);
		values.put(DB_USER, "studio_test");
		values.put(DB_PASSWORD, dbPassword);
		values.put(DB_INITIALIZER_CREATE_SCHEMA_SCRIPT_LOCATION, "crafter/studio/database/createSchema.sql");
		values.put(DB_INITIALIZER_CREATE_DB_SCRIPT_LOCATION, "crafter/studio/database/createDDL.sql");
		values.put(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_ENABLED, String.valueOf(randomPasswordEnabled));
		values.put(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_LENGTH, "16");
		values.put(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_CHARS, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789");

		StudioConfiguration configuration = mock(StudioConfiguration.class);
		when(configuration.getProperty(anyString())).thenAnswer(invocation -> values.get(invocation.<String>getArgument(0)));
		when(configuration.getProperty(eq(DB_MAX_RECURSIVE_ITERATIONS), eq(Integer.class), any()))
			.thenAnswer(invocation -> invocation.getArgument(2));
		return configuration;
	}
}
