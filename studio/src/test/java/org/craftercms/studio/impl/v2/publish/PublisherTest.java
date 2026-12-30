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

import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v1.service.GeneralLockService;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.SiteDAO;
import org.craftercms.studio.api.v2.dal.publish.ItemTargetDAO;
import org.craftercms.studio.api.v2.dal.publish.ItemTargetWithPath;
import org.craftercms.studio.api.v2.dal.publish.PublishDAO;
import org.craftercms.studio.api.v2.dal.publish.PublishItem;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage;
import org.craftercms.studio.api.v2.deployment.Deployer;
import org.craftercms.studio.api.v2.event.publish.PublishErrorEvent;
import org.craftercms.studio.api.v2.event.publish.RequestPublishEvent;
import org.craftercms.studio.api.v2.event.site.SiteDeletingEvent;
import org.craftercms.studio.api.v2.repository.blob.StudioBlobAwareContentRepository;
import org.craftercms.studio.api.v2.service.audit.ActivityStreamService;
import org.craftercms.studio.api.v2.task.TaskManager;
import org.craftercms.studio.api.v2.task.TaskProgress;
import org.craftercms.studio.api.v2.utils.StudioUtils;
import org.apache.ibatis.executor.BatchResult;
import org.craftercms.studio.api.v2.repository.PublishItemTO;
import org.craftercms.studio.api.v2.repository.publish.GitPublishChangeSet;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.MockitoJUnitRunner;
import org.craftercms.studio.model.rest.ApiResponse;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.web.client.RestClientException;

import java.io.IOException;
import java.sql.Statement;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;

import static java.util.Collections.emptyList;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.OPERATION_PUBLISH_START;
import static org.craftercms.studio.api.v2.dal.Site.State.READY;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.COMPLETED;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.LIVE_FAILED;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.LIVE_SUCCESS;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.PROCESSING;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.STAGING_FAILED;
import static org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageState.STAGING_SUCCESS;
import static org.craftercms.studio.api.v2.utils.StudioUtils.getEnableStagingLockKey;
import static org.craftercms.studio.api.v2.utils.StudioUtils.getPublishedRepoLockKey;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.*;

@RunWith(MockitoJUnitRunner.class)
public class PublisherTest {
	static final String DISABLED_PUBLISH_SITE_ID = "disabledSite1";
	static final String SITE_ID = "site2";
	static final String LIVE = "live";
	static final String STAGING = "staging";
	static final long PACKAGE_ID = 123;
	static final long SITE_NUMERIC_ID = 456;

	@Mock
	SiteDAO siteDAO;

	@Mock
	PublishDAO publishDAO;

	@Mock
	Site disabledSite;

	@Mock
	Site site2;

	@Mock
	PublishPackage publishPackage;

	@Mock
	GeneralLockService generalLockService;

	@Mock
	ServicesConfig servicesConfig;

	@Mock
	ItemTargetDAO itemTargetDAO;

	@Mock
	StudioBlobAwareContentRepository contentRepository;

	@Mock
	Deployer deployer;

	@Mock
	TaskManager taskManager;

	@Mock
	ActivityStreamService activityService;

	@Mock
	ApplicationEventPublisher eventPublisher;

	@Mock
	PlatformTransactionManager transactionManager;

	@Mock
	TransactionStatus transactionStatus;

	@Mock
	SqlSessionTemplate batchSqlSessionTemplate;

	@Spy
	@InjectMocks
	Publisher publisher;

	@Before
	public void setUp() {
		when(disabledSite.getPublishingEnabled()).thenReturn(false);

		when(site2.getPublishingEnabled()).thenReturn(true);
		when(site2.getSiteId()).thenReturn(SITE_ID);
		when(site2.getId()).thenReturn(SITE_NUMERIC_ID);
		when(site2.isStagingBlobsCopied()).thenReturn(true);

		when(siteDAO.getSite(SITE_ID)).thenReturn(site2);
		when(site2.getState()).thenReturn(READY);

		when(siteDAO.getSite(DISABLED_PUBLISH_SITE_ID)).thenReturn(disabledSite);

		when(publishPackage.getSite()).thenReturn(site2);

		when(taskManager.registerTask(any())).then(invocation -> {
			TaskProgress<?, ?> taskProgress = mock(TaskProgress.class);
			when(taskProgress.startStage(any())).thenReturn(mock(TaskProgress.Stage.class));
			return taskProgress;
		});

		publisher.setApplicationEventPublisher(eventPublisher);
		lenient().when(transactionManager.getTransaction(any())).thenReturn(transactionStatus);

		when(publishPackage.getPackageType()).thenReturn(PublishPackage.PackageType.ITEM_LIST);
	}

	@Test
	public void publishDisabledTest() throws ServiceLayerException {
		publisher.handleRequestPublishEvent(new RequestPublishEvent(DISABLED_PUBLISH_SITE_ID, PACKAGE_ID));
		verify(publisher, never()).lockAndPublish(anyLong(), anyLong());
	}

	@Test
	public void lockUnavailableTest() throws ServiceLayerException {
		when(generalLockService.tryLock(StudioUtils.getPublishingLockKey(SITE_ID))).thenReturn(false);
		publisher.handleRequestPublishEvent(new RequestPublishEvent(SITE_ID, PACKAGE_ID));

		verify(generalLockService).tryLock(StudioUtils.getPublishingLockKey(SITE_ID));
		verify(publisher, never()).lockAndPublish(anyLong(), anyLong());
	}

	@Test
	public void notReadySiteTest() throws ServiceLayerException {
		when(site2.getState()).thenReturn(Site.State.INITIALIZING);
		publisher.handleRequestPublishEvent(new RequestPublishEvent(SITE_ID, PACKAGE_ID));

		verify(site2).getState();
		verify(publisher, never()).lockAndPublish(anyLong(), anyLong());
	}

	@Test
	public void lockedPackageTest() throws ServiceLayerException {
		when(generalLockService.tryLock(StudioUtils.getPublishingLockKey(SITE_ID))).thenReturn(true);
		when(site2.getState()).thenReturn(READY);
		when(generalLockService.tryLock(StudioUtils.getPublishPackageLockKey(PACKAGE_ID))).thenReturn(false);

		publisher.handleRequestPublishEvent(new RequestPublishEvent(SITE_ID, PACKAGE_ID));

		verify(publisher).lockAndPublish(anyLong(), anyLong());
		verify(publisher, never()).doPublish(any());
		verify(generalLockService).tryLock(StudioUtils.getPublishPackageLockKey(PACKAGE_ID));
	}

