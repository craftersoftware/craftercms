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
package org.craftercms.commons.aws;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import org.junit.BeforeClass;
import org.junit.Test;
import software.amazon.awssdk.awscore.AwsRequestOverrideConfiguration;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.CopyObjectResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

public class AwsUtilsTest {
	@BeforeClass
	public static void initializeS3AsyncClientMock() {
		// Creating the first mock loads and instruments the AWS client classes.
		// Do this once before the individual tests and their timeouts start.
		mock(S3AsyncClient.class);
	}

	@Test
	public void testBothBaseKeyAndPathEmpty() {
		String baseKey = "";
		String path = "";
		String expected = "";
		String result = AwsUtils.s3KeyFromPath(baseKey, path);
		assertEquals(expected, result);
	}

	@Test
	public void testBaseKeyEmptyPathNonEmpty() {
		String baseKey = "";
		String path = "path/to/object";
		String expected = "path/to/object";
		String result = AwsUtils.s3KeyFromPath(baseKey, path);
		assertEquals(expected, result);
	}

	@Test
	public void testBaseKeyNonEmptyPathEmpty() {
		String baseKey = "base/key/";
		String path = "";
		String expected = "base/key/";
		String result = AwsUtils.s3KeyFromPath(baseKey, path);
		assertEquals(expected, result);
	}

	@Test
	public void testBothBaseKeyAndPathNonEmpty() {
		String baseKey = "base/key";
		String path = "path/to/object";
		String expected = "base/key/path/to/object";
		String result = AwsUtils.s3KeyFromPath(baseKey, path);
		assertEquals(expected, result);
	}

	@Test
	public void testBothBaseKeyAndPathWithDelimiters() {
		String baseKey = "base/key/";
		String path = "/path/to/object";
		String expected = "base/key/path/to/object";
		String result = AwsUtils.s3KeyFromPath(baseKey, path);
		assertEquals(expected, result);
	}

	@Test
	public void testBaseKeyAndPathWithLeadingTrailingSpaces() {
		String baseKey = " base/key/ ";
		String path = " /path/to/object ";
		String expected = "base/key/path/to/object";
		String result = AwsUtils.s3KeyFromPath(baseKey.trim(), path.trim());
		assertEquals(expected, result);
	}

	@Test
	public void testBaseKeyEndsWithDelimiterPathStartsWithDelimiter() {
		String baseKey = "base/key/";
		String path = "/path/to/object";
		String expected = "base/key/path/to/object";
		String result = AwsUtils.s3KeyFromPath(baseKey, path);
		assertEquals(expected, result);
	}

	@Test
	public void ignoreMissingObjectIgnoresUnwrappedNoSuchKeyException() {
		AwsUtils.ignoreMissingObject().accept(NoSuchKeyException.builder().message("missing").build());
	}

	@Test
	public void ignoreMissingObjectIgnoresNoSuchKeyExceptionWrappedInCompletionException() {
		AwsUtils.ignoreMissingObject().accept(new CompletionException(NoSuchKeyException.builder().message("missing").build()));
	}

	@Test
	public void ignoreMissingObjectRethrowsOtherErrors() {
		Consumer<Throwable> handler = AwsUtils.ignoreMissingObject();
		RuntimeException error = new IllegalStateException("copy failed");
		CompletionException thrown = assertThrows(CompletionException.class, () -> handler.accept(error));
		assertSame(error, thrown.getCause());

		CompletionException wrapped = new CompletionException(error);
		CompletionException thrownWrapped = assertThrows(CompletionException.class, () -> handler.accept(wrapped));
		assertSame(wrapped, thrownWrapped.getCause());
	}

