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
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.utils.GitRepositoryHelper;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.upgrade.StudioUpgradeContext;
import org.dom4j.DocumentHelper;
import org.eclipse.jgit.api.Git;
import org.junit.After;
import org.junit.AfterClass;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import javax.sql.DataSource;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v1.constant.GitRepositories.PUBLISHED;
import static org.craftercms.studio.api.v1.constant.StudioConstants.MODULE_STUDIO;
import static org.craftercms.studio.api.v2.dal.ItemState.LIVE;
import static org.craftercms.studio.api.v2.dal.ItemState.MODIFIED;
import static org.craftercms.studio.api.v2.dal.ItemState.NEW;
import static org.craftercms.studio.api.v2.dal.ItemState.STAGED;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_ENVIRONMENT_ACTIVE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_SITE_GENERAL_CONFIG_FILE_NAME;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * The 4.x to 5.0 migration reconciles each migrated previous path with the published tree of its target.
 * A previous path is cleared when the item's current path is published on the target (the move was published,
 * as 4.x Publish All does not clear previous paths) or when neither path is published, and kept when only the
 * previous path is published (a pending move).
 */
public class PopulateItemTargetPreviousPathReconciliationTest {

	private static final String SITE_ID = "site";
	private static final String DATABASE = "previous_path_reconciliation_test";
	private static final String DDL_RESOURCE = "crafter/studio/database/createDDL.sql";
	private static final String MIGRATION_RESOURCE = "crafter/studio/database/upgrade/5.0.x/4.x-to-5.x/4.x-to-5.0.new-schema.sql";
	private static final List<String> SCHEMA_TABLES = List.of("user", "site", "item", "item_target");
	private static final String CONFIG_FILE = "site-config.xml";
	private static final String LIVE_TARGET = "live";
	private static final String STAGING_TARGET = "staging";

	private static final String CURRENT = "/static-assets/current/hero.jpg";
	private static final String NEXT = "/static-assets/next/hero.jpg";
	private static final String ARCHIVE = "/static-assets/archive/hero.jpg";
	private static final String PENDING = "/site/website/pending/index.xml";
	private static final String PENDING_PREVIOUS = "/site/website/original/index.xml";
	private static final String GONE = "/site/components/gone.xml";
	private static final String GONE_PREVIOUS = "/site/components/gone-before.xml";
	private static final String BLOB = "/static-assets/images/blob-new.jpg";
	private static final String BLOB_PREVIOUS = "/static-assets/images/blob-old.jpg";
	private static final String BLOB_PENDING = "/static-assets/images/blob-pending.jpg";
	private static final String BLOB_PENDING_PREVIOUS = "/static-assets/images/blob-published.jpg";

	private static DB database;
	private static DataSource dataSource;
	private static long sitePk;

	@Rule
	public TemporaryFolder folder = new TemporaryFolder();

	private Git git;
	private boolean stagingEnabled;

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
	public void setUp() throws Exception {
		try (Connection connection = dataSource.getConnection();
			 Statement statement = connection.createStatement()) {
			statement.execute("DELETE FROM item_target");
			statement.execute("DELETE FROM item");
		}
		git = Git.init().setDirectory(folder.newFolder("published")).setInitialBranch(LIVE_TARGET).call();
		git.commit().setMessage("Initial").setAllowEmpty(true).call();
		stagingEnabled = false;
	}

	@After
	public void tearDown() {
		git.close();
	}

	@Test
	public void publishAllOfTwoMovesClearsBothStalePreviousPaths() throws Exception {
		// A moved from current to archive, B moved from next to current, then 4.x Publish All
		insertItem(ARCHIVE, LIVE.value, CURRENT);
		insertItem(CURRENT, LIVE.value, NEXT);
		commit(LIVE_TARGET, List.of(ARCHIVE, CURRENT), List.of());

		migrate();

		Map<String, String> rows = previousPaths(LIVE_TARGET);
		assertNull(rows.get(ARCHIVE));
		assertNull(rows.get(CURRENT));
	}

