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

package org.craftercms.deployer.impl.processors.aws;

import org.apache.commons.collections4.CollectionUtils;
import org.apache.commons.collections4.ListUtils;
import org.apache.commons.configuration2.Configuration;
import org.craftercms.commons.config.ConfigurationException;
import org.craftercms.deployer.api.ChangeSet;
import org.craftercms.deployer.api.Deployment;
import org.craftercms.deployer.api.ProcessorExecution;
import org.craftercms.deployer.api.exceptions.DeployerException;
import org.craftercms.deployer.utils.aws.AwsS3Utils;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.*;
import software.amazon.awssdk.transfer.s3.S3TransferManager;
import software.amazon.awssdk.transfer.s3.model.FileUpload;
import software.amazon.awssdk.transfer.s3.model.UploadFileRequest;

import java.beans.ConstructorProperties;
import java.io.FileNotFoundException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Collectors;

import static java.lang.String.format;
import static org.craftercms.commons.config.ConfigUtils.getBooleanProperty;
import static org.craftercms.commons.config.ConfigUtils.getIntegerProperty;
import static org.craftercms.commons.config.ConfigUtils.getLongProperty;

/**
 * Implementation of {@link org.craftercms.deployer.api.DeploymentProcessor} that syncs files to an AWS S3 Bucket.
 * A processor instance can be configured with the following YAML properties:
 *
 * <ul>
 *     <li><strong>ignoreBlobs:</strong> Indicates if blob files should not be uploaded to S3. (defaults to true)</li>
 *     <li>
 *         <strong>uploadTimeoutSeconds:</strong> The maximum amount of seconds to wait for a single file upload to S3
 *         to complete, counted from the moment the upload starts. If the upload doesn't complete within this time, it is
 *         cancelled and the deployment fails. (defaults to 300)
 *     </li>
 *     <li>
 *         <strong>uploadMaxConsecutiveTimeouts:</strong> The number of consecutive upload timeouts after which the
 *         remaining queued uploads are not started and the deployment fails. A successful upload resets the count.
 *         (defaults to 5)
 *     </li>
 * </ul>
 *
 * @author joseross
 * @since 3.1.0
 */
public class S3SyncProcessor extends AbstractS3Processor {

	public static final String CONFIG_KEY_IGNORE_BLOBS = "ignoreBlobs";

	public static final String CONFIG_KEY_UPLOAD_TIMEOUT_SECONDS = "uploadTimeoutSeconds";

	/**
	 * Default value for {@link #CONFIG_KEY_UPLOAD_TIMEOUT_SECONDS}
	 */
	public static final long DEFAULT_UPLOAD_TIMEOUT_SECONDS = 300;

	public static final String CONFIG_KEY_UPLOAD_MAX_CONSECUTIVE_TIMEOUTS = "uploadMaxConsecutiveTimeouts";

	/**
	 * Default value for {@link #CONFIG_KEY_UPLOAD_MAX_CONSECUTIVE_TIMEOUTS}
	 */
	public static final int DEFAULT_MAX_CONSECUTIVE_TIMEOUTS = 5;

	/**
	 * Name of the {@link Deployment} param that holds the {@code Set<String>} of repository paths whose upload to
	 * S3 completed successfully during the deployment
	 */
	public static final String UPLOADED_FILES_PARAM_NAME = "s3SyncUploadedFiles";

	/**
	 * Name of the {@link Deployment} param that holds the {@code Set<String>} of repository paths whose deletion from
	 * S3 completed successfully during the deployment
	 */
	public static final String DELETED_FILES_PARAM_NAME = "s3SyncDeletedFiles";

	/**
	 * URL for the local git repository
	 */
	protected String localRepoUrl;

	/**
	 * The extension used for blob files in the repository
	 */
	protected String blobExtension;

	/**
	 * Indicates if blob files should not be uploaded to S3
	 */
	protected boolean ignoreBlobs;

	/**
	 * Maximum time in seconds to wait for a single file upload to S3 to complete
	 */
	protected long uploadTimeoutSeconds = DEFAULT_UPLOAD_TIMEOUT_SECONDS;

