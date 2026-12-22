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

package org.craftercms.studio.api.v2.dal;

import ch.vorburger.mariadb4j.DB;
import ch.vorburger.mariadb4j.DBConfigurationBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Plugin;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.apache.ibatis.type.JdbcType;
import org.craftercms.studio.api.v2.dal.publish.PublishDAO;
import org.craftercms.studio.api.v2.service.audit.AuditService;
import org.craftercms.studio.api.v2.service.publish.PublishService;
import org.craftercms.studio.api.v2.service.workflow.WorkflowService;
import org.craftercms.studio.controller.rest.v2.AuditController;
import org.craftercms.studio.controller.rest.v2.WorkflowController;
import org.craftercms.studio.impl.v2.dal.RetryingDatabaseOperationFacadeImpl;
import org.craftercms.studio.impl.v2.service.audit.AuditServiceImpl;
import org.craftercms.studio.impl.v2.service.audit.internal.AuditServiceInternalImpl;
import org.craftercms.studio.impl.v2.service.item.internal.ItemServiceInternalImpl;
import org.craftercms.studio.impl.v2.service.publish.PublishServiceImpl;
import org.craftercms.studio.impl.v2.service.publish.internal.PublishServiceInternalImpl;
import org.craftercms.studio.impl.v2.service.workflow.WorkflowServiceImpl;
import org.craftercms.studio.impl.v2.service.workflow.internal.WorkflowServiceInternalImpl;
import org.craftercms.studio.model.rest.workflow.ItemStatesUpdate;
import org.craftercms.studio.model.rest.workflow.UpdateItemStatesByQueryRequestBody;
import org.junit.AfterClass;
import org.junit.BeforeClass;
import org.junit.Test;

import javax.sql.DataSource;
import java.io.IOException;
import java.io.InputStream;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.SQLTimeoutException;
import java.sql.Statement;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v1.constant.StudioConstants.CONTENT_TYPE_FOLDER;
import static org.craftercms.studio.api.v1.constant.StudioConstants.CONTENT_TYPE_PAGE;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

/**
 * Caller-supplied patterns must not be applied with MariaDB RLIKE to stored paths, labels, or
 * audit targets. The embedded engine stops a nested match at its PCRE2 match limit, and each
 * stored value pays that limit again, so one request stays on a pooled connection for seconds.
 */
public class CallerDatabaseRegexValidationTest {

	private static final String SITE_ID = "editorial";
	private static final String DATABASE = "caller_regex_validation_test";
	private static final String DDL_RESOURCE = "crafter/studio/database/createDDL.sql";
	private static final List<String> SCHEMA_TABLES = List.of(
			"user", "site", "item", "audit", "publish_package", "publish_item", "item_publish_item");

	/**
	 * Shorter than {@code studio.db.pool.maxWaitTime}. A request that cannot finish inside this
	 * bound can be repeated until other Studio database work is waiting on the pool.
	 */
	private static final long BOUND_MILLIS = 2000L;
	private static final int SAFETY_TIMEOUT_SECONDS = 15;
	/** Long enough for the shipped PCRE2 build to hit its match limit on every stored value. */
	private static final int REPEATED_CHARACTERS = 24;
	/** One request scans every row, and each row pays the match limit again. */
	private static final int STORED_VALUES = 25;

	/** Compiles as a Java pattern and fails on the trailing {@code b}. */
	private static final String NESTED_VALUE_PATTERN = "(a+)+$";
	private static final String NESTED_PATH_PATTERN = "(a+)+\\.xml$";

