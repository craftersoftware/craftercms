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

package org.craftercms.studio.impl.v2.publish;

import java.beans.ConstructorProperties;
import java.io.IOException;
import java.sql.Statement;
import static java.lang.String.format;
import static java.time.Instant.now;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import static java.util.Collections.emptyList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Collectors;

import org.apache.commons.collections4.ListUtils;
import org.apache.ibatis.executor.BatchResult;
import static org.apache.commons.lang3.Strings.CS;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v1.service.GeneralLockService;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.annotation.logging.LogExecutionTime;
import org.craftercms.studio.api.v2.dal.AuditLog;
import static org.craftercms.studio.api.v2.dal.AuditLog.createAuditLogEntry;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.OPERATION_INITIAL_PUBLISH;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.OPERATION_ITEM_LIST_PUBLISHED;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.OPERATION_PUBLISH_ALL;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.OPERATION_PUBLISH_START;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.TARGET_TYPE_PUBLISH_PACKAGE;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.SiteDAO;
import org.craftercms.studio.api.v2.dal.publish.ItemTargetDAO;
import org.craftercms.studio.api.v2.dal.publish.ItemTargetWithPath;
import org.craftercms.studio.api.v2.dal.publish.PublishDAO;
import org.craftercms.studio.api.v2.dal.publish.PublishItem;
import static org.craftercms.studio.api.v2.dal.publish.PublishItem.Action.DELETE;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.COMPLETED;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.PROCESSING;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.READY;
import org.craftercms.studio.api.v2.deployment.Deployer;
import org.craftercms.studio.api.v2.event.publish.PublishErrorEvent;
import org.craftercms.studio.api.v2.event.publish.PublishEvent;
import org.craftercms.studio.api.v2.event.publish.RequestPublishEvent;
import org.craftercms.studio.api.v2.event.site.SiteDeletingEvent;
import org.craftercms.studio.api.v2.repository.ContentRepository;
import org.craftercms.studio.api.v2.repository.PublishItemTO;
import org.craftercms.studio.api.v2.repository.blob.StudioBlobAwareContentRepository;
import org.craftercms.studio.api.v2.repository.publish.GitPublishChangeSet;
import org.craftercms.studio.api.v2.service.audit.ActivityStreamService;
import org.craftercms.studio.api.v2.service.audit.AuditService;
import org.craftercms.studio.api.v2.task.TaskManager;
import org.craftercms.studio.api.v2.task.TaskProgress;
import org.craftercms.studio.api.v2.task.TaskProgress.Stage;
import org.craftercms.studio.api.v2.utils.StudioUtils;
import static org.craftercms.studio.api.v2.utils.StudioUtils.getEnableStagingLockKey;
import static org.craftercms.studio.api.v2.utils.StudioUtils.getPublishedRepoLockKey;
import org.craftercms.studio.impl.v2.utils.DateUtils;
import org.craftercms.studio.impl.v2.utils.PublishUtils;
import org.craftercms.studio.impl.v2.utils.db.DBUtils;
import org.craftercms.studio.model.task.PublishTask;
import org.craftercms.studio.model.task.PublishTask.PublishTaskId;
import org.jspecify.annotations.NonNull;
import org.mybatis.spring.SqlSessionTemplate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.ApplicationEventPublisherAware;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import static org.springframework.data.util.Predicates.negate;
import org.springframework.scheduling.annotation.Async;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Listen for {@link RequestPublishEvent} and handle accordingly.
 */
public class Publisher implements ApplicationEventPublisherAware {

	private static final Logger logger = LoggerFactory.getLogger(Publisher.class);
	// Format for transaction name: PUBLISH-{siteId}-{packageId}-{target}
	private static final String PUBLISH_TRANSACTION_NAME_FORMAT = "PUBLISH-%s-%d-%s";
	// Format for the name of the transaction that publishes a whole package: PUBLISH-PACKAGE-{siteId}-{packageId}
	private static final String PUBLISH_PACKAGE_TRANSACTION_NAME_FORMAT = "PUBLISH-PACKAGE-%s-%d";
	// Format for the name of the transaction that completes a package as failed: PUBLISH-FAILURE-{siteId}-{packageId}
	private static final String PUBLISH_FAILURE_TRANSACTION_NAME_FORMAT = "PUBLISH-FAILURE-%s-%d";

	private final SiteDAO siteDao;
	private final PublishDAO publishDao;
	private ApplicationEventPublisher eventPublisher;
	private final AuditService auditService;
	private final StudioBlobAwareContentRepository contentRepository;
	private final GeneralLockService generalLockService;
	private final ServicesConfig servicesConfig;
	private final ItemTargetDAO itemTargetDAO;
	private final PlatformTransactionManager transactionManager;
	private final ActivityStreamService activityService;
	private final TaskManager taskManager;
	private final Deployer deployer;
	private final SqlSessionTemplate batchSqlSessionTemplate;
	/**
	 * Sites whose staging deployer target has already been accepted. A 409 from deployer is success, so remembering
	 * the site avoids that round trip on later staging publishes.
	 */
	private final Set<String> ensuredStagingDeployerTargets = ConcurrentHashMap.newKeySet();

	@ConstructorProperties({"siteDao", "publishDao", "auditService",
		"contentRepository", "generalLockService", "servicesConfig", "itemTargetDAO", "transactionManager",
		"activityService", "taskManager", "deployer", "batchSqlSessionTemplate"})
	public Publisher(final SiteDAO siteDao, final PublishDAO publishDao,
			 final AuditService auditService,
			 final StudioBlobAwareContentRepository contentRepository,
			 final GeneralLockService generalLockService,
			 final ServicesConfig servicesConfig,
			 final ItemTargetDAO itemTargetDAO,
			 final PlatformTransactionManager transactionManager,
			 final ActivityStreamService activityService,
			 final TaskManager taskManager,
			 @Qualifier("allDeployers") final Deployer deployer,
			 @Qualifier("batchSqlSessionTemplate") final SqlSessionTemplate batchSqlSessionTemplate) {
		this.siteDao = siteDao;
		this.publishDao = publishDao;
		this.auditService = auditService;
		this.contentRepository = contentRepository;
		this.generalLockService = generalLockService;
		this.servicesConfig = servicesConfig;
		this.itemTargetDAO = itemTargetDAO;
		this.transactionManager = transactionManager;
		this.activityService = activityService;
		this.taskManager = taskManager;
		this.deployer = deployer;
		this.batchSqlSessionTemplate = batchSqlSessionTemplate;
	}

