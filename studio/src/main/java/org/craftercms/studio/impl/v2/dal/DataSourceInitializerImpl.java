/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.io.StringReader;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.Types;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

import org.apache.commons.io.IOUtils;
import org.apache.commons.lang3.RandomStringUtils;
import org.apache.commons.lang3.StringUtils;
import org.apache.ibatis.jdbc.ScriptRunner;
import org.craftercms.commons.crypto.CryptoUtils;
import org.craftercms.commons.entitlements.validator.DbIntegrityValidator;
import org.craftercms.studio.api.v1.constant.StudioConstants;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.craftercms.studio.api.v2.dal.DataSourceInitializer;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;

import static java.lang.String.valueOf;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v1.constant.StudioConstants.RECURSIVE_ITERATIONS_HARD_LIMIT;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.*;

public class DataSourceInitializerImpl implements DataSourceInitializer {

    private final static Logger logger = LoggerFactory.getLogger(DataSourceInitializerImpl.class);

    /**
     * Database queries
     */
    private final static String SCHEMA = "{schema}";
    private final static String CRAFTER_SCHEMA_NAME = "@crafter_schema_name";
    private final static String CRAFTER_USER = "@crafter_user";
    private final static String CRAFTER_PASSWORD = "@crafter_password";
    private final static String DB_QUERY_CHECK_SCHEMA_EXISTS =
            "SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = '{schema}'";
    private final static String DB_QUERY_CHECK_TABLES = "SHOW TABLES FROM {schema}";
	private final static String DB_QUERY_REPLACE_ADMIN_PASSWORD =
		"UPDATE {schema}.user SET password = ? WHERE username = 'admin' AND password <=> ?";
	private final static String DB_QUERY_GET_ADMIN_CREDENTIALS =
		"SELECT username, password FROM {schema}.user WHERE username = 'admin'";
	private final static String ADMIN_USERNAME = "admin";
	private final static int ADMIN_PASSWORD_CHECK_ATTEMPTS = 30;
	private final static long ADMIN_PASSWORD_CHECK_INTERVAL_MS = 1000;
    private final static String MAX_VALUE = "{maxValue}";
    private final static String DB_QUERY_SET_MAX_RECURSIVE_ITERATIONS = "SET GLOBAL max_recursive_iterations = " + MAX_VALUE;

    protected String delimiter;
    protected StudioConfiguration studioConfiguration;
    protected DbIntegrityValidator integrityValidator;

    @Override
    public void initDataSource() {
        if (isEnabled()) {
            try {
                Class.forName(studioConfiguration.getProperty(DB_DRIVER));
            } catch (Exception e) {
                logger.error("Error loading the JDBC driver", e);
            }

            try (Connection conn = DriverManager.getConnection(studioConfiguration.getProperty(DB_INITIALIZER_URL))) {
                logger.debug("Check if the database schema already exists");
                try(Statement statement = conn.createStatement();
                    ResultSet rs = statement.executeQuery(
                            DB_QUERY_CHECK_SCHEMA_EXISTS.replace(SCHEMA, studioConfiguration.getProperty(DB_SCHEMA)))) {

                    if (rs.next()) {
                        logger.debug("Database schema exists. Check if it is empty.");
                        try (ResultSet rs2 = statement.executeQuery(
                                DB_QUERY_CHECK_TABLES.replace(SCHEMA, studioConfiguration.getProperty(DB_SCHEMA)))) {
                            List<String> tableNames = new ArrayList<>();
                            while (rs2.next()) {
                                tableNames.add(rs2.getString(1));
                            }
                            if (tableNames.size() == 0) {
                                createDatabaseTables(conn, statement);
                            } else {
                                logger.debug("Database already exists. Validate the integrity of the database");
                            }
                        }
                    } else {
                        // Database does not exist
                        createSchema(conn);
                        createDatabaseTables(conn, statement);
                    }

                    ensureAdminPasswordSet(conn);

                    setMaxRecursion(statement);

                } catch (SQLException | IOException e) {
                    logger.error("Failed to initialize the database", e);
                }
            } catch (SQLException e) {
                logger.error("Failed to connect to the database while trying to initialize it", e);
            }
        }
    }