	@Test
	public void pendingMoveIsKeptAndPathsPublishedNowhereAreCleared() throws Exception {
		// Moved from original to pending, not published: still published at original
		insertItem(PENDING, LIVE.value, PENDING_PREVIOUS);
		// Neither the current nor the previous path is published
		insertItem(GONE, LIVE.value, GONE_PREVIOUS);
		commit(LIVE_TARGET, List.of(PENDING_PREVIOUS), List.of());

		migrate();

		Map<String, String> rows = previousPaths(LIVE_TARGET);
		assertEquals(PENDING_PREVIOUS, rows.get(PENDING));
		assertNull(rows.get(GONE));
	}

	@Test
	public void blobAssetsAreCheckedThroughTheirPointerFiles() throws Exception {
		// Published move: the new path is published as a pointer file
		insertItem(BLOB, LIVE.value, BLOB_PREVIOUS);
		// Pending move: only the previous path is published, as a pointer file
		insertItem(BLOB_PENDING, LIVE.value, BLOB_PENDING_PREVIOUS);
		commit(LIVE_TARGET, List.of(BLOB + ".blob", BLOB_PENDING_PREVIOUS + ".blob"), List.of());

		migrate();

		Map<String, String> rows = previousPaths(LIVE_TARGET);
		assertNull(rows.get(BLOB));
		assertEquals(BLOB_PENDING_PREVIOUS, rows.get(BLOB_PENDING));
	}

	@Test
	public void unpublishedRenameWithReplacementPublishedAtOldPathClearsPreviousPath() throws Exception {
		// Original #9872 repro: A published at hero.jpg, renamed to hero-old.jpg and not published,
		// then B uploaded at hero.jpg and published
		String oldPath = "/static-assets/images/hero.jpg";
		String renamed = "/static-assets/images/hero-old.jpg";
		insertItem(renamed, LIVE.value | MODIFIED.value, oldPath);
		insertItem(oldPath, LIVE.value, null);
		commit(LIVE_TARGET, List.of(oldPath + ".blob"), List.of());

		migrate();

		assertNull(previousPaths(LIVE_TARGET).get(renamed));
	}

	@Test
	public void unpublishedRenameWithMovedReplacementWithStalePreviousPathClearsPreviousPath() throws Exception {
		// A renamed from original to pending and not published. B moved from another path to original and published
		// with 4.x Publish All, which left B's own previous path stale. Only B's pointer is published at original.
		String blobOldPath = "/static-assets/images/hero.jpg";
		String blobRenamed = "/static-assets/images/hero-old.jpg";
		insertItem(PENDING, LIVE.value | MODIFIED.value, PENDING_PREVIOUS);
		insertItem(PENDING_PREVIOUS, LIVE.value, "/site/website/replacement-before/index.xml");
		insertItem(blobRenamed, LIVE.value | MODIFIED.value, blobOldPath);
		insertItem(blobOldPath, LIVE.value, "/static-assets/images/replacement-before.jpg");
		commit(LIVE_TARGET, List.of(PENDING_PREVIOUS, blobOldPath + ".blob"), List.of());

		migrate();

		Map<String, String> rows = previousPaths(LIVE_TARGET);
		assertNull(rows.get(PENDING));
		assertNull(rows.get(PENDING_PREVIOUS));
		assertNull(rows.get(blobRenamed));
		assertNull(rows.get(blobOldPath));
	}

	@Test
	public void replacementPublishedOnlyToStagingClearsPreviousPathOnlyOnStaging() throws Exception {
		stagingEnabled = true;
		insertItem(PENDING, LIVE.value | STAGED.value | MODIFIED.value, PENDING_PREVIOUS);
		insertItem(PENDING_PREVIOUS, STAGED.value, "/site/website/replacement-before/index.xml");
		commit(LIVE_TARGET, List.of(PENDING_PREVIOUS), List.of());
		git.branchCreate().setName(STAGING_TARGET).setStartPoint(LIVE_TARGET).call();

		migrate();

		assertEquals(PENDING_PREVIOUS, previousPaths(LIVE_TARGET).get(PENDING));
		assertNull(previousPaths(STAGING_TARGET).get(PENDING));
	}