	@Async
	@EventListener
	@LogExecutionTime
	public void handleRequestPublishEvent(final RequestPublishEvent event) throws ServiceLayerException {
		Collection<Long> packageIds = event.getPackageIds();
		String siteId = event.getSiteId();
		logger.debug("Received request to publish packages '{}' for site: '{}'", packageIds, siteId);
		Site site = siteDao.getSite(siteId);
		if (!site.getPublishingEnabled()) {
			logger.warn("Site '{}' is not enabled for publishing. Ignoring request to publish packages '{}'", siteId, packageIds);
			return;
		}
		if (!Site.State.READY.equals(site.getState())) {
			logger.warn("Site '{}' is not in a ready state. Ignoring request to publish packages '{}'", siteId, packageIds);
			return;
		}
		String lockKey = StudioUtils.getPublishingLockKey(siteId);
		boolean lockAcquired = generalLockService.tryLock(lockKey);
		if (!lockAcquired) {
			logger.warn("Failed to acquire publishing lock for site '{}'", siteId);
			return;
		}

		try {
			for (Long packageId : packageIds) {
				lockAndPublish(site.getId(), packageId);
			}
		} finally {
			generalLockService.unlock(lockKey);
		}
	}

	protected void lockAndPublish(final long siteId, final long packageId) throws ServiceLayerException {
		String packageIdLockKey = StudioUtils.getPublishPackageLockKey(packageId);
		logger.debug("Trying to acquire lock for publish package '{}'", packageId);
		boolean lockAcquired = generalLockService.tryLock(packageIdLockKey);
		if (!lockAcquired) {
			logger.warn("Failed to acquire lock for publish package '{}' for site '{}'", packageId, siteId);
			return;
		}
		try {
			PublishPackage publishPackage = publishDao.getById(siteId, packageId);
			doPublish(publishPackage);
		} finally {
			generalLockService.unlock(packageIdLockKey);
		}
	}

	/**
	 * Process a publish package. A package always completes: the package is marked {@code PROCESSING} first, and it
	 * ends {@code COMPLETED} with the success or failure bits of each target, whatever happens in between. The
	 * publish runs in a single transaction (see {@link #publishUnderPublishedRepoLock}). If anything escapes that
	 * transaction, it is rolled back and the package is completed as failed in a new one (see
	 * {@link #completeFailedPackage}). The original exception is rethrown after the package is completed.
	 * <p>
	 * Staging cannot be disabled, and a package for the staging target exists only while it is on. When staging is
	 * on, the package publishes while holding the published-repo lock. A live package also publishes to staging.
	 * When staging is off, the package is for live: it takes the enable-staging lock before it loads its items, so
	 * it waits for enable-staging to finish and then reads the staging previous paths that enable-staging created.
	 * It holds that lock until the publish completes, and reads the flag again under the published-repo lock, so a
	 * package that blocked while enable ran still publishes to staging. While staging is off, enabling staging
	 * therefore waits behind a running live publish. The enable-staging lock is always taken
	 * before the published-repo lock. The transaction that publishes the package is committed before the locks are
	 * released. After the locks are released, the serverless staging target is created when the staging branch
	 * exists. That call is skipped once deployer has accepted the target for the site. A deployer outage leaves
	 * the completed Git publish in place.
	 * <p>
	 * The flag is read from the database once per package, and once more under the published-repo lock only if
	 * it was off. Because staging is never disabled, that value is reused when the staging deployer target is
	 * checked, and a true value is reused when the package is completed as failed.
	 */
	protected void doPublish(final PublishPackage publishPackage) throws ServiceLayerException {
		long packageId = publishPackage.getId();
		String siteId = publishPackage.getSite().getSiteId();
		publishPackage.updatePackageState(PROCESSING.value, READY.value);
		publishDao.updatePackage(publishPackage);
		TaskProgress<PublishTaskId, Long> taskProgress = taskManager.registerTask(new PublishTask(siteId, packageId));
		taskProgress.start();
		// Null until the flag is read. A true value never changes back to false
		AtomicBoolean publishToStaging = null;
		try {
			boolean stagingEnabled = servicesConfig.isStagingEnvironmentEnabled(siteId);
			publishToStaging = new AtomicBoolean(stagingEnabled);
			String enableLockKey = getEnableStagingLockKey(siteId);
			if (!stagingEnabled) {
				generalLockService.lock(enableLockKey);
			}
			try {
				Stage itemLoadStage = taskProgress.startStage("Loading items list");
				publishDao.updatePublishItemsState(packageId, PublishItem.PublishState.PROCESSING.value, PublishItem.PublishState.PENDING.value);
				Collection<PublishItem> publishItems = publishDao.getPublishItems(siteId, packageId);
				auditPublishOperation(publishPackage, OPERATION_PUBLISH_START);
				itemLoadStage.complete();

				String activityOperation = auditOperation(publishPackage.getPackageType(), packageId, siteId);
				publishUnderPublishedRepoLock(publishPackage, publishItems, siteId, publishToStaging, activityOperation, taskProgress);
			} finally {
				if (!stagingEnabled) {
					generalLockService.unlock(enableLockKey);
				}
			}
			ensureStagingDeployerTarget(siteId, publishToStaging.get());
		} catch (Exception e) {
			completeFailedPackage(publishPackage, publishToStaging == null ? null : publishToStaging.get(), e);
			throw e;
		} finally {
			taskProgress.complete(publishPackage.getPackageState());
		}
	}

