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

import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.craftercms.commons.entitlements.validator.DbIntegrityValidator;
import org.craftercms.commons.upgrade.exception.UpgradeException;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.exception.repository.RepositoryException;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.utils.GitRepositoryHelper;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.api.v2.utils.StudioUtils;
import org.craftercms.studio.impl.v2.upgrade.StudioUpgradeContext;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.treewalk.TreeWalk;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.beans.ConstructorProperties;
import java.io.IOException;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static java.lang.String.format;
import static org.apache.commons.lang3.StringUtils.isNotEmpty;
import static org.apache.commons.lang3.StringUtils.removeStart;
import static org.craftercms.studio.api.v1.constant.GitRepositories.PUBLISHED;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.DB_SCHEMA;

public class PopulateItemTargetTableUpgradeOperation extends DbScriptUpgradeOperation {
	protected static final Logger logger = LoggerFactory.getLogger(PopulateItemTargetTableUpgradeOperation.class);

	protected static final String CONFIG_KEY_STORED_PROCEDURE_NAME = "spName";

	protected static final String QUERY_CALL_STORED_PROCEDURE =
			"call @spName(?, ?, ?, ?)";
	protected static final String STORED_PROCEDURE_NAME = "@spName";

	protected static final String BLOB_FILE_EXTENSION = "studio.blob.file.extension";

	protected static final String QUERY_MIGRATED_PREVIOUS_PATHS =
			"SELECT it.item_id, i.path, it.previous_path " +
			"FROM item_target it INNER JOIN item i ON i.id = it.item_id " +
			"WHERE i.site_id = ? AND it.target = ? AND it.previous_path IS NOT NULL";
	protected static final String QUERY_CLEAR_PREVIOUS_PATH =
			"UPDATE item_target SET previous_path = NULL WHERE item_id = ? AND target = ?";

	// Items with a previous path, with another item published to the same target that is now at that path
	protected static final String QUERY_PREVIOUS_PATHS_PUBLISHED_BY_ANOTHER_ITEM =
			"SELECT it.item_id, i2.path, it2.previous_path " +
			"FROM item_target it INNER JOIN item i ON i.id = it.item_id " +
			"INNER JOIN item i2 ON i2.site_id = i.site_id AND i2.path = it.previous_path AND i2.id <> i.id " +
			"INNER JOIN item_target it2 ON it2.item_id = i2.id AND it2.target = it.target " +
			"WHERE i.site_id = ? AND it.target = ? AND it.previous_path IS NOT NULL";

	// Previous paths still claimed by two or more items on the same target
	protected static final String QUERY_SHARED_PREVIOUS_PATHS =
			"SELECT it.item_id, it2.item_id " +
			"FROM item_target it INNER JOIN item i ON i.id = it.item_id " +
			"INNER JOIN item_target it2 ON it2.target = it.target AND it2.previous_path = it.previous_path " +
			"	AND it2.item_id <> it.item_id " +
			"INNER JOIN item i2 ON i2.id = it2.item_id AND i2.site_id = i.site_id " +
			"WHERE i.site_id = ? AND it.target = ? AND it.previous_path IS NOT NULL";

	protected final SitesService sitesService;
	protected final ServicesConfig servicesConfig;
	protected final GitRepositoryHelper gitRepositoryHelper;
	protected final ConfigurationService configurationService;

	protected String spName;
	protected String crafterSchemaName;

	@ConstructorProperties({"studioConfiguration", "scriptFolder", "integrityValidator",
			"siteService", "servicesConfig", "gitRepositoryHelper", "configurationService"})
	public PopulateItemTargetTableUpgradeOperation(StudioConfiguration studioConfiguration, String scriptFolder,
												   DbIntegrityValidator integrityValidator, SitesService sitesService,
												   ServicesConfig servicesConfig, GitRepositoryHelper gitRepositoryHelper,
												   ConfigurationService configurationService) {
		super(studioConfiguration, scriptFolder, integrityValidator);
		this.sitesService = sitesService;
		this.servicesConfig = servicesConfig;
		this.gitRepositoryHelper = gitRepositoryHelper;
		this.configurationService = configurationService;
	}

	@Override
	public void doInit(HierarchicalConfiguration config) {
		super.doInit(config);
		spName = config.getString(CONFIG_KEY_STORED_PROCEDURE_NAME);
		crafterSchemaName = studioConfiguration.getProperty(DB_SCHEMA);
	}

