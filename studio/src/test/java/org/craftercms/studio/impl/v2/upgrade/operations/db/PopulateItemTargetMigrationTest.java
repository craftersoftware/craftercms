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

package org.craftercms.studio.impl.v2.upgrade.operations.db;

import ch.vorburger.mariadb4j.DB;
import ch.vorburger.mariadb4j.DBConfigurationBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.junit.AfterClass;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Test;

import javax.sql.DataSource;
import java.io.InputStream;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v2.dal.ItemState.LIVE;
import static org.craftercms.studio.api.v2.dal.ItemState.MODIFIED;
import static org.craftercms.studio.api.v2.dal.ItemState.NEW;
import static org.craftercms.studio.api.v2.dal.ItemState.STAGED;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

/**
 * The 4.x to 5.0 migration creates item_target rows only for items that were published to the target in 4.x.
 * A never-published draft gets no row, even though the migration gives every item the branch commit.
 */
public class PopulateItemTargetMigrationTest {

	private static final String SITE_ID = "site";
	private static final String DATABASE = "populate_item_target_test";
	private static final String DDL_RESOURCE = "crafter/studio/database/createDDL.sql";
	private static final String MIGRATION_RESOURCE = "crafter/studio/database/upgrade/5.0.x/4.x-to-5.x/4.x-to-5.0.new-schema.sql";
	private static final List<String> SCHEMA_TABLES = List.of("user", "site", "item", "item_target");
	private static final String LIVE_TARGET = "live";
	private static final String STAGING_TARGET = "staging";

	private static final String PUBLISHED = "/static-assets/images/archive.jpg";
	private static final String PUBLISHED_PREVIOUS_PATH = "/static-assets/images/hero.jpg";
	private static final String DRAFT = "/static-assets/images/hero.jpg";
	private static final String LIVE_ONLY = "/site/website/live-only.xml";
	private static final String STAGED_ONLY = "/site/website/staged-only.xml";

	private static DB database;
	private static DataSource dataSource;
	private static long sitePk;

	@BeforeClass
	public static void startDatabase() throws Exception {
		DBConfigurationBuilder config = DBConfigurationBuilder.newBuilder();
		config.setPort(0);
		config.setSecurityDisabled(true);
		config.setDeletingTemporaryBaseAndDataDirsOnShutdown(true);
		database = DB.newEmbeddedDB(config.build());
		database.start();
		database.createDB(DATABASE);

		UnpooledDataSource unpooled = new UnpooledDataSource();
		unpooled.setDriver("org.mariadb.jdbc.Driver");
		unpooled.setUrl(config.getURL(DATABASE));
		unpooled.setUsername("root");
		unpooled.setPassword("");
		dataSource = unpooled;

		try (Connection connection = dataSource.getConnection()) {
			connection.setAutoCommit(true);
			String ddl = readResource(DDL_RESOURCE);
			try (Statement statement = connection.createStatement()) {
				for (String table : SCHEMA_TABLES) {
					int start = ddl.indexOf("CREATE TABLE IF NOT EXISTS `" + table + "`");
					statement.execute(ddl.substring(start, ddl.indexOf(" ;", start)));
				}
				// The 4.x item table still has previous_path, which the migration copies and drops later
				statement.execute("ALTER TABLE item ADD COLUMN previous_path VARCHAR(2048) NULL");
				statement.execute("ALTER TABLE item ADD COLUMN last_published_on TIMESTAMP NULL");
				statement.execute(extractProcedure(readResource(MIGRATION_RESOURCE), "populateItemTarget"));
			}
			try (PreparedStatement insertSite = connection.prepareStatement(
					"INSERT INTO site (site_uuid, site_id, name, deleted) VALUES (?, ?, ?, 0)",
					Statement.RETURN_GENERATED_KEYS)) {
				insertSite.setString(1, SITE_ID);
				insertSite.setString(2, SITE_ID);
				insertSite.setString(3, SITE_ID);
				insertSite.executeUpdate();
				try (var keys = insertSite.getGeneratedKeys()) {
					keys.next();
					sitePk = keys.getLong(1);
				}
			}
		}
	}