	/**
	 * Save the completed package: audit and activity, the package state and the publish items state. This runs in
	 * the package transaction, so the package is completed together with the changes that were made to publish it.
	 */
	private void completePackage(final PublishPackage publishPackage, final String activityOperation,
				     final TaskProgress<PublishTaskId, Long> taskProgress) {
		long packageId = publishPackage.getId();
		String siteId = publishPackage.getSite().getSiteId();
		Stage completeStage = taskProgress.startStage("Save completed package");
		auditPublishOperation(publishPackage, activityOperation);
		activityService.insertActivity(publishPackage.getSiteId(), publishPackage.getSubmitterId(), activityOperation, DateUtils.getCurrentTime(),
			null, Long.toString(packageId));
		publishEventAfterCommit(new PublishEvent(siteId));
		publishPackage.setPublishedOn(now());
		publishPackage.updatePackageState(COMPLETED.value, PROCESSING.value);
		publishDao.updatePackage(publishPackage);
		publishDao.updatePublishItemsState(packageId, 0, PublishItem.PublishState.PROCESSING.value);
		completeStage.complete();
	}

	/**
	 * Complete a package whose publish transaction was rolled back. Nothing the failed transaction wrote is in the
	 * database, so every target of the package is marked failed (replacing any outcome and published commit id that
	 * the failed transaction left on the in-memory package) and the package is saved as completed in a new transaction. This method does
	 * not throw. If the package cannot be saved, the error is logged and added as suppressed to {@code cause}.
	 * {@code stagingEnabled} is the flag the package used, or null when it was not read before the failure. A null
	 * or false value falls back to reading the setting, since staging may have been enabled after it was read.
	 */
	private void completeFailedPackage(final PublishPackage publishPackage, final Boolean stagingEnabled,
					   final Exception cause) {
		long packageId = publishPackage.getId();
		String siteId = publishPackage.getSite().getSiteId();
		try {
			String liveTarget = servicesConfig.getLiveEnvironment(siteId);
			boolean livePackage = CS.equals(liveTarget, publishPackage.getTarget());
			List<PublishPackageTO> failedTargets = new ArrayList<>();
			if (!livePackage || Boolean.TRUE.equals(stagingEnabled) || servicesConfig.isStagingEnvironmentEnabled(siteId)) {
				failedTargets.add(getPublishPackageTO(publishPackage, false));
			}
			if (livePackage) {
				failedTargets.add(getPublishPackageTO(publishPackage, true));
			}
			int errorCode = PublishUtils.translatePackageException(cause);
			failedTargets.forEach(packageTO -> markTargetFailed(publishPackage, packageTO, errorCode));
			publishPackage.setPublishedOn(now());
			publishPackage.updatePackageState(COMPLETED.value, PROCESSING.value);

			DBUtils.runInTransaction(transactionManager, format(PUBLISH_FAILURE_TRANSACTION_NAME_FORMAT, siteId, packageId), () -> {
				publishDao.updatePackage(publishPackage);
				for (PublishPackageTO packageTO : failedTargets) {
					publishDao.updatePublishItemsState(packageId, packageTO.getItemFailedState(), 0);
				}
				publishDao.updatePublishItemsState(packageId, 0, PublishItem.PublishState.PROCESSING.value);
				for (PublishPackageTO packageTO : failedTargets) {
					finishTargetPublish(publishPackage, packageTO, liveTarget);
				}
			});
			publishEventAfterCommit(new PublishErrorEvent(siteId, packageId, cause));
			publishEventAfterCommit(new PublishEvent(siteId));
		} catch (Exception e) {
			if (e != cause) {
				cause.addSuppressed(e);
			}
			logger.error("Failed to complete package '{}' for site '{}' as failed. The package may stay in the processing state",
				packageId, siteId, cause);
		}
	}

	/**
	 * Mark a target of the package as failed, replacing its success outcome if it has one, and clear its published
	 * commit id. The error is only set when the target was not already marked as failed, so the first failure keeps
	 * its error code.
	 */
	private void markTargetFailed(final PublishPackage publishPackage, final PublishPackageTO packageTO, final int errorCode) {
		long failedBits = packageTO.getFailedOnBits();
		boolean alreadyFailed = (publishPackage.getPackageState() & failedBits) != 0;
		publishPackage.updatePackageState(failedBits, packageTO.getSuccessOnBits() | packageTO.getCompletedWithErrorsOnBits());
		packageTO.setPublishedCommitId(null);
		if (!alreadyFailed) {
			packageTO.setError(errorCode);
		}
	}

	/**
	 * Publish an event once the current transaction is committed, so listeners see the committed data. The event is
	 * dropped if the transaction is rolled back. If there is no transaction, it is published immediately. A failing
	 * listener does not fail the publish.
	 */
	private void publishEventAfterCommit(final Object event) {
		DBUtils.runAfterCommit(() -> {
			try {
				eventPublisher.publishEvent(event);
			} catch (Exception e) {
				logger.error("Failed to publish event '{}'", event, e);
			}
		});
	}

	/**
	 * Create the serverless staging target once the staging branch exists. {@code createStagingTarget} does not
	 * replace an existing target, and an "already exists" response is success. After deployer accepts the target,
	 * the site is remembered and later staging publishes skip the call. A timeout or outage is not remembered, so
	 * the next staging publish tries again, and it does not fail the Git publish that already completed.
	 * Site deletion forgets the site, so a recreated site creates the target again.
	 * {@code stagingEnabled} is the flag the package published with.
	 */
	private void ensureStagingDeployerTarget(String siteId, boolean stagingEnabled) {
		if (!stagingEnabled || ensuredStagingDeployerTargets.contains(siteId)) {
			return;
		}
		try {
			String stagingBranch = servicesConfig.getStagingEnvironment(siteId);
			if (!contentRepository.publishedRepositoryExists(siteId)
					|| !contentRepository.isTargetPublished(siteId, stagingBranch)) {
				logger.debug("Staging branch '{}' is not published yet for site '{}'. The deployer target will be created after the branch is published",
					stagingBranch, siteId);
				return;
			}
			deployer.createStagingTarget(siteId);
			ensuredStagingDeployerTargets.add(siteId);
		} catch (Exception e) {
			logger.error("Failed to create the staging deployer target for site '{}'. The next staging publish will try again",
				siteId, e);
		}
	}

