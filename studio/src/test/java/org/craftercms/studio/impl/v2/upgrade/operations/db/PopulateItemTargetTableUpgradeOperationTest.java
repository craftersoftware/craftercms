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

import org.craftercms.commons.upgrade.exception.UpgradeException;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.publish.ItemTargetDAO;
import org.craftercms.studio.api.v2.repository.blob.StudioBlobAwareContentRepository;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.utils.GitRepositoryHelper;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.upgrade.StudioUpgradeContext;
import org.dom4j.DocumentHelper;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.lib.Repository;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import java.io.IOException;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.util.List;

import static org.craftercms.studio.api.v1.constant.GitRepositories.PUBLISHED;
import static org.craftercms.studio.api.v1.constant.StudioConstants.MODULE_STUDIO;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_ENVIRONMENT_ACTIVE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_SITE_GENERAL_CONFIG_FILE_NAME;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The item-target migration and the staging backfill run in sequence on a 4.x site whose site-config.xml enables
 * staging. The migration populates the targets that have a branch in the published repository, and leaves a
 * missing staging branch to the backfill, which creates it from live.
 */
@RunWith(MockitoJUnitRunner.class)
public class PopulateItemTargetTableUpgradeOperationTest {

	private static final String SITE_ID = "site1";
	private static final long SITE_NUMERIC_ID = 7;
	private static final String CONFIG_FILE = "site-config.xml";
	private static final String POPULATE_PROCEDURE = "populateItemTargetTable";
	private static final String LIVE = "live";
	private static final String STAGING = "staging";
	private static final String STAGING_ENABLED_CONFIG = """
		<site-config>
			<published-repository>
				<enable-staging-environment>true</enable-staging-environment>
			</published-repository>
		</site-config>
		""";

	@Rule
	public TemporaryFolder folder = new TemporaryFolder();

	@Mock
	private StudioConfiguration studioConfiguration;
	@Mock
	private SitesService sitesService;
	@Mock
	private ServicesConfig servicesConfig;
	@Mock
	private GitRepositoryHelper gitRepositoryHelper;
	@Mock
	private ConfigurationService configurationService;
	@Mock
	private StudioBlobAwareContentRepository contentRepository;
	@Mock
	private ItemTargetDAO itemTargetDao;
	@Mock
	private StudioUpgradeContext context;
	@Mock
	private Connection connection;
	@Mock
	private CallableStatement populateCall;
	@Mock
	private PreparedStatement pendingStatement;
	@Mock
	private PreparedStatement enableStatement;
	@Mock
	private PreparedStatement reconcileQuery;
	@Mock
	private ResultSet reconcileResult;

	private Git git;
	private Repository repository;
	private Site site;

