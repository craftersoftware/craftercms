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

package org.craftercms.studio.api.v2.dal.publish;

import ch.vorburger.mariadb4j.DB;
import ch.vorburger.mariadb4j.DBConfigurationBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.AfterClass;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Test;

import javax.sql.DataSource;
import java.io.InputStream;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.assertEquals;

/**
 * {@link ItemTargetDAO#getItemsPublishedAtPaths} returns the items published at the given paths on a target:
 * items at that path whose move has been published, and items moved away from that path whose move has not.
 */
public class ItemTargetDAOTest {

	private static final String SITE_ID = "site";
	private static final String DATABASE = "item_target_dao_test";
	private static final String DDL_RESOURCE = "crafter/studio/database/createDDL.sql";
	private static final List<String> SCHEMA_TABLES = List.of("user", "site", "item", "item_target");
	private static final String LIVE = "live";
	private static final String STAGING = "staging";

	private static DB database;
	private static DataSource dataSource;
	private static SqlSessionFactory sqlSessionFactory;
	private static long sitePk;

	private final Map<String, Long> itemIds = new HashMap<>();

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

		Configuration configuration = new Configuration(new Environment("test", new JdbcTransactionFactory(), dataSource));
		configuration.setMapUnderscoreToCamelCase(true);
		configuration.addMapper(ItemTargetDAO.class);
		sqlSessionFactory = new SqlSessionFactoryBuilder().build(configuration);
	}

	@AfterClass
	public static void stopDatabase() throws Exception {
		if (database != null) {
			database.stop();
		}
	}

	@Before
	public void cleanTables() throws Exception {
		try (Connection connection = dataSource.getConnection();
			 Statement statement = connection.createStatement()) {
			statement.execute("DELETE FROM item_target");
			statement.execute("DELETE FROM item");
		}
		itemIds.clear();
	}

	@Test
	public void returnsItemsPublishedAtTheirCurrentPath() throws Exception {
		insertItem("/a.jpg", LIVE, null);
		insertItem("/b.jpg", LIVE, null);

		assertEquals(Map.of("/a.jpg", itemIds.get("/a.jpg")), publishedAt(LIVE, "/a.jpg"));
	}

	@Test
	public void returnsItemsMovedAwayWhoseMoveIsNotPublishedYet() throws Exception {
		// Moved from /a.jpg to /c.jpg, move not published: still published at /a.jpg
		insertItem("/c.jpg", LIVE, "/a.jpg");

		assertEquals(Map.of("/a.jpg", itemIds.get("/c.jpg")), publishedAt(LIVE, "/a.jpg"));
		assertEquals(Map.of(), publishedAt(LIVE, "/c.jpg"));
	}

	@Test
	public void doesNotReturnItemsMovedToThePathWhoseMoveIsNotPublishedYet() throws Exception {
		// Moved from /d.jpg to /a.jpg, move not published: still published at /d.jpg, not at /a.jpg
		insertItem("/a.jpg", LIVE, "/d.jpg");

		assertEquals(Map.of(), publishedAt(LIVE, "/a.jpg"));
	}

	@Test
	public void doesNotReturnItemsPublishedOnlyToAnotherTargetOrNotPublished() throws Exception {
		insertItem("/a.jpg", STAGING, null);
		insertUnpublishedItem("/b.jpg");

		assertEquals(Map.of(), publishedAt(LIVE, "/a.jpg", "/b.jpg"));
		assertEquals(Map.of("/a.jpg", itemIds.get("/a.jpg")), publishedAt(STAGING, "/a.jpg", "/b.jpg"));
	}

	@Test
	public void returnsEmptyForNoPaths() {
		try (SqlSession session = sqlSessionFactory.openSession()) {
			assertEquals(List.of(), List.copyOf(session.getMapper(ItemTargetDAO.class).getItemsPublishedAtPaths(sitePk, LIVE, List.of())));
		}
	}

	private Map<String, Long> publishedAt(String target, String... paths) {
		try (SqlSession session = sqlSessionFactory.openSession()) {
			Map<String, Long> result = new HashMap<>();
			for (ItemTargetWithPath item : session.getMapper(ItemTargetDAO.class).getItemsPublishedAtPaths(sitePk, target, List.of(paths))) {
				result.put(item.getPath(), item.getItemId());
			}
			return result;
		}
	}

	private void insertItem(String path, String target, String previousPath) throws Exception {
		long id = insertUnpublishedItem(path);
		try (Connection connection = dataSource.getConnection();
			 PreparedStatement statement = connection.prepareStatement(
					 "INSERT INTO item_target (item_id, target, previous_path, published_commit_id) VALUES (?, ?, ?, ?)")) {
			statement.setLong(1, id);
			statement.setString(2, target);
			statement.setString(3, previousPath);
			statement.setString(4, "commit");
			statement.executeUpdate();
		}
	}

	private long insertUnpublishedItem(String path) throws Exception {
		try (Connection connection = dataSource.getConnection();
			 PreparedStatement statement = connection.prepareStatement(
					 "INSERT INTO item (site_id, path, state, system_type) VALUES (?, ?, 0, 'asset')",
					 Statement.RETURN_GENERATED_KEYS)) {
			statement.setLong(1, sitePk);
			statement.setString(2, path);
			statement.executeUpdate();
			try (var keys = statement.getGeneratedKeys()) {
				keys.next();
				long id = keys.getLong(1);
				itemIds.put(path, id);
				return id;
			}
		}
	}

	private static String readResource(String path) throws Exception {
		try (InputStream in = ItemTargetDAOTest.class.getClassLoader().getResourceAsStream(path)) {
			return new String(in.readAllBytes(), UTF_8);
		}
	}
}