	/**
	 * Forget a remembered staging deployer target when site deletion starts. The target is removed with the site,
	 * and a later site with the same id has to create it again.
	 */
	@EventListener
	public void onSiteDeleting(SiteDeletingEvent event) {
		ensuredStagingDeployerTargets.remove(event.getSiteId());
	}

	/**
	 * Publish a package while holding the published-repo lock. When {@code publishToStaging} is false, the flag is
	 * read again while holding the lock, and {@code publishToStaging} is updated with it. That catches an
	 * enable-staging that finished after the first read and before this package took the enable-staging lock.
	 * <p>
	 * The package is published and completed in a single transaction, which is committed before the lock is
	 * released so that no one that takes the lock next sees uncommitted changes. If the transaction fails it is
	 * rolled back and the exception is rethrown. Each target runs in a savepoint of this transaction
	 * (see {@link #runTargetPublisher}).
	 */
	private void publishUnderPublishedRepoLock(final PublishPackage publishPackage,
						   final Collection<PublishItem> publishItems, final String siteId,
						   final AtomicBoolean publishToStaging, final String activityOperation,
						   final TaskProgress<PublishTaskId, Long> taskProgress) throws ServiceLayerException {
		String publishedRepoLockKey = getPublishedRepoLockKey(siteId);
		generalLockService.lock(publishedRepoLockKey);
		try {
			// Staging can only be enabled, never disabled, so recheck the flag only if it was false originally
			if (!publishToStaging.get()) {
				publishToStaging.set(servicesConfig.isStagingEnvironmentEnabled(siteId));
			}
			final boolean stagingEnabled = publishToStaging.get();
			try {
				DBUtils.runInTransaction(transactionManager,
					format(PUBLISH_PACKAGE_TRANSACTION_NAME_FORMAT, siteId, publishPackage.getId()),
					() -> {
						publishByType(publishPackage, publishItems, stagingEnabled);
						completePackage(publishPackage, activityOperation, taskProgress);
					});
			} catch (ServiceLayerException | RuntimeException e) {
				throw e;
			} catch (Exception e) {
				throw new ServiceLayerException(format("Failed to publish package '%d' for site '%s'", publishPackage.getId(), siteId), e);
			}
		} finally {
			generalLockService.unlock(publishedRepoLockKey);
		}
	}

	private void publishByType(final PublishPackage publishPackage, final Collection<PublishItem> publishItems,
				   final boolean stagingEnabled) throws ServiceLayerException {
		String siteId = publishPackage.getSite().getSiteId();
		long packageId = publishPackage.getId();
		String stagingTarget = servicesConfig.getStagingEnvironment(siteId);
		String liveTarget = servicesConfig.getLiveEnvironment(siteId);
		if (stagingEnabled) {
			try {
				copyStagingBlobsFromLive(siteId);
			} catch (Exception blobCopyFailure) {
				failTargetsForBlobCopy(publishPackage, siteId, stagingTarget, liveTarget, blobCopyFailure);
				return;
			}
		}
		switch (publishPackage.getPackageType()) {
			case INITIAL_PUBLISH -> {
				logger.debug("Processing initial publish package '{}' for site '{}'", packageId, siteId);
				doInitialPublish(publishPackage, stagingEnabled);
			}
			case PUBLISH_ALL -> {
				logger.debug("Processing publish-all package '{}' for site '{}'", packageId, siteId);
				doPublishItemList(publishPackage, publishItems, this::doPublishAllTarget, stagingEnabled);
			}
			case ITEM_LIST -> {
				logger.debug("Processing publish package '{}' for site '{}'", packageId, siteId);
				doPublishItemList(publishPackage, publishItems, this::doPublishItemListTarget, stagingEnabled);
			}
			default -> throw new ServiceLayerException(format("Unknown package type '%s' for package '%d' for site '%s'",
				publishPackage.getPackageType(), packageId, siteId));
		}
	}

	/**
	 * Copy the live blob-store assets onto the staging branch before this package publishes. The copy is skipped
	 * once {@code staging_blobs_copied} is set. Every package retries it while the flag is false, and nothing is
	 * published until it succeeds. A failure, including a partial copy, leaves the flag false and fails the staging
	 * target, and the live target too for a live package.
	 */
	private void copyStagingBlobsFromLive(String siteId) throws ServiceLayerException {
		Site site = siteDao.getSite(siteId);
		if (site == null || site.isStagingBlobsCopied()) {
			return;
		}
		String liveBranch = servicesConfig.getLiveEnvironment(siteId);
		String stagingBranch = servicesConfig.getStagingEnvironment(siteId);
		try {
			if (!contentRepository.publishedRepositoryExists(siteId) || !contentRepository.isTargetPublished(siteId, stagingBranch)) {
				siteDao.setStagingBlobsCopied(siteId, true);
				return;
			}
			logger.info("Copy blobs for site '{}' from '{}' to '{}' before publishing the staging delta", siteId, liveBranch, stagingBranch);
			contentRepository.copyBlobs(siteId, liveBranch, stagingBranch, stagingBranch);
			siteDao.setStagingBlobsCopied(siteId, true);
		} catch (IOException e) {
			throw new ServiceLayerException(format("Failed to copy live blobs to staging for site '%s'", siteId), e);
		}
	}