	@Before
	public void setUp() throws Exception {
		// A published repository with a live branch only, like a 4.x site that never published to staging
		git = Git.init().setDirectory(folder.newFolder("published")).setInitialBranch(LIVE).call();
		repository = git.getRepository();
		git.commit().setMessage("Live publish").setAllowEmpty(true).call();

		site = new Site();
		site.setId(SITE_NUMERIC_ID);
		site.setSiteId(SITE_ID);
		site.setPublishedRepoCreated(true);
		site.setStagingEnabled(false);
		site.setStagingBlobsCopied(true);
		when(sitesService.getAllSites()).thenReturn(List.of(site));
		when(studioConfiguration.getProperty(CONFIGURATION_ENVIRONMENT_ACTIVE)).thenReturn("default");
		when(studioConfiguration.getProperty(CONFIGURATION_SITE_GENERAL_CONFIG_FILE_NAME)).thenReturn(CONFIG_FILE);
		when(configurationService.getConfigurationAsDocument(SITE_ID, MODULE_STUDIO, CONFIG_FILE, "default"))
			.thenAnswer(invocation -> DocumentHelper.parseText(STAGING_ENABLED_CONFIG));
		when(servicesConfig.getLiveEnvironment(SITE_ID)).thenReturn(LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(gitRepositoryHelper.getRepository(SITE_ID, PUBLISHED)).thenReturn(repository);
		when(context.getConnection()).thenReturn(connection);
		when(connection.prepareCall("call " + POPULATE_PROCEDURE + "(?, ?, ?, ?)")).thenReturn(populateCall);
		// The reconciliation finds no migrated previous paths
		when(connection.prepareStatement(PopulateItemTargetTableUpgradeOperation.QUERY_MIGRATED_PREVIOUS_PATHS))
			.thenReturn(reconcileQuery);
		when(reconcileQuery.executeQuery()).thenReturn(reconcileResult);
		when(connection.prepareStatement(PopulateItemTargetTableUpgradeOperation.QUERY_PREVIOUS_PATHS_PUBLISHED_BY_ANOTHER_ITEM))
			.thenReturn(reconcileQuery);
		when(connection.prepareStatement(PopulateItemTargetTableUpgradeOperation.QUERY_SHARED_PREVIOUS_PATHS))
			.thenReturn(reconcileQuery);
		when(connection.getAutoCommit()).thenReturn(true);
	}

	@After
	public void tearDown() {
		git.close();
	}

	@Test
	public void liveOnlySiteWithStagingInTheXmlFinishesBothStepsAndTheBackfillCreatesStaging() throws Exception {
		// The backfill reads and creates branches in the same published repository
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(true);
		when(contentRepository.isTargetPublished(anyString(), anyString()))
			.thenAnswer(invocation -> repository.resolve(invocation.<String>getArgument(1)) != null);
		when(contentRepository.createStagingBranchFromLive(SITE_ID, LIVE, STAGING)).thenAnswer(invocation -> {
			if (repository.resolve(STAGING) != null) {
				return false;
			}
			git.branchCreate().setName(STAGING).setStartPoint(LIVE).call();
			return true;
		});
		when(itemTargetDao.targetExists(SITE_NUMERIC_ID, STAGING)).thenReturn(false);
		when(connection.prepareStatement(StagingEnabledBackfillUpgradeOperation.MARK_STAGING_BLOBS_PENDING))
			.thenReturn(pendingStatement);
		when(connection.prepareStatement(StagingEnabledBackfillUpgradeOperation.UPDATE_STAGING_ENABLED))
			.thenReturn(enableStatement);
		when(pendingStatement.executeUpdate()).thenReturn(1);
		when(enableStatement.executeUpdate()).thenReturn(1);

		populateOperation().doExecute(context);

		verify(populateCall).setString(2, LIVE);
		verify(populateCall, never()).setString(2, STAGING);
		verify(populateCall).execute();
		assertNull(repository.resolve(STAGING));

		backfillOperation().doExecute(context);

		assertNotNull(repository.resolve(STAGING));
		assertEquals(repository.resolve(LIVE), repository.resolve(STAGING));
		InOrder inOrder = inOrder(pendingStatement, contentRepository, itemTargetDao, enableStatement);
		inOrder.verify(pendingStatement).executeUpdate();
		inOrder.verify(contentRepository).createStagingBranchFromLive(SITE_ID, LIVE, STAGING);
		inOrder.verify(itemTargetDao).initStaging(SITE_NUMERIC_ID, STAGING, LIVE);
		// Staging is enabled with the blob copy pending for the first staging publish
		inOrder.verify(enableStatement).setInt(1, 0);
		inOrder.verify(enableStatement).setString(2, SITE_ID);
		inOrder.verify(enableStatement).executeUpdate();
		verify(contentRepository, never()).deletePublishedBranch(anyString(), anyString());
	}

	@Test
	public void siteWithAStagingBranchPopulatesBothTargets() throws Exception {
		git.branchCreate().setName(STAGING).setStartPoint(LIVE).call();

		populateOperation().doExecute(context);

		InOrder inOrder = inOrder(populateCall);
		inOrder.verify(populateCall).setString(2, LIVE);
		inOrder.verify(populateCall).setString(3, repository.resolve(LIVE).getName());
		inOrder.verify(populateCall).execute();
		inOrder.verify(populateCall).setString(2, STAGING);
		inOrder.verify(populateCall).setString(3, repository.resolve(STAGING).getName());
		inOrder.verify(populateCall).execute();
	}

	@Test
	public void missingLiveBranchStillFailsTheUpgrade() throws Exception {
		when(servicesConfig.getLiveEnvironment(SITE_ID)).thenReturn("missing-live");

		UpgradeException error = assertThrows(UpgradeException.class, () -> populateOperation().doExecute(context));

		assertEquals("The target 'missing-live' does not exist in the published repository for site 'site1'",
			error.getMessage());
		verify(populateCall, never()).execute();
	}

	private PopulateItemTargetTableUpgradeOperation populateOperation() {
		PopulateItemTargetTableUpgradeOperation operation = new PopulateItemTargetTableUpgradeOperation(
			studioConfiguration, null, null, sitesService, servicesConfig, gitRepositoryHelper, configurationService);
		operation.spName = POPULATE_PROCEDURE;
		return operation;
	}

	private StagingEnabledBackfillUpgradeOperation backfillOperation() {
		return new StagingEnabledBackfillUpgradeOperation(studioConfiguration, sitesService, configurationService,
			servicesConfig, contentRepository, itemTargetDao);
	}
}
