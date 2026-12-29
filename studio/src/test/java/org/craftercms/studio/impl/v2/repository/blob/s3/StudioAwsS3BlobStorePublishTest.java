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
package org.craftercms.studio.impl.v2.repository.blob.s3;

import org.craftercms.commons.aws.S3AsyncClientCachingFactory;
import org.craftercms.commons.config.profiles.aws.S3Profile;
import org.craftercms.commons.file.blob.impl.AbstractBlobStore.Mapping;
import org.craftercms.commons.config.PublishingTargetResolver;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.publish.PublishItem;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage;
import org.craftercms.studio.api.v2.repository.PublishItemTO;
import org.craftercms.studio.api.v2.repository.blob.StudioBlobStore.PublishChangeSet;
import org.craftercms.studio.api.v2.task.TaskProgress;
import org.junit.Before;
import org.junit.Test;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.CopyObjectResponse;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

public class StudioAwsS3BlobStorePublishTest {

	private S3AsyncClient asyncClient;
	private ThreadPoolTaskExecutor taskExecutor;
	private PublishPackage publishPackage;
	private TaskProgress.Stage stage;

	@Before
	public void setUp() {
		asyncClient = mock(S3AsyncClient.class);
		taskExecutor = mock(ThreadPoolTaskExecutor.class);
		stage = mock(TaskProgress.Stage.class);

		Site site = new Site();
		site.setSiteId("test-site");
		publishPackage = new PublishPackage();
		publishPackage.setId(42L);
		publishPackage.setSite(site);
	}

