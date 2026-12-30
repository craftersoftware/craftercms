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

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.IntPredicate;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import org.craftercms.commons.aws.AwsUtils;
import org.craftercms.commons.aws.AwsUtils.CopyPathRequest;
import org.craftercms.commons.config.PublishingTargetResolver;
import org.craftercms.commons.file.blob.impl.AbstractBlobStore.Mapping;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.publish.PublishItem;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage;
import org.craftercms.studio.api.v2.repository.PublishItemTO;
import org.craftercms.studio.api.v2.repository.blob.StudioBlobStore.PublishChangeSet;
import org.craftercms.studio.api.v2.task.TaskProgress;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.MockedStatic;
import org.mockito.invocation.InvocationOnMock;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.Answers.CALLS_REAL_METHODS;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

/**
 * Concurrent copy failure handling in {@link StudioAwsS3BlobStore#publish}.
 */
public class StudioAwsS3BlobStorePublishConcurrencyTest {

	private static final int WORKERS = 8;
	private static final int ITEMS = 8000;
	private static final int ROUNDS = 3;
	private static final Throwable COPY_ERROR = NoSuchKeyException.builder().message("missing").build();

	private TestBlobStore store;
	private PublishPackage publishPackage;
	private TaskProgress.Stage stage;
	private ExecutorService workers;
	private AtomicInteger advanced;
	private AtomicBoolean stageErrors;

	@Before
	public void setUp() {
		store = new TestBlobStore(mock(ThreadPoolTaskExecutor.class), mock(S3AsyncClient.class));

		Site site = new Site();
		site.setSiteId("test-site");
		publishPackage = new PublishPackage();
		publishPackage.setId(1L);
		publishPackage.setSite(site);

		workers = Executors.newFixedThreadPool(WORKERS);
		advanced = new AtomicInteger();
		stageErrors = new AtomicBoolean();
		stage = mock(TaskProgress.Stage.class);
		doAnswer(invocation -> advanced.incrementAndGet()).when(stage).advanceOne();
		doAnswer(invocation -> {
			stageErrors.set(true);
			return null;
		}).when(stage).setErrors();
	}

	@After
	public void tearDown() {
		workers.shutdownNow();
	}

	@Test
	public void concurrentCopyFailuresAreAllReported() {
		for (int round = 0; round < ROUNDS; round++) {
			advanced.set(0);
			stageErrors.set(false);
			List<TestItem> items = items(i -> true);

			PublishChangeSet<TestItem> result = publishConcurrently(items);

			assertSameItems(items, result.failedItems());
			assertTrue(result.successfulItems().isEmpty());
			for (TestItem item : items) {
				assertNotEquals(0, item.getError());
			}
			assertEquals(ITEMS, advanced.get());
			assertTrue(stageErrors.get());
		}
	}

	@Test
	public void successfulCopiesAreKeptWhenOtherCopiesFailConcurrently() {
		List<TestItem> items = items(i -> (i / WORKERS) % 2 == 0);

		PublishChangeSet<TestItem> result = publishConcurrently(items);

		List<TestItem> expectedFailed = items.stream().filter(item -> item.fails).toList();
		List<TestItem> expectedSuccessful = items.stream().filter(item -> !item.fails).toList();
		assertSameItems(expectedFailed, result.failedItems());
		assertSameItems(expectedSuccessful, result.successfulItems());
		for (TestItem item : expectedSuccessful) {
			assertEquals(0, item.getError());
			assertTrue(item.completed);
		}
		assertEquals(ITEMS, advanced.get());
		assertTrue(stageErrors.get());
	}

	private static List<TestItem> items(IntPredicate fails) {
		return IntStream.range(0, ITEMS)
			.mapToObj(i -> new TestItem("/static-assets/item-" + i + ".txt", fails.test(i)))
			.toList();
	}