	private String auditOperation(final PublishPackage.PackageType packageType, final long packageId, final String siteId)
			throws ServiceLayerException {
		return switch (packageType) {
			case INITIAL_PUBLISH -> OPERATION_INITIAL_PUBLISH;
			case PUBLISH_ALL -> OPERATION_PUBLISH_ALL;
			case ITEM_LIST -> OPERATION_ITEM_LIST_PUBLISHED;
			default -> throw new ServiceLayerException(format("Unknown package type '%s' for package '%d' for site '%s'",
				packageType, packageId, siteId));
		};
	}

	/**
	 * Process a package that contains a list of items to publish (i.e. a package with type equal to either PUBLISH_ALL or ITEM_LIST).
	 * When {@code stagingEnabled} is true and the package target is live, staging is published first.
	 */
	protected void doPublishItemList(final PublishPackage publishPackage,
					 final Collection<PublishItem> publishItems,
					 final TargetPublisherFunction targetPublisher,
					 final boolean stagingEnabled) throws SiteNotFoundException {
		String siteId = publishPackage.getSite().getSiteId();
		String target = publishPackage.getTarget();
		boolean isLiveTarget = CS.equals(servicesConfig.getLiveEnvironment(siteId), target);
		if (isLiveTarget && stagingEnabled) {
			String stagingEnvironment = servicesConfig.getStagingEnvironment(siteId);
			runTargetPublisher(publishPackage, publishItems, targetPublisher, false, stagingEnvironment);
		}
		runTargetPublisher(publishPackage, publishItems, targetPublisher, isLiveTarget, target);
	}

	/**
	 * Helper function to run the "target publisher" and handle exception.
	 * The target publisher runs in a savepoint of the package transaction, so if it fails, the changes it made to the
	 * database are rolled back and the package transaction continues.
	 * On exception, it will update the package and its PublishItems with the target-aware failing state.
	 * If the failure cannot be recorded, the exception propagates and the package transaction is rolled back. An
	 * exception from completing the item states is then added to it as suppressed.
	 */
	protected void runTargetPublisher(final PublishPackage publishPackage,
					final Collection<PublishItem> publishItems,
					final TargetPublisherFunction targetPublisher,
					final boolean isLiveTarget,
					final String target) throws SiteNotFoundException {
		PublishPackageTO packageTO = getPublishPackageTO(publishPackage, isLiveTarget);
		String liveTarget = servicesConfig.getLiveEnvironment(publishPackage.getSite().getSiteId());
		Throwable failure = null;
		try {
			try {
				runInSavepoint(targetPublisher).run(packageTO, target, publishItems);
			} catch (Exception e) {
				recordTargetPublishFailure(publishPackage, packageTO, target, e);
			}
		} catch (Throwable t) {
			failure = t;
			throw t;
		} finally {
			try {
				finishTargetPublish(publishPackage, packageTO, liveTarget);
			} catch (RuntimeException e) {
				// Keep the first exception and add this one to it
				if (failure == null) {
					throw e;
				}
				failure.addSuppressed(e);
			}
		}
	}

	/**
	 * A baseline blob-copy failure publishes nothing and leaves the items
	 * unpublished. A live package is failed on
	 * both targets. Any other package is failed only on staging.
	 * The failure is recorded in the package transaction. If it cannot be recorded, the exception propagates and
	 * {@link #doPublish} completes the package as failed.
	 */
	private void failTargetsForBlobCopy(final PublishPackage publishPackage, final String siteId,
			final String stagingTarget, final String liveTarget, final Exception e) {
		boolean livePackage = CS.equals(liveTarget, publishPackage.getTarget());
		logger.error("Failed to copy live blobs to staging for site '{}'. The package will not be published", siteId,
				e);
		PublishPackageTO stagingPackage = getPublishPackageTO(publishPackage, false);
		recordTargetPublishFailure(publishPackage, stagingPackage, stagingTarget, e);
		finishTargetPublish(publishPackage, stagingPackage, liveTarget);
		if (livePackage) {
			PublishPackageTO livePackageTo = getPublishPackageTO(publishPackage, true);
			recordTargetPublishFailure(publishPackage, livePackageTo, liveTarget, e);
			finishTargetPublish(publishPackage, livePackageTo, liveTarget);
		}
	}

	private void recordTargetPublishFailure(final PublishPackage publishPackage, final PublishPackageTO packageTO,
						final String target, final Exception e) {
		logger.error("Failed to publish package '{}' to target '{}' for site '{}'", publishPackage.getId(), target, publishPackage.getSite().getSiteId(), e);
		// The target may have set a success outcome and a published commit id on the in-memory package before it
		// failed. Its writes were rolled back, so neither is saved
		publishPackage.updatePackageState(packageTO.getFailedOnBits(), packageTO.getSuccessOnBits() | packageTO.getCompletedWithErrorsOnBits());
		packageTO.setPublishedCommitId(null);
		packageTO.setError(PublishUtils.translatePackageException(e));
		publishDao.updatePackage(publishPackage);
		publishDao.updatePublishItemsState(publishPackage.getId(), packageTO.getItemFailedState(), 0);
		publishEventAfterCommit(new PublishErrorEvent(publishPackage.getSite().getSiteId(), publishPackage.getId(), e));
	}

	private void finishTargetPublish(final PublishPackage publishPackage, final PublishPackageTO packageTO, final String liveTarget) {
		publishDao.updateItemStatesForCompletePackage(packageTO.getId(),
			packageTO.getItemSuccessOnMask(),
			packageTO.getItemSuccessOffMask(),
			packageTO.getItemFailureOffMask(),
			packageTO.getItemSuccessState(),
			liveTarget);
	}

	private PublishPackageTO getPublishPackageTO(final PublishPackage publishPackage, final boolean isLiveTarget) {
		return new PublishPackageTO(publishPackage, isLiveTarget);
	}