	/**
	 * Number of consecutive upload timeouts after which the remaining queued uploads in a batch are failed
	 */
	protected int uploadMaxConsecutiveTimeouts = DEFAULT_MAX_CONSECUTIVE_TIMEOUTS;

	@ConstructorProperties({"threadPoolTaskExecutor", "localRepoUrl", "blobExtension"})
	public S3SyncProcessor(ThreadPoolTaskExecutor threadPoolTaskExecutor, String localRepoUrl, String blobExtension) {
		super(threadPoolTaskExecutor);
		this.localRepoUrl = localRepoUrl;
		this.blobExtension = blobExtension;
	}

	@Override
	protected void doInit(Configuration config) throws ConfigurationException {
		super.doInit(config);

		ignoreBlobs = getBooleanProperty(config, CONFIG_KEY_IGNORE_BLOBS, true);

		uploadTimeoutSeconds = getLongProperty(config, CONFIG_KEY_UPLOAD_TIMEOUT_SECONDS, DEFAULT_UPLOAD_TIMEOUT_SECONDS);
		if (uploadTimeoutSeconds <= 0) {
			throw new ConfigurationException(format("'%s' must be greater than 0", CONFIG_KEY_UPLOAD_TIMEOUT_SECONDS));
		}

		uploadMaxConsecutiveTimeouts = getIntegerProperty(config, CONFIG_KEY_UPLOAD_MAX_CONSECUTIVE_TIMEOUTS,
			DEFAULT_MAX_CONSECUTIVE_TIMEOUTS);
		if (uploadMaxConsecutiveTimeouts <= 0) {
			throw new ConfigurationException(
				format("'%s' must be greater than 0", CONFIG_KEY_UPLOAD_MAX_CONSECUTIVE_TIMEOUTS));
		}
	}

	@Override
	protected boolean shouldIncludeFile(String file) {
		return S3PublishedFileSelection.include(file, includeFiles, excludeFiles, ignoreBlobs, blobExtension);
	}

	/**
	 * {@inheritDoc}
	 */
	@Override
	protected ChangeSet doMainProcess(Deployment deployment, ProcessorExecution execution,
					  ChangeSet filteredChangeSet, ChangeSet originalChangeSet) throws DeployerException {
		logger.info("Performing S3 sync with bucket {}...", s3Url);

		try {
			S3AsyncClient asyncClient = buildAsyncClient();

			List<String> changedFiles =
				ListUtils.union(filteredChangeSet.getCreatedFiles(), filteredChangeSet.getUpdatedFiles());

			Set<String> uploadedFiles = getFileSet(deployment, UPLOADED_FILES_PARAM_NAME);
			Set<String> deletedFiles = getFileSet(deployment, DELETED_FILES_PARAM_NAME);

			// The deletes run even if some uploads fail, so a failed upload doesn't leave deleted files in S3
			DeployerException uploadError = null;
			if (CollectionUtils.isNotEmpty(changedFiles)) {
				try {
					uploadFiles(asyncClient, changedFiles, uploadedFiles);
				} catch (DeployerException e) {
					uploadError = e;
				}
			}

			try {
				S3Client client = buildClient();
				if (CollectionUtils.isNotEmpty(filteredChangeSet.getDeletedFiles())) {
					deleteFiles(client, filteredChangeSet.getDeletedFiles(), deletedFiles);
				}
			} catch (DeployerException | RuntimeException e) {
				if (uploadError != null) {
					uploadError.addSuppressed(e);
				} else {
					throw e;
				}
			}

			if (uploadError != null) {
				throw uploadError;
			}
		} catch (S3Exception e) {
			throw new DeployerException("Error connecting to S3", e);
		}

		return null;
	}

	/**
	 * Returns the set of files stored in the given deployment param, creating it if needed
	 *
	 * @param deployment the current deployment
	 * @param paramName  the name of the param
	 * @return the concurrent set of paths
	 */
	@SuppressWarnings("unchecked")
	protected Set<String> getFileSet(Deployment deployment, String paramName) {
		Object param = deployment.getParam(paramName);
		if (param instanceof Set<?> set) {
			return (Set<String>) set;
		}
		Set<String> files = ConcurrentHashMap.newKeySet();
		deployment.addParam(paramName, files);
		return files;
	}