    private void setMaxRecursion(Statement statement) {
        try {
            int maxIterations = Math.min(studioConfiguration.getProperty(DB_MAX_RECURSIVE_ITERATIONS, Integer.class, RECURSIVE_ITERATIONS_HARD_LIMIT),
                    RECURSIVE_ITERATIONS_HARD_LIMIT);
            statement.execute(DB_QUERY_SET_MAX_RECURSIVE_ITERATIONS.replace(MAX_VALUE, valueOf(maxIterations)));
        } catch (SQLException e) {
            logger.error("Failed to set max_recursive_iterations", e);
        }
    }

    private void createDatabaseTables(Connection conn, Statement statement) throws SQLException, IOException {
        String createDbScriptPath = getCreateDBScriptPath();
        // The database does not exist
        logger.info("The database tables do not exist.");
        logger.info("Create the database tables from the script '{}'", createDbScriptPath);
        ScriptRunner sr = new ScriptRunner(conn);

        sr.setDelimiter(delimiter);
        sr.setStopOnError(true);
        sr.setLogWriter(null);

        try {
            // TODO: Use Apache Commons or Spring Utils to avoid using the Class Loader directly
            InputStream is = getClass().getClassLoader().getResourceAsStream(createDbScriptPath);
            String scriptContent = IOUtils.toString(is, UTF_8);
            Reader reader = new StringReader(
                    scriptContent.replaceAll(CRAFTER_SCHEMA_NAME, studioConfiguration.getProperty(DB_SCHEMA)));
                sr.runScript(reader);

            integrityValidator.store(conn);
        } catch (Exception e) {
            logger.error("Failed to run the DB create script '{}'", createDbScriptPath, e);
        }
    }

	/**
	 * Makes sure the admin account has a password before startup continues. The seeded admin account has no
	 * password, and installs created by older scripts may still use the initial default password; in both cases a
	 * random password is generated when random admin password generation is enabled. When it is disabled, the
	 * stored password is left unchanged.
	 * <p>
	 * Every node runs this initializer, so the password is only replaced if it still has the value that was read,
	 * and a node that loses the race (or can't write, e.g. a read-only replica) uses the password set elsewhere.
	 * Startup fails if the admin password can't be initialized.
	 */
	private void ensureAdminPasswordSet(Connection conn) {
		try {
			AdminPassword storedPassword = readAdminPassword(conn);
			if (!storedPassword.accountExists()) {
				return;
			}
			String currentPassword = storedPassword.password();
			if (!needsNewAdminPassword(currentPassword)) {
				return;
			}
			if (!isRandomAdminPasswordEnabled()) {
				logger.warn("The admin account has no password or still uses the initial default password, and random " +
					"admin password generation is disabled ({}).", DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_ENABLED);
				return;
			}
			// Run the conditional update and the following reads in auto-commit mode so each read sees the latest
			// committed value, even when another node updates the password concurrently
			conn.setAutoCommit(true);

			String randomPassword = generateRandomPassword();
			String hashedPassword = CryptoUtils.hashPassword(randomPassword);
			int updated;
			try {
				updated = replaceAdminPassword(conn, currentPassword, hashedPassword);
			} catch (SQLException e) {
				// Another node may own the write (e.g. this node's database is a read-only replica)
				logger.debug("Could not update the admin account password, checking if another node set it", e);
				updated = 0;
			}

			if (updated > 0) {
				AdminPassword stored = readAdminPassword(conn);
				if (stored.accountExists() && !needsNewAdminPassword(stored.password())) {
					logger.info("*** Admin Account Password: \"{}\" ***", randomPassword);
					return;
				}
			}

			// Another node set the password first, or this node's database receives it through replication
			for (int attempt = 0; attempt < ADMIN_PASSWORD_CHECK_ATTEMPTS; attempt++) {
				AdminPassword latest = readAdminPassword(conn);
				if (latest.accountExists() && !needsNewAdminPassword(latest.password())) {
					logger.debug("The admin account password was set by another node");
					return;
				}
				Thread.sleep(ADMIN_PASSWORD_CHECK_INTERVAL_MS);
			}
			throw new IllegalStateException("The admin account password could not be initialized");
		} catch (SQLException e) {
			throw new IllegalStateException("Failed to initialize the admin account password", e);
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			throw new IllegalStateException("Interrupted while initializing the admin account password", e);
		}
	}