	/**
	 * Convenience method to call doPublishTarget using ContentRepository publish function
	 *
	 * @param publishPackage the package to publish
	 * @param target         the target to publish to
	 * @param publishItems   the list of items to publish
	 */
	private void doPublishItemListTarget(final PublishPackageTO publishPackage,
					     final String target, final Collection<PublishItem> publishItems) throws ServiceLayerException, IOException {
		doPublishTarget(publishPackage, target, publishItems, contentRepository::publish);
	}

	/**
	 * Expand the publish items for a target. Each item is published at its path, and each previous path of a moved
	 * item is deleted once, unless another item is already published there.
	 * The deletion of a previous path depends on the copies of the new paths of all the moved items in the package
	 * that claim that previous path, so it runs only if all of them are published successfully.
	 */
	private List<PublishItemTOImpl> expandPublishItems(final Collection<PublishItem> publishItems, final String target,
							   final boolean isLiveTarget, final Set<String> previousPathsInUse,
							   final long packageId) {
		List<PublishItemTOImpl> items = new ArrayList<>();
		Map<String, List<PublishItem>> claimantsByPreviousPath = new LinkedHashMap<>();
		Map<PublishItem, PublishItemTOImpl> copyItems = new IdentityHashMap<>();
		for (PublishItem pi : publishItems) {
			logger.debug("Processing publish item '{}' for package '{}' to target '{}'", pi.getPath(), packageId, target);
			PublishItemTOImpl item = new PublishItemTOImpl(pi, pi.getPath(), pi.getAction(), isLiveTarget);
			items.add(item);
			copyItems.put(pi, item);
			String previousPath = pi.getPreviousPath(target, isLiveTarget);
			if (previousPath != null) {
				if (previousPathsInUse.contains(previousPath)) {
					logger.debug("Not deleting previous path '{}' of item '{}' for target '{}': another item is published there",
						previousPath, pi.getPath(), target);
				} else {
					claimantsByPreviousPath.computeIfAbsent(previousPath, k -> new ArrayList<>()).add(pi);
				}
			}
		}
		claimantsByPreviousPath.forEach((previousPath, claimants) -> {
			PublishItemTOImpl previous = new PublishItemTOImpl(claimants.get(0), previousPath, DELETE, isLiveTarget);
			List<PublishItemTO> dependencies = new ArrayList<>();
			claimants.stream()
				.filter(pi -> pi.getAction() != DELETE)
				.map(copyItems::get)
				.forEach(dependencies::add);
			previous.setCopyDependencies(dependencies);
			items.add(previous);
		});
		return items;
	}

	/**
	 * Find the previous paths of moved items that must not be deleted from the target, because another item is
	 * published there. This happens when another item was published at the previous path after the move, for example
	 * when a stale previous path was migrated from 4.x, or when an earlier package failed after deleting the previous path.
	 * A previous path is in use if another item is already published at it on the target. If a new item is published at
	 * that path in the same package, the target applies the deletion and the addition: the new item replaces the old
	 * content if it succeeds, and the previous path is deleted if it fails.
	 */
	private Set<String> getPreviousPathsInUse(final PublishPackageTO packageTO, final String target, final boolean isLiveTarget,
						  final Collection<PublishItem> publishItems) {
		List<PublishItem> movedItems = publishItems.stream()
			.filter(pi -> pi.getPreviousPath(target, isLiveTarget) != null)
			.toList();
		if (movedItems.isEmpty()) {
			return Set.of();
		}
		Set<String> previousPaths = movedItems.stream()
			.map(pi -> pi.getPreviousPath(target, isLiveTarget))
			.collect(Collectors.toSet());
		Set<String> previousPathsInUse = new HashSet<>();
		// Items published at the previous paths on the target, other than the moved items themselves
		Set<Long> movedItemIds = movedItems.stream().map(PublishItem::getItemId).collect(Collectors.toSet());
		itemTargetDAO.getItemsPublishedAtPaths(packageTO.getSite().getId(), target, previousPaths).stream()
			.filter(published -> !movedItemIds.contains(published.getItemId()))
			.map(ItemTargetWithPath::getPath)
			.forEach(previousPathsInUse::add);
		return previousPathsInUse;
	}

	/**
	 * Process a list of items to publish for a specific target
	 * Notice that for packages with target 'live', this method should
	 * be called twice, once for the staging target and once for the live target
	 */
	private void doPublishTarget(final PublishPackageTO packageTO,
				     final String target,
				     final Collection<PublishItem> publishItems,
				     final RepoPublishFunction repoPublishFunction) throws ServiceLayerException, IOException {
		PublishPackage publishPackage = packageTO.getPackage();
		String siteId = packageTO.getSite().getSiteId();
		long packageId = packageTO.getId();
		TaskProgress<PublishTaskId, Long> taskProgress = taskManager.getTask(new PublishTaskId(siteId, packageId));

		String liveTarget = servicesConfig.getLiveEnvironment(siteId);
		boolean isLiveTarget = CS.equals(liveTarget, target);
		if (!isLiveTarget && !contentRepository.isTargetPublished(siteId, target)) {
			Stage initStaging = taskProgress.startStage("Init staging");
			itemTargetDAO.initStaging(packageTO.getSite().getId(), target, liveTarget);
			initStaging.complete();
		}

		Set<String> previousPathsInUse = getPreviousPathsInUse(packageTO, target, isLiveTarget, publishItems);

		Stage prepareStage = taskProgress.startStage("Prepare items for '%s'".formatted(target), publishItems.size());
		List<PublishItemTOImpl> publishItemTOs = expandPublishItems(publishItems, target, isLiveTarget, previousPathsInUse, packageId);
		publishItems.forEach(pi -> prepareStage.advanceOne());
		prepareStage.complete();

		GitPublishChangeSet<PublishItemTOImpl> publishChangeSet = repoPublishFunction.run(publishPackage, target, publishItemTOs);

		Stage updateStatesStage = taskProgress.startStage("Update item states for '%s' target".formatted(target));
		updateStatesOnTargetComplete(packageTO, target, publishChangeSet);
		updateStatesStage.complete();

		if (publishChangeSet.completed()) {
			Stage refStage = taskProgress.startStage("Update ref for '%s' branch".formatted(target));
			contentRepository.updateRef(siteId, packageId, publishChangeSet.commitId(), target);
			refStage.complete();
		}
		if (publishChangeSet.hasFailedItems()) {
			publishEventAfterCommit(new PublishErrorEvent(siteId, packageId));
		}
	}

