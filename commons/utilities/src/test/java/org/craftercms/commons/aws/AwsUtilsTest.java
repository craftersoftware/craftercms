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

	@Test
	public void copyObjectsResultAwareBoundsConcurrencySoQueuedItemsDoNotTimeOutPrematurely() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		ScheduledExecutorService scheduler = Executors.newScheduledThreadPool(2);
		AtomicInteger inFlight = new AtomicInteger(0);
		AtomicInteger peakInFlight = new AtomicInteger(0);

		when(client.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			int current = inFlight.incrementAndGet();
			peakInFlight.accumulateAndGet(current, Math::max);
			CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
			scheduler.schedule(() -> {
				inFlight.decrementAndGet();
				future.complete(CopyObjectResponse.builder().build());
			}, 80, TimeUnit.MILLISECONDS);
			return future;
		});

		List<RecordingCopyPathRequest> requests = new ArrayList<>();
		for (int i = 0; i < 6; i++) {
			requests.add(new RecordingCopyPathRequest("/static-assets/item-" + i + ".png"));
		}

		try {
			// 6 items * 80ms with maxConcurrency=2 takes ~240ms total, which exceeds the 180ms per-item timeout
			AwsUtils.copyObjectsResultAware(client, executor,
				"src-bucket", "preview", "dst-bucket", "live",
				new ArrayList<>(requests),
				Duration.ofMillis(180), Duration.ofMillis(150),
				2, Duration.ofSeconds(10));

			assertTrue("Peak in-flight copies must be bounded to 2, was " + peakInFlight.get(), peakInFlight.get() <= 2);
			for (RecordingCopyPathRequest req : requests) {
				assertEquals("Item " + req.path + " should succeed", 1, req.completeCount.get());
				assertEquals("Item " + req.path + " should not fail", 0, req.failCount.get());
			}
		} finally {
			scheduler.shutdownNow();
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
				AwsUtils.copyObjects(client, executor,
					"src-bucket", "preview", "dst-bucket", "live",
					List.of("/static-assets/bad.png", "/static-assets/other.png", "/static-assets/queued.png"),
					AwsUtils.ignoreMissingObject(),
					Duration.ofMillis(150), Duration.ofMillis(100)));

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