	private AdminPassword readAdminPassword(Connection conn) throws SQLException {
		try (Statement statement = conn.createStatement();
			 ResultSet rs = statement.executeQuery(
				 DB_QUERY_GET_ADMIN_CREDENTIALS.replace(SCHEMA, studioConfiguration.getProperty(DB_SCHEMA)))) {
			return rs.next() ? new AdminPassword(true, rs.getString(2)) : new AdminPassword(false, null);
		}
	}

	private boolean needsNewAdminPassword(String password) {
		if (StringUtils.isEmpty(password)) {
			return true;
		}
		if (password.indexOf(CryptoUtils.PASSWORD_SEP) < 0) {
			return false;
		}
		// Older database scripts seeded the admin account with its username as the initial default password
		return CryptoUtils.matchPassword(password, ADMIN_USERNAME);
	}

	/**
	 * Replaces the admin password only if it still has the value that was read, so concurrent nodes don't
	 * overwrite each other.
	 *
	 * @return the number of updated rows
	 */
	private int replaceAdminPassword(Connection conn, String currentPassword, String newPassword) throws SQLException {
		String sql = DB_QUERY_REPLACE_ADMIN_PASSWORD.replace(SCHEMA, studioConfiguration.getProperty(DB_SCHEMA));
		try (PreparedStatement ps = conn.prepareStatement(sql)) {
			ps.setString(1, newPassword);
			if (currentPassword == null) {
				ps.setNull(2, Types.VARCHAR);
			} else {
				ps.setString(2, currentPassword);
			}
			return ps.executeUpdate();
		}
	}

	private record AdminPassword(boolean accountExists, String password) {
    }

    private void createSchema(Connection conn) throws SQLException {
        String createSchemaScriptPath = getCreateSchemaScriptPath();
        // Database does not exist
        logger.info("The database schema does not exists.");
        logger.info("Create the database schema from the script '{}'", createSchemaScriptPath);
        ScriptRunner sr = new ScriptRunner(conn);

        sr.setDelimiter(delimiter);
        sr.setStopOnError(true);
        sr.setLogWriter(null);

        try {
            // TODO: Use Apache Commons or Spring Utils to avoid using the Class Loader directly
            InputStream is = getClass().getClassLoader().getResourceAsStream(createSchemaScriptPath);
            String scriptContent = IOUtils.toString(is, UTF_8);
            Reader reader = new StringReader(
                    scriptContent.replaceAll(CRAFTER_SCHEMA_NAME, studioConfiguration.getProperty(DB_SCHEMA))
                            .replaceAll(CRAFTER_USER, studioConfiguration.getProperty(DB_USER))
                            .replaceAll(CRAFTER_PASSWORD, studioConfiguration.getProperty(DB_PASSWORD)));
            sr.runScript(reader);
        } catch (Exception e) {
            logger.error("Failed to run the DB schema create script '{}'", createSchemaScriptPath, e);
            throw new SQLException("Failed to run the DB schema create script '" + createSchemaScriptPath + "'", e);
        }
    }

    public boolean isEnabled() {
        return Boolean.parseBoolean(studioConfiguration.getProperty(DB_INITIALIZER_ENABLED));
    }

    private String generateRandomPassword() {
        int passwordLength = Integer.parseInt(
                studioConfiguration.getProperty(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_LENGTH));
        String passwordChars = studioConfiguration.getProperty(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_CHARS);
        return RandomStringUtils.random(passwordLength, passwordChars);
    }

    private String getCreateDBScriptPath() {
        return studioConfiguration.getProperty(DB_INITIALIZER_CREATE_DB_SCRIPT_LOCATION);
    }

    private String getCreateSchemaScriptPath() {
        return studioConfiguration.getProperty(DB_INITIALIZER_CREATE_SCHEMA_SCRIPT_LOCATION);
    }

    private boolean isRandomAdminPasswordEnabled() {
        return Boolean.parseBoolean(studioConfiguration.getProperty(DB_INITIALIZER_RANDOM_ADMIN_PASSWORD_ENABLED));
    }

    public void setDelimiter(String delimiter) {
        this.delimiter = delimiter;
    }

    public void setStudioConfiguration(StudioConfiguration studioConfiguration) {
        this.studioConfiguration = studioConfiguration;
    }

    public void setIntegrityValidator(final DbIntegrityValidator integrityValidator) {
        this.integrityValidator = integrityValidator;
    }

}