	/**
	 * Performs the upload of the given files.
	 *
	 * @param client AWS S3 async client
	 * @param paths  list of files to upload
	 * @throws DeployerException if there is any error reading or uploading the files
	 */
	protected void uploadFiles(S3AsyncClient client, List<String> paths) throws DeployerException {
		uploadFiles(client, paths, ConcurrentHashMap.newKeySet());
	}

	/**
	 * Performs the upload of the given files, adding each path to {@code uploadedFiles} once its upload completes
	 * successfully.
	 *
	 * @param client        AWS S3 async client
	 * @param paths         list of files to upload
	 * @param uploadedFiles concurrent set that receives the paths confirmed as uploaded
	 * @throws DeployerException if there is any error reading or uploading the files
	 */
	protected void uploadFiles(S3AsyncClient client, List<String> paths, Set<String> uploadedFiles)
		throws DeployerException {
		logger.info("Uploading {} files", paths.size());

		S3TransferManager transferManager = buildTransferManager(client);
		UploadBatch batch = new UploadBatch(uploadMaxConsecutiveTimeouts);

		try {
			List<CompletableFuture<Void>> futures = paths.stream().map(item -> {
				Path path = Paths.get(localRepoUrl, item);
				if (path.toFile().exists()) {
					return scheduleUpload(transferManager, path, item, batch)
						.thenRun(() -> uploadedFiles.add(item));
				}
				String pointerItem = item + blobExtension;
				Path pointerPath = Paths.get(localRepoUrl, pointerItem);
				if (pointerPath.toFile().exists()) {
					if (!ignoreBlobs) {
						return scheduleUpload(transferManager, pointerPath, pointerItem, batch);
					}
					logger.debug("Blob-backed file found, no file to upload: {}", item);
					return CompletableFuture.<Void>completedFuture(null);
				}

				return CompletableFuture.<Void>failedFuture(new FileNotFoundException(format("File '%s' not found", item)));
			}).toList();

			CompletableFuture.allOf(futures.toArray(new CompletableFuture[0])).join();

			logger.debug("Uploads completed");
		} catch (Exception e) {
			TimeoutException cutoff = batch.getCutoff();
			if (cutoff != null) {
				throw new DeployerException(cutoff.getMessage(), e);
			}
			throw new DeployerException(format("Error uploading files '%s'", paths), e);
		}
	}

	/**
	 * Uploads one local file to its S3 key. Failures are logged and complete the returned future exceptionally.
	 * The upload is cancelled and fails if it doesn't complete within {@link #uploadTimeoutSeconds}.
	 */
	private CompletableFuture<Void> scheduleUpload(S3TransferManager transferManager, Path path, String item,
					UploadBatch batch) {
		UploadFileRequest uploadFileRequest = UploadFileRequest.builder()
			.putObjectRequest(p -> p.bucket(getBucket()).key(getS3Key(item)))
			.source(path)
			.build();
		return CompletableFuture
			.runAsync(() -> uploadFile(transferManager, uploadFileRequest, item, batch), threadPoolTaskExecutor)
			.thenRun(() -> logger.debug("Uploaded file: {}", item))
			.whenComplete((ignored, error) -> {
				if (error != null && !(error instanceof UploadSkippedException)) {
					logger.error("Error uploading file: {}", item, error);
				}
			});
	}

	/**
	 * Uploads one file and waits for it to complete, for at most {@link #uploadTimeoutSeconds}. If the upload doesn't
	 * complete in time, it is cancelled and a {@link TimeoutException} is thrown, so a stalled S3 upload can't block the
	 * worker thread and the deployment indefinitely.
	 */
	private void uploadFile(S3TransferManager transferManager, UploadFileRequest uploadFileRequest, String item,
				UploadBatch batch) {
		TimeoutException cutoff = batch.getCutoff();
		if (cutoff != null) {
			throw new UploadSkippedException(cutoff);
		}
		FileUpload upload = transferManager.uploadFile(uploadFileRequest);
		CompletableFuture<?> completionFuture = upload.completionFuture();
		try {
			completionFuture.get(uploadTimeoutSeconds, TimeUnit.SECONDS);
			batch.recordSuccess();
		} catch (TimeoutException e) {
			completionFuture.cancel(true);
			logger.error("Timed out after {} seconds uploading file '{}' to S3; the upload was cancelled",
				uploadTimeoutSeconds, item);
			batch.recordTimeout();
			throw new CompletionException(new TimeoutException(
				format("Timed out after %d seconds uploading file '%s' to S3", uploadTimeoutSeconds, item)));
		} catch (InterruptedException e) {
			completionFuture.cancel(true);
			Thread.currentThread().interrupt();
			throw new CompletionException(e);
		} catch (ExecutionException e) {
			throw new CompletionException(e.getCause() != null ? e.getCause() : e);
		}
	}