	@Override
	public void doExecute(final StudioUpgradeContext context) throws UpgradeException {
		// create stored procedure from script (if needed)
		if (isNotEmpty(fileName)) {
			super.doExecute(context);
		}

		List<Site> allSites = sitesService.getAllSites();
		for (Site site : allSites) {
			if (site.getPublishedRepoCreated()) {
				try {
					populateItemTarget(context, site.getId(), site.getSiteId());
				} catch (ServiceLayerException | IOException e) {
					throw new UpgradeException(format("Failed to populate item_target table for site '%s'", site.getSiteId()), e);
				}
			}
		}
	}

	/**
	 * Calls the 'populate item target table' stored procedure. It takes the name from
	 * the property 'spName'.
	 * The SP is meant to read the item table and populate the item_target table for the active publishing targets
	 * for the site. When site-config.xml enables staging but the staging branch does not exist, only live is
	 * populated. {@link StagingEnabledBackfillUpgradeOperation} creates that branch and its item targets.
	 *
	 * @param context the upgrade context
	 * @param site    the site id
	 * @param siteId  the numeric site id
	 */
	private void populateItemTarget(final StudioUpgradeContext context, long siteId, String site) throws ServiceLayerException, IOException, UpgradeException, RepositoryException {
		String liveTarget = servicesConfig.getLiveEnvironment(site);
		Repository repository = gitRepositoryHelper.getRepository(site, PUBLISHED);
		populateItemTarget(context, siteId, site, liveTarget, repository, true);
		// This step runs before site.staging_enabled exists. The flag still lives in site-config.xml.
		if (StudioUtils.isLegacyStagingEnabled(site, studioConfiguration, configurationService)) {
			String stagingTarget = servicesConfig.getStagingEnvironment(site);
			if (repository.resolve(stagingTarget) == null) {
				// A site can publish to live without ever publishing to staging. The staging backfill upgrade
				// creates the staging branch from live and its item targets later.
				logger.info("The staging target '{}' does not exist in the published repository for site '{}'. " +
					"Leaving it to the staging backfill", stagingTarget, site);
				return;
			}
			populateItemTarget(context, siteId, site, stagingTarget, repository, false);
		}
	}

	private void populateItemTarget(final StudioUpgradeContext context, long siteId, String site, String target, Repository repository,
								   boolean isLiveTarget) throws IOException, UpgradeException {
		ObjectId lastCommitObjectId = repository.resolve(target);
		if (lastCommitObjectId == null) {
			throw new UpgradeException(format("The target '%s' does not exist in the published repository for site '%s'", target, site));
		}
		String lastCommit = lastCommitObjectId.getName();
		logger.debug("Execute the stored procedure '{}' in site '{}' target '{}' last commit '{}", spName, site, target, lastCommit);
		final String call = QUERY_CALL_STORED_PROCEDURE.replace(STORED_PROCEDURE_NAME, spName);
		try (Connection connection = context.getConnection();
			 CallableStatement stmt = connection.prepareCall(call)) {
			stmt.setLong(1, siteId);
			stmt.setString(2, target);
			stmt.setString(3, lastCommit);
			stmt.setBoolean(4, isLiveTarget);
			stmt.execute();
		} catch (SQLException e) {
			logger.error("Failed to populate item_target table for site '{}' target '{}'", site, target, e);
			throw new UpgradeException(format("Failed to populate item_target table for site '%s' target '%s'", site, target), e);
		}
		reconcilePreviousPaths(context, siteId, site, target, repository, lastCommitObjectId);
	}