	/**
	 * Update the states of the package and the items affected after a target has been published
	 */
	private void updateStatesOnTargetComplete(PublishPackageTO packageTO, String target,
						  GitPublishChangeSet<PublishItemTOImpl> publishChangeSet) {
		String siteId = packageTO.getSite().getSiteId();
		long packageId = packageTO.getId();
		Set<PublishItem> failedItems = publishChangeSet.failedItems().stream()
			.peek(pi -> logger.error("Failed to publish item '{}' for package '{}' to target '{}', site '{}'", pi.getPath(), packageId, target, siteId))
			.map(PublishItemTOImpl::getPublishItem)
			.collect(Collectors.toSet());

		List<PublishItem> successfulItems = publishChangeSet.successfulItems().stream()
			.peek(pi -> logger.debug("Successfully published item '{}' for package '{}' to target '{}', site '{}'", pi.getPath(), packageId, target, siteId))
			.map(PublishItemTOImpl::getPublishItem)
			.filter(negate(failedItems::contains))
			.toList();

		if (failedItems.isEmpty()) {
			publishDao.updatePublishItemsState(packageId, packageTO.getItemSuccessState(), 0);
			if (packageTO.getPackageType() == PublishPackage.PackageType.PUBLISH_ALL) {
				cancelOutstandingTargetPackages(packageTO.getSite().getId(), target);
			}
		} else {
			publishDao.updatePublishItemListState(ListUtils.union(successfulItems, new ArrayList<>(failedItems)));
		}

		long packageStateOnBits;
		if (publishChangeSet.completed()) {
			itemTargetDAO.updateForCompletePackage(packageId, publishChangeSet.commitId(), target, packageTO.getItemSuccessState());
			packageTO.setPublishedCommitId(publishChangeSet.commitId());
			publishDao.updatePackage(packageTO.getPackage());
			if (publishChangeSet.hasFailedItems()) {
				packageStateOnBits = packageTO.getCompletedWithErrorsOnBits();
			} else {
				packageStateOnBits = packageTO.getSuccessOnBits();
			}
		} else {
			packageStateOnBits = packageTO.getFailedOnBits();
		}
		packageTO.getPackage().updatePackageState(packageStateOnBits, 0);
		publishDao.updatePackage(packageTO.getPackage());
	}

	/**
	 * Convenience method to call doPublishTarget using ContentRepository publishAll function
	 *
	 * @param publishPackage the package to publish
	 * @param target         the target to publish to
	 * @param publishItems   the list of items to publish
	 */
	private void doPublishAllTarget(final PublishPackageTO publishPackage,
					final String target,
					final Collection<PublishItem> publishItems) throws ServiceLayerException, IOException {
		doPublishTarget(publishPackage, target, publishItems, contentRepository::publish);
	}

	/**
	 * Wrap a target publisher so it runs in a savepoint of the current (package) transaction. If it throws, only the
	 * changes it made are rolled back, and the exception is rethrown.
	 */
	private TargetPublisherFunction runInSavepoint(TargetPublisherFunction publisher) {
		return (publishPackage,
			publishingTarget,
			publishItems) ->
			DBUtils.runInNestedTransaction(transactionManager,
				format(PUBLISH_TRANSACTION_NAME_FORMAT, publishPackage.getSite().getSiteId(), publishPackage.getId(), publishingTarget),
				() -> publisher.run(publishPackage, publishingTarget, publishItems));
	}

	/**
	 * Convenience functional interface for a method that publishes a package to a target
	 */
	@FunctionalInterface
	protected interface TargetPublisherFunction {
		void run(final PublishPackageTO publishPackage,
			 final String target,
			 final Collection<PublishItem> publishItems)
			throws Exception;
	}

	/**
	 * Convenience functional interface for a {@link ContentRepository} publish method
	 */
	@FunctionalInterface
	private interface RepoPublishFunction {
		GitPublishChangeSet<PublishItemTOImpl> run(PublishPackage publishPackage,
							   String publishingTarget,
							   Collection<PublishItemTOImpl> publishItems) throws ServiceLayerException, IOException;
	}

	/**
	 * Process an initial publish package. The caller has already read {@code stagingEnabled} while holding the
	 * enable-staging and published-repo locks.
	 */
	private void doInitialPublish(final PublishPackage publishPackage, final boolean stagingEnabled) throws SiteNotFoundException {
		String siteId = publishPackage.getSite().getSiteId();
		long packageId = publishPackage.getId();
		String liveTarget = servicesConfig.getLiveEnvironment(siteId);
		String stagingTarget = servicesConfig.getStagingEnvironment(siteId);
		Map<String, PublishItem> failedItems = new HashMap<>();
		if (stagingEnabled) {
			runTargetPublisher(publishPackage, emptyList(), (packageTO, target, __) -> doInitialPublishTarget(packageTO, target, failedItems, false),
				false, stagingTarget);
		}
		runTargetPublisher(publishPackage, emptyList(), (packageTO, target, __) -> doInitialPublishTarget(packageTO, target, failedItems, true),
			true, liveTarget);
		boolean stagingFailed = stagingEnabled && isTargetFailed(publishPackage, false);
		boolean liveFailed = isTargetFailed(publishPackage, true);

		if (!failedItems.isEmpty()) {
			// Insert failed items to publish_item table. This must use the package transaction: a separate connection
			// would block on the publish_package row, which this transaction has already updated
			insertInitialPublishItems(packageId, failedItems.values());
		} else if (!stagingFailed && !liveFailed) {
			cancelAllOutstandingPackages(publishPackage.getSite().getId());
		}
		// The items' states are updated after we have inserted the failed items into the publish_item table.
		// A failed target has no initial publish commit, so its states are left as they are
		if (stagingEnabled && !stagingFailed) {
			updateStatesOnInitialPublish(publishPackage, stagingTarget, false);
		}
		if (!liveFailed) {
			updateStatesOnInitialPublish(publishPackage, liveTarget, true);
		}
	}