	@Test
	public void publishFailsHungBlobItemAdvancesStageAndCompletesOtherItems() {
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		CompletableFuture<CopyObjectResponse> hungFuture = new CompletableFuture<>();
		try {
			when(taskExecutor.getThreadPoolExecutor()).thenReturn(executor);
			when(asyncClient.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
				CopyObjectRequest request = invocation.getArgument(0);
				if (request.sourceKey().endsWith("hung.webp")) {
					return hungFuture;
				}
				return CompletableFuture.completedFuture(CopyObjectResponse.builder().build());
			});

			PublishItemTO okItem = mockItem("/static-assets/ok.png");
			PublishItemTO hungItem = mockItem("/static-assets/hung.webp");

			TestStudioAwsS3BlobStore store = new TestStudioAwsS3BlobStore(taskExecutor, asyncClient);
			store.setCopyItemTimeout(Duration.ofMillis(120));
			store.setCopyApiCallAttemptTimeout(Duration.ofMillis(60));

			PublishChangeSet<PublishItemTO> result = store.publish(publishPackage, "live", List.of(okItem, hungItem), stage);

			assertTrue("Hung S3 future should be cancelled", hungFuture.isCancelled());
			assertEquals(1, result.successfulItems().size());
			assertTrue(result.successfulItems().contains(okItem));
			assertEquals(1, result.failedItems().size());
			assertTrue(result.failedItems().contains(hungItem));

			verify(okItem, times(1)).setCompleted();
			verify(okItem, never()).setFailed(anyInt());
			verify(hungItem, times(1)).setFailed(anyInt());
			verify(hungItem, never()).setCompleted();
			verify(stage, times(2)).advanceOne();
			verify(stage, times(1)).setErrors();
		} finally {
			executor.shutdownNow();
		}
	}

	@Test
	public void publishAndCopyBlobsUseCachedClientFactory() throws Exception {
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		AtomicInteger created = new AtomicInteger();
		S3AsyncClientCachingFactory factory = new S3AsyncClientCachingFactory() {
			@Override
			protected S3AsyncClient createClient(S3Profile profile) {
				created.incrementAndGet();
				return asyncClient;
			}
		};
		factory.afterPropertiesSet();

		try {
			when(taskExecutor.getThreadPoolExecutor()).thenReturn(executor);
			when(asyncClient.copyObject(any(CopyObjectRequest.class)))
				.thenAnswer(invocation -> CompletableFuture.completedFuture(CopyObjectResponse.builder().build()));

			PublishItemTO item = mockItem("/static-assets/image.png");
			TestStudioAwsS3BlobStore store = new TestStudioAwsS3BlobStore(taskExecutor, factory);
			store.publish(publishPackage, "live", List.of(item), stage);
			store.copyBlobs(store, "preview", "live", List.of("/static-assets/image.png"));

			assertEquals(1, created.get());
			assertEquals(2, store.clientRequests);
			verify(asyncClient, times(2)).copyObject(any(CopyObjectRequest.class));
			verify(asyncClient, never()).close();
			verify(item, times(1)).setCompleted();
			verify(stage, times(1)).advanceOne();
		} finally {
			factory.destroy();
			executor.shutdownNow();
		}
		verify(asyncClient, times(1)).close();
	}

	@Test
	public void publishAndCopyBlobsUseConfiguredConcurrency() throws Exception {
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		try {
			when(taskExecutor.getThreadPoolExecutor()).thenReturn(executor);
			java.util.List<CompletableFuture<CopyObjectResponse>> futures = new java.util.concurrent.CopyOnWriteArrayList<>();
			java.util.concurrent.CountDownLatch firstWindow = new java.util.concurrent.CountDownLatch(3);
			when(asyncClient.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
				CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
				futures.add(future);
				firstWindow.countDown();
				return future;
			});

			TestStudioAwsS3BlobStore store = new TestStudioAwsS3BlobStore(taskExecutor, asyncClient);
			store.setCopyMaxConcurrency(3);
			List<PublishItemTO> items = List.of(mockItem("/static-assets/a.png"), mockItem("/static-assets/b.png"),
				mockItem("/static-assets/c.png"), mockItem("/static-assets/d.png"));
			java.util.concurrent.atomic.AtomicReference<PublishChangeSet<PublishItemTO>> result =
				new java.util.concurrent.atomic.AtomicReference<>();
			Thread worker = new Thread(() -> result.set(store.publish(publishPackage, "live", items, stage)));
			worker.start();
			try {
				assertTrue(firstWindow.await(5, TimeUnit.SECONDS));
				assertEquals(3, futures.size());
				long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
				while (worker.isAlive() && System.nanoTime() < deadline) {
					for (CompletableFuture<CopyObjectResponse> future : futures) {
						future.complete(CopyObjectResponse.builder().build());
					}
					worker.join(5);
				}
				assertTrue(!worker.isAlive());
				assertEquals(4, result.get().successfulItems().size());
			} finally {
				worker.interrupt();
			}

			// copyBlobs uses the same configured limit
			futures.clear();
			java.util.concurrent.CountDownLatch copyWindow = new java.util.concurrent.CountDownLatch(3);
			when(asyncClient.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
				CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
				futures.add(future);
				copyWindow.countDown();
				return future;
			});
			Thread copyWorker = new Thread(() -> {
				try {
					store.copyBlobs(store, "preview", "live",
						List.of("/static-assets/a.png", "/static-assets/b.png", "/static-assets/c.png", "/static-assets/d.png"));
				} catch (Exception e) {
					throw new AssertionError(e);
				}
			});
			copyWorker.start();
			try {
				assertTrue(copyWindow.await(5, TimeUnit.SECONDS));
				assertEquals(3, futures.size());
				long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
				while (copyWorker.isAlive() && System.nanoTime() < deadline) {
					for (CompletableFuture<CopyObjectResponse> future : futures) {
						future.complete(CopyObjectResponse.builder().build());
					}
					copyWorker.join(5);
				}
				assertTrue(!copyWorker.isAlive());
				assertEquals(4, futures.size());
			} finally {
				copyWorker.interrupt();
			}
		} finally {
			executor.shutdownNow();
		}
	}

	@Test
	public void publishStopsAfterConfiguredConsecutiveTimeouts() {
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		try {
			when(taskExecutor.getThreadPoolExecutor()).thenReturn(executor);
			AtomicInteger dispatched = new AtomicInteger();
			when(asyncClient.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
				dispatched.incrementAndGet();
				return new CompletableFuture<CopyObjectResponse>();
			});

			TestStudioAwsS3BlobStore store = new TestStudioAwsS3BlobStore(taskExecutor, asyncClient);
			store.setCopyItemTimeout(Duration.ofMillis(80));
			store.setCopyApiCallAttemptTimeout(Duration.ofMillis(40));
			store.setCopyMaxConcurrency(1);
			store.setCopyMaxConsecutiveTimeouts(2);

			List<PublishItemTO> items = List.of(mockItem("/static-assets/a.png"), mockItem("/static-assets/b.png"),
				mockItem("/static-assets/c.png"));
			PublishChangeSet<PublishItemTO> result = store.publish(publishPackage, "live", items, stage);

			assertEquals(2, dispatched.get());
			assertEquals(3, result.failedItems().size());
			assertTrue(result.successfulItems().isEmpty());
			verify(stage, times(3)).advanceOne();
		} finally {
			executor.shutdownNow();
		}
	}

	private static PublishItemTO mockItem(String path) {
		PublishItemTO item = mock(PublishItemTO.class);
		when(item.getPath()).thenReturn(path);
		when(item.getAction()).thenReturn(PublishItem.Action.ADD);
		return item;
	}

	private static Mapping mapping(String prefix) {
		Mapping mapping = new Mapping();
		mapping.target = "test-bucket";
		mapping.prefix = prefix;
		return mapping;
	}

	private static final class TestStudioAwsS3BlobStore extends StudioAwsS3BlobStore {

		private final S3AsyncClient directClient;

		private int clientRequests;

		TestStudioAwsS3BlobStore(ThreadPoolTaskExecutor taskExecutor, S3AsyncClient directClient) {
			super(taskExecutor);
			this.directClient = directClient;
			initCommon();
		}

		TestStudioAwsS3BlobStore(ThreadPoolTaskExecutor taskExecutor, S3AsyncClientCachingFactory factory) {
			super(taskExecutor);
			this.directClient = null;
			this.asyncClientFactory = factory;
			this.profile = new S3Profile();
			this.profile.setProfileId("s3-store");
			this.profile.setRegion("us-east-1");
			initCommon();
		}

		private void initCommon() {
			this.id = "s3-store";
			this.mappings = Map.of("preview", mapping("preview"), "live", mapping("live"));
			PublishingTargetResolver resolver = mock(PublishingTargetResolver.class);
			when(resolver.getPublishingTarget()).thenReturn("preview");
			this.publishingTargetResolver = resolver;
		}

		@Override
		protected S3AsyncClient getAsyncClient() {
			clientRequests++;
			if (directClient != null) {
				return directClient;
			}
			return super.getAsyncClient();
		}
	}
}