	@AfterClass
	public static void stopDatabase() throws Exception {
		if (database != null) {
			database.stop();
		}
	}

	@Before
	public void setUpItems() throws Exception {
		try (Connection connection = dataSource.getConnection();
			 Statement statement = connection.createStatement()) {
			statement.execute("DELETE FROM item_target");
			statement.execute("DELETE FROM item");
		}
		// A moved item published to live and staging, with a stale previous path
		insertItem(PUBLISHED, LIVE.value | STAGED.value, PUBLISHED_PREVIOUS_PATH);
		// A never-published draft at the moved item's previous path
		insertItem(DRAFT, NEW.value, null);
		insertItem(LIVE_ONLY, LIVE.value | MODIFIED.value, null);
		insertItem(STAGED_ONLY, STAGED.value, null);
	}

	@Test
	public void liveTargetGetsOnlyItemsPublishedToLive() throws Exception {
		populate(LIVE_TARGET, true);

		Map<String, String> rows = itemTargets(LIVE_TARGET);
		assertEquals(Map.of(PUBLISHED, PUBLISHED_PREVIOUS_PATH, LIVE_ONLY, ""), rows);
		assertFalse(rows.containsKey(DRAFT));
	}

	@Test
	public void stagingTargetGetsOnlyItemsPublishedToStaging() throws Exception {
		populate(STAGING_TARGET, false);

		Map<String, String> rows = itemTargets(STAGING_TARGET);
		assertEquals(Map.of(PUBLISHED, PUBLISHED_PREVIOUS_PATH, STAGED_ONLY, ""), rows);
		assertFalse(rows.containsKey(DRAFT));
	}

	private static void populate(String target, boolean isLiveTarget) throws Exception {
		try (Connection connection = dataSource.getConnection();
			 CallableStatement call = connection.prepareCall("CALL populateItemTarget(?, ?, ?, ?)")) {
			call.setLong(1, sitePk);
			call.setString(2, target);
			call.setString(3, "commit");
			call.setBoolean(4, isLiveTarget);
			call.execute();
		}
	}

	private static Map<String, String> itemTargets(String target) throws Exception {
		Map<String, String> rows = new HashMap<>();
		try (Connection connection = dataSource.getConnection();
			 PreparedStatement statement = connection.prepareStatement(
					 "SELECT i.path, it.previous_path FROM item_target it INNER JOIN item i ON i.id = it.item_id WHERE it.target = ?")) {
			statement.setString(1, target);
			try (ResultSet result = statement.executeQuery()) {
				while (result.next()) {
					String previousPath = result.getString(2);
					rows.put(result.getString(1), previousPath == null ? "" : previousPath);
				}
			}
		}
		return rows;
	}

	private static void insertItem(String path, long state, String previousPath) throws Exception {
		try (Connection connection = dataSource.getConnection();
			 PreparedStatement statement = connection.prepareStatement(
					 "INSERT INTO item (site_id, path, state, system_type, previous_path) VALUES (?, ?, ?, 'asset', ?)")) {
			statement.setLong(1, sitePk);
			statement.setString(2, path);
			statement.setLong(3, state);
			statement.setString(4, previousPath);
			statement.executeUpdate();
		}
	}

	private static String extractProcedure(String script, String name) {
		int start = script.indexOf("CREATE PROCEDURE " + name + "(");
		int end = script.indexOf("END ;", start);
		return script.substring(start, end + "END".length());
	}

	private static String readResource(String path) throws Exception {
		try (InputStream in = PopulateItemTargetMigrationTest.class.getClassLoader().getResourceAsStream(path)) {
			return new String(in.readAllBytes(), UTF_8);
		}
	}
}