	@Test
	public void doPublishCallTest() throws ServiceLayerException {
		when(generalLockService.tryLock(StudioUtils.getPublishingLockKey(SITE_ID))).thenReturn(true);
		when(site2.getState()).thenReturn(READY);
		when(generalLockService.tryLock(StudioUtils.getPublishPackageLockKey(PACKAGE_ID))).thenReturn(true);
		doNothing().when(publisher).doPublish(any());

		publisher.handleRequestPublishEvent(new RequestPublishEvent(SITE_ID, PACKAGE_ID));

		verify(publisher).doPublish(any());
		verify(generalLockService).tryLock(StudioUtils.getPublishPackageLockKey(PACKAGE_ID));
	}

	@Test
	public void auditPublishTest() throws ServiceLayerException {
		when(publishPackage.getId()).thenReturn(PACKAGE_ID);
		when(publishDAO.getById(SITE_NUMERIC_ID, PACKAGE_ID)).thenReturn(publishPackage);

		when(generalLockService.tryLock(StudioUtils.getPublishingLockKey(SITE_ID))).thenReturn(true);
		when(site2.getState()).thenReturn(READY);
		when(generalLockService.tryLock(StudioUtils.getPublishPackageLockKey(PACKAGE_ID))).thenReturn(true);

		doNothing().when(publisher).auditPublishOperation(any(), any());
		doNothing().when(publisher).doPublishItemList(any(), any(), any(), anyBoolean());

		publisher.handleRequestPublishEvent(new RequestPublishEvent(SITE_ID, PACKAGE_ID));

		verify(publisher).auditPublishOperation(any(), eq(OPERATION_PUBLISH_START));
	}

