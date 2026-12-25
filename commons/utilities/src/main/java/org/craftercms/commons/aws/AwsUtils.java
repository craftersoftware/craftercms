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

import io.netty.buffer.PooledByteBufAllocator;
import io.netty.channel.ChannelOption;
import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import software.amazon.awssdk.http.nio.netty.NettyNioAsyncHttpClient;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.transfer.s3.S3TransferManager;
import software.amazon.awssdk.transfer.s3.model.CompletedCopy;
import software.amazon.awssdk.transfer.s3.model.Copy;
import software.amazon.awssdk.transfer.s3.model.CopyRequest;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Consumer;

/**
 * Provides utility methods for AWS services
 */
public final class AwsUtils {

	private static final Logger logger = LoggerFactory.getLogger(AwsUtils.class);

	public static final String DELIMITER = "/";

	/**
	 * Default per-item timeout for S3 object copy operations.
	 */
	public static final Duration DEFAULT_COPY_ITEM_TIMEOUT = Duration.ofMinutes(5);

	/**
	 * Default per-attempt AWS SDK API call timeout for S3 object copy requests.
	 */
	public static final Duration DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT = Duration.ofMinutes(2);

	/**
	 * Maximum number of concurrent in-flight S3 copy requests per batch.
	 */
	public static final int DEFAULT_MAX_CONCURRENCY = 32;

	private static final Duration DEFAULT_PROGRESS_LOG_INTERVAL = Duration.ofSeconds(60);
	private static final int MAX_LOGGED_IN_FLIGHT_PATHS = 5;

	/**
	 * Builder for the Netty HTTP client of {@link S3AsyncClient}s. Uses Netty's pooled allocator instead of the
	 * Netty 4.2 default {@code AdaptiveByteBufAllocator}, whose pooled segments can overrun into neighboring
	 * buffers under concurrent allocation and release (CVE-2026-147409).
	 */
	public static NettyNioAsyncHttpClient.Builder nettyHttpClientBuilder() {
		return NettyNioAsyncHttpClient.builder()
			.putChannelOption(ChannelOption.ALLOCATOR, PooledByteBufAllocator.DEFAULT);
	}

	/**
	 * Builds the {@link S3TransferManager} using the shared {@link ExecutorService}
	 */
	@SuppressWarnings("unused")
	public static S3TransferManager buildTransferManager(S3AsyncClient client) {
		return S3TransferManager.builder()
			.s3Client(client)
			.build();
	}

