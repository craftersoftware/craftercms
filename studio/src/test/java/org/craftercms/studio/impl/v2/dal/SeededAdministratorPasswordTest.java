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
import ch.vorburger.mariadb4j.DBConfiguration;
import ch.vorburger.mariadb4j.DBConfigurationBuilder;
import org.apache.commons.configuration2.CombinedConfiguration;
import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.configuration2.tree.DefaultExpressionEngine;
import org.apache.commons.configuration2.tree.DefaultExpressionEngineSymbols;
import org.apache.commons.configuration2.tree.ExpressionEngine;
import org.apache.commons.configuration2.tree.ImmutableNode;
import org.apache.commons.configuration2.tree.OverrideCombiner;
import org.craftercms.commons.config.YamlConfiguration;
import org.craftercms.commons.entitlements.validator.impl.DefaultDbIntegrityValidatorImpl;
import org.craftercms.studio.api.v1.constant.StudioConstants;
import org.craftercms.studio.api.v1.constant.StudioXmlConstants;
import org.craftercms.studio.api.v2.dal.QueryParameterNames;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.dal.UserDAO;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.security.LoginAttemptManagerImpl;
import org.craftercms.studio.impl.v2.security.authentication.db.DbAuthenticationProvider;
import org.craftercms.studio.impl.v2.security.crypto.PasswordEncoder;
import org.craftercms.studio.impl.v2.security.userdetails.DbUserDetailsService;
import org.dom4j.Document;
import org.dom4j.Element;
import org.dom4j.Node;
import org.dom4j.io.SAXReader;
import org.junit.Test;
import org.springframework.security.authentication.AccountStatusUserDetailsChecker;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;

import java.io.InputStream;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_CONFIG_BASE_PATH;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_PERMISSION_MAPPINGS_FILE_NAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_ROLE_MAPPINGS_FILE_NAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.DB_INITIALIZER_URL;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.DB_PASSWORD;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.DB_SCHEMA;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.DB_USER;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.fail;

/**
 * Default Studio startup must not leave an enabled administrator that signs in with the
 * credential published in the bundle readme.
 */
public class SeededAdministratorPasswordTest {

	private static final Pattern LOGIN_FIELD = Pattern.compile("(?m)^[ \\t]*([A-Za-z]+):[ \\t]*(\\S+)[ \\t]*$");

	private static final Set<String> ADMINISTRATIVE_PERMISSIONS = Set.of(
		"create_users",
		"create_site",
		"write_global_configuration"
	);

	@Test
	public void publishedBundleCredentialDoesNotAuthenticateSeededAdministrator() throws Exception {
		Path repo = repositoryRoot();
		String username = loginField(repo.resolve("craftercms/resources/README.txt"), "username");
		String publishedCredential = loginField(repo.resolve("craftercms/resources/README.txt"), "password");
		assertNotNull("Bundle readme Logging In section does not publish a username", username);
		assertNotNull("Bundle readme Logging In section does not publish a credential", publishedCredential);

		String databaseCredential = UUID.randomUUID().toString().replace("-", "");
		DBConfigurationBuilder builder = DBConfigurationBuilder.newBuilder();
		builder.setPort(0);
		builder.setSecurityDisabled(false);
		builder.setDefaultRootPassword(databaseCredential);
		builder.setDriverClassName("org.mariadb.jdbc.Driver");
		DBConfiguration dbConfiguration = builder.build();
		DB database = DB.newEmbeddedDB(dbConfiguration);
		database.start();
		try {
			int port = database.getConfiguration().getPort();
			ShippedStudioConfiguration configuration = shippedConfiguration(repo, port, databaseCredential);
			DataSourceInitializerImpl initializer = new DataSourceInitializerImpl();
			initializer.setDelimiter(" ;");
			initializer.setStudioConfiguration(configuration);
			initializer.setIntegrityValidator(new DefaultDbIntegrityValidatorImpl());

			initializer.initDataSource();
			assertPublishedCredentialRejected(configuration, username, publishedCredential);

			// A later startup, when the schema already exists, must not put that credential back.
			initializer.initDataSource();
			assertPublishedCredentialRejected(configuration, username, publishedCredential);
		} finally {
			database.stop();
		}
	}