	@Test
	public void livePublishRechecksStagingAfterPublishedRepoLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doAnswer(invocation -> {
			when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
			return null;
		}).when(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, publisher);
		inOrder.verify(generalLockService).lock(getEnableStagingLockKey(SITE_ID));
		inOrder.verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(false), eq(STAGING));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
		inOrder.verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(generalLockService).unlock(getEnableStagingLockKey(SITE_ID));
		// Read once, then once more under the published-repo lock because it was off
		verify(servicesConfig, times(2)).isStagingEnvironmentEnabled(SITE_ID);
	}

	@Test
	public void livePublishThatFailsAfterStagingWasEnabledFailsBothTargetsWithoutReadingTheFlagAgain() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doAnswer(invocation -> {
			when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
			return null;
		}).when(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		long[] packageState = trackPackageState();
		List<Long> savedStates = new java.util.ArrayList<>();
		doAnswer(invocation -> {
			savedStates.add(packageState[0]);
			return null;
		}).when(publishDAO).updatePackage(publishPackage);
		doThrow(new SiteNotFoundException(SITE_ID)).when(publisher)
			.runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		assertThrows(SiteNotFoundException.class, () -> publisher.doPublish(publishPackage));

		assertEquals(COMPLETED.value | STAGING_FAILED.value | LIVE_FAILED.value, (long) savedStates.get(savedStates.size() - 1));
		verify(servicesConfig, times(2)).isStagingEnvironmentEnabled(SITE_ID);
	}

	@Test
	public void livePublishThatFailsBeforeTheRecheckAfterStagingWasEnabledFailsBothTargets() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		// Staging is enabled while the package waits for the enable-staging lock
		doAnswer(invocation -> {
			when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
			return null;
		}).when(generalLockService).lock(getEnableStagingLockKey(SITE_ID));
		// The package fails while loading its items, before the flag is read again under the published-repo lock
		when(publishDAO.getPublishItems(SITE_ID, PACKAGE_ID)).thenThrow(new RuntimeException("items failed"));
		long[] packageState = trackPackageState();
		List<Long> savedStates = new java.util.ArrayList<>();
		doAnswer(invocation -> {
			savedStates.add(packageState[0]);
			return null;
		}).when(publishDAO).updatePackage(publishPackage);

		assertThrows(RuntimeException.class, () -> publisher.doPublish(publishPackage));

		verify(generalLockService, never()).lock(getPublishedRepoLockKey(SITE_ID));
		assertEquals(COMPLETED.value | STAGING_FAILED.value | LIVE_FAILED.value, (long) savedStates.get(savedStates.size() - 1));
	}

	/**
	 * A live package renames {@code /old} to {@code /new} while staging is off, and waits while staging is enabled.
	 * Enabling staging copies live into staging and records {@code /old} as the staging previous path of the item.
	 * The package loads its items after enable finishes, so it also deletes {@code /old} from staging.
	 */
	@Test
	public void liveRenameThatWaitsForEnableStagingRemovesTheOldPathFromStaging() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		AtomicBoolean stagingEnabled = new AtomicBoolean(false);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenAnswer(invocation -> stagingEnabled.get());
		when(contentRepository.isTargetPublished(SITE_ID, STAGING)).thenAnswer(invocation -> stagingEnabled.get());
		Map<String, ReentrantLock> locks = new ConcurrentHashMap<>();
		doAnswer(invocation -> {
			locks.computeIfAbsent(invocation.getArgument(0), key -> new ReentrantLock()).lock();
			return null;
		}).when(generalLockService).lock(anyString());
		doAnswer(invocation -> {
			locks.get(invocation.<String>getArgument(0)).unlock();
			return null;
		}).when(generalLockService).unlock(anyString());
		TaskProgress<?, ?> targetProgress = mock(TaskProgress.class);
		when(targetProgress.startStage(anyString())).thenReturn(mock(TaskProgress.Stage.class));
		when(targetProgress.startStage(anyString(), anyInt())).thenReturn(mock(TaskProgress.Stage.class));
		doReturn(targetProgress).when(taskManager).getTask(any());

		// The repositories and the staging previous path recorded in the database
		Map<String, Set<String>> branches = new ConcurrentHashMap<>();
		branches.put(LIVE, ConcurrentHashMap.newKeySet());
		branches.get(LIVE).add("/old");
		AtomicReference<String> stagingPreviousPath = new AtomicReference<>();
		when(publishDAO.getPublishItems(SITE_ID, PACKAGE_ID)).thenAnswer(invocation -> {
			PublishItem item = publishItem(PublishItem.Action.UPDATE, "/new");
			item.setLivePreviousPath("/old");
			item.setStagingPreviousPath(stagingPreviousPath.get());
			return List.of(item);
		});
		when(contentRepository.publish(any(), anyString(), any())).thenAnswer(invocation -> {
			String target = invocation.getArgument(1);
			List<PublishItemTOImpl> items = invocation.getArgument(2);
			Set<String> branch = branches.get(target);
			for (PublishItemTOImpl item : items) {
				if (item.getAction() == PublishItem.Action.DELETE) {
					branch.remove(item.getPath());
				} else {
					branch.add(item.getPath());
				}
			}
			return new GitPublishChangeSet<>(target + "-commit", items, emptyList());
		});

		// Enable staging holds its lock while the package starts, then creates staging from live
		String enableLockKey = getEnableStagingLockKey(SITE_ID);
		CountDownLatch enableLockHeld = new CountDownLatch(1);
		ExecutorService executor = Executors.newFixedThreadPool(2);
		try {
			Future<?> enable = executor.submit(() -> {
				generalLockService.lock(enableLockKey);
				try {
					enableLockHeld.countDown();
					awaitQueuedThread(locks.get(enableLockKey));
					Set<String> staging = ConcurrentHashMap.newKeySet();
					staging.addAll(branches.get(LIVE));
					branches.put(STAGING, staging);
					stagingPreviousPath.set("/old");
					stagingEnabled.set(true);
				} finally {
					generalLockService.unlock(enableLockKey);
				}
				return null;
			});
			assertTrue(enableLockHeld.await(10, TimeUnit.SECONDS));
			Future<?> publish = executor.submit(() -> {
				publisher.doPublish(publishPackage);
				return null;
			});

			enable.get(10, TimeUnit.SECONDS);
			publish.get(10, TimeUnit.SECONDS);
		} finally {
			executor.shutdownNow();
		}

		assertEquals(Set.of("/new"), branches.get(LIVE));
		assertEquals(Set.of("/new"), branches.get(STAGING));
		// Both targets completed: a target that fails after its Git publish would not update its ref
		verify(contentRepository).updateRef(SITE_ID, PACKAGE_ID, LIVE + "-commit", LIVE);
		verify(contentRepository).updateRef(SITE_ID, PACKAGE_ID, STAGING + "-commit", STAGING);
	}

	/**
	 * Wait until a thread is waiting for the lock. The package waits for the enable-staging lock.
	 */
	private static void awaitQueuedThread(ReentrantLock lock) throws InterruptedException {
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
		while (!lock.hasQueuedThreads()) {
			if (System.nanoTime() > deadline) {
				throw new AssertionError("No thread waited for the enable-staging lock");
			}
			Thread.sleep(5);
		}
	}

	@Test
	public void movedItemDeletionDependsOnCopyOfNewPath() throws Exception {
		PublishItem moved = new PublishItem();
		moved.setPath("/new.png.blob");
		moved.setAction(PublishItem.Action.UPDATE);
		moved.setLivePreviousPath("/old.png.blob");
		List<?> items = expandPublishItems(List.of(moved));

		assertEquals(2, items.size());
		assertTrue(((PublishItemTO) items.get(0)).getCopyDependencies().isEmpty());
		assertEquals(PublishItem.Action.DELETE, ((PublishItemTO) items.get(1)).getAction());
		assertEquals(List.of(items.get(0)), List.copyOf(((PublishItemTO) items.get(1)).getCopyDependencies()));

		moved.setAction(PublishItem.Action.DELETE);
		items = expandPublishItems(List.of(moved));
		assertTrue(((PublishItemTO) items.get(1)).getCopyDependencies().isEmpty());
	}

	@Test
	public void itemsMovedFromTheSamePreviousPathShareOneDeletionDependingOnAllCopies() throws Exception {
		// A has a stale previous path /hero.jpg, and B, the asset at /hero.jpg, is renamed to /spring.jpg
		PublishItem stale = publishItem(PublishItem.Action.UPDATE, "/static-assets/images/archive.jpg");
		stale.setItemId(1L);
		stale.setLivePreviousPath(OLD_PATH);
		PublishItem occupant = publishItem(PublishItem.Action.UPDATE, "/static-assets/images/spring.jpg");
		occupant.setItemId(2L);
		occupant.setLivePreviousPath(OLD_PATH);

		List<?> items = expandPublishItems(List.of(stale, occupant));

		assertEquals(3, items.size());
		PublishItemTO deletion = (PublishItemTO) items.get(2);
		assertEquals(OLD_PATH, deletion.getPath());
		assertEquals(PublishItem.Action.DELETE, deletion.getAction());
		assertEquals(List.of(items.get(0), items.get(1)), List.copyOf(deletion.getCopyDependencies()));
	}

	private List<?> expandPublishItems(List<PublishItem> publishItems) throws Exception {
		java.lang.reflect.Method expand = Publisher.class.getDeclaredMethod("expandPublishItems",
			Collection.class, String.class, boolean.class, Set.class, long.class);
		expand.setAccessible(true);
		return (List<?>) expand.invoke(publisher, publishItems, LIVE, true, Set.of(), PACKAGE_ID);
	}

	@Test
	public void livePublishLoadsItemsWhileHoldingTheEnableStagingLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, publishDAO);
		inOrder.verify(generalLockService).lock(getEnableStagingLockKey(SITE_ID));
		inOrder.verify(publishDAO).updatePublishItemsState(PACKAGE_ID, PublishItem.PublishState.PROCESSING.value,
			PublishItem.PublishState.PENDING.value);
		inOrder.verify(publishDAO).getPublishItems(SITE_ID, PACKAGE_ID);
		inOrder.verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(generalLockService).unlock(getEnableStagingLockKey(SITE_ID));
		verify(generalLockService, times(1)).lock(getEnableStagingLockKey(SITE_ID));
	}

	@Test
	public void livePublishSkipsStagingWhenStillDisabled() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
		verify(publisher, never()).runTargetPublisher(any(), any(), any(), eq(false), eq(STAGING));
		verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(generalLockService).unlock(getEnableStagingLockKey(SITE_ID));
	}

	@Test
	public void initialPublishRechecksStagingAfterPublishedRepoLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doAnswer(invocation -> {
			when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
			return null;
		}).when(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, publisher);
		inOrder.verify(generalLockService).lock(getEnableStagingLockKey(SITE_ID));
		inOrder.verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(false), eq(STAGING));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
		inOrder.verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(generalLockService).unlock(getEnableStagingLockKey(SITE_ID));
		verify(servicesConfig, times(2)).isStagingEnvironmentEnabled(SITE_ID);
		verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(STAGING), any(), any());
		verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(LIVE), any(), any());
	}

	@Test
	public void initialPublishSkipsStagingWhenStillDisabled() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
		verify(publisher, never()).runTargetPublisher(any(), any(), any(), eq(false), eq(STAGING));
		verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(generalLockService).unlock(getEnableStagingLockKey(SITE_ID));
		verify(itemTargetDAO, never()).insertForInitialPublish(anyLong(), anyLong(), anyLong(), eq(STAGING), any(), any());
		verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(LIVE), any(), any());
	}

	@Test
	public void livePublishWithStagingEnabledDoesNotTakeEnableLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, publisher);
		inOrder.verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(false), eq(STAGING));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
		inOrder.verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(generalLockService, never()).lock(getEnableStagingLockKey(SITE_ID));
		verify(deployer, never()).createStagingTarget(SITE_ID);
		// Staging is never disabled, so the flag is read only once
		verify(servicesConfig, times(1)).isStagingEnvironmentEnabled(SITE_ID);
	}

	@Test
	public void stagingPublishCreatesDeployerTargetAfterBranchExists() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(true);
		when(contentRepository.isTargetPublished(SITE_ID, STAGING)).thenReturn(true);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, deployer);
		inOrder.verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(deployer).createStagingTarget(SITE_ID);
	}

	@Test
	public void stagingPublishSkipsDeployerTargetAfterItIsEnsured() throws Exception {
		prepareStagingDeployerTarget();
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);
		publisher.doPublish(publishPackage);

		verify(deployer, times(1)).createStagingTarget(SITE_ID);
	}

	@Test
	public void siteDeletionClearsEnsuredStagingDeployerTarget() throws Exception {
		prepareStagingDeployerTarget();
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);
		publisher.onSiteDeleting(new SiteDeletingEvent(SITE_ID, "site-uuid"));
		publisher.doPublish(publishPackage);

		verify(deployer, times(2)).createStagingTarget(SITE_ID);
	}

	@Test
	public void stagingPublishRetriesDeployerTargetUntilItSucceeds() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(true);
		when(contentRepository.isTargetPublished(SITE_ID, STAGING)).thenReturn(true);
		doThrow(new RestClientException("deployer down")).doReturn(true).when(deployer).createStagingTarget(SITE_ID);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);
		publisher.doPublish(publishPackage);

		verify(deployer, times(2)).createStagingTarget(SITE_ID);
		verify(publishDAO, atLeastOnce()).updatePackage(publishPackage);
	}

	@Test
	public void stagingPublishSkipsDeployerTargetUntilBranchExists() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(false);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		verify(deployer, never()).createStagingTarget(any());
		verify(contentRepository, never()).isTargetPublished(any(), any());
	}

	@Test
	public void stagingPublishCopiesLiveBlobsBeforeTheStagingDelta() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		when(site2.isStagingBlobsCopied()).thenReturn(false);
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(true);
		when(contentRepository.isTargetPublished(SITE_ID, STAGING)).thenReturn(true);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, contentRepository, siteDAO, publisher);
		inOrder.verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(contentRepository).copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		inOrder.verify(siteDAO).setStagingBlobsCopied(SITE_ID, true);
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(false), eq(STAGING));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
	}

	@Test
	public void blobCopyFailurePublishesNothingAndFailsBothTargets() throws Exception {
		prepareFailedBaselineCopy(LIVE);
		doThrow(new ServiceLayerException("blob copy failed")).when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		long[] packageState = trackPackageState();
		long[] itemState = trackItemState();

		publisher.doPublish(publishPackage);

		assertFailedUnpublishedPackage(packageState, itemState, true);
		verify(siteDAO, never()).setStagingBlobsCopied(SITE_ID, true);
	}

	@Test
	public void blobCopySucceedsOnTheNextPackageAndPublishesBothTargets() throws Exception {
		prepareFailedBaselineCopy(LIVE);
		doThrow(new ServiceLayerException("blob copy failed")).doNothing().when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);
		verify(publisher, never()).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		verify(contentRepository, times(2)).copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		InOrder inOrder = inOrder(siteDAO, publisher);
		inOrder.verify(siteDAO).setStagingBlobsCopied(SITE_ID, true);
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(false), eq(STAGING));
		inOrder.verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(true), eq(LIVE));
	}

	@Test
	public void partialBlobCopyFailurePublishesNothingAndLeavesTheFlagFalse() throws Exception {
		prepareFailedBaselineCopy(LIVE);
		doThrow(new ServiceLayerException("partial copy failed")).when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		long[] packageState = trackPackageState();
		long[] itemState = trackItemState();

		publisher.doPublish(publishPackage);

		assertFailedUnpublishedPackage(packageState, itemState, true);
		verify(siteDAO, never()).setStagingBlobsCopied(anyString(), anyBoolean());
	}

	@Test
	public void liveDeletePublishesNothingWhileTheBlobCopyIsFailing() throws Exception {
		prepareFailedBaselineCopy(LIVE);
		when(publishDAO.getPublishItems(SITE_ID, PACKAGE_ID)).thenReturn(List.of(publishItem(PublishItem.Action.DELETE, "/static-assets/blob.png")));
		doThrow(new ServiceLayerException("blob copy failed")).when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);

		publisher.doPublish(publishPackage);

		verify(publisher, never()).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());
		verify(contentRepository, never()).publish(any(), any(), any());
		verify(siteDAO, never()).setStagingBlobsCopied(SITE_ID, true);
	}

	@Test
	public void blobCopyFailureDoesNotPublishAStagingTargetPackage() throws Exception {
		prepareFailedBaselineCopy(STAGING);
		doThrow(new ServiceLayerException("blob copy failed")).when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		long[] packageState = trackPackageState();
		long[] itemState = trackItemState();

		publisher.doPublish(publishPackage);

		assertFailedUnpublishedPackage(packageState, itemState, false);
	}

	@Test
	public void failedTargetDoesNotSaveItsPublishedCommitId() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		trackPackageState();
		String[] liveCommitId = trackLiveCommitId();
		List<String> savedLiveCommitIds = new java.util.ArrayList<>();
		doAnswer(invocation -> {
			savedLiveCommitIds.add(liveCommitId[0]);
			return null;
		}).when(publishDAO).updatePackage(publishPackage);

		publisher.runTargetPublisher(publishPackage, emptyList(),
			(packageTO, target, items) -> {
				packageTO.setPublishedCommitId("live-commit");
				throw new IOException("git failed");
			}, true, LIVE);

		assertEquals(java.util.Collections.singletonList(null), savedLiveCommitIds);
	}

	@Test
	public void failureToRecordATargetFailureIsKeptWhenCompletingItsItemStatesAlsoFails() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		RuntimeException recordFailure = new RuntimeException("record failed");
		RuntimeException finishFailure = new RuntimeException("finish failed");
		doThrow(recordFailure).when(publishDAO).updatePackage(publishPackage);
		doThrow(finishFailure).when(publishDAO)
			.updateItemStatesForCompletePackage(anyLong(), anyLong(), anyLong(), anyLong(), anyLong(), any());

		RuntimeException thrown = assertThrows(RuntimeException.class, () -> publisher.runTargetPublisher(publishPackage,
			emptyList(), (packageTO, target, items) -> {
				throw new IOException("git failed");
			}, true, LIVE));

		assertSame(recordFailure, thrown);
		assertArrayEquals(new Throwable[]{finishFailure}, thrown.getSuppressed());
	}

	@Test
	public void rolledBackPackageIsSavedAsFailedWithoutThePublishedCommitIdOfAFinishedTarget() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		long[] packageState = trackPackageState();
		String[] stagingCommitId = trackStagingCommitId();
		List<String> savedStagingCommitIds = new java.util.ArrayList<>();
		List<Long> savedStates = new java.util.ArrayList<>();
		doAnswer(invocation -> {
			savedStagingCommitIds.add(stagingCommitId[0]);
			savedStates.add(packageState[0]);
			return null;
		}).when(publishDAO).updatePackage(publishPackage);
		doAnswer(invocation -> {
			// The staging target finished and set its commit id, but its changes are rolled back with the package
			new PublishPackageTO(publishPackage, false).setPublishedCommitId("staging-commit");
			packageState[0] |= STAGING_SUCCESS.value;
			return null;
		}).doThrow(new SiteNotFoundException(SITE_ID)).when(publisher)
			.runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		assertThrows(SiteNotFoundException.class, () -> publisher.doPublish(publishPackage));

		verify(transactionStatus).setRollbackOnly();
		// The last save is the failed package, saved in a new transaction
		assertEquals(COMPLETED.value | STAGING_FAILED.value | LIVE_FAILED.value, (long) savedStates.get(savedStates.size() - 1));
		assertNull(savedStagingCommitIds.get(savedStagingCommitIds.size() - 1));
	}

	@Test
	public void initialPublishWithAFailedTargetKeepsOutstandingPackagesAndItsItemStates() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		long[] packageState = trackPackageState();
		doReturn(new GitPublishChangeSet<>("staging-commit", emptyList(), emptyList()))
			.when(contentRepository).initialPublish(publishPackage, STAGING);
		doThrow(new ServiceLayerException("live initial publish failed"))
			.when(contentRepository).initialPublish(publishPackage, LIVE);

		publisher.doPublish(publishPackage);

		assertTrue(STAGING_SUCCESS.matches(packageState[0]));
		assertTrue(LIVE_FAILED.matches(packageState[0]));
		verify(publishDAO, never()).cancelAllOutstandingPackages(anyLong());
		verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(STAGING), any(), any());
		verify(itemTargetDAO, never()).insertForInitialPublish(anyLong(), anyLong(), anyLong(), eq(LIVE), any(), any());
		verify(publishDAO, times(1)).updateItemStatesForInitialPublish(anyLong(), anyLong(), anyLong(), anyLong(), anyLong(), anyLong());
	}

	@Test
	public void initialPublishWithEveryTargetSucceededCancelsOutstandingPackages() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		long[] packageState = trackPackageState();
		doReturn(new GitPublishChangeSet<>("staging-commit", emptyList(), emptyList()))
			.when(contentRepository).initialPublish(publishPackage, STAGING);
		doReturn(new GitPublishChangeSet<>("live-commit", emptyList(), emptyList()))
			.when(contentRepository).initialPublish(publishPackage, LIVE);

		publisher.doPublish(publishPackage);

		assertTrue(STAGING_SUCCESS.matches(packageState[0]));
		assertTrue(LIVE_SUCCESS.matches(packageState[0]));
		verify(publishDAO).cancelAllOutstandingPackages(SITE_NUMERIC_ID);
		verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(STAGING), any(), any());
		verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(LIVE), any(), any());
	}

	@Test
	public void initialPublishFailedItemsAreInsertedInABatchBeforeTheyAreRead() throws Exception {
		PublishDAO batchPublishDao = prepareInitialPublishWithFailedItem();
		when(batchSqlSessionTemplate.flushStatements()).thenReturn(emptyList());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(batchPublishDao, batchSqlSessionTemplate, itemTargetDAO, publishDAO, transactionManager);
		inOrder.verify(batchPublishDao).insertInitialPublishItems(eq(PACKAGE_ID), argThat(items -> items.size() == 1));
		inOrder.verify(batchSqlSessionTemplate).flushStatements();
		inOrder.verify(itemTargetDAO).insertForInitialPublish(eq(SITE_NUMERIC_ID), anyLong(), anyLong(), eq(LIVE), any(), any());
		inOrder.verify(publishDAO).updatePackage(publishPackage);
		inOrder.verify(transactionManager).commit(transactionStatus);
		verify(publishDAO, never()).insertInitialPublishItems(anyLong(), any());
		verify(transactionStatus, never()).setRollbackOnly();
	}

	@Test
	public void initialPublishBatchFlushFailureRollsBackAndCompletesThePackageAsFailed() throws Exception {
		prepareInitialPublishWithFailedItem();
		when(batchSqlSessionTemplate.flushStatements()).thenThrow(new DataIntegrityViolationException("insert failed"));
		long[] packageState = trackPackageState();

		assertThrows(DataIntegrityViolationException.class, () -> publisher.doPublish(publishPackage));

		assertBatchInsertRolledBack(packageState);
	}

	@Test
	public void initialPublishBatchWithAFailedInsertRollsBackAndCompletesThePackageAsFailed() throws Exception {
		prepareInitialPublishWithFailedItem();
		BatchResult result = new BatchResult(null, "INSERT INTO publish_item");
		result.setUpdateCounts(new int[] {1, Statement.EXECUTE_FAILED});
		when(batchSqlSessionTemplate.flushStatements()).thenReturn(List.of(result));
		long[] packageState = trackPackageState();

		assertThrows(DataIntegrityViolationException.class, () -> publisher.doPublish(publishPackage));

		assertBatchInsertRolledBack(packageState);
	}

	private void assertBatchInsertRolledBack(long[] packageState) {
		verify(transactionStatus).setRollbackOnly();
		verify(itemTargetDAO, never()).insertForInitialPublish(anyLong(), anyLong(), anyLong(), anyString(), any(), any());
		assertEquals(COMPLETED.value | LIVE_FAILED.value, packageState[0]);
		// Without a transaction synchronization, the error event of the failed item is published too
		verify(eventPublisher, atLeastOnce()).publishEvent((Object) isA(PublishErrorEvent.class));
	}

	private PublishDAO prepareInitialPublishWithFailedItem() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		PublishItemTO failedItem = mock(PublishItemTO.class);
		when(failedItem.getPath()).thenReturn("/site/website/index.xml");
		GitPublishChangeSet<PublishItemTO> changeSet = new GitPublishChangeSet<>("initial-commit", emptyList(), List.of(failedItem));
		doReturn(changeSet).when(contentRepository).initialPublish(publishPackage, LIVE);
		PublishDAO batchPublishDao = mock(PublishDAO.class);
		when(batchSqlSessionTemplate.getMapper(PublishDAO.class)).thenReturn(batchPublishDao);
		return batchPublishDao;
	}

	private String[] trackLiveCommitId() {
		String[] commitId = {null};
		lenient().when(publishPackage.getPublishedLiveCommitId()).thenAnswer(invocation -> commitId[0]);
		doAnswer(invocation -> {
			commitId[0] = invocation.getArgument(0);
			return null;
		}).when(publishPackage).setPublishedLiveCommitId(any());
		return commitId;
	}

	private String[] trackStagingCommitId() {
		String[] commitId = {null};
		lenient().when(publishPackage.getPublishedStagingCommitId()).thenAnswer(invocation -> commitId[0]);
		doAnswer(invocation -> {
			commitId[0] = invocation.getArgument(0);
			return null;
		}).when(publishPackage).setPublishedStagingCommitId(any());
		return commitId;
	}

	private void prepareFailedBaselineCopy(String target) throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, target);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		when(site2.isStagingBlobsCopied()).thenReturn(false);
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(true);
		when(contentRepository.isTargetPublished(SITE_ID, STAGING)).thenReturn(true);
	}

	private void assertFailedUnpublishedPackage(long[] packageState, long[] itemState, boolean liveTarget) throws Exception {
		long failedBits = liveTarget ? STAGING_FAILED.value | LIVE_FAILED.value : STAGING_FAILED.value;
		assertEquals(COMPLETED.value | failedBits, packageState[0]);
		assertTrue(STAGING_FAILED.matches(packageState[0]));
		assertEquals(liveTarget, LIVE_FAILED.matches(packageState[0]));
		assertFalse(PROCESSING.matches(packageState[0]));
		assertFalse(LIVE_SUCCESS.matches(packageState[0]));
		long itemFailedBits = liveTarget
			? PublishItem.PublishState.STAGING_FAILED.value | PublishItem.PublishState.LIVE_FAILED.value
			: PublishItem.PublishState.STAGING_FAILED.value;
		assertEquals(itemFailedBits, itemState[0]);
		assertEquals(0, itemState[0] & PublishItem.PublishState.PROCESSING.value);
		assertEquals(0, itemState[0] & PublishItem.PublishState.LIVE_SUCCESS.value);
		verify(publishPackage).setPublishedOn(any());
		verify(publishPackage).setStagingError(ApiResponse.INTERNAL_SYSTEM_FAILURE.getCode());
		if (liveTarget) {
			verify(publishPackage).setLiveError(ApiResponse.INTERNAL_SYSTEM_FAILURE.getCode());
		} else {
			verify(publishPackage, never()).setLiveError(anyInt());
		}
		verify(publisher, never()).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());
		verify(contentRepository, never()).publish(any(), any(), any());
	}

	private long[] trackItemState() {
		long[] itemState = {0};
		doAnswer(invocation -> {
			long onBits = invocation.getArgument(1);
			long offBits = invocation.getArgument(2);
			itemState[0] = (itemState[0] | onBits) & ~offBits;
			return null;
		}).when(publishDAO).updatePublishItemsState(eq(PACKAGE_ID), anyLong(), anyLong());
		return itemState;
	}

	private long[] trackPackageState() {
		long[] packageState = {0};
		when(publishPackage.getPackageState()).thenAnswer(invocation -> packageState[0]);
		doAnswer(invocation -> {
			long onBits = invocation.getArgument(0);
			long offBits = invocation.getArgument(1);
			packageState[0] = (packageState[0] | onBits) & ~offBits;
			return null;
		}).when(publishPackage).updatePackageState(anyLong(), anyLong());
		return packageState;
	}

	private static PublishItem publishItem(PublishItem.Action action, String path) {
		PublishItem item = new PublishItem();
		item.setAction(action);
		item.setPath(path);
		item.setPackageId(PACKAGE_ID);
		return item;
	}

	@Test
	public void blobCopyFailureRecordingRollsBackAndCompletesALivePackageAsFailed() throws Exception {
		assertBlobCopyFailureIsCompletedWhenRecordingFails(LIVE, true);
	}

	@Test
	public void blobCopyFailureRecordingRollsBackAndCompletesAStagingPackageAsFailed() throws Exception {
		assertBlobCopyFailureIsCompletedWhenRecordingFails(STAGING, false);
	}

	private void assertBlobCopyFailureIsCompletedWhenRecordingFails(String target, boolean liveTarget) throws Exception {
		prepareFailedBaselineCopy(target);
		doThrow(new ServiceLayerException("blob copy failed")).when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		doNothing().doThrow(new RuntimeException("dao down")).doNothing()
			.when(publishDAO).updatePackage(publishPackage);
		long[] packageState = trackPackageState();
		long[] itemState = trackItemState();

		assertThrows(RuntimeException.class, () -> publisher.doPublish(publishPackage));

		// The package transaction was rolled back, and the package was completed as failed in a new one
		verify(transactionStatus).setRollbackOnly();
		assertFailedUnpublishedPackage(packageState, itemState, liveTarget);
		verify(eventPublisher).publishEvent((Object) isA(PublishErrorEvent.class));
	}

	@Test
	public void packageThatCannotBeSavedAsFailedDoesNotHideTheOriginalFailure() throws Exception {
		prepareFailedBaselineCopy(LIVE);
		doThrow(new ServiceLayerException("blob copy failed")).when(contentRepository)
			.copyBlobs(SITE_ID, LIVE, STAGING, STAGING);
		doNothing().doThrow(new RuntimeException("dao down")).doThrow(new RuntimeException("dao still down"))
			.when(publishDAO).updatePackage(publishPackage);

		RuntimeException thrown = assertThrows(RuntimeException.class, () -> publisher.doPublish(publishPackage));

		assertEquals("dao down", thrown.getMessage());
		assertEquals(1, thrown.getSuppressed().length);
		assertEquals("dao still down", thrown.getSuppressed()[0].getMessage());
	}

	@Test
	public void unexpectedFailureRollsBackAndCompletesTheLivePackageAsFailed() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		doThrow(new SiteNotFoundException(SITE_ID)).when(publisher)
			.runTargetPublisher(any(), any(), any(), eq(false), eq(STAGING));
		long[] packageState = trackPackageState();
		long[] itemState = trackItemState();

		assertThrows(SiteNotFoundException.class, () -> publisher.doPublish(publishPackage));

		verify(transactionStatus).setRollbackOnly();
		assertEquals(COMPLETED.value | STAGING_FAILED.value | LIVE_FAILED.value, packageState[0]);
		assertEquals(PublishItem.PublishState.STAGING_FAILED.value | PublishItem.PublishState.LIVE_FAILED.value, itemState[0]);
		verify(publishPackage).setPublishedOn(any());
		verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(eventPublisher).publishEvent((Object) isA(PublishErrorEvent.class));
	}

	@Test
	public void unexpectedFailureReplacesTheOutcomeOfATargetThatHadFinished() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		long[] packageState = trackPackageState();
		doAnswer(invocation -> {
			// The staging target finished, but its changes are rolled back with the rest of the transaction
			packageState[0] |= STAGING_SUCCESS.value;
			return null;
		}).doThrow(new SiteNotFoundException(SITE_ID)).when(publisher)
			.runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		assertThrows(SiteNotFoundException.class, () -> publisher.doPublish(publishPackage));

		assertEquals(COMPLETED.value | STAGING_FAILED.value | LIVE_FAILED.value, packageState[0]);
		assertFalse(STAGING_SUCCESS.matches(packageState[0]));
	}

	@Test
	public void failedTargetRollsBackToItsSavepointAndIsRecorded() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		long[] packageState = trackPackageState();
		// The target set its outcome before it failed
		packageState[0] = LIVE_SUCCESS.value;

		publisher.runTargetPublisher(publishPackage, emptyList(),
			(packageTO, target, items) -> {
				throw new IOException("git failed");
			}, true, LIVE);

		ArgumentCaptor<TransactionDefinition> definition = ArgumentCaptor.forClass(TransactionDefinition.class);
		verify(transactionManager).getTransaction(definition.capture());
		assertEquals(TransactionDefinition.PROPAGATION_NESTED, definition.getValue().getPropagationBehavior());
		verify(transactionStatus).setRollbackOnly();
		assertEquals(LIVE_FAILED.value, packageState[0]);
		verify(publishPackage).setLiveError(ApiResponse.INTERNAL_SYSTEM_FAILURE.getCode());
		verify(publishDAO).updatePublishItemsState(PACKAGE_ID, PublishItem.PublishState.LIVE_FAILED.value, 0);
		verify(publishDAO).updateItemStatesForCompletePackage(eq(PACKAGE_ID), anyLong(), anyLong(), anyLong(), anyLong(), eq(LIVE));
	}

	@Test
	public void packageTransactionCommitsBeforeThePublishedRepoLockIsReleased() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, transactionManager);
		inOrder.verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		inOrder.verify(transactionManager).commit(transactionStatus);
		inOrder.verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(transactionStatus, never()).setRollbackOnly();
	}

	@Test
	public void packageTransactionCommitsBeforeTheEnableStagingLockIsReleased() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		InOrder inOrder = inOrder(generalLockService, transactionManager);
		inOrder.verify(generalLockService).lock(getEnableStagingLockKey(SITE_ID));
		inOrder.verify(transactionManager).commit(transactionStatus);
		inOrder.verify(generalLockService).unlock(getEnableStagingLockKey(SITE_ID));
	}

	@Test
	public void initialPublishFailureWhenStagingAlreadyEnabledReleasesPublishedRepoLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.INITIAL_PUBLISH, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		doThrow(new SiteNotFoundException(SITE_ID)).when(publisher)
			.runTargetPublisher(any(), any(), any(), eq(false), eq(STAGING));

		assertThrows(SiteNotFoundException.class, () -> publisher.doPublish(publishPackage));

		verify(generalLockService, never()).lock(getEnableStagingLockKey(SITE_ID));
		verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(publisher, never()).runTargetPublisher(any(), any(), any(), eq(true), eq(LIVE));
	}

	@Test
	public void stagingTargetPublishTakesPublishedRepoLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		doNothing().when(publisher).runTargetPublisher(any(), any(), any(), anyBoolean(), anyString());

		publisher.doPublish(publishPackage);

		verify(publisher).runTargetPublisher(eq(publishPackage), eq(emptyList()), any(), eq(false), eq(STAGING));
		verify(publisher, never()).runTargetPublisher(any(), any(), any(), eq(true), eq(LIVE));
		verify(generalLockService).lock(getPublishedRepoLockKey(SITE_ID));
		verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
		verify(generalLockService, never()).lock(getEnableStagingLockKey(SITE_ID));
	}

	@Test
	public void livePublishFailureWhenStagingAlreadyEnabledReleasesPublishedRepoLock() throws ServiceLayerException {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		doThrow(new SiteNotFoundException(SITE_ID)).when(publisher)
			.runTargetPublisher(any(), any(), any(), eq(false), eq(STAGING));

		assertThrows(SiteNotFoundException.class, () -> publisher.doPublish(publishPackage));

		verify(publisher, never()).runTargetPublisher(any(), any(), any(), eq(true), eq(LIVE));
		verify(generalLockService, never()).lock(getEnableStagingLockKey(SITE_ID));
		verify(generalLockService).unlock(getPublishedRepoLockKey(SITE_ID));
	}

	private void prepareStagingDeployerTarget() throws Exception {
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.getStagingEnvironment(SITE_ID)).thenReturn(STAGING);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(true);
		when(contentRepository.publishedRepositoryExists(SITE_ID)).thenReturn(true);
		when(contentRepository.isTargetPublished(SITE_ID, STAGING)).thenReturn(true);
	}

	private void preparePackagePublish(PublishPackage.PackageType packageType, String target) throws SiteNotFoundException {
		when(publishPackage.getId()).thenReturn(PACKAGE_ID);
		when(publishPackage.getPackageType()).thenReturn(packageType);
		when(publishPackage.getTarget()).thenReturn(target);
		when(publishDAO.getPublishItems(SITE_ID, PACKAGE_ID)).thenReturn(emptyList());
		when(servicesConfig.getLiveEnvironment(SITE_ID)).thenReturn(LIVE);
		doNothing().when(publisher).auditPublishOperation(any(), any());
	}

	// --- #9872: previous path of a renamed item ---

	private static final String OLD_PATH = "/static-assets/images/hero.jpg";
	private static final String NEW_PATH = "/static-assets/images/hero-old.jpg";

	private PublishItem renamedItem(long itemId) {
		PublishItem item = publishItem(PublishItem.Action.UPDATE, NEW_PATH);
		item.setItemId(itemId);
		item.setLivePreviousPath(OLD_PATH);
		return item;
	}

	private static ItemTargetWithPath publishedAt(String path, long itemId) {
		ItemTargetWithPath target = new ItemTargetWithPath();
		target.setPath(path);
		target.setItemId(itemId);
		target.setTarget(LIVE);
		return target;
	}

	@SuppressWarnings("unchecked")
	private List<String> publishAndCaptureDeletes(PublishPackage.PackageType packageType, List<PublishItem> items) throws Exception {
		preparePackagePublish(packageType, LIVE);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		when(publishDAO.getPublishItems(SITE_ID, PACKAGE_ID)).thenReturn(items);
		TaskProgress<?, ?> targetProgress = mock(TaskProgress.class);
		when(targetProgress.startStage(anyString())).thenReturn(mock(TaskProgress.Stage.class));
		lenient().when(targetProgress.startStage(anyString(), anyInt())).thenReturn(mock(TaskProgress.Stage.class));
		doReturn(targetProgress).when(taskManager).getTask(any());
		when(contentRepository.publish(any(), anyString(), any())).thenAnswer(invocation ->
			new GitPublishChangeSet<>(LIVE + "-commit", invocation.getArgument(2), emptyList()));

		publisher.doPublish(publishPackage);

		ArgumentCaptor<Collection<PublishItemTO>> captor = ArgumentCaptor.forClass(Collection.class);
		verify(contentRepository).publish(any(), eq(LIVE), captor.capture());
		return captor.getValue().stream()
			.filter(item -> item.getAction() == PublishItem.Action.DELETE)
			.map(PublishItemTO::getPath)
			.toList();
	}

	@Test
	public void publishingRenamedItemKeepsPreviousPathOccupiedByAnotherPublishedItem() throws Exception {
		// Stale previous path, e.g. migrated from 4.x, or left by a failed package: another item is published at /hero.jpg
		when(itemTargetDAO.getItemsPublishedAtPaths(eq(SITE_NUMERIC_ID), eq(LIVE), any()))
			.thenReturn(List.of(publishedAt(OLD_PATH, 2L)));

		List<String> deletes = publishAndCaptureDeletes(PublishPackage.PackageType.ITEM_LIST, List.of(renamedItem(1L)));

		assertEquals(List.of(), deletes);
	}

	@Test
	public void publishAllOfRenamedItemKeepsPreviousPathOccupiedByAnotherPublishedItem() throws Exception {
		when(itemTargetDAO.getItemsPublishedAtPaths(eq(SITE_NUMERIC_ID), eq(LIVE), any()))
			.thenReturn(List.of(publishedAt(OLD_PATH, 2L)));

		List<String> deletes = publishAndCaptureDeletes(PublishPackage.PackageType.PUBLISH_ALL, List.of(renamedItem(1L)));

		assertEquals(List.of(), deletes);
	}

	@Test
	public void publishingRenamedItemDeletesPreviousPathWhenNoOtherItemIsPublishedThere() throws Exception {
		// Only the renamed item itself is published at its previous path
		when(itemTargetDAO.getItemsPublishedAtPaths(eq(SITE_NUMERIC_ID), eq(LIVE), any()))
			.thenReturn(List.of(publishedAt(OLD_PATH, 1L)));

		List<String> deletes = publishAndCaptureDeletes(PublishPackage.PackageType.ITEM_LIST, List.of(renamedItem(1L)));

		assertEquals(List.of(OLD_PATH), deletes);
	}

	@Test
	public void publishingRenamedItemAndNewItemAtPreviousPathInSamePackageEmitsDelete() throws Exception {
		PublishItem newItem = publishItem(PublishItem.Action.ADD, OLD_PATH);
		newItem.setItemId(2L);

		List<String> deletes = publishAndCaptureDeletes(PublishPackage.PackageType.ITEM_LIST, List.of(renamedItem(1L), newItem));

		assertEquals(List.of(OLD_PATH), deletes);
	}

	@Test
	public void failedNewItemAtPreviousPathInSamePackageDeletesPreviousPath() throws Exception {
		Map<String, String> published = assertSamePackageReplacement(false);
		assertEquals(Map.of(NEW_PATH, "original"), published);
	}

	@Test
	public void successfulNewItemAtPreviousPathInSamePackageReplacesPreviousPath() throws Exception {
		Map<String, String> published = assertSamePackageReplacement(true);
		assertEquals(Map.of(NEW_PATH, "original", OLD_PATH, "replacement"), published);
	}

	private Map<String, String> assertSamePackageReplacement(boolean replacementSucceeds) throws Exception {
		PublishItem moved = renamedItem(1L);
		PublishItem newItem = publishItem(PublishItem.Action.ADD, OLD_PATH);
		newItem.setItemId(2L);
		preparePackagePublish(PublishPackage.PackageType.ITEM_LIST, LIVE);
		when(servicesConfig.isStagingEnvironmentEnabled(SITE_ID)).thenReturn(false);
		when(publishDAO.getPublishItems(SITE_ID, PACKAGE_ID)).thenReturn(List.of(moved, newItem));
		TaskProgress<?, ?> targetProgress = mock(TaskProgress.class);
		when(targetProgress.startStage(anyString())).thenReturn(mock(TaskProgress.Stage.class));
		lenient().when(targetProgress.startStage(anyString(), anyInt())).thenReturn(mock(TaskProgress.Stage.class));
		doReturn(targetProgress).when(taskManager).getTask(any());

		Map<String, String> published = new java.util.HashMap<>();
		published.put(OLD_PATH, "original");
		when(contentRepository.publish(any(), eq(LIVE), any())).thenAnswer(invocation -> {
			Collection<PublishItemTOImpl> items = invocation.getArgument(2);
			List<PublishItemTOImpl> successful = new java.util.ArrayList<>();
			List<PublishItemTOImpl> failed = new java.util.ArrayList<>();
			// Git applies deletions before additions in the same commit
			items.stream().filter(item -> item.getAction() == PublishItem.Action.DELETE)
				.forEach(item -> published.remove(item.getPath()));
			for (PublishItemTOImpl item : items) {
				if (item.getPublishItem() == newItem && !replacementSucceeds) {
					failed.add(item);
				} else {
					if (item.getAction() != PublishItem.Action.DELETE) {
						published.put(item.getPath(), item.getPublishItem() == newItem ? "replacement" : "original");
					}
					successful.add(item);
				}
			}
			return new GitPublishChangeSet<>(LIVE + "-commit", successful, failed);
		});

		publisher.doPublish(publishPackage);

		verify(contentRepository).updateRef(SITE_ID, PACKAGE_ID, LIVE + "-commit", LIVE);
		return published;
	}
}
