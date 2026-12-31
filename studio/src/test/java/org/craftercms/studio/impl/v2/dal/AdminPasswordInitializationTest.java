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
import org.craftercms.commons.crypto.CryptoUtils;
import org.craftercms.commons.entitlements.validator.impl.DefaultDbIntegrityValidatorImpl;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.security.crypto.PasswordEncoder;
import org.junit.AfterClass;
import org.junit.BeforeClass;
import org.junit.Test;

import java.io.InputStream;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.*;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

/**
 * Checks how the database initializer sets the initial password of the admin account: on a fresh database, on a
 * database created from the shipped scripts, on an existing database that still has the initial default password,
 * when random password generation is disabled, when several nodes start at the same time, and when the password
 * can't be initialized.
 */
public class AdminPasswordInitializationTest {

	private static final String ADMIN = "admin";
	// Initial default password hash used by the database scripts of earlier versions
	private static final String INITIAL_DEFAULT_HASH = "vTwNOJ8GJdyrP7rrvQnpwsd2hCV1xRrJdTX2sb51i+w=|R68ms0Od3AngQMdEeKY6lA==";
	private static final Pattern ADMIN_SEED =
		Pattern.compile("VALUES\\s*\\(\\s*1\\s*,\\s*CURRENT_TIMESTAMP\\s*,\\s*'admin'\\s*,\\s*'([^']*)'");

	private static DB database;
	private static DBConfigurationBuilder databaseConfig;

	@BeforeClass
	public static void startDatabase() throws Exception {
		databaseConfig = DBConfigurationBuilder.newBuilder();
		databaseConfig.setPort(0);
		databaseConfig.setSecurityDisabled(true);
		databaseConfig.setDeletingTemporaryBaseAndDataDirsOnShutdown(true);
		database = DB.newEmbeddedDB(databaseConfig.build());
		database.start();
	}

	@AfterClass
	public static void stopDatabase() throws Exception {
		if (database != null) {
			database.stop();
		}
	}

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
	public void freshInitializationSetsRandomAdminPassword() throws Exception {
		String schema = schema();
		DataSourceInitializerImpl initializer = initializer(schema, true);

		initializer.initDataSource();

		String stored = adminPassword(schema);
		assertGeneratedPassword(stored);
		assertFalse("admin account accepts its username as password", matches(ADMIN, stored));
		assertFalse("admin account accepts an empty password", matches("", stored));

		initializer.initDataSource();
		assertEquals("a later startup replaced the admin password", stored, adminPassword(schema));
	}