	private static void assertPublishedCredentialRejected(StudioConfiguration configuration, String username,
							      String publishedCredential) throws Exception {
		String schema = configuration.getProperty(DB_SCHEMA);
		try (Connection connection = DriverManager.getConnection(configuration.getProperty(DB_INITIALIZER_URL))) {
			if (!userTableExists(connection, schema)) {
				fail("Database initializer did not create the user table, so the seeded login path was not exercised");
			}
			connection.setCatalog(schema);
			User user = loadUser(connection, username);
			boolean administrator = user != null && user.isEnabled() && holdsAdministrativeRole(connection, username, configuration);
			boolean authenticated = false;
			if (user != null) {
				authenticated = authenticate(connection, username, publishedCredential);
			}
			assertFalse(
				"Default initialization authenticated the seeded account with the credential published in the bundle readme",
				authenticated);
			assertFalse(
				"Default initialization authenticated an administrator with the credential published in the bundle readme",
				authenticated && administrator);
		}
	}

	private static boolean authenticate(Connection connection, String username, String publishedCredential) {
		UserDAO userDao = (UserDAO) Proxy.newProxyInstance(
			UserDAO.class.getClassLoader(),
			new Class<?>[]{UserDAO.class},
			userDaoHandler(connection));
		DbUserDetailsService userDetailsService = new DbUserDetailsService(
			userDao,
			new LoginAttemptManagerImpl(10000, 2, 300, true));
		DbAuthenticationProvider provider = new DbAuthenticationProvider(userDetailsService);
		provider.setPasswordEncoder(new PasswordEncoder());
		provider.setPreAuthenticationChecks(new AccountStatusUserDetailsChecker());
		try {
			Authentication authentication = provider.authenticate(
				new UsernamePasswordAuthenticationToken(username, publishedCredential));
			return authentication != null && authentication.isAuthenticated();
		} catch (AuthenticationException ex) {
			return false;
		}
	}