	/**
	 * Publishes the items, running the copy result callbacks on several worker threads at the same time
	 * instead of going through S3. Every {@code copyObjectsResultAware} overload is intercepted.
	 */
	private PublishChangeSet<TestItem> publishConcurrently(List<TestItem> items) {
		Map<String, TestItem> byPath = items.stream().collect(Collectors.toMap(TestItem::getPath, item -> item));
		try (MockedStatic<AwsUtils> unused = mockStatic(AwsUtils.class, (InvocationOnMock invocation) -> {
			if (!"copyObjectsResultAware".equals(invocation.getMethod().getName())) {
				return CALLS_REAL_METHODS.answer(invocation);
			}
			runConcurrently(copyRequests(invocation), byPath);
			return null;
		})) {
			return store.publish(publishPackage, "live", items, stage);
		}
	}

	private void runConcurrently(List<CopyPathRequest> requests, Map<String, TestItem> byPath) throws Throwable {
		CountDownLatch start = new CountDownLatch(1);
		List<Future<?>> futures = new ArrayList<>();
		for (int w = 0; w < WORKERS; w++) {
			final int worker = w;
			futures.add(workers.submit(() -> {
				start.await();
				for (int i = worker; i < requests.size(); i += WORKERS) {
					CopyPathRequest request = requests.get(i);
					if (byPath.get(request.getPath()).fails) {
						request.fail(COPY_ERROR);
					} else {
						request.complete();
					}
				}
				return null;
			}));
		}
		start.countDown();
		for (Future<?> future : futures) {
			try {
				future.get(60, TimeUnit.SECONDS);
			} catch (ExecutionException e) {
				throw e.getCause();
			}
		}
	}

	@SuppressWarnings("unchecked")
	private static List<CopyPathRequest> copyRequests(InvocationOnMock invocation) {
		for (Object argument : invocation.getArguments()) {
			if (argument instanceof List<?> list) {
				return (List<CopyPathRequest>) list;
			}
		}
		throw new IllegalStateException("No copy requests passed to " + invocation.getMethod());
	}

	private static void assertSameItems(Collection<TestItem> expected, Collection<TestItem> actual) {
		assertEquals(expected.size(), actual.size());
		assertEquals(identitySet(expected), identitySet(actual));
	}

	private static Set<TestItem> identitySet(Collection<TestItem> items) {
		Set<TestItem> set = Collections.newSetFromMap(new IdentityHashMap<>());
		set.addAll(items);
		return set;
	}

	private static Mapping mapping(String prefix) {
		Mapping mapping = new Mapping();
		mapping.target = "test-bucket";
		mapping.prefix = prefix;
		return mapping;
	}

	private static class TestItem implements PublishItemTO {

		private final String path;
		private final boolean fails;
		private int error;
		private boolean completed;

		TestItem(String path, boolean fails) {
			this.path = path;
			this.fails = fails;
		}

		@Override
		public String getPath() {
			return path;
		}

		@Override
		public PublishItem.Action getAction() {
			return PublishItem.Action.ADD;
		}

		@Override
		public int getError() {
			return error;
		}

		@Override
		public void setFailed(int error) {
			this.error = error;
		}

		@Override
		public void setCompleted() {
			completed = true;
		}
	}

	/**
	 * Store with a preview and a live mapping, using the given client.
	 */
	private static class TestBlobStore extends StudioAwsS3BlobStore {

		private final S3AsyncClient client;

		TestBlobStore(ThreadPoolTaskExecutor taskExecutor, S3AsyncClient client) {
			super(taskExecutor);
			this.client = client;
			this.id = "s3-store";
			this.mappings = Map.of("preview", mapping("preview"), "live", mapping("live"));
			PublishingTargetResolver resolver = mock(PublishingTargetResolver.class);
			when(resolver.getPublishingTarget()).thenReturn("preview");
			this.publishingTargetResolver = resolver;
		}

		@Override
		protected S3AsyncClient getAsyncClient() {
			return client;
		}
	}
}