	/**
	 * Reconcile the previous paths migrated from 4.x with what is actually published on the target.
	 * 4.x stores a single previous path per item, and Publish All does not clear it, so a migrated previous path
	 * can be stale: the move was already published, or the previous path is no longer this item's published location.
	 * For each item with a previous path on the target, using the target's published tree:
	 * <ul>
	 *     <li>if the item's current path exists, the move was published, so the previous path is cleared;</li>
	 *     <li>if the current path is absent and the previous path exists, the move is pending, so it is kept;</li>
	 *     <li>if neither path exists, the previous path is cleared.</li>
	 * </ul>
	 * A kept previous path is then cleared if another item, published to the same target, is now at that path.
	 * If several items on the target still claim the same previous path, all of those claims are cleared.
	 * <p>
	 * Blob-backed assets are stored in the published tree as pointer files ({@code path.blob}).
	 * Each target is reconciled against its own branch, independently for live and staging.
	 */
	private void reconcilePreviousPaths(final StudioUpgradeContext context, long siteId, String site, String target,
										Repository repository, ObjectId commitId) throws IOException, UpgradeException {
		Set<String> publishedPaths = readPublishedPaths(repository, commitId);
		String blobExtension = "." + studioConfiguration.getProperty(BLOB_FILE_EXTENSION);
		List<Long> itemsToClear = new ArrayList<>();
		try (Connection connection = context.getConnection()) {
			try (PreparedStatement stmt = connection.prepareStatement(QUERY_MIGRATED_PREVIOUS_PATHS)) {
				stmt.setLong(1, siteId);
				stmt.setString(2, target);
				try (ResultSet rs = stmt.executeQuery()) {
					while (rs.next()) {
						String currentPath = rs.getString(2);
						String previousPath = rs.getString(3);
						boolean currentExists = exists(publishedPaths, currentPath, blobExtension);
						boolean previousExists = exists(publishedPaths, previousPath, blobExtension);
						if (currentExists || !previousExists) {
							itemsToClear.add(rs.getLong(1));
						}
					}
				}
			}
			// A kept previous path is stale when another item is published at that path on the target, for example
			// when the move was not published in 4.x and a new item was published at the old path.
			// The other item is the occupant if it has no previous path of its own, or if its current path (or blob
			// pointer) is in the target's published tree, which covers a replacement with its own stale previous path.
			Set<Long> alreadyCleared = new HashSet<>(itemsToClear);
			try (PreparedStatement stmt = connection.prepareStatement(QUERY_PREVIOUS_PATHS_PUBLISHED_BY_ANOTHER_ITEM)) {
				stmt.setLong(1, siteId);
				stmt.setString(2, target);
				try (ResultSet rs = stmt.executeQuery()) {
					while (rs.next()) {
						long itemId = rs.getLong(1);
						String otherPath = rs.getString(2);
						String otherPreviousPath = rs.getString(3);
						if (!alreadyCleared.contains(itemId) &&
							(otherPreviousPath == null || exists(publishedPaths, otherPath, blobExtension))) {
							itemsToClear.add(itemId);
							alreadyCleared.add(itemId);
						}
					}
				}
			}
			// When several items on the target still claim the same previous path, at most one of them is still
			// published there, and the earlier claimants are stale. The item still published there cannot be
			// identified safely, so clear every shared claim: the old content can stay live at that path, but no
			// live occupant is deleted.
			// Only claims that survived the earlier passes count; keep a snapshot, because clearing one shared claim
			// must not keep the other items that share that path.
			Set<Long> clearedByEarlierPasses = new HashSet<>(alreadyCleared);
			try (PreparedStatement stmt = connection.prepareStatement(QUERY_SHARED_PREVIOUS_PATHS)) {
				stmt.setLong(1, siteId);
				stmt.setString(2, target);
				try (ResultSet rs = stmt.executeQuery()) {
					while (rs.next()) {
						long itemId = rs.getLong(1);
						long otherItemId = rs.getLong(2);
						if (!clearedByEarlierPasses.contains(otherItemId) && !alreadyCleared.contains(itemId)) {
							itemsToClear.add(itemId);
							alreadyCleared.add(itemId);
						}
					}
				}
			}
			if (!itemsToClear.isEmpty()) {
				try (PreparedStatement stmt = connection.prepareStatement(QUERY_CLEAR_PREVIOUS_PATH)) {
					for (Long itemId : itemsToClear) {
						stmt.setLong(1, itemId);
						stmt.setString(2, target);
						stmt.addBatch();
					}
					stmt.executeBatch();
				}
			}
			if (!connection.getAutoCommit()) {
				connection.commit();
			}
		} catch (SQLException e) {
			logger.error("Failed to reconcile previous paths for site '{}' target '{}'", site, target, e);
			throw new UpgradeException(format("Failed to reconcile previous paths for site '%s' target '%s'", site, target), e);
		}
		logger.info("Cleared {} stale previous paths for site '{}' target '{}'", itemsToClear.size(), site, target);
	}

	/**
	 * Read the paths in the published tree of the given commit, including folders.
	 */
	private Set<String> readPublishedPaths(Repository repository, ObjectId commitId) throws IOException {
		Set<String> paths = new HashSet<>();
		try (RevWalk revWalk = new RevWalk(repository);
			 TreeWalk treeWalk = new TreeWalk(repository)) {
			RevCommit commit = revWalk.parseCommit(commitId);
			treeWalk.addTree(commit.getTree());
			treeWalk.setRecursive(false);
			while (treeWalk.next()) {
				paths.add(treeWalk.getPathString());
				if (treeWalk.isSubtree()) {
					treeWalk.enterSubtree();
				}
			}
		}
		return paths;
	}

	private boolean exists(Set<String> publishedPaths, String path, String blobExtension) {
		String gitPath = removeStart(path, "/");
		return publishedPaths.contains(gitPath) || publishedPaths.contains(gitPath + blobExtension);
	}
}