	/**
	 * Whether the package is marked failed for the live or the staging target.
	 */
	private boolean isTargetFailed(final PublishPackage publishPackage, final boolean isLiveTarget) {
		return (publishPackage.getPackageState() & getPublishPackageTO(publishPackage, isLiveTarget).getFailedOnBits()) != 0;
	}

	/**
	 * Insert the failed items of an initial publish in a batch. The batch session joins the package transaction, so
	 * the rows are committed or rolled back with the package. The statements are flushed before returning, so the
	 * rows can be read by the next statements, and an insert error surfaces here and fails the package.
	 */
	private void insertInitialPublishItems(final long packageId, final Collection<PublishItem> publishItems) {
		batchSqlSessionTemplate.getMapper(PublishDAO.class).insertInitialPublishItems(packageId, publishItems);
		List<BatchResult> results = batchSqlSessionTemplate.flushStatements();
		boolean failed = results.stream()
			.flatMapToInt(result -> Arrays.stream(result.getUpdateCounts()))
			.anyMatch(count -> count == Statement.EXECUTE_FAILED);
		if (failed) {
			throw new DataIntegrityViolationException(
				format("Failed to insert the failed initial publish items of package '%d'", packageId));
		}
	}

	private PublishItem getInitialPublishItem(final long packageId, final String path) {
		PublishItem pi = new PublishItem();
		pi.setPackageId(packageId);
		pi.setAction(PublishItem.Action.ADD);
		pi.setPath(path);
		pi.setUserRequested(true);
		return pi;
	}

	private void doInitialPublishTarget(final PublishPackageTO packageTO, final String target,
					    final Map<String, PublishItem> failedItems,
					    final boolean isLiveTarget)
		throws ServiceLayerException {
		PublishPackage publishPackage = packageTO.getPackage();
		GitPublishChangeSet<? extends PublishItemTO> initialPublishResult = contentRepository.initialPublish(publishPackage, target);

		long packageOnBits = packageTO.getSuccessOnBits();
		if (initialPublishResult.hasFailedItems()) {
			initialPublishResult.failedItems().forEach(publishItemTO -> {
				String path = publishItemTO.getPath();
				PublishItem publishItem = failedItems.computeIfAbsent(path, p -> getInitialPublishItem(packageTO.getId(), p));
				PublishItemTOImpl itemTO = new PublishItemTOImpl(publishItem, path, PublishItem.Action.ADD, isLiveTarget);
				itemTO.setFailed(publishItemTO.getError());
			});
			packageOnBits = packageTO.getCompletedWithErrorsOnBits();
		}
		packageTO.setPublishedCommitId(initialPublishResult.commitId());
		publishPackage.updatePackageState(packageOnBits, 0);
		publishDao.updatePackage(publishPackage);

		if (initialPublishResult.hasFailedItems()) {
			publishEventAfterCommit(new PublishErrorEvent(publishPackage.getSite().getSiteId(), publishPackage.getId()));
		}
	}

	/**
	 * Update the package state and published commit id after an initial publish has been completed
	 * Also insert the item_target records for the initial publish and update the item table state bits
	 */
	private void updateStatesOnInitialPublish(final PublishPackage publishPackage, final String target,
						  final boolean isLiveTarget) {
		PublishPackageTO packageTO = getPublishPackageTO(publishPackage, isLiveTarget);
		long failedItemState = isLiveTarget ? PublishItem.PublishState.LIVE_FAILED.value : PublishItem.PublishState.STAGING_FAILED.value;

		itemTargetDAO.insertForInitialPublish(packageTO.getSite().getId(), publishPackage.getId(),
			failedItemState, target, packageTO.getPublishedCommitId(), publishPackage.getPublishedOn());

		publishDao.updateItemStatesForInitialPublish(packageTO.getSite().getId(),
			packageTO.getId(),
			failedItemState,
			packageTO.getItemSuccessOnMask(),
			packageTO.getItemSuccessOffMask(),
			packageTO.getItemFailureOffMask());
	}

	private void cancelAllOutstandingPackages(final long siteId) {
		try {
			publishDao.cancelAllOutstandingPackages(siteId);
		} catch (Exception e) {
			logger.error("Failed to cancel outstanding packages for site '{}'", siteId, e);
		}
	}

	private void cancelOutstandingTargetPackages(final long siteId, final String target) {
		try {
			publishDao.cancelOutstandingPackages(siteId, target);
		} catch (Exception e) {
			logger.error("Failed to cancel outstanding packages for site '{}', target '{}'", siteId, target, e);
		}
	}

	/**
	 * Audit a publish operation
	 *
	 * @param p         the publish package
	 * @param operation the operation
	 */
	protected void auditPublishOperation(final PublishPackage p, final String operation) {
		AuditLog auditLog = createAuditLogEntry();
		auditLog.setOperation(operation);
		String actorId = p.getSubmitter() != null ? p.getSubmitter().getUsername() : String.valueOf(p.getSubmitterId());
		auditLog.setActorId(actorId);
		auditLog.setSiteId(p.getSiteId());
		auditLog.setPrimaryTargetId(String.valueOf(p.getId()));
		auditLog.setPrimaryTargetType(TARGET_TYPE_PUBLISH_PACKAGE);
		auditLog.setPrimaryTargetValue(String.valueOf(p.getId()));
		auditService.insertAuditLog(auditLog);
	}

	@Override
	public void setApplicationEventPublisher(@NonNull final ApplicationEventPublisher applicationEventPublisher) {
		this.eventPublisher = applicationEventPublisher;
	}
}