	/**
	 * Builds the {@link S3TransferManager} using the provided {@link ThreadPoolExecutor}
	 *
	 * @param client             the {@link S3AsyncClient} client
	 * @param threadPoolExecutor the thread pool executor
	 */
	public static S3TransferManager buildTransferManager(final S3AsyncClient client, final ThreadPoolExecutor threadPoolExecutor) {
		return S3TransferManager.builder()
			.s3Client(client)
			.executor(threadPoolExecutor)
			.build();
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket using the default per-item and API call attempt timeouts.
	 *
	 * @param client             The {@link S3AsyncClient} client
	 * @param threadPoolExecutor The thread pool executor
	 * @param sourceBucket       The source bucket
	 * @param sourceBaseKey      The base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket       The target bucket
	 * @param targetBaseKey      The base key in the target bucket (i.e. prefix for all paths)
	 * @param paths              The list of paths to copy
	 * @param errorHandler       The error handler to be called on copy errors. This handler will receive the cause exception and can throw
	 *                           a CompletionException to propagate the error or handle it in any other way
	 */
	@SuppressWarnings("unused")
	public static void copyObjects(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
								   String targetBucket, String targetBaseKey, List<String> paths, final Consumer<Throwable> errorHandler) {
		copyObjects(client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey, paths,
			errorHandler, DEFAULT_COPY_ITEM_TIMEOUT, DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket with configurable per-item and per-attempt timeouts.
	 */
	public static void copyObjects(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
								   String targetBucket, String targetBaseKey, List<String> paths, final Consumer<Throwable> errorHandler,
								   Duration itemTimeout, Duration apiCallAttemptTimeout) {
		List<CopyPathRequest> copyPaths = paths.stream()
			.map(s -> buildCopyPathRequest(s, errorHandler))
			.toList();
		copyObjectsResultAware(client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout);
	}

	private static CopyPathRequest buildCopyPathRequest(final String path, final Consumer<Throwable> errorHandler) {
		return new CopyPathRequest() {
			@Override
			public String getPath() {
				return path;
			}

			@Override
			public void fail(Throwable throwable) {
				errorHandler.accept(throwable);
			}
		};
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket, notifying each {@link CopyPathRequest} of its outcome,
	 * using the default per-item and per-attempt timeouts.
	 */
	public static void copyObjectsResultAware(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths) {
		copyObjectsResultAware(client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, DEFAULT_COPY_ITEM_TIMEOUT, DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket, notifying each {@link CopyPathRequest} of its outcome,
	 * with a per-item timeout and bounded in-flight concurrency so queued items do not time out before dispatch.
	 */
	public static void copyObjectsResultAware(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
											  Duration itemTimeout, Duration apiCallAttemptTimeout) {
		copyObjectsResultAware(client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout,
			resolveMaxConcurrency(threadPoolExecutor), DEFAULT_PROGRESS_LOG_INTERVAL);
	}

	static void copyObjectsResultAware(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
									   String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
									   Duration itemTimeout, Duration apiCallAttemptTimeout,
									   int maxConcurrency, Duration progressLogInterval) {
		if (copyPaths == null || copyPaths.isEmpty()) {
			return;
		}
		Duration effectiveItemTimeout = itemTimeout != null ? itemTimeout : DEFAULT_COPY_ITEM_TIMEOUT;
		if (effectiveItemTimeout.isZero() || effectiveItemTimeout.isNegative()) {
			throw new IllegalArgumentException("itemTimeout must be positive");
		}
		Duration effectiveAttemptTimeout = apiCallAttemptTimeout != null ? apiCallAttemptTimeout : DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT;
		if (effectiveAttemptTimeout.isZero() || effectiveAttemptTimeout.isNegative()) {
			throw new IllegalArgumentException("apiCallAttemptTimeout must be positive");
		}
		if (effectiveAttemptTimeout.compareTo(effectiveItemTimeout) > 0) {
			effectiveAttemptTimeout = effectiveItemTimeout;
		}
		int effectiveMaxConcurrency = Math.max(1, maxConcurrency);
		Duration effectiveProgressLogInterval = (progressLogInterval != null && !progressLogInterval.isZero() && !progressLogInterval.isNegative())
			? progressLogInterval : DEFAULT_PROGRESS_LOG_INTERVAL;

		long itemTimeoutNanos = effectiveItemTimeout.toNanos();
		long progressLogIntervalNanos = effectiveProgressLogInterval.toNanos();
		ReentrantLock lock = new ReentrantLock();
		Condition updateCondition = lock.newCondition();

		try (S3TransferManager transferManager = buildTransferManager(client, threadPoolExecutor)) {
			logger.debug("Copying {} objects from '{}' to '{}' (maxConcurrency={}, itemTimeout={}, apiCallAttemptTimeout={})",
				copyPaths.size(), sourceBucket, targetBucket, effectiveMaxConcurrency, effectiveItemTimeout, effectiveAttemptTimeout);

			List<InFlightCopy> inFlight = new ArrayList<>(Math.min(effectiveMaxConcurrency, copyPaths.size()));
			int nextIndex = 0;
			long lastProgressLogNanos = System.nanoTime();

			while (nextIndex < copyPaths.size() || !inFlight.isEmpty()) {
				if (Thread.interrupted()) {
					handleInterruption(inFlight, copyPaths, nextIndex, sourceBucket, targetBucket,
						new InterruptedException("Interrupted while copying objects from '" + sourceBucket + "' to '" + targetBucket + "'"));
					return;
				}

				while (inFlight.size() < effectiveMaxConcurrency && nextIndex < copyPaths.size()) {
					CopyPathRequest copyPath = copyPaths.get(nextIndex++);
					inFlight.add(dispatchCopy(sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
						copyPath, transferManager, effectiveAttemptTimeout, lock, updateCondition));
				}

				long now = System.nanoTime();
				long earliestDeadlineNanos = Long.MAX_VALUE;
				boolean settledAny = false;

				Iterator<InFlightCopy> it = inFlight.iterator();
				while (it.hasNext()) {
					InFlightCopy item = it.next();
					if (item.completed) {
						it.remove();
						settledAny = true;
						if (item.settled.compareAndSet(false, true)) {
							if (item.error == null) {
								logger.debug("Finished copying '{}' from '{}' to '{}' with result '{}'",
									item.path, sourceBucket, targetBucket,
									item.result != null && item.result.response() != null ? item.result.response().copyObjectResult() : null);
								item.request.complete();
							} else {
								logger.error("Failed to copy '{}' from '{}' to '{}'", item.path, sourceBucket, targetBucket, item.error);
								failItemOrAbort(item, item.error, inFlight);
							}
						}
					} else {
						long elapsedNanos = now - item.startedAtNanos;
						if (elapsedNanos >= itemTimeoutNanos) {
							it.remove();
							settledAny = true;
							cancelCopy(item);
							if (item.settled.compareAndSet(false, true)) {
								logger.error("Timed out after {} copying '{}' from '{}' to '{}'",
									effectiveItemTimeout, item.path, sourceBucket, targetBucket);
								TimeoutException timeoutException = new TimeoutException(
									String.format("Timed out after %s copying '%s' from '%s' to '%s'",
										effectiveItemTimeout, item.path, sourceBucket, targetBucket));
								failItemOrAbort(item, timeoutException, inFlight);
							}
						} else {
							long remainingNanos = itemTimeoutNanos - elapsedNanos;
							if (remainingNanos < earliestDeadlineNanos) {
								earliestDeadlineNanos = remainingNanos;
							}
						}
					}
				}

				if (inFlight.isEmpty()) {
					continue;
				}

				// If we freed slots and there are still pending items, dispatch immediately before waiting
				if (settledAny && nextIndex < copyPaths.size()) {
					continue;
				}

				now = System.nanoTime();
				long sinceLastLogNanos = now - lastProgressLogNanos;
				if (sinceLastLogNanos >= progressLogIntervalNanos) {
					logInFlightProgress(inFlight, copyPaths.size() - nextIndex, sourceBucket, targetBucket, now);
					lastProgressLogNanos = now;
					sinceLastLogNanos = 0;
				}

				long waitNanos = Math.min(earliestDeadlineNanos, progressLogIntervalNanos - sinceLastLogNanos);
				if (waitNanos <= 0) {
					continue;
				}

				lock.lock();
				try {
					if (!hasCompleted(inFlight)) {
						updateCondition.awaitNanos(waitNanos);
					}
				} catch (InterruptedException e) {
					handleInterruption(inFlight, copyPaths, nextIndex, sourceBucket, targetBucket, e);
					return;
				} finally {
					lock.unlock();
				}
			}

			logger.debug("Finished copying {} objects from '{}' to '{}'", copyPaths.size(), sourceBucket, targetBucket);
		}
	}

	private static int resolveMaxConcurrency(ThreadPoolExecutor threadPoolExecutor) {
		if (threadPoolExecutor == null) {
			return DEFAULT_MAX_CONCURRENCY;
		}
		int maxPoolSize = threadPoolExecutor.getMaximumPoolSize();
		if (maxPoolSize <= 0) {
			return DEFAULT_MAX_CONCURRENCY;
		}
		return Math.min(maxPoolSize, DEFAULT_MAX_CONCURRENCY);
	}

	private static void failItemOrAbort(InFlightCopy item, Throwable error, List<InFlightCopy> remainingInFlight) {
		try {
			item.request.fail(error);
		} catch (RuntimeException e) {
			cancelAll(remainingInFlight);
			throw e;
		}
	}

	private static void handleInterruption(List<InFlightCopy> inFlight, List<CopyPathRequest> copyPaths, int nextIndex,
										   String sourceBucket, String targetBucket, InterruptedException interruptedException) {
		Thread.currentThread().interrupt();
		int pendingCount = copyPaths.size() - nextIndex;
		logger.error("Interrupted while copying objects from '{}' to '{}'; cancelling {} in-flight and {} pending copies",
			sourceBucket, targetBucket, inFlight.size(), pendingCount);

		cancelAll(inFlight);

		RuntimeException firstFailure = null;
		for (InFlightCopy item : inFlight) {
			if (item.settled.compareAndSet(false, true)) {
				try {
					item.request.fail(interruptedException);
				} catch (RuntimeException e) {
					if (firstFailure == null) {
						firstFailure = e;
					}
				}
			}
		}
		for (int i = nextIndex; i < copyPaths.size(); i++) {
			try {
				copyPaths.get(i).fail(interruptedException);
			} catch (RuntimeException e) {
				if (firstFailure == null) {
					firstFailure = e;
				}
			}
		}
		if (firstFailure != null) {
			throw firstFailure;
		}
	}

	private static void cancelAll(List<InFlightCopy> inFlight) {
		for (InFlightCopy item : inFlight) {
			cancelCopy(item);
		}
	}

	private static void cancelCopy(InFlightCopy item) {
		if (item.copy != null) {
			CompletableFuture<CompletedCopy> future = item.copy.completionFuture();
			if (future != null) {
				future.cancel(true);
			}
		}
	}

	private static boolean hasCompleted(List<InFlightCopy> inFlight) {
		for (InFlightCopy item : inFlight) {
			if (item.completed) {
				return true;
			}
		}
		return false;
	}

	private static void logInFlightProgress(List<InFlightCopy> inFlight, int pendingCount,
											String sourceBucket, String targetBucket, long now) {
		long longestElapsedNanos = 0;
		List<String> samplePaths = new ArrayList<>(Math.min(inFlight.size(), MAX_LOGGED_IN_FLIGHT_PATHS));
		for (InFlightCopy item : inFlight) {
			long elapsed = now - item.startedAtNanos;
			if (elapsed > longestElapsedNanos) {
				longestElapsedNanos = elapsed;
			}
			if (samplePaths.size() < MAX_LOGGED_IN_FLIGHT_PATHS) {
				samplePaths.add(item.path);
			}
		}
		int remaining = inFlight.size() + pendingCount;
		long longestSeconds = TimeUnit.NANOSECONDS.toSeconds(longestElapsedNanos);
		logger.warn("Still copying objects from '{}' to '{}': {} remaining ({} in-flight, longest running {}s, sample in-flight paths: {})",
			sourceBucket, targetBucket, remaining, inFlight.size(), longestSeconds, samplePaths);
	}

	/**
	 * Convenience handler to ignore NoSuchKeyException. It will throw a CompletionException for any other exception type.
	 * The error may be wrapped in a CompletionException (as it is when received from a CompletableFuture), so the cause
	 * is checked in that case.
	 *
	 * @return handler that ignores NoSuchKeyException
	 */
	@SuppressWarnings("unused")
	public static Consumer<Throwable> ignoreMissingObject() {
		return e -> {
			Throwable cause = (e instanceof CompletionException && e.getCause() != null) ? e.getCause() : e;
			if (!(cause instanceof NoSuchKeyException)) {
				throw new CompletionException(e);
			}
		};
	}

	private static InFlightCopy dispatchCopy(final String sourceBucket, final String sourceBaseKey,
											 final String targetBucket, final String targetBaseKey,
											 final CopyPathRequest copyPath, final S3TransferManager transferManager,
											 final Duration apiCallAttemptTimeout,
											 final ReentrantLock lock, final Condition updateCondition) {
		String path = copyPath.getPath();
		logger.debug("Copying '{}' from '{}' to '{}'", path, sourceBucket, targetBucket);
		String sourceKey = s3KeyFromPath(sourceBaseKey, path);
		String targetKey = s3KeyFromPath(targetBaseKey, path);
		CopyObjectRequest copyObjectRequest = CopyObjectRequest.builder()
			.sourceBucket(sourceBucket)
			.sourceKey(sourceKey)
			.destinationBucket(targetBucket)
			.destinationKey(targetKey)
			.overrideConfiguration(b -> b.apiCallAttemptTimeout(apiCallAttemptTimeout))
			.build();
		CopyRequest copyRequest = CopyRequest.builder()
			.copyObjectRequest(copyObjectRequest)
			.build();
		long startedAtNanos = System.nanoTime();
		try {
			Copy copy = transferManager.copy(copyRequest);
			InFlightCopy item = new InFlightCopy(copyPath, path, copy, startedAtNanos);
			copy.completionFuture().whenComplete((completedCopy, throwable) -> {
				item.recordOutcome(completedCopy, throwable);
				lock.lock();
				try {
					updateCondition.signalAll();
				} finally {
					lock.unlock();
				}
			});
			return item;
		} catch (Throwable throwable) {
			InFlightCopy item = new InFlightCopy(copyPath, path, null, startedAtNanos);
			item.recordOutcome(null, throwable);
			return item;
		}
	}

	private static final class InFlightCopy {
		final CopyPathRequest request;
		final String path;
		final Copy copy;
		final long startedAtNanos;
		final AtomicBoolean settled = new AtomicBoolean(false);
		volatile boolean completed;
		CompletedCopy result;
		Throwable error;

		InFlightCopy(CopyPathRequest request, String path, Copy copy, long startedAtNanos) {
			this.request = request;
			this.path = path;
			this.copy = copy;
			this.startedAtNanos = startedAtNanos;
		}

		void recordOutcome(CompletedCopy completedCopy, Throwable throwable) {
			this.result = completedCopy;
			this.error = throwable;
			this.completed = true;
		}
	}

	/**
	 * Form a S3 key from a base key and a path
	 *
	 * @param baseKey the base key
	 * @param path    the path
	 * @return s3 key format
	 */
	public static String s3KeyFromPath(String baseKey, String path) {
		String s3Key = StringUtils.appendIfMissing(baseKey, DELIMITER) + StringUtils.stripStart(path, DELIMITER);
		return StringUtils.stripStart(s3Key, DELIMITER);
	}

	/**
	 * Represent a request to copy a path between S3 buckets, providing fail() and complete() methods
	 * to notify about the result of the operation
	 * Notice that bucket and path prefix are not part of this object
	 */
	public interface CopyPathRequest {
		String getPath();

		default void fail(Throwable throwable) {
		}

		default void complete() {
		}
	}

}