	@Test
	public void twoUnpublishedMovesClaimingTheSamePreviousPathClearBothClaims() throws Exception {
		// A published at hero.jpg, renamed to hero-old.jpg and not published. B uploaded at hero.jpg and published,
		// then moved to spring.jpg and not published. B is still published at hero.jpg.
		String hero = "/static-assets/images/hero.jpg";
		String heroOld = "/static-assets/images/hero-old.jpg";
		String spring = "/static-assets/images/spring.jpg";
		insertItem(heroOld, LIVE.value | MODIFIED.value, hero);
		insertItem(spring, LIVE.value | MODIFIED.value, hero);
		commit(LIVE_TARGET, List.of(hero + ".blob"), List.of());

		migrate();

		Map<String, String> rows = previousPaths(LIVE_TARGET);
		assertNull(rows.get(heroOld));
		assertNull(rows.get(spring));
	}

	@Test
	public void pendingMoveKeepsPreviousPathWhenOtherClaimWasAlreadyCleared() throws Exception {
		// A moved from P and was published with 4.x Publish All, leaving A's previous path stale.
		// B was published at P and then moved without publishing. Only B's claim survives the tree pass.
		String p = "/static-assets/images/p.jpg";
		String a = "/static-assets/images/a.jpg";
		String b = "/static-assets/images/b.jpg";
		insertItem(a, LIVE.value, p);
		insertItem(b, LIVE.value | MODIFIED.value, p);
		commit(LIVE_TARGET, List.of(a + ".blob", p + ".blob"), List.of());

		migrate();

		Map<String, String> rows = previousPaths(LIVE_TARGET);
		assertNull(rows.get(a));
		assertEquals(p, rows.get(b));
	}

	@Test
	public void unpublishedRenameWithUnpublishedNewItemAtOldPathKeepsPreviousPath() throws Exception {
		// A renamed and not published; a new draft at the old path is not published, so the old path still has A's content
		insertItem(PENDING, LIVE.value, PENDING_PREVIOUS);
		insertItem(PENDING_PREVIOUS, NEW.value, null);
		commit(LIVE_TARGET, List.of(PENDING_PREVIOUS), List.of());

		migrate();

		assertEquals(PENDING_PREVIOUS, previousPaths(LIVE_TARGET).get(PENDING));
	}

	@Test
	public void deletedItemReplacedByUnpublishedMoveKeepsKnownPhantomLimitationWithoutWrongDelete() throws Exception {
		// Reviewer's case: B at /b deleted in the sandbox, A moved /a to /b, nothing published.
		// /b is in the tree because of B, so A's previous path is cleared (known phantom limitation).
		String a = "/site/website/a/index.xml";
		String b = "/site/website/b/index.xml";
		insertItem(b, LIVE.value, a);
		commit(LIVE_TARGET, List.of(a, b), List.of());

		migrate();

		assertNull(previousPaths(LIVE_TARGET).get(b));
	}

	@Test
	public void retryAfterPopulatedRowsDoesNotFailOnDuplicateKey() throws Exception {
		insertItem(PENDING, LIVE.value, PENDING_PREVIOUS);
		commit(LIVE_TARGET, List.of(PENDING_PREVIOUS), List.of());

		migrate();
		migrate();

		assertEquals(PENDING_PREVIOUS, previousPaths(LIVE_TARGET).get(PENDING));
	}

