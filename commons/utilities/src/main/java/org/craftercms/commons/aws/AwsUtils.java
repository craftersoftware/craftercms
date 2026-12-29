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
import java.util.function.Supplier;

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
	 * Default maximum number of concurrent in-flight S3 copy requests per batch.
	 */
	public static final int DEFAULT_MAX_CONCURRENCY = 32;

	/**
	 * Default number of consecutive per-item timeouts after which the remaining copies in a batch are failed.
	 */
	public static final int DEFAULT_MAX_CONSECUTIVE_TIMEOUTS = 5;

	private static final Duration DEFAULT_PROGRESS_LOG_INTERVAL = Duration.ofSeconds(60);
	private static final int MAX_LOGGED_IN_FLIGHT_PATHS = 5;

	/**
	 * Builder for the Netty HTTP client of {@link S3AsyncClient}s. Uses Netty's pooled allocator instead of the
	 * Netty 4.2 default {@code AdaptiveByteBufAllocator}, whose pooled segments can overrun into neighboring
	 * buffers under concurrent allocation and release (CVE-2026-147409).
	 *
	 * @return a new {@link NettyNioAsyncHttpClient.Builder} using the pooled allocator
	 */
	public static NettyNioAsyncHttpClient.Builder nettyHttpClientBuilder() {
		return NettyNioAsyncHttpClient.builder()
			.putChannelOption(ChannelOption.ALLOCATOR, PooledByteBufAllocator.DEFAULT);
	}

	/**
	 * Builds the {@link S3TransferManager} using the shared {@link ExecutorService}
	 *
	 * @param client the {@link S3AsyncClient} client
	 * @return a new {@link S3TransferManager} for the given client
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
	 * @return a new {@link S3TransferManager} for the given client and executor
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
	 *
	 * @param client                the {@link S3AsyncClient} client
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param paths                 the list of paths to copy
	 * @param errorHandler          the handler called with the cause of each copy error; it may throw a {@link CompletionException} to
	 *                              propagate the error
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	public static void copyObjects(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
								   String targetBucket, String targetBaseKey, List<String> paths, final Consumer<Throwable> errorHandler,
								   Duration itemTimeout, Duration apiCallAttemptTimeout) {
		copyObjects(() -> client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey, paths,
			errorHandler, itemTimeout, apiCallAttemptTimeout);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket using the default timeouts and a supplied client.
	 * The supplier is called periodically to keep a cached client alive while the copies run.
	 *
	 * @param clientSupplier     the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                           keep a cached client alive
	 * @param threadPoolExecutor the thread pool executor
	 * @param sourceBucket       the source bucket
	 * @param sourceBaseKey      the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket       the target bucket
	 * @param targetBaseKey      the base key in the target bucket (i.e. prefix for all paths)
	 * @param paths              the list of paths to copy
	 * @param errorHandler       the handler called with the cause of each copy error; it may throw a {@link CompletionException} to
	 *                           propagate the error
	 */
	public static void copyObjects(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
								   String targetBucket, String targetBaseKey, List<String> paths, final Consumer<Throwable> errorHandler) {
		copyObjects(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey, paths,
			errorHandler, DEFAULT_COPY_ITEM_TIMEOUT, DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket with configurable timeouts and a supplied client.
	 * The supplier is called periodically to keep a cached client alive while the copies run.
	 *
	 * @param clientSupplier        the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                              keep a cached client alive
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param paths                 the list of paths to copy
	 * @param errorHandler          the handler called with the cause of each copy error; it may throw a {@link CompletionException} to
	 *                              propagate the error
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	public static void copyObjects(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
								   String targetBucket, String targetBaseKey, List<String> paths, final Consumer<Throwable> errorHandler,
								   Duration itemTimeout, Duration apiCallAttemptTimeout) {
		List<CopyPathRequest> copyPaths = paths.stream()
			.map(s -> buildCopyPathRequest(s, errorHandler))
			.toList();
		copyObjectsResultAware(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket with configurable timeouts and a supplied client.
	 * The supplier is called periodically to keep a cached client alive while the copies run.
	 *
	 * @param clientSupplier        the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                              keep a cached client alive
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param paths                 the list of paths to copy
	 * @param errorHandler          the handler called with the cause of each copy error; it may throw a {@link CompletionException} to
	 *                              propagate the error
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @param maxConcurrency         the maximum number of copies in flight at once; must be positive
	 * @param maxConsecutiveTimeouts the number of consecutive per-item timeouts after which the remaining copies are failed;
	 *                               a successful copy resets the count; must be positive
	 * @throws IllegalArgumentException if a timeout, {@code maxConcurrency} or {@code maxConsecutiveTimeouts} is zero or negative
	 */
	public static void copyObjects(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
								   String targetBucket, String targetBaseKey, List<String> paths, final Consumer<Throwable> errorHandler,
								   Duration itemTimeout, Duration apiCallAttemptTimeout,
								int maxConcurrency, int maxConsecutiveTimeouts) {
		List<CopyPathRequest> copyPaths = paths.stream()
			.map(s -> buildCopyPathRequest(s, errorHandler))
			.toList();
		copyObjectsResultAware(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout, maxConcurrency, maxConsecutiveTimeouts);
	}

	/**
	 * Builds a copy request that forwards copy errors to the given handler.
	 *
	 * @param path         the path of the object to copy
	 * @param errorHandler the handler called with the cause of a copy error
	 * @return a {@link CopyPathRequest} for the given path
	 */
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
	 *
	 * @param client             the {@link S3AsyncClient} client
	 * @param threadPoolExecutor the thread pool executor
	 * @param sourceBucket       the source bucket
	 * @param sourceBaseKey      the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket       the target bucket
	 * @param targetBaseKey      the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths          the copy requests to notify of the outcome of each copy
	 */
	public static void copyObjectsResultAware(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths) {
		copyObjectsResultAware(client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, DEFAULT_COPY_ITEM_TIMEOUT, DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket, notifying each {@link CopyPathRequest} of its outcome,
	 * with a per-item timeout and bounded in-flight concurrency so queued items do not time out before dispatch.
	 *
	 * @param client                the {@link S3AsyncClient} client
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths             the copy requests to notify of the outcome of each copy
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	public static void copyObjectsResultAware(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
											  Duration itemTimeout, Duration apiCallAttemptTimeout) {
		copyObjectsResultAware(() -> client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket, notifying each {@link CopyPathRequest} of its outcome,
	 * using the default timeouts and a supplied client.
	 *
	 * @param clientSupplier     the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                           keep a cached client alive
	 * @param threadPoolExecutor the thread pool executor
	 * @param sourceBucket       the source bucket
	 * @param sourceBaseKey      the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket       the target bucket
	 * @param targetBaseKey      the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths          the copy requests to notify of the outcome of each copy
	 */
	public static void copyObjectsResultAware(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths) {
		copyObjectsResultAware(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, DEFAULT_COPY_ITEM_TIMEOUT, DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket, notifying each {@link CopyPathRequest} of its outcome,
	 * with a per-item timeout and bounded in-flight concurrency. The supplier is called periodically to keep a cached
	 * client alive while the copies run.
	 *
	 * @param clientSupplier        the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                              keep a cached client alive
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths             the copy requests to notify of the outcome of each copy
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	public static void copyObjectsResultAware(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
											  Duration itemTimeout, Duration apiCallAttemptTimeout) {
		copyObjectsResultAware(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout,
			DEFAULT_MAX_CONCURRENCY, DEFAULT_PROGRESS_LOG_INTERVAL);
	}

	/**
	 * Copy a list of objects from a source bucket to a target bucket, notifying each {@link CopyPathRequest} of its outcome,
	 * with a per-item timeout and bounded in-flight concurrency. The supplier is called periodically to keep a cached
	 * client alive while the copies run.
	 *
	 * @param clientSupplier        the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                              keep a cached client alive
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths             the copy requests to notify of the outcome of each copy
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @param maxConcurrency         the maximum number of copies in flight at once; must be positive
	 * @param maxConsecutiveTimeouts the number of consecutive per-item timeouts after which the remaining copies are failed;
	 *                               a successful copy resets the count; must be positive
	 * @throws IllegalArgumentException if a timeout, {@code maxConcurrency} or {@code maxConsecutiveTimeouts} is zero or negative
	 */
	public static void copyObjectsResultAware(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
											  String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
											  Duration itemTimeout, Duration apiCallAttemptTimeout,
											int maxConcurrency, int maxConsecutiveTimeouts) {
		if (maxConcurrency <= 0) {
			throw new IllegalArgumentException("maxConcurrency must be positive");
		}
		if (maxConsecutiveTimeouts <= 0) {
			throw new IllegalArgumentException("maxConsecutiveTimeouts must be positive");
		}
		copyObjectsResultAware(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout, maxConcurrency, maxConsecutiveTimeouts,
			DEFAULT_PROGRESS_LOG_INTERVAL);
	}

	/**
	 * Copies objects using the given client, with configurable concurrency and progress logging interval.
	 *
	 * @param client                the {@link S3AsyncClient} client
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths             the copy requests to notify of the outcome of each copy
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @param maxConcurrency        the maximum number of copies in flight at once; values less than 1 are treated as 1
	 * @param progressLogInterval   the interval for logging warnings about unfinished copies and refreshing the client; {@code null}, zero
	 *                              or negative values use the default of 60 seconds
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	static void copyObjectsResultAware(S3AsyncClient client, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
									   String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
									   Duration itemTimeout, Duration apiCallAttemptTimeout,
									   int maxConcurrency, Duration progressLogInterval) {
		copyObjectsResultAware(() -> client, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout, maxConcurrency, progressLogInterval);
	}

	/**
	 * Copies objects using a sliding window of in-flight copies and the default limit of consecutive timeouts. Each item's timeout starts when the item is dispatched.
	 * Timed-out copies are cancelled and their requests are failed with a {@link TimeoutException}.
	 * If the calling thread is interrupted, the remaining copies are cancelled, unfinished requests are failed,
	 * and the thread's interrupt status is restored.
	 *
	 * @param clientSupplier        the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                              keep a cached client alive
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths             the copy requests to notify of the outcome of each copy
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @param maxConcurrency        the maximum number of copies in flight at once; values less than 1 are treated as 1
	 * @param progressLogInterval   the interval for logging warnings about unfinished copies and refreshing the client; {@code null}, zero
	 *                              or negative values use the default of 60 seconds
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	static void copyObjectsResultAware(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
									   String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
									   Duration itemTimeout, Duration apiCallAttemptTimeout,
									   int maxConcurrency, Duration progressLogInterval) {
		copyObjectsResultAware(clientSupplier, threadPoolExecutor, sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
			copyPaths, itemTimeout, apiCallAttemptTimeout, maxConcurrency, DEFAULT_MAX_CONSECUTIVE_TIMEOUTS,
			progressLogInterval);
	}

	/**
	 * Copies objects using a sliding window of in-flight copies. Each item's timeout starts when the item is dispatched.
	 * Timed-out copies are cancelled and their requests are failed with a {@link TimeoutException}.
	 * If the calling thread is interrupted, the remaining copies are cancelled, unfinished requests are failed,
	 * and the thread's interrupt status is restored.
	 *
	 * @param clientSupplier        the supplier of the {@link S3AsyncClient}; called to start the copies and periodically while they run to
	 *                              keep a cached client alive
	 * @param threadPoolExecutor    the thread pool executor
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPaths             the copy requests to notify of the outcome of each copy
	 * @param itemTimeout           the timeout for each item, starting when the item is dispatched; {@code null} uses
	 *                              {@link #DEFAULT_COPY_ITEM_TIMEOUT}
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @param maxConcurrency        the maximum number of copies in flight at once; values less than 1 are treated as 1
	 * @param progressLogInterval   the interval for logging warnings about unfinished copies and refreshing the client; {@code null}, zero
	 *                              or negative values use the default of 60 seconds
	 * @param maxConsecutiveTimeouts the number of consecutive per-item timeouts after which the remaining copies are failed
	 * @throws IllegalArgumentException if either timeout is zero or negative
	 */
	static void copyObjectsResultAware(Supplier<S3AsyncClient> clientSupplier, ThreadPoolExecutor threadPoolExecutor, String sourceBucket, String sourceBaseKey,
									   String targetBucket, String targetBaseKey, List<CopyPathRequest> copyPaths,
									   Duration itemTimeout, Duration apiCallAttemptTimeout,
									   int maxConcurrency, int maxConsecutiveTimeouts, Duration progressLogInterval) {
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

		try (S3TransferManager transferManager = buildTransferManager(clientSupplier.get(), threadPoolExecutor)) {
			logger.debug("Copying {} objects from '{}' to '{}' (maxConcurrency={}, itemTimeout={}, apiCallAttemptTimeout={})",
				copyPaths.size(), sourceBucket, targetBucket, effectiveMaxConcurrency, effectiveItemTimeout, effectiveAttemptTimeout);

			List<InFlightCopy> inFlight = new ArrayList<>(Math.min(effectiveMaxConcurrency, copyPaths.size()));
			List<InFlightCopy> dispatched = new ArrayList<>();
			boolean[] pendingNotified = new boolean[copyPaths.size()];
			int nextIndex = 0;
			int consecutiveTimeouts = 0;
			long lastProgressLogNanos = System.nanoTime();
			long lastClientAccessNanos = lastProgressLogNanos;

			try {
				while (nextIndex < copyPaths.size() || !inFlight.isEmpty()) {
					if (Thread.interrupted()) {
						handleInterruption(inFlight, dispatched, copyPaths, pendingNotified, sourceBucket, targetBucket,
							new InterruptedException("Interrupted while copying objects from '" + sourceBucket + "' to '" + targetBucket + "'"));
						return;
					}

					// Refresh the cached client's idle timer even when the batch keeps making progress
					long currentNanos = System.nanoTime();
					if (currentNanos - lastClientAccessNanos >= progressLogIntervalNanos) {
						clientSupplier.get();
						lastClientAccessNanos = currentNanos;
					}

					long now = System.nanoTime();
					long earliestDeadlineNanos = Long.MAX_VALUE;

					Iterator<InFlightCopy> it = inFlight.iterator();
					while (it.hasNext()) {
						InFlightCopy item = it.next();
						if (item.completed) {
							it.remove();
							if (item.settled.compareAndSet(false, true)) {
								if (item.error == null) {
									logger.debug("Finished copying '{}' from '{}' to '{}' with result '{}'",
										item.path, sourceBucket, targetBucket,
										item.result != null && item.result.response() != null ? item.result.response().copyObjectResult() : null);
									consecutiveTimeouts = 0;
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
								cancelCopy(item);
								if (item.settled.compareAndSet(false, true)) {
									logger.error("Timed out after {} copying '{}' from '{}' to '{}'",
										effectiveItemTimeout, item.path, sourceBucket, targetBucket);
									TimeoutException timeoutException = new TimeoutException(
										String.format("Timed out after %s copying '%s' from '%s' to '%s'",
											effectiveItemTimeout, item.path, sourceBucket, targetBucket));
									consecutiveTimeouts++;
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

					if (consecutiveTimeouts >= maxConsecutiveTimeouts) {
						int remaining = inFlight.size() + copyPaths.size() - nextIndex;
						if (remaining > 0) {
							logger.warn("Stopping copying objects from '{}' to '{}' after {} consecutive timeouts; failing {} remaining copies",
								sourceBucket, targetBucket, consecutiveTimeouts, remaining);
							TimeoutException abortException = new TimeoutException(String.format(
								"Stopped copying objects from '%s' to '%s' after %d consecutive timeouts",
								sourceBucket, targetBucket, consecutiveTimeouts));
							RuntimeException failure = failUnfinished(inFlight, dispatched, copyPaths, pendingNotified,
								abortException, null);
							if (failure != null) {
								throw failure;
							}
						}
						break;
					}

					// Fill free slots only after processing existing copies, so a batch that reached the timeout limit
					// does not dispatch additional copies
					while (inFlight.size() < effectiveMaxConcurrency && nextIndex < copyPaths.size()) {
						CopyPathRequest copyPath = copyPaths.get(nextIndex++);
						InFlightCopy item = dispatchCopy(sourceBucket, sourceBaseKey, targetBucket, targetBaseKey,
							copyPath, transferManager, effectiveAttemptTimeout, lock, updateCondition);
						inFlight.add(item);
						dispatched.add(item);
						earliestDeadlineNanos = Math.min(earliestDeadlineNanos,
							itemTimeoutNanos - (System.nanoTime() - item.startedAtNanos));
					}

					if (inFlight.isEmpty()) {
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
						handleInterruption(inFlight, dispatched, copyPaths, pendingNotified, sourceBucket, targetBucket, e);
						return;
					} finally {
						lock.unlock();
					}
				}

			} catch (Throwable e) {
				failUnfinished(inFlight, dispatched, copyPaths, pendingNotified, e, e);
				throw e;
			}

			logger.debug("Finished copying {} objects from '{}' to '{}'", copyPaths.size(), sourceBucket, targetBucket);
		}
	}

	/**
	 * Notifies a copy request that its copy failed. If the notification throws, cancels the remaining in-flight copies
	 * and rethrows the exception.
	 *
	 * @param item              the copy that failed
	 * @param error             the error that caused the copy to fail
	 * @param remainingInFlight the other copies still in flight
	 */
	private static void failItemOrAbort(InFlightCopy item, Throwable error, List<InFlightCopy> remainingInFlight) {
		try {
			item.request.fail(error);
		} catch (RuntimeException e) {
			cancelAll(remainingInFlight);
			throw e;
		}
	}

	/**
	 * Restores the current thread's interrupt status, cancels in-flight copies and fails all unfinished requests.
	 * If any failure notification throws, the remaining requests are still notified and the first exception is then rethrown.
	 *
	 * @param inFlight             the copies still in flight
	 * @param dispatched           all copies dispatched in the batch
	 * @param copyPaths            all copy requests in the batch
	 * @param pendingNotified      tracks which undispatched requests have been notified of a failure
	 * @param sourceBucket         the source bucket
	 * @param targetBucket         the target bucket
	 * @param interruptedException the exception describing the interruption
	 */
	private static void handleInterruption(List<InFlightCopy> inFlight, List<InFlightCopy> dispatched,
										   List<CopyPathRequest> copyPaths, boolean[] pendingNotified,
										   String sourceBucket, String targetBucket, InterruptedException interruptedException) {
		Thread.currentThread().interrupt();
		int pendingCount = copyPaths.size() - dispatched.size();
		logger.error("Interrupted while copying objects from '{}' to '{}'; cancelling {} in-flight and {} pending copies",
			sourceBucket, targetBucket, inFlight.size(), pendingCount);

		RuntimeException failure = failUnfinished(inFlight, dispatched, copyPaths, pendingNotified,
			interruptedException, null);
		if (failure != null) {
			throw failure;
		}
	}

	/**
	 * Cancels in-flight copies and fails every request that has not yet been notified of an outcome.
	 * All remaining requests are notified even if some notifications throw.
	 *
	 * @param inFlight        the copies still in flight
	 * @param dispatched      all copies dispatched in the batch
	 * @param copyPaths       all copy requests in the batch
	 * @param pendingNotified tracks which undispatched requests have been notified of a failure
	 * @param cause           the failure reported to unfinished requests
	 * @param original        the exception that caused an unexpected exit, to which cleanup errors are added as suppressed
	 *                        exceptions, or {@code null} to return cleanup errors to the caller
	 * @return the first failure raised by a notification when {@code original} is {@code null}, otherwise {@code null}
	 */
	private static RuntimeException failUnfinished(List<InFlightCopy> inFlight, List<InFlightCopy> dispatched,
												   List<CopyPathRequest> copyPaths, boolean[] pendingNotified,
												   Throwable cause, Throwable original) {
		List<RuntimeException> failures = new ArrayList<>();
		for (InFlightCopy item : inFlight) {
			try {
				cancelCopy(item);
			} catch (RuntimeException e) {
				failures.add(e);
			}
		}
		inFlight.clear();
		for (InFlightCopy item : dispatched) {
			if (item.settled.compareAndSet(false, true)) {
				try {
					item.request.fail(cause);
				} catch (RuntimeException e) {
					failures.add(e);
				}
			}
		}
		for (int i = dispatched.size(); i < copyPaths.size(); i++) {
			if (!pendingNotified[i]) {
				pendingNotified[i] = true;
				try {
					copyPaths.get(i).fail(cause);
				} catch (RuntimeException e) {
					failures.add(e);
				}
			}
		}
		if (failures.isEmpty()) {
			return null;
		}
		if (original != null) {
			for (RuntimeException failure : failures) {
				if (failure != original) {
					original.addSuppressed(failure);
				}
			}
			return null;
		}
		RuntimeException first = failures.get(0);
		for (int i = 1; i < failures.size(); i++) {
			if (failures.get(i) != first) {
				first.addSuppressed(failures.get(i));
			}
		}
		return first;
	}

	/**
	 * Cancels all of the given copies.
	 *
	 * @param inFlight the copies to cancel
	 */
	private static void cancelAll(List<InFlightCopy> inFlight) {
		for (InFlightCopy item : inFlight) {
			cancelCopy(item);
		}
	}

	/**
	 * Cancels the completion future of a copy, if the copy was started.
	 *
	 * @param item the copy to cancel
	 */
	private static void cancelCopy(InFlightCopy item) {
		if (item.copy != null) {
			CompletableFuture<CompletedCopy> future = item.copy.completionFuture();
			if (future != null) {
				future.cancel(true);
			}
		}
	}

	/**
	 * Checks whether any of the given copies has finished.
	 *
	 * @param inFlight the copies to check
	 * @return {@code true} if at least one copy has finished
	 */
	private static boolean hasCompleted(List<InFlightCopy> inFlight) {
		for (InFlightCopy item : inFlight) {
			if (item.completed) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Logs a warning with the number of remaining copies and a sample of the paths still in flight.
	 *
	 * @param inFlight     the copies still in flight
	 * @param pendingCount the number of copies not yet dispatched
	 * @param sourceBucket the source bucket
	 * @param targetBucket the target bucket
	 * @param now          the current time in nanoseconds, as returned by {@link System#nanoTime()}
	 */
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

	/**
	 * Starts copying a single object and registers a callback that wakes the waiting thread when the copy finishes.
	 * If starting the copy throws, the returned item records that error.
	 *
	 * @param sourceBucket          the source bucket
	 * @param sourceBaseKey         the base key in the source bucket (i.e. prefix for all paths)
	 * @param targetBucket          the target bucket
	 * @param targetBaseKey         the base key in the target bucket (i.e. prefix for all paths)
	 * @param copyPath              the request for the object to copy
	 * @param transferManager       the transfer manager used to start the copy
	 * @param apiCallAttemptTimeout the timeout for each SDK attempt of a copy request; {@code null} uses
	 *                              {@link #DEFAULT_COPY_API_CALL_ATTEMPT_TIMEOUT}, and values greater than the item timeout are reduced to it
	 * @param lock                  the lock guarding the condition used to wake the waiting thread
	 * @param updateCondition       the condition signaled when the copy finishes
	 * @return the state of the dispatched copy
	 */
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

	/**
	 * Holds the state of a dispatched copy and ensures that its request is notified only once.
	 */
	private static final class InFlightCopy {
		final CopyPathRequest request;
		final String path;
		final Copy copy;
		final long startedAtNanos;
		final AtomicBoolean settled = new AtomicBoolean(false);
		volatile boolean completed;
		CompletedCopy result;
		Throwable error;

		/**
		 * Creates the state for a dispatched copy.
		 *
		 * @param request        the copy request
		 * @param path           the path of the object to copy
		 * @param copy           the transfer manager copy, or {@code null} if the copy could not be started
		 * @param startedAtNanos the time the copy was dispatched, in nanoseconds
		 */
		InFlightCopy(CopyPathRequest request, String path, Copy copy, long startedAtNanos) {
			this.request = request;
			this.path = path;
			this.copy = copy;
			this.startedAtNanos = startedAtNanos;
		}

		/**
		 * Records the outcome of a copy and marks it as finished.
		 *
		 * @param completedCopy the completed copy, or {@code null} if the copy failed
		 * @param throwable     the error that caused the copy to fail, or {@code null} if it succeeded
		 */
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
		/**
		 * Returns the path of the object to copy.
		 *
		 * @return the path of the object to copy
		 */
		String getPath();

		/**
		 * Called when copying the object fails, times out or is interrupted. The default implementation does nothing.
		 *
		 * @param throwable the cause of the failure
		 */
		default void fail(Throwable throwable) {
		}

		/**
		 * Called when the object has been copied successfully. The default implementation does nothing.
		 */
		default void complete() {
		}
	}

}