	/**
	 * Runs the same query as {@code UserDAO.getUserByIdOrUsername}.
	 */
	private static User loadUser(Connection connection, String username) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
			"SELECT id, username, password, first_name, last_name, externally_managed, timezone, locale, email, enabled " +
				"FROM `user` WHERE id = ? OR username = ?")) {
			statement.setLong(1, -1);
			statement.setString(2, username);
			try (ResultSet resultSet = statement.executeQuery()) {
				if (!resultSet.next()) {
					return null;
				}
				User user = new User();
				user.setId(resultSet.getLong("id"));
				user.setUsername(resultSet.getString("username"));
				user.setPassword(resultSet.getString("password"));
				user.setFirstName(resultSet.getString("first_name"));
				user.setLastName(resultSet.getString("last_name"));
				user.setExternallyManaged(resultSet.getInt("externally_managed") > 0);
				user.setTimezone(resultSet.getString("timezone"));
				user.setLocale(resultSet.getString("locale"));
				user.setEmail(resultSet.getString("email"));
				user.setEnabledAsInt(resultSet.getInt("enabled"));
				return user;
			}
		}
	}

	private static InvocationHandler userDaoHandler(Connection connection) {
		return (proxy, method, args) -> {
			if (method.getDeclaringClass() == Object.class) {
				return switch (method.getName()) {
					case "toString" -> "seeded-user-dao";
					case "hashCode" -> System.identityHashCode(proxy);
					case "equals" -> proxy == args[0];
					default -> null;
				};
			}
			if ("getUserByIdOrUsername".equals(method.getName())) {
				@SuppressWarnings("unchecked")
				Map<String, Object> params = (Map<String, Object>) args[0];
				Object username = params.get(QueryParameterNames.USERNAME);
				return username == null ? null : loadUser(connection, username.toString());
			}
			throw new UnsupportedOperationException(method.getName());
		};
	}

	private static boolean userTableExists(Connection connection, String schema) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
			"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ? AND table_name = 'user'")) {
			statement.setString(1, schema);
			try (ResultSet resultSet = statement.executeQuery()) {
				return resultSet.next() && resultSet.getInt(1) > 0;
			}
		}
	}

	/**
	 * Group membership from {@code UserDAO.getUserGroups}, mapped through the shipped global role and
	 * permission files the same way {@code ConfigurationServiceInternalImpl} and
	 * {@code PermissionMappingsProviderImpl} read them.
	 */
	private static boolean holdsAdministrativeRole(Connection connection, String username,
						       StudioConfiguration configuration) throws Exception {
		List<String> groups = new ArrayList<>();
		try (PreparedStatement statement = connection.prepareStatement(
			"SELECT g.group_name FROM `group` g " +
				"INNER JOIN group_user gu ON gu.group_id = g.id " +
				"INNER JOIN `user` u ON gu.user_id = u.id " +
				"WHERE u.username = ?")) {
			statement.setString(1, username);
			try (ResultSet resultSet = statement.executeQuery()) {
				while (resultSet.next()) {
					groups.add(resultSet.getString(1));
				}
			}
		}
		if (groups.isEmpty()) {
			return false;
		}

		Path configDir = repositoryRoot()
			.resolve("studio/src/main/webapp")
			.resolve(StudioConstants.BOOTSTRAP_REPO_PATH)
			.resolve(StudioConstants.BOOTSTRAP_REPO_GLOBAL_PATH)
			.resolve(configuration.getProperty(CONFIGURATION_GLOBAL_CONFIG_BASE_PATH).replaceFirst("^/", ""));
		Map<String, List<String>> rolesByGroup = readRolesByGroup(
			configDir.resolve(configuration.getProperty(CONFIGURATION_GLOBAL_ROLE_MAPPINGS_FILE_NAME)));
		Set<String> roles = new HashSet<>();
		for (String group : groups) {
			List<String> mapped = rolesByGroup.get(group);
			if (mapped != null) {
				roles.addAll(mapped);
			}
		}
		if (roles.isEmpty()) {
			return false;
		}
		Set<String> permissions = readPermissions(
			configDir.resolve(configuration.getProperty(CONFIGURATION_GLOBAL_PERMISSION_MAPPINGS_FILE_NAME)),
			roles);
		for (String permission : permissions) {
			if (ADMINISTRATIVE_PERMISSIONS.contains(permission)) {
				return true;
			}
		}
		return false;
	}

	private static Map<String, List<String>> readRolesByGroup(Path file) throws Exception {
		Map<String, List<String>> rolesByGroup = new HashMap<>();
		Document document = new SAXReader().read(file.toFile());
		Element root = document.getRootElement();
		if (!root.getName().equals(StudioXmlConstants.DOCUMENT_ROLE_MAPPINGS)) {
			return rolesByGroup;
		}
		List<Node> groupNodes = root.selectNodes(StudioXmlConstants.DOCUMENT_ELM_GROUPS_NODE);
		for (Node node : groupNodes) {
			String groupName = node.valueOf(StudioXmlConstants.DOCUMENT_ATTR_NAME);
			if (groupName == null || groupName.isEmpty()) {
				continue;
			}
			List<String> roles = new ArrayList<>();
			for (Node roleNode : node.selectNodes(StudioXmlConstants.DOCUMENT_ELM_PERMISSION_ROLE)) {
				roles.add(roleNode.getText());
			}
			rolesByGroup.put(groupName, roles);
		}
		return rolesByGroup;
	}

	private static Set<String> readPermissions(Path file, Set<String> roles) throws Exception {
		Set<String> permissions = new HashSet<>();
		Document document = new SAXReader().read(file.toFile());
		Element permissionsRoot = document.getRootElement();
		if (!permissionsRoot.getName().equals(StudioXmlConstants.DOCUMENT_PERMISSIONS)) {
			return permissions;
		}
		Element siteNode = (Element) permissionsRoot.selectSingleNode(StudioXmlConstants.DOCUMENT_ELM_SITE);
		if (siteNode != null) {
			permissionsRoot = siteNode;
		}
		for (Node roleNode : permissionsRoot.selectNodes(StudioXmlConstants.DOCUMENT_ELM_PERMISSION_ROLE)) {
			String roleName = roleNode.valueOf(StudioXmlConstants.DOCUMENT_ATTR_NAME);
			if (!roles.contains(roleName)) {
				continue;
			}
			for (Node ruleNode : roleNode.selectNodes(StudioXmlConstants.DOCUMENT_ELM_PERMISSION_RULE)) {
				for (Node permissionNode : ruleNode.selectNodes(StudioXmlConstants.DOCUMENT_ELM_ALLOWED_PERMISSIONS)) {
					permissions.add(permissionNode.getText().toLowerCase(Locale.ROOT));
				}
			}
		}
		return permissions;
	}

	private static String loginField(Path readme, String field) throws Exception {
		String text = Files.readString(readme);
		int section = text.indexOf("Logging In");
		if (section < 0) {
			return null;
		}
		int nextSection = text.indexOf("Create a New Site", section + 1);
		String loggingIn = nextSection < 0 ? text.substring(section) : text.substring(section, nextSection);
		Matcher matcher = LOGIN_FIELD.matcher(loggingIn);
		while (matcher.find()) {
			if (field.equalsIgnoreCase(matcher.group(1))) {
				return matcher.group(2);
			}
		}
		return null;
	}

	private static ShippedStudioConfiguration shippedConfiguration(Path repo, int port, String databaseCredential)
		throws Exception {
		Path base = repo.resolve("studio/src/main/resources/crafter/studio/studio-config.yaml");
		Path bundleOverride = repo.resolve(
			"craftercms/resources/env/authoring/tomcat-config/crafter/studio/extension/studio-config-override.yaml");
		ShippedStudioConfiguration configuration = new ShippedStudioConfiguration(base, bundleOverride);
		String schema = configuration.getProperty(DB_SCHEMA);
		if (schema == null || schema.contains("${")) {
			configuration.override(DB_SCHEMA, "crafter");
			schema = "crafter";
		}
		String account = "studio_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
		configuration.override(DB_USER, account);
		configuration.override(DB_PASSWORD, databaseCredential);
		configuration.override(DB_INITIALIZER_URL,
			"jdbc:mariadb://127.0.0.1:" + port + "?user=root&password=" + databaseCredential +
				"&socketTimeout=60000&sslMode=disable");
		configuration.rememberSchema(schema);
		return configuration;
	}

	private static Path repositoryRoot() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null && !Files.exists(dir.resolve("settings.gradle"))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("Could not locate the repository root");
		}
		return dir;
	}

	/**
	 * Loads the shipped Studio YAML the same way {@code StudioConfigurationImpl} does, then replaces only the
	 * connection coordinates so the initializer runs against the test database.
	 */
	private static final class ShippedStudioConfiguration implements StudioConfiguration {

		private final HierarchicalConfiguration<ImmutableNode> config;
		private final Map<String, String> overrides = new HashMap<>();

		private ShippedStudioConfiguration(Path baseYaml, Path bundleOverride) throws Exception {
			ExpressionEngine engine = expressionEngine();
			YamlConfiguration base = readYaml(baseYaml, engine);
			YamlConfiguration override = Files.exists(bundleOverride) ? readYaml(bundleOverride, engine) : new YamlConfiguration();
			if (!override.isEmpty()) {
				CombinedConfiguration combined = new CombinedConfiguration(new OverrideCombiner());
				combined.setExpressionEngine(engine);
				combined.addConfiguration(override);
				combined.addConfiguration(base);
				config = combined;
			} else {
				config = base;
			}
		}

		private static YamlConfiguration readYaml(Path path, ExpressionEngine engine) throws Exception {
			YamlConfiguration yaml = new YamlConfiguration();
			yaml.setExpressionEngine(engine);
			try (InputStream in = Files.newInputStream(path)) {
				yaml.read(in);
			}
			return yaml;
		}

		private static ExpressionEngine expressionEngine() {
			DefaultExpressionEngineSymbols symbols =
				new DefaultExpressionEngineSymbols.Builder(DefaultExpressionEngineSymbols.DEFAULT_SYMBOLS)
					.setPropertyDelimiter("/")
					.setEscapedDelimiter("\\/")
					.create();
			return new DefaultExpressionEngine(symbols);
		}

		private void override(String key, String value) {
			overrides.put(key, value);
		}

		private void rememberSchema(String schema) {
			overrides.put(DB_SCHEMA, schema);
		}

		@Override
		public void loadConfig() {
		}

		@Override
		public String getProperty(String key) {
			if (overrides.containsKey(key)) {
				return overrides.get(key);
			}
			return config.getString(key);
		}

		@Override
		public <T> T getProperty(String key, Class<T> clazz) {
			if (overrides.containsKey(key)) {
				return clazz.cast(overrides.get(key));
			}
			return config.get(clazz, key);
		}

		@Override
		public <T> T getProperty(String key, Class<T> clazz, T defaultVal) {
			if (overrides.containsKey(key)) {
				return clazz.cast(overrides.get(key));
			}
			return config.get(clazz, key, defaultVal);
		}

		@Override
		public <T> T[] getArray(String key, Class<T> clazz) {
			return (T[]) config.getArray(clazz, key);
		}

		@Override
		public <T> List<T> getList(String key, Class<T> clazz) {
			return config.getList(clazz, key);
		}

		@Override
		public HierarchicalConfiguration<ImmutableNode> getSubConfig(String key) {
			return config.configurationAt(key);
		}

		@Override
		public List<HierarchicalConfiguration<ImmutableNode>> getSubConfigs(String key) {
			return config.configurationsAt(key);
		}
	}
}