	@Test
	public void stagingAndLiveAreReconciledAgainstTheirOwnPublishedTrees() throws Exception {
		stagingEnabled = true;
		// Moved from original to pending and published to staging only
		insertItem(PENDING, LIVE.value | STAGED.value, PENDING_PREVIOUS);
		commit(LIVE_TARGET, List.of(PENDING_PREVIOUS), List.of());
		git.branchCreate().setName(STAGING_TARGET).setStartPoint(LIVE_TARGET).call();
		commit(STAGING_TARGET, List.of(PENDING), List.of(PENDING_PREVIOUS));

		migrate();

		assertEquals(PENDING_PREVIOUS, previousPaths(LIVE_TARGET).get(PENDING));
		assertNull(previousPaths(STAGING_TARGET).get(PENDING));
	}

	private void migrate() throws Exception {
		StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
		SitesService sitesService = mock(SitesService.class);
		ServicesConfig servicesConfig = mock(ServicesConfig.class);
		GitRepositoryHelper gitRepositoryHelper = mock(GitRepositoryHelper.class);
		ConfigurationService configurationService = mock(ConfigurationService.class);
		StudioUpgradeContext context = mock(StudioUpgradeContext.class);

		Site site = new Site();
		site.setId(sitePk);
		site.setSiteId(SITE_ID);
		site.setPublishedRepoCreated(true);
		when(sitesService.getAllSites()).thenReturn(List.of(site));
		when(studioConfiguration.getProperty(CONFIGURATION_ENVIRONMENT_ACTIVE)).thenReturn("default");
		when(studioConfiguration.getProperty(CONFIGURATION_SITE_GENERAL_CONFIG_FILE_NAME)).thenReturn(CONFIG_FILE);
		when(studioConfiguration.getProperty("studio.blob.file.extension")).thenReturn("blob");
		String config = "<site-config><published-repository><enable-staging-environment>" + stagingEnabled +
			"</enable-staging-environment></published-repository></site-config>";
		when(configurationService.getConfigurationAsDocument(SITE_ID, MODULE_STUDIO, CONFIG_FILE, "default"))
			.thenAnswer(invocation -> DocumentHelper.parseText(config));
		when(servicesConfig.getLiveEnvironment(SITE_ID)).thenReturn(LIVE_TARGET);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING_TARGET);
		when(gitRepositoryHelper.getRepository(SITE_ID, PUBLISHED)).thenReturn(git.getRepository());
		when(context.getConnection()).thenAnswer(invocation -> dataSource.getConnection());

		PopulateItemTargetTableUpgradeOperation operation = new PopulateItemTargetTableUpgradeOperation(
			studioConfiguration, null, null, sitesService, servicesConfig, gitRepositoryHelper, configurationService);
		operation.spName = "populateItemTarget";
		operation.doExecute(context);
	}

	private void commit(String branch, List<String> add, List<String> remove) throws Exception {
		git.checkout().setName(branch).call();
		Path root = git.getRepository().getWorkTree().toPath();
		for (String path : add) {
			Path file = root.resolve(path.substring(1));
			Files.createDirectories(file.getParent());
			Files.writeString(file, path);
			git.add().addFilepattern(path.substring(1)).call();
		}
		for (String path : remove) {
			git.rm().addFilepattern(path.substring(1)).call();
		}
		git.commit().setMessage("Publish to " + branch).setAllowEmpty(true).call();
		git.checkout().setName(LIVE_TARGET).call();
	}

	private static Map<String, String> previousPaths(String target) throws Exception {
		Map<String, String> rows = new HashMap<>();
		try (Connection connection = dataSource.getConnection();
			 PreparedStatement statement = connection.prepareStatement(
					 "SELECT i.path, it.previous_path FROM item_target it INNER JOIN item i ON i.id = it.item_id WHERE it.target = ?")) {
			statement.setString(1, target);
			try (ResultSet result = statement.executeQuery()) {
				while (result.next()) {
					rows.put(result.getString(1), result.getString(2));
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
		try (InputStream in = PopulateItemTargetPreviousPathReconciliationTest.class.getClassLoader().getResourceAsStream(path)) {
			return new String(in.readAllBytes(), UTF_8);
		}
	}
}