	private static DB database;
	private static DataSource dataSource;
	private static SqlSession sqlSession;
	private static WorkflowController workflowController;
	private static WorkflowService workflowService;
	private static PublishService publishService;
	private static AuditController auditController;
	private static long sitePk;
	private static long packageId;
	private static final AtomicReference<Statement> activeStatement = new AtomicReference<>();
	private static final AtomicLong activeConnectionId = new AtomicLong();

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
			loadSchema(connection);
			sitePk = insertSite(connection);
			insertUser(connection);
			for (int index = 0; index < STORED_VALUES; index++) {
				insertItem(connection, contentPath(index), repeatedValue());
				insertAudit(connection, repeatedValue());
			}
			packageId = insertPublishPackage(connection);
			for (int index = 0; index < STORED_VALUES; index++) {
				insertPublishItem(connection, contentPath(index));
			}
		}

		Configuration configuration = mybatisConfiguration(dataSource);
		configuration.addInterceptor(new ActiveStatementTracker());
		configuration.setLazyLoadingEnabled(true);
		configuration.setAggressiveLazyLoading(false);
		SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(configuration);
		sqlSession = factory.openSession(true);
		wireServices(sqlSession);
	}

	@AfterClass
	public static void stopDatabase() throws Exception {
		cancelActiveStatement();
		if (sqlSession != null) {
			sqlSession.close();
		}
		if (database != null) {
			database.stop();
		}
	}

	@Test
	public void literalContentPathStillSelectsTheItem() throws Exception {
		int total = workflowService.getItemStatesTotal(SITE_ID, contentPath(0), null);
		assertEquals(1, total);
	}

	@Test
	public void nestedPathPatternDoesNotHoldConnectionOnItemStateCount() {
		assertCallerPatternDoesNotHoldConnection("workflow item-state count",
				() -> workflowController.getItemStates(SITE_ID, NESTED_PATH_PATTERN, null, 0, 10));
	}

	@Test
	public void nestedPathPatternDoesNotHoldConnectionOnItemStateList() {
		assertCallerPatternDoesNotHoldConnection("workflow item-state list",
				() -> workflowService.getItemsByStates(SITE_ID, NESTED_PATH_PATTERN, null, 0, 10));
	}

	@Test
	public void nestedPathPatternDoesNotHoldConnectionOnItemStateUpdate() throws Exception {
		long stateBefore = itemState();
		assertCallerPatternDoesNotHoldConnection("workflow item-state update", () -> {
			UpdateItemStatesByQueryRequestBody body = new UpdateItemStatesByQueryRequestBody();
			UpdateItemStatesByQueryRequestBody.Query query = new UpdateItemStatesByQueryRequestBody.Query();
			query.setPath(NESTED_PATH_PATTERN);
			body.setQuery(query);
			ItemStatesUpdate update = new ItemStatesUpdate();
			update.setModified(Boolean.TRUE);
			body.setUpdate(update);
			workflowController.updateItemStatesByQuery(SITE_ID, body);
		});
		assertEquals(stateBefore, itemState());
	}

	@Test
	public void nestedPathPatternDoesNotHoldConnectionOnPublishPackageItems() {
		assertCallerPatternDoesNotHoldConnection("publish package item path", () -> {
			publishService.getPublishPackageItemCount(SITE_ID, packageId, NESTED_PATH_PATTERN, null, null);
			publishService.getPublishPackageItems(SITE_ID, packageId, NESTED_PATH_PATTERN, null, null, 0, 10);
		});
	}

	@Test
	public void nestedLabelPatternDoesNotHoldConnectionOnPublishPackageItems() {
		assertCallerPatternDoesNotHoldConnection("publish package item label", () -> {
			publishService.getPublishPackageItemCount(SITE_ID, packageId, null, null, NESTED_VALUE_PATTERN);
			publishService.getPublishPackageItems(SITE_ID, packageId, null, null, NESTED_VALUE_PATTERN, 0, 10);
		});
	}

	@Test
	public void nestedTargetPatternDoesNotHoldConnectionOnAuditLog() {
		assertCallerPatternDoesNotHoldConnection("audit log target",
				() -> auditController.getAuditLog(SITE_ID, 0, 10, "", null, false, null, null,
						NESTED_VALUE_PATTERN, null, null, "date", "DESC"));
	}

	private static void assertCallerPatternDoesNotHoldConnection(String operation, ThrowingRunnable call) {
		ExecutorService calls = Executors.newSingleThreadExecutor(runnable -> {
			Thread thread = new Thread(runnable, "caller-pattern");
			thread.setDaemon(true);
			return thread;
		});
		Future<?> pending = calls.submit(() -> {
			call.run();
			return null;
		});
		try {
			pending.get(BOUND_MILLIS, TimeUnit.MILLISECONDS);
			fail(operation + " completed without rejecting the caller pattern");
		} catch (TimeoutException timeout) {
			cancelActiveStatement();
			pending.cancel(true);
			fail(operation + " kept a database connection busy for more than " + BOUND_MILLIS + "ms");
		} catch (ExecutionException execution) {
			Throwable cause = execution.getCause();
			if (isRegexEngineFailure(cause) || isDatabaseAbort(cause)) {
				fail(operation + " applied the caller pattern with the database regex engine: " + cause);
			}
			if (!isPatternRejected(cause)) {
				if (cause instanceof Exception exception) {
					throw new AssertionError(operation + " failed before the pattern was rejected", exception);
				}
				if (cause instanceof Error error) {
					throw error;
				}
				fail(operation + " failed: " + cause);
			}
		} catch (InterruptedException interrupted) {
			Thread.currentThread().interrupt();
			fail(operation + " was interrupted");
		} finally {
			calls.shutdownNow();
		}
	}

	private static boolean isPatternRejected(Throwable error) {
		Throwable current = error;
		while (current != null) {
			String name = current.getClass().getName();
			if (name.endsWith("InvalidParametersException") || name.endsWith("ValidationException")
					|| name.endsWith("ConstraintViolationException")) {
				return true;
			}
			current = current.getCause();
		}
		return false;
	}

	private static boolean isRegexEngineFailure(Throwable error) {
		Throwable current = error;
		while (current != null) {
			String message = current.getMessage();
			if (message != null) {
				String lower = message.toLowerCase();
				if (lower.contains("match limit exceeded") || lower.contains("regex error")) {
					return true;
				}
			}
			current = current.getCause();
		}
		return false;
	}

	private static boolean isDatabaseAbort(Throwable error) {
		Throwable current = error;
		while (current != null) {
			if (current instanceof SQLTimeoutException) {
				return true;
			}
			String message = current.getMessage();
			if (message != null) {
				String lower = message.toLowerCase();
				if (lower.contains("max_statement_time") || lower.contains("query execution was interrupted")
						|| lower.contains("query timeout")) {
					return true;
				}
			}
			current = current.getCause();
		}
		return false;
	}

	private static long itemState() throws Exception {
		try (Connection connection = dataSource.getConnection();
			 PreparedStatement statement = connection.prepareStatement(
					 "SELECT COALESCE(BIT_OR(state), 0) FROM item WHERE site_id = ?")) {
			statement.setLong(1, sitePk);
			try (ResultSet result = statement.executeQuery()) {
				result.next();
				return result.getLong(1);
			}
		}
	}

	private static void cancelActiveStatement() {
		Statement statement = activeStatement.getAndSet(null);
		if (statement != null) {
			try {
				statement.cancel();
			} catch (SQLException ignored) {
				// KILL QUERY below is the backup.
			}
		}
		long connectionId = activeConnectionId.getAndSet(0);
		if (connectionId <= 0 || dataSource == null) {
			return;
		}
		try (Connection connection = dataSource.getConnection();
			 Statement killer = connection.createStatement()) {
			killer.execute("KILL QUERY " + connectionId);
		} catch (SQLException ignored) {
			// The statement already finished.
		}
	}

	private static String contentPath(int index) {
		return "/site/website/page-" + index + "/" + "a".repeat(REPEATED_CHARACTERS) + "b.xml";
	}

	private static String repeatedValue() {
		return "a".repeat(REPEATED_CHARACTERS) + "b";
	}

	private static void wireServices(SqlSession session) {
		ItemDAO itemDao = session.getMapper(ItemDAO.class);
		PublishDAO publishDao = session.getMapper(PublishDAO.class);
		AuditDAO auditDao = session.getMapper(AuditDAO.class);
		RetryingDatabaseOperationFacadeImpl retrying = new RetryingDatabaseOperationFacadeImpl();

		ItemServiceInternalImpl itemService = new ItemServiceInternalImpl();
		itemService.setItemDao(itemDao);
		itemService.setRetryingDatabaseOperationFacade(retrying);

		WorkflowServiceInternalImpl workflowInternal = new WorkflowServiceInternalImpl();
		workflowInternal.setItemService(itemService);
		WorkflowService workflow = new WorkflowServiceImpl(workflowInternal);
		workflowService = workflow;
		workflowController = new WorkflowController(workflow, null);

		PublishServiceInternalImpl publishInternal = new PublishServiceInternalImpl(
				null, retrying, itemService, null, null, null, publishDao,
				null, null, null, null, null, null);
		PublishServiceImpl publish = new PublishServiceImpl();
		publish.setPublishServiceInternal(publishInternal);
		publishService = publish;

		AuditService auditInternal = new AuditServiceInternalImpl(auditDao, retrying);
		auditController = new AuditController();
		auditController.setAuditService(new AuditServiceImpl(auditInternal));
	}

	private static long insertSite(Connection connection) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
				"INSERT INTO site (site_uuid, site_id, name, deleted) VALUES (?, ?, ?, 0)",
				Statement.RETURN_GENERATED_KEYS)) {
			statement.setString(1, SITE_ID);
			statement.setString(2, SITE_ID);
			statement.setString(3, SITE_ID);
			statement.executeUpdate();
			try (ResultSet keys = statement.getGeneratedKeys()) {
				keys.next();
				return keys.getLong(1);
			}
		}
	}

	private static void insertUser(Connection connection) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
				"INSERT INTO user (username, password, first_name, last_name, email, enabled) VALUES (?, ?, ?, ?, ?, 1)")) {
			statement.setString(1, "author");
			statement.setString(2, "password");
			statement.setString(3, "Ann");
			statement.setString(4, "Author");
			statement.setString(5, "author@example.com");
			statement.executeUpdate();
		}
	}

	private static void insertItem(Connection connection, String path, String label) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
				"INSERT INTO item (site_id, path, state, system_type, label) VALUES (?, ?, 0, ?, ?)")) {
			statement.setLong(1, sitePk);
			statement.setString(2, path);
			statement.setString(3, CONTENT_TYPE_PAGE);
			statement.setString(4, label);
			statement.executeUpdate();
		}
	}

	private static void insertAudit(Connection connection, String target) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
				"INSERT INTO audit (site_id, operation, operation_timestamp, origin, primary_target_id, primary_target_type, primary_target_value, actor_id) "
						+ "VALUES (?, 'CREATE', CURRENT_TIMESTAMP, 'API', '1', 'content', ?, 'author')")) {
			statement.setLong(1, sitePk);
			statement.setString(2, target);
			statement.executeUpdate();
		}
	}

	private static long insertPublishPackage(Connection connection) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
				"INSERT INTO publish_package (site_id, target, title, approval_state, package_state, package_type) "
						+ "VALUES (?, 'live', 'package', 'SUBMITTED', 0, 'ITEM_LIST')",
				Statement.RETURN_GENERATED_KEYS)) {
			statement.setLong(1, sitePk);
			statement.executeUpdate();
			try (ResultSet keys = statement.getGeneratedKeys()) {
				keys.next();
				return keys.getLong(1);
			}
		}
	}

	private static void insertPublishItem(Connection connection, String path) throws SQLException {
		try (PreparedStatement statement = connection.prepareStatement(
				"INSERT INTO publish_item (package_id, path, action, user_requested, publish_state) VALUES (?, ?, 'ADD', 1, 0)")) {
			statement.setLong(1, packageId);
			statement.setString(2, path);
			statement.executeUpdate();
		}
	}

	private static void loadSchema(Connection connection) throws Exception {
		String ddl = readResource(DDL_RESOURCE);
		try (Statement statement = connection.createStatement()) {
			for (String table : SCHEMA_TABLES) {
				statement.execute(extractCreateTable(ddl, table));
			}
		}
	}

	private static String readResource(String path) throws IOException {
		try (InputStream in = CallerDatabaseRegexValidationTest.class.getClassLoader().getResourceAsStream(path)) {
			if (in == null) {
				throw new IllegalStateException("Classpath resource not found: " + path);
			}
			return new String(in.readAllBytes(), UTF_8);
		}
	}

	private static String extractCreateTable(String ddl, String table) {
		String marker = "CREATE TABLE IF NOT EXISTS `" + table + "`";
		int start = ddl.indexOf(marker);
		if (start < 0) {
			throw new IllegalStateException("createDDL.sql has no CREATE TABLE for " + table);
		}
		int end = ddl.indexOf(" ;", start);
		if (end < 0) {
			throw new IllegalStateException("createDDL.sql CREATE TABLE for " + table + " has no terminator");
		}
		return ddl.substring(start, end);
	}

	private static Configuration mybatisConfiguration(DataSource dataSource) {
		Configuration configuration = new Configuration(new Environment("test", new JdbcTransactionFactory(), dataSource));
		configuration.setMapUnderscoreToCamelCase(true);
		configuration.setJdbcTypeForNull(JdbcType.VARCHAR);
		configuration.setVariables(mapperVariables());
		configuration.addMapper(ItemDAO.class);
		configuration.addMapper(PublishDAO.class);
		configuration.addMapper(AuditDAO.class);
		configuration.addMapper(DAOUtils.class);
		return configuration;
	}

	private static Properties mapperVariables() {
		Properties variables = new Properties();
		variables.setProperty("systemTypeFolder", CONTENT_TYPE_FOLDER);
		variables.setProperty("systemTypePage", CONTENT_TYPE_PAGE);
		variables.setProperty("liveEnvironment", "live");
		variables.setProperty("stagingEnvironment", "staging");
		variables.setProperty("packageApprovedState", "APPROVED");
		variables.setProperty("packageReadyState", "0");
		variables.setProperty("livePublishedState", "0");
		variables.setProperty("stagingPublishedState", "0");
		return variables;
	}

	@FunctionalInterface
	private interface ThrowingRunnable {
		void run() throws Exception;
	}

	@Intercepts({
			@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class})
	})
	public static class ActiveStatementTracker implements Interceptor {
		@Override
		public Object intercept(Invocation invocation) throws Throwable {
			Connection connection = (Connection) invocation.getArgs()[0];
			try (Statement statement = connection.createStatement();
				 ResultSet result = statement.executeQuery("SELECT CONNECTION_ID()")) {
				result.next();
				activeConnectionId.set(result.getLong(1));
			}
			Statement prepared = (Statement) invocation.proceed();
			prepared.setQueryTimeout(SAFETY_TIMEOUT_SECONDS);
			activeStatement.set(prepared);
			return prepared;
		}

		@Override
		public Object plugin(Object target) {
			return Plugin.wrap(target, this);
		}
	}
}