	@Test
	public void copyObjectsResultAwareTimesOutHungItemCancelsFutureAndSettlesOnce() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		CompletableFuture<CopyObjectResponse> hungFuture = new CompletableFuture<>();
		AtomicReference<Duration> capturedAttemptTimeout = new AtomicReference<>();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CopyObjectRequest request = invocation.getArgument(0);
			request.overrideConfiguration()
				.flatMap(AwsRequestOverrideConfiguration::apiCallAttemptTimeout)
				.ifPresent(capturedAttemptTimeout::set);
			if (request.sourceKey().endsWith("hung.webp")) {
				return hungFuture;
			}
			return CompletableFuture.completedFuture(CopyObjectResponse.builder().build());
		});

		RecordingCopyPathRequest hungRequest = new RecordingCopyPathRequest("/static-assets/hung.webp");
		RecordingCopyPathRequest okRequest = new RecordingCopyPathRequest("/static-assets/ok.png");

		try {
			AwsUtils.copyObjectsResultAware(client, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				List.of(hungRequest, okRequest),
				Duration.ofMillis(120), Duration.ofMillis(60),
				2, Duration.ofMillis(40));

			assertTrue("Hung future should be cancelled on timeout", hungFuture.isCancelled());
			assertEquals(1, hungRequest.failCount.get());
			assertEquals(0, hungRequest.completeCount.get());
			assertTrue("Expected TimeoutException", hungRequest.lastError.get() instanceof TimeoutException);
			assertEquals(1, okRequest.completeCount.get());
			assertEquals(0, okRequest.failCount.get());
			assertEquals(Duration.ofMillis(60), capturedAttemptTimeout.get());

			// Late completion attempt must not double-settle
			hungFuture.complete(CopyObjectResponse.builder().build());
			assertEquals(1, hungRequest.failCount.get());
			assertEquals(0, hungRequest.completeCount.get());
		} finally {
			executor.shutdownNow();
		}
	}

	@Test(timeout = 30000)
	public void copyObjectsResultAwareBoundsConcurrencySoQueuedItemsDoNotTimeOutPrematurely() throws Exception {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		int total = 12;
		AtomicInteger inFlight = new AtomicInteger(0);
		AtomicInteger peakInFlight = new AtomicInteger(0);
		List<CompletableFuture<CopyObjectResponse>> dispatched = new java.util.concurrent.CopyOnWriteArrayList<>();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			int current = inFlight.incrementAndGet();
			peakInFlight.accumulateAndGet(current, Math::max);
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			dispatched.add(future);
			return future;
		});

		List<RecordingCopyPathRequest> requests = new ArrayList<>();
		for (int i = 0; i < total; i++) {
			requests.add(new RecordingCopyPathRequest("/static-assets/item-" + i + ".png"));
		}

		AtomicReference<Throwable> driverError = new AtomicReference<>();
		Thread driver = new Thread(() -> {
			try {
				for (int i = 0; i < total; i++) {
					// Complete each copy only after the coordinator has filled the available window
					int expected = Math.min(total, i + 2);
					long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
					while (dispatched.size() < expected) {
						if (System.nanoTime() > deadline) {
							throw new AssertionError("Timed out waiting for copies to be dispatched");
						}
						Thread.sleep(2);
					}
					Thread.sleep(60);
					inFlight.decrementAndGet();
					dispatched.get(i).complete(CopyObjectResponse.builder().build());
				}
			} catch (Throwable e) {
				driverError.set(e);
			}
		});

		try {
			driver.start();
			// The whole batch takes longer than the per-item timeout, while each item has a wide margin
			AwsUtils.copyObjectsResultAware(client, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				new ArrayList<>(requests),
				Duration.ofMillis(600), Duration.ofMillis(500),
				2, Duration.ofSeconds(10));
			driver.join(5000);

			assertNull(driverError.get());
			assertTrue("Peak in-flight copies must be bounded to 2, was " + peakInFlight.get(), peakInFlight.get() <= 2);
			for (RecordingCopyPathRequest req : requests) {
				assertEquals("Item " + req.path + " should succeed", 1, req.completeCount.get());
				assertEquals("Item " + req.path + " should not fail", 0, req.failCount.get());
			}
		} finally {
			driver.interrupt();
			executor.shutdownNow();
		}
	}

	@Test
	public void copyObjectsResultAwareHandlesInterruptionCancelsAndFailsUnfinishedItems() throws Exception {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		CountDownLatch twoDispatched = new CountDownLatch(2);
		Map<String, CompletableFuture<CopyObjectResponse>> futuresByKey = new ConcurrentHashMap<>();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CopyObjectRequest request = invocation.getArgument(0);
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			futuresByKey.put(request.sourceKey(), future);
			twoDispatched.countDown();
			return future;
		});

		List<RecordingCopyPathRequest> requests = List.of(
			new RecordingCopyPathRequest("/static-assets/a.png"),
			new RecordingCopyPathRequest("/static-assets/b.png"),
			new RecordingCopyPathRequest("/static-assets/c.png"),
			new RecordingCopyPathRequest("/static-assets/d.png")
		);

		AtomicBoolean interruptFlagRestored = new AtomicBoolean(false);
		AtomicReference<Throwable> threadError = new AtomicReference<>();

		Thread worker = new Thread(() -> {
			try {
				AwsUtils.copyObjectsResultAware(client, executor,
					"src-bucket", "preview", "dst-bucket", "live",
					new ArrayList<>(requests),
					Duration.ofSeconds(30), Duration.ofSeconds(10),
					2, Duration.ofSeconds(10));
				interruptFlagRestored.set(Thread.currentThread().isInterrupted());
			} catch (Throwable t) {
				threadError.set(t);
			}
		});

		try {
			worker.start();
			assertTrue("Expected 2 copies to be dispatched", twoDispatched.await(5, TimeUnit.SECONDS));
			worker.interrupt();
			worker.join(5000);

			assertNull("Worker thread should exit cleanly without throwing", threadError.get());
			assertTrue("Interrupt status should be restored", interruptFlagRestored.get());
			assertEquals("Only 2 items should have been dispatched before interrupt", 2, futuresByKey.size());
			for (CompletableFuture<CopyObjectResponse> future : futuresByKey.values()) {
				assertTrue("In-flight future should be cancelled on interrupt", future.isCancelled());
			}
			for (RecordingCopyPathRequest req : requests) {
				assertEquals("All unfinished items should be failed", 1, req.failCount.get());
				assertTrue("Expected InterruptedException", req.lastError.get() instanceof InterruptedException);
			}
		} finally {
			executor.shutdownNow();
		}
	}

	@Test
	public void copyObjectsResultAwareRefreshesClientSupplierWhileWaiting() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
		AtomicInteger supplierCalls = new AtomicInteger();

		when(client.copyObject(any(CopyObjectRequest.class))).thenReturn(future);
		RecordingCopyPathRequest request = new RecordingCopyPathRequest("/static-assets/slow.png");

		try {
			AwsUtils.copyObjectsResultAware(() -> {
				// Complete the copy only after the waiting loop has refreshed the client twice
				if (supplierCalls.incrementAndGet() == 3) {
					future.complete(CopyObjectResponse.builder().build());
				}
				return client;
			}, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				List.of(request),
				Duration.ofSeconds(10), Duration.ofSeconds(5),
				2, Duration.ofMillis(30));

			assertEquals(3, supplierCalls.get());
			assertEquals(1, request.completeCount.get());
			assertEquals(0, request.failCount.get());
		} finally {
			executor.shutdownNow();
		}
	}

	@Test(timeout = 10000)
	public void consecutiveTimeoutsCancelInFlightCopiesAndFailRemainingItems() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor();
		List<CompletableFuture<CopyObjectResponse>> futures = new java.util.concurrent.CopyOnWriteArrayList<>();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			futures.add(future);
			if (futures.size() == 2) {
				// Free one slot later so that a subsequent copy is still in flight when the batch stops
				scheduler.schedule(() -> future.complete(CopyObjectResponse.builder().build()), 100, TimeUnit.MILLISECONDS);
			}
			return future;
		});

		List<RecordingCopyPathRequest> requests = recordingRequests(6);
		try {
			AwsUtils.copyObjectsResultAware(() -> client, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				new ArrayList<>(requests),
				Duration.ofMillis(800), Duration.ofMillis(500), 2, 1);

			assertEquals("No further copies should be dispatched after stopping", 3, futures.size());
			assertTrue(futures.get(0).isCancelled());
			assertTrue("In-flight copy should be cancelled", futures.get(2).isCancelled());
			assertEquals(1, requests.get(1).completeCount.get());
			assertEquals(1, requests.get(0).failCount.get());
			for (int i = 2; i < requests.size(); i++) {
				RecordingCopyPathRequest req = requests.get(i);
				assertEquals(1, req.failCount.get());
				assertEquals(0, req.completeCount.get());
				assertTrue(req.lastError.get() instanceof TimeoutException);
				assertTrue(req.lastError.get().getMessage(),
					req.lastError.get().getMessage().contains("after 1 consecutive timeouts"));
			}
		} finally {
			scheduler.shutdownNow();
			executor.shutdownNow();
		}
	}

	@Test(timeout = 10000)
	public void successfulCopyResetsConsecutiveTimeoutCounter() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		AtomicInteger dispatched = new AtomicInteger();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			int index = dispatched.getAndIncrement();
			if (index % 2 == 1) {
				return CompletableFuture.completedFuture(CopyObjectResponse.builder().build());
			}
			return new CompletableFuture<CopyObjectResponse>();
		});

		List<RecordingCopyPathRequest> requests = recordingRequests(6);
		try {
			AwsUtils.copyObjectsResultAware(() -> client, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				new ArrayList<>(requests),
				Duration.ofMillis(60), Duration.ofMillis(30), 1, 2);

			assertEquals(6, dispatched.get());
			for (int i = 0; i < requests.size(); i++) {
				if (i % 2 == 1) {
					assertEquals(1, requests.get(i).completeCount.get());
					assertEquals(0, requests.get(i).failCount.get());
				} else {
					assertEquals(1, requests.get(i).failCount.get());
					assertTrue(requests.get(i).lastError.get().getMessage().startsWith("Timed out after"));
				}
			}
		} finally {
			executor.shutdownNow();
		}
	}

	@Test(timeout = 10000)
	public void defaultConsecutiveTimeoutLimitStopsAfterFiveTimeouts() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		AtomicInteger dispatched = new AtomicInteger();
		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			dispatched.incrementAndGet();
			return new CompletableFuture<CopyObjectResponse>();
		});

		List<RecordingCopyPathRequest> requests = recordingRequests(40);
		try {
			AwsUtils.copyObjectsResultAware(client, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				new ArrayList<>(requests),
				Duration.ofMillis(50), Duration.ofMillis(25));

			assertEquals(AwsUtils.DEFAULT_MAX_CONCURRENCY, dispatched.get());
			for (RecordingCopyPathRequest req : requests) {
				assertEquals(1, req.failCount.get());
				assertTrue(req.lastError.get() instanceof TimeoutException);
			}
		} finally {
			executor.shutdownNow();
		}
	}

	@Test(timeout = 10000)
	public void unexpectedCompletionExceptionCancelsInFlightCopiesAndFailsUnfinishedItems() {
		assertUnexpectedExceptionCleansUp(false);
	}

	@Test(timeout = 10000)
	public void unexpectedClientSupplierExceptionCancelsInFlightCopiesAndFailsUnfinishedItems() {
		assertUnexpectedExceptionCleansUp(true);
	}

	private void assertUnexpectedExceptionCleansUp(boolean failSupplier) {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		Map<String, CompletableFuture<CopyObjectResponse>> futures = new ConcurrentHashMap<>();
		RuntimeException error = new IllegalStateException("unexpected failure");
		AtomicInteger supplierCalls = new AtomicInteger();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CopyObjectRequest request = invocation.getArgument(0);
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			futures.put(request.sourceKey(), future);
			if (!failSupplier && request.sourceKey().endsWith("item-0.png")) {
				future.complete(CopyObjectResponse.builder().build());
			}
			return future;
		});

		List<RecordingCopyPathRequest> recorded = recordingRequests(4);
		List<AwsUtils.CopyPathRequest> requests = new ArrayList<>(recorded);
		RecordingCopyPathRequest first = recorded.get(0);
		requests.set(0, new AwsUtils.CopyPathRequest() {
			@Override
			public String getPath() {
				return first.getPath();
			}

			@Override
			public void complete() {
				throw error;
			}

			@Override
			public void fail(Throwable throwable) {
				first.fail(throwable);
			}
		});

		try {
			RuntimeException thrown = assertThrows(RuntimeException.class, () ->
				AwsUtils.copyObjectsResultAware(() -> {
						if (supplierCalls.incrementAndGet() > 1 && failSupplier) {
							throw error;
						}
						return client;
					}, executor,
					"src-bucket", "preview", "dst-bucket", "live",
					requests,
					Duration.ofSeconds(10), Duration.ofSeconds(5),
					2, Duration.ofMillis(20)));

			assertSame(error, thrown);
			assertEquals(2, futures.size());
			assertTrue(futures.get("preview/static-assets/item-1.png").isCancelled());
			assertEquals(failSupplier ? 1 : 0, recorded.get(0).failCount.get());
			for (int i = 1; i < recorded.size(); i++) {
				assertEquals(1, recorded.get(i).failCount.get());
				assertSame(error, recorded.get(i).lastError.get());
			}
		} finally {
			executor.shutdownNow();
		}
	}

	@Test(timeout = 10000)
	public void defaultConcurrencyIsIndependentOfExecutorSize() throws Exception {
		assertConcurrencyIndependentOfExecutor(null, AwsUtils.DEFAULT_MAX_CONCURRENCY);
	}

	@Test(timeout = 10000)
	public void configuredConcurrencyIsIndependentOfExecutorSize() throws Exception {
		assertConcurrencyIndependentOfExecutor(40, 40);
		assertConcurrencyIndependentOfExecutor(3, 3);
	}

	private void assertConcurrencyIndependentOfExecutor(Integer configured, int expected) throws Exception {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		List<CompletableFuture<CopyObjectResponse>> futures = new java.util.concurrent.CopyOnWriteArrayList<>();
		CountDownLatch filled = new CountDownLatch(expected);
		AtomicReference<Throwable> workerError = new AtomicReference<>();

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			futures.add(future);
			filled.countDown();
			return future;
		});

		List<RecordingCopyPathRequest> requests = recordingRequests(expected + 2);
		Thread worker = new Thread(() -> {
			try {
				if (configured == null) {
					AwsUtils.copyObjectsResultAware(client, executor,
						"src-bucket", "preview", "dst-bucket", "live", new ArrayList<>(requests));
				} else {
					AwsUtils.copyObjectsResultAware(() -> client, executor,
						"src-bucket", "preview", "dst-bucket", "live", new ArrayList<>(requests),
						Duration.ofSeconds(10), Duration.ofSeconds(5), configured, 5);
				}
			} catch (Throwable e) {
				workerError.set(e);
			}
		});

		try {
			worker.start();
			assertTrue("Expected " + expected + " copies to be dispatched", filled.await(5, TimeUnit.SECONDS));
			assertEquals(expected, futures.size());

			// Complete copies as they are dispatched until the worker finishes
			long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
			while (worker.isAlive() && System.nanoTime() < deadline) {
				for (CompletableFuture<CopyObjectResponse> future : futures) {
					future.complete(CopyObjectResponse.builder().build());
				}
				worker.join(5);
			}
			assertTrue("Worker should finish", !worker.isAlive());
			assertNull(workerError.get());
			assertEquals(expected + 2, futures.size());
			for (RecordingCopyPathRequest req : requests) {
				assertEquals(1, req.completeCount.get());
			}
		} finally {
			worker.interrupt();
			executor.shutdownNow();
		}
	}

	private static List<RecordingCopyPathRequest> recordingRequests(int count) {
		List<RecordingCopyPathRequest> requests = new ArrayList<>();
		for (int i = 0; i < count; i++) {
			requests.add(new RecordingCopyPathRequest("/static-assets/item-" + i + ".png"));
		}
		return requests;
	}

	private static final class RecordingCopyPathRequest implements AwsUtils.CopyPathRequest {
		private final String path;
		private final AtomicInteger completeCount = new AtomicInteger(0);
		private final AtomicInteger failCount = new AtomicInteger(0);
		private final AtomicReference<Throwable> lastError = new AtomicReference<>();

		private RecordingCopyPathRequest(String path) {
			this.path = path;
		}

		@Override
		public String getPath() {
			return path;
		}

		@Override
		public void complete() {
			completeCount.incrementAndGet();
		}

		@Override
		public void fail(Throwable throwable) {
			lastError.set(throwable);
			failCount.incrementAndGet();
		}
	}

	@Test
	public void copyObjectsAbortsAndCancelsRemainingCopiesWhenTimeoutHandlerThrows() {
		assertCopyObjectsAbortsWhenHandlerThrows(false);
	}

	@Test
	public void copyObjectsAbortsAndCancelsRemainingCopiesWhenErrorHandlerThrows() {
		assertCopyObjectsAbortsWhenHandlerThrows(true);
	}

	private void assertCopyObjectsAbortsWhenHandlerThrows(boolean failWithError) {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		Map<String, CompletableFuture<CopyObjectResponse>> futuresByKey = new ConcurrentHashMap<>();
		RuntimeException copyError = new IllegalStateException("copy failed");

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CopyObjectRequest request = invocation.getArgument(0);
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			futuresByKey.put(request.sourceKey(), future);
			if (failWithError && request.sourceKey().endsWith("bad.png")) {
				future.completeExceptionally(copyError);
			}
			return future;
		});

		try {
			CompletionException thrown = assertThrows(CompletionException.class, () ->
				AwsUtils.copyObjects(() -> client, executor,
					"src-bucket", "preview", "dst-bucket", "live",
					List.of("/static-assets/bad.png", "/static-assets/other.png", "/static-assets/queued.png"),
					AwsUtils.ignoreMissingObject(),
					Duration.ofMillis(150), Duration.ofMillis(100), 2, 5));

			if (failWithError) {
				assertSame(copyError, thrown.getCause());
			} else {
				assertTrue("Expected TimeoutException cause, was " + thrown.getCause(),
					thrown.getCause() instanceof TimeoutException);
			}
			assertEquals("The queued item must not be dispatched after abort", 2, futuresByKey.size());
			assertTrue("Remaining in-flight copy should be cancelled on abort",
				futuresByKey.get("preview/static-assets/other.png").isCancelled());
		} finally {
			executor.shutdownNow();
		}
	}

}