	/**
	 * Tracks consecutive timeouts of a single upload batch.
	 */
	private final class UploadBatch {

		private final int maxConsecutiveTimeouts;

		private int consecutiveTimeouts;

		private TimeoutException cutoff;

		private UploadBatch(int maxConsecutiveTimeouts) {
			this.maxConsecutiveTimeouts = maxConsecutiveTimeouts;
		}

		private synchronized void recordSuccess() {
			consecutiveTimeouts = 0;
		}

		private synchronized void recordTimeout() {
			consecutiveTimeouts++;
			if (cutoff == null && consecutiveTimeouts >= maxConsecutiveTimeouts) {
				cutoff = new TimeoutException(format(
					"Stopped uploading files to S3 after %d consecutive timeouts", consecutiveTimeouts));
				logger.warn("{}; skipping remaining queued uploads", cutoff.getMessage());
			}
		}

		private synchronized TimeoutException getCutoff() {
			return cutoff;
		}

	}

	/**
	 * Indicates that a queued upload was not started because the batch stopped after consecutive timeouts.
	 */
	private static final class UploadSkippedException extends CompletionException {

		private UploadSkippedException(TimeoutException cause) {
			super(cause);
		}

	}

	/**
	 * Performs the delete of the given files.
	 *
	 * @param client AWS S3 client
	 * @param files  list of files to delete
	 * @throws DeployerException if there is any error deleting the files
	 */
	protected void deleteFiles(S3Client client, List<String> files) throws DeployerException {
		deleteFiles(client, files, ConcurrentHashMap.newKeySet());
	}

	/**
	 * Performs the delete of the given files, adding each path to {@code deletedFiles} once S3 confirms its deletion.
	 *
	 * @param client       AWS S3 client
	 * @param files        list of files to delete
	 * @param deletedFiles concurrent set that receives the paths confirmed as deleted
	 * @throws DeployerException if there is any error deleting the files
	 */
	protected void deleteFiles(S3Client client, List<String> files, Set<String> deletedFiles)
		throws DeployerException {
		if (CollectionUtils.isNotEmpty(files)) {
			logger.info("Deleting {} files", files.size());
			logger.debug("Deleting files: {}", files);

			try {
				for (List<String> subList : ListUtils.partition(files, AwsS3Utils.MAX_DELETE_KEYS_PER_REQUEST)) {
					List<ObjectIdentifier> identifiers = subList.stream().map(file ->
							ObjectIdentifier.builder()
								.key(getS3Key(file))
								.build())
						.collect(Collectors.toList());

					DeleteObjectsRequest request = DeleteObjectsRequest.builder()
						.bucket(getBucket())
						.delete(Delete.builder().objects(identifiers).build())
						.build();
					DeleteObjectsResponse result = client.deleteObjects(request);

					logger.debug("Deleted files: {}", result.deleted());

					// S3 reports the keys it couldn't delete in the response instead of failing the request
					Set<String> failedKeys = result.errors().stream()
						.map(S3Error::key)
						.collect(Collectors.toSet());
					for (String file : subList) {
						if (!failedKeys.contains(getS3Key(file))) {
							deletedFiles.add(file);
						}
					}
					if (!failedKeys.isEmpty()) {
						logger.error("S3 couldn't delete the keys {}: {}", failedKeys, result.errors());
					}
				}
			} catch (Exception e) {
				throw new DeployerException("Error deleting files", e);
			}
		}
	}

}