	@Test
	public void startupOfExistingDatabaseCreatedFromShippedScriptsSetsRandomAdminPassword() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);
		assertEquals("admin password should be empty after running the shipped scripts", "", adminPassword(schema));

		DataSourceInitializerImpl initializer = initializer(schema, true);
		initializer.initDataSource();

		String stored = adminPassword(schema);
		assertGeneratedPassword(stored);
		assertFalse(matches(ADMIN, stored));
	}

	@Test
	public void startupReplacesInitialDefaultAdminPassword() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);
		setAdminPassword(schema, INITIAL_DEFAULT_HASH);
		assertTrue(matches(ADMIN, adminPassword(schema)));

		DataSourceInitializerImpl initializer = initializer(schema, true);
		initializer.initDataSource();

		String stored = adminPassword(schema);
		assertNotEquals("initial default admin password was not replaced", INITIAL_DEFAULT_HASH, stored);
		assertGeneratedPassword(stored);
		assertFalse("admin account still accepts the initial default password", matches(ADMIN, stored));

		initializer.initDataSource();
		assertEquals("a later startup replaced the admin password", stored, adminPassword(schema));
	}

	@Test
	public void startupKeepsChangedAdminPassword() throws Exception {
		String schema = schema();
		DataSourceInitializerImpl initializer = initializer(schema, true);
		initializer.initDataSource();

		String changed = CryptoUtils.hashPassword(UUID.randomUUID().toString());
		setAdminPassword(schema, changed);

		initializer.initDataSource();
		assertEquals("a changed admin password was replaced on startup", changed, adminPassword(schema));
	}

	@Test
	public void disabledRandomPasswordGenerationLeavesAdminPasswordUnchanged() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);

		DataSourceInitializerImpl initializer = initializer(schema, false);
		initializer.initDataSource();
		assertEquals("admin password changed although generation is disabled", "", adminPassword(schema));

		setAdminPassword(schema, INITIAL_DEFAULT_HASH);
		initializer.initDataSource();
		assertEquals("admin password changed although generation is disabled", INITIAL_DEFAULT_HASH,
			adminPassword(schema));
	}

	@Test
	public void concurrentInitializersSetSingleAdminPassword() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);

		int nodes = 4;
		ExecutorService executor = Executors.newFixedThreadPool(nodes);
		try {
			List<Callable<Void>> tasks = new ArrayList<>();
			for (int i = 0; i < nodes; i++) {
				tasks.add(() -> {
					initializer(schema, true).initDataSource();
					return null;
				});
			}
			for (Future<Void> future : executor.invokeAll(tasks)) {
				future.get();
			}
		} finally {
			executor.shutdownNow();
		}

		assertGeneratedPassword(adminPassword(schema));
	}

	@Test
	public void concurrentInitializersReplaceInitialDefaultAdminPasswordOnce() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);
		setAdminPassword(schema, INITIAL_DEFAULT_HASH);

		int nodes = 4;
		ExecutorService executor = Executors.newFixedThreadPool(nodes);
		try {
			List<Callable<Void>> tasks = new ArrayList<>();
			for (int i = 0; i < nodes; i++) {
				tasks.add(() -> {
					initializer(schema, true).initDataSource();
					return null;
				});
			}
			for (Future<Void> future : executor.invokeAll(tasks)) {
				future.get();
			}
		} finally {
			executor.shutdownNow();
		}

		String stored = adminPassword(schema);
		assertGeneratedPassword(stored);
		assertFalse(matches(ADMIN, stored));
	}

	@Test
	public void initializationFailsWhenAdminPasswordCannotBeUpdated() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);

		execute("CREATE TRIGGER " + schema + ".skip_admin_password_update BEFORE UPDATE ON " + schema + ".user " +
			"FOR EACH ROW SET NEW.password = OLD.password");
		try {
			DataSourceInitializerImpl initializer = initializer(schema, true);
			IllegalStateException ex = assertThrows(IllegalStateException.class, initializer::initDataSource);
			assertTrue(ex.getMessage().contains("admin account password"));
			assertEquals("", adminPassword(schema));
		} finally {
			execute("DROP TRIGGER IF EXISTS " + schema + ".skip_admin_password_update");
		}
	}

	@Test
	public void initializationFailsWhenAdminPasswordCannotBeRead() throws Exception {
		String schema = schema();
		createDatabaseFromShippedScripts(schema);
		execute("RENAME TABLE " + schema + ".user TO " + schema + ".user_renamed");

		DataSourceInitializerImpl initializer = initializer(schema, true);
		IllegalStateException ex = assertThrows(IllegalStateException.class, initializer::initDataSource);
		assertTrue(ex.getCause() instanceof SQLException);
	}

	private static void assertGeneratedPassword(String stored) {
		assertFalse("admin password left empty", stored == null || stored.isEmpty());
		assertTrue("admin password is not a stored hash", stored.contains(CryptoUtils.PASSWORD_SEP));
		assertFalse(matches(ADMIN, stored));
	}

	private static boolean matches(String rawPassword, String stored) {
		return new PasswordEncoder().matches(rawPassword, stored);
	}

	private static String schema() {
		return "admin_pwd_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
	}

	private static String serverUrl() {
		String url = databaseConfig.getURL("mysql");
		return url + (url.contains("?") ? "&" : "?") + "user=root&password=";
	}

	private static String schemaUrl(String schema) {
		String url = databaseConfig.getURL(schema);
		return url + (url.contains("?") ? "&" : "?") + "user=root&password=";
	}

	private static void createDatabaseFromShippedScripts(String schema) throws Exception {
		// Let the initializer create the schema from the shipped scripts, then reset the admin password to the
		// empty value the scripts seed
		initializer(schema, false).initDataSource();
		setAdminPassword(schema, "");
	}

	private static String adminPassword(String schema) throws Exception {
		try (Connection connection = DriverManager.getConnection(schemaUrl(schema));
			 Statement statement = connection.createStatement();
			 ResultSet rs = statement.executeQuery("SELECT password FROM user WHERE username = 'admin'")) {
			assertTrue("admin account not seeded", rs.next());
			return rs.getString(1);
		}
	}

	private static void setAdminPassword(String schema, String password) throws Exception {
		try (Connection connection = DriverManager.getConnection(schemaUrl(schema));
			 var ps = connection.prepareStatement("UPDATE user SET password = ? WHERE username = 'admin'")) {
			ps.setString(1, password);
			assertEquals(1, ps.executeUpdate());
		}
	}

	private static void execute(String sql) throws Exception {
		try (Connection connection = DriverManager.getConnection(serverUrl());
			 Statement statement = connection.createStatement()) {
			statement.execute(sql);
		}
	}

	private static DataSourceInitializerImpl initializer(String schema, boolean randomPasswordEnabled) {
		DataSourceInitializerImpl initializer = new DataSourceInitializerImpl();
		initializer.setDelimiter(" ;");
		initializer.setStudioConfiguration(configuration(schema, randomPasswordEnabled));
		initializer.setIntegrityValidator(new DefaultDbIntegrityValidatorImpl());
		return initializer;
	}

	private static StudioConfiguration configuration(String schema, boolean randomPasswordEnabled) {
		Map<String, String> values = new HashMap<>();
		values.put(DB_INITIALIZER_ENABLED, "true");
		values.put(DB_DRIVER, "org.mariadb.jdbc.Driver");
		values.put(DB_INITIALIZER_URL, serverUrl());
		values.put(DB_SCHEMA, schema);
		values.put(DB_USER, schema + "_user");
		values.put(DB_PASSWORD, "placeholder");
		values.put(DB_INITIALIZER_CREATE_SCHEMA_SCRIPT_LOCATION, "crafter/studio/database/createSchema.sql");
		values.put(DB_INITIALIZER_CREATE_DB_SCRIPT_LOCATION, "crafter/studio/database/createDDL.sql");
		values.put(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_ENABLED, String.valueOf(randomPasswordEnabled));
		values.put(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_LENGTH, "16");
		values.put(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_CHARS,
			"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789");

		StudioConfiguration configuration = org.mockito.Mockito.mock(StudioConfiguration.class);
		org.mockito.Mockito.when(configuration.getProperty(org.mockito.ArgumentMatchers.anyString()))
			.thenAnswer(invocation -> values.get(invocation.<String>getArgument(0)));
		org.mockito.Mockito.when(configuration.getProperty(org.mockito.ArgumentMatchers.eq(DB_MAX_RECURSIVE_ITERATIONS),
				org.mockito.ArgumentMatchers.eq(Integer.class), org.mockito.ArgumentMatchers.any()))
			.thenAnswer(invocation -> invocation.getArgument(2));
		return configuration;
	}
}
