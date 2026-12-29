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

import org.craftercms.deployer.api.ChangeSet;
import org.craftercms.deployer.api.Deployment;
import org.craftercms.deployer.api.exceptions.DeployerException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Utilities;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectsResponse;
import software.amazon.awssdk.services.s3.model.S3Error;
import software.amazon.awssdk.transfer.s3.S3TransferManager;
import software.amazon.awssdk.transfer.s3.model.CompletedFileUpload;
import software.amazon.awssdk.transfer.s3.model.FileUpload;
import software.amazon.awssdk.transfer.s3.model.UploadFileRequest;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Collectors;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Tests for {@link S3SyncProcessor} uploads of regular files and blob pointers.
 */
@RunWith(MockitoJUnitRunner.class)
public class S3SyncProcessorTest {

	private static final String PAGE = "/static-assets/index.xml";

	private static final String DELETED = "/static-assets/old.png";

	private static final String OTHER_DELETED = "/static-assets/gone.png";

	private static final String IMAGE = "/static-assets/hero.png";

	@Mock
	private S3TransferManager transferManager;

	@Mock
	private FileUpload fileUpload;

	@Mock
	private S3Client s3Client;

	private ThreadPoolTaskExecutor executor;

	private Path repo;

	@Before
	public void setUp() throws IOException {
		repo = Files.createTempDirectory("s3-sync");
		Files.createDirectories(repo.resolve("static-assets"));
		executor = new ThreadPoolTaskExecutor();
		executor.setCorePoolSize(1);
		executor.initialize();
		CompletableFuture<CompletedFileUpload> completed = CompletableFuture.completedFuture(null);
		when(fileUpload.completionFuture()).thenReturn(completed);
		when(transferManager.uploadFile(any(UploadFileRequest.class))).thenReturn(fileUpload);
	}

	@After
	public void tearDown() throws IOException {
		if (executor != null) {
			executor.shutdown();
		}
		if (repo != null) {
			deleteRecursively(repo);
		}
	}

	@Test
	public void testUploadsRegularFileAndSkipsPointerWhenBlobsAreIgnored() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		Files.writeString(repo.resolve("static-assets/hero.png.blob"), "pointer");

		processor(true).uploadFiles(null, List.of(PAGE, IMAGE));

		UploadFileRequest request = uploadedRequests(1).get(0);
		assertEquals("test-bucket", request.putObjectRequest().bucket());
		assertEquals("sites/acme/static-assets/index.xml", request.putObjectRequest().key());
		assertEquals(repo.resolve("static-assets/index.xml").normalize(), request.source().normalize());
	}

	@Test
	public void testUploadsPointerKeyWhenBlobsAreNotIgnored() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		Files.writeString(repo.resolve("static-assets/hero.png.blob"), "pointer");

		processor(false).uploadFiles(null, List.of(PAGE, IMAGE));

		List<UploadFileRequest> requests = uploadedRequests(2);
		Set<String> keys = requests.stream()
			.map(request -> request.putObjectRequest().key())
			.collect(Collectors.toSet());
		assertEquals(Set.of(
			"sites/acme/static-assets/index.xml",
			"sites/acme/static-assets/hero.png.blob"), keys);

		UploadFileRequest pointer = requests.stream()
			.filter(request -> request.putObjectRequest().key().endsWith(".blob"))
			.findFirst()
			.orElseThrow();
		assertEquals(repo.resolve("static-assets/hero.png.blob").normalize(), pointer.source().normalize());
	}

	@Test
	public void testRegularFileWinsWhenPointerAlsoExists() throws Exception {
		Files.writeString(repo.resolve("static-assets/hero.png"), "bytes");
		Files.writeString(repo.resolve("static-assets/hero.png.blob"), "pointer");

		processor(false).uploadFiles(null, List.of(IMAGE));

		UploadFileRequest request = uploadedRequests(1).get(0);
		assertEquals("sites/acme/static-assets/hero.png", request.putObjectRequest().key());
		assertEquals(repo.resolve("static-assets/hero.png").normalize(), request.source().normalize());
	}

	@Test
	public void testFailedUploadFailsTheBatch() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		when(fileUpload.completionFuture())
			.thenReturn(CompletableFuture.failedFuture(new RuntimeException("upload failed")));

		try {
			processor(true).uploadFiles(null, List.of(PAGE));
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(expected.getMessage().contains(PAGE));
			assertTrue(causedByMessage(expected, "upload failed"));
		}
	}

	@Test
	public void testConfirmedUploadIsRecorded() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		Files.writeString(repo.resolve("static-assets/hero.png.blob"), "pointer");
		Set<String> uploadedFiles = ConcurrentHashMap.newKeySet();

		processor(true).uploadFiles(null, List.of(PAGE, IMAGE), uploadedFiles);

		assertEquals(Set.of(PAGE), uploadedFiles);
	}

	@Test
	public void testFailedUploadIsNotRecorded() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		Files.writeString(repo.resolve("static-assets/hero.png"), "bytes");
		FileUpload failedUpload = mock(FileUpload.class);
		when(failedUpload.completionFuture())
			.thenReturn(CompletableFuture.failedFuture(new RuntimeException("upload failed")));
		when(transferManager.uploadFile(any(UploadFileRequest.class))).thenAnswer(invocation -> {
			UploadFileRequest request = invocation.getArgument(0);
			return request.putObjectRequest().key().endsWith("hero.png") ? failedUpload : fileUpload;
		});
		Set<String> uploadedFiles = ConcurrentHashMap.newKeySet();

		try {
			processor(true).uploadFiles(null, List.of(PAGE, IMAGE), uploadedFiles);
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(causedByMessage(expected, "upload failed"));
		}
		assertEquals(Set.of(PAGE), uploadedFiles);
	}

	@Test
	public void testMissingFileFails() throws Exception {
		try {
			processor(false).uploadFiles(null, List.of(IMAGE));
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(expected.getMessage().contains(IMAGE));
		}
		verify(transferManager, never()).uploadFile(any(UploadFileRequest.class));
	}

	@Test(timeout = 30000)
	public void testStalledUploadTimesOutAndIsCancelled() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		CompletableFuture<CompletedFileUpload> stalled = new CompletableFuture<>();
		when(fileUpload.completionFuture()).thenReturn(stalled);
		Set<String> uploadedFiles = ConcurrentHashMap.newKeySet();
		S3SyncProcessor processor = processor(true);
		processor.uploadTimeoutSeconds = 1;

		try {
			processor.uploadFiles(null, List.of(PAGE), uploadedFiles);
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(causedByTimeout(expected));
			assertTrue(causedByMessage(expected, "Timed out after 1 seconds uploading file '" + PAGE + "'"));
		}

		assertTrue("Stalled upload should be cancelled on timeout", stalled.isCancelled());
		assertEquals(Set.of(), uploadedFiles);
	}

	@Test(timeout = 30000)
	public void testStalledUploadDoesNotBlockOtherUploadsFromCompleting() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		Files.writeString(repo.resolve("static-assets/hero.png"), "bytes");
		executor.setCorePoolSize(2);
		executor.setMaxPoolSize(2);
		CompletableFuture<CompletedFileUpload> stalled = new CompletableFuture<>();
		when(transferManager.uploadFile(any(UploadFileRequest.class))).thenAnswer(invocation -> {
			UploadFileRequest request = invocation.getArgument(0);
			if (request.putObjectRequest().key().endsWith("index.xml")) {
				FileUpload stalledUpload = mock(FileUpload.class);
				when(stalledUpload.completionFuture()).thenReturn(stalled);
				return stalledUpload;
			}
			return fileUpload;
		});
		Set<String> uploadedFiles = ConcurrentHashMap.newKeySet();
		S3SyncProcessor processor = processor(true);
		processor.uploadTimeoutSeconds = 1;

		try {
			processor.uploadFiles(null, List.of(PAGE, IMAGE), uploadedFiles);
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(causedByTimeout(expected));
		}

		assertTrue(stalled.isCancelled());
		assertEquals(Set.of(IMAGE), uploadedFiles);
	}

	@Test(timeout = 30000)
	public void testUploadCompletingWithinTimeoutSucceeds() throws Exception {
		Files.writeString(repo.resolve("static-assets/index.xml"), "<page/>");
		CompletableFuture<CompletedFileUpload> slow = new CompletableFuture<>();
		CountDownLatch started = new CountDownLatch(1);
		when(fileUpload.completionFuture()).thenAnswer(invocation -> {
			started.countDown();
			return slow;
		});
		Thread completer = new Thread(() -> {
			try {
				started.await(10, TimeUnit.SECONDS);
				Thread.sleep(300);
				slow.complete(null);
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
		});
		completer.start();
		Set<String> uploadedFiles = ConcurrentHashMap.newKeySet();
		S3SyncProcessor processor = processor(true);
		processor.uploadTimeoutSeconds = 10;

		processor.uploadFiles(null, List.of(PAGE), uploadedFiles);
		completer.join();

		assertEquals(Set.of(PAGE), uploadedFiles);
		assertFalse(slow.isCancelled());
	}

	private static boolean causedByTimeout(Throwable error) {
		Throwable cause = error;
		while (cause != null) {
			if (cause instanceof TimeoutException) {
				return true;
			}
			cause = cause.getCause();
		}
		return false;
	}

	private List<UploadFileRequest> uploadedRequests(int count) {
		ArgumentCaptor<UploadFileRequest> captor = ArgumentCaptor.forClass(UploadFileRequest.class);
		verify(transferManager, times(count)).uploadFile(captor.capture());
		return captor.getAllValues();
	}

	@Test
	public void testUploadFailureStillRunsDeletesAndPropagates() throws Exception {
		Files.writeString(repo.resolve(PAGE.substring(1)), "<page/>");
		Files.writeString(repo.resolve("static-assets/hero.png"), "bytes");
		failUploadsOf("hero.png");
		when(s3Client.deleteObjects(any(DeleteObjectsRequest.class)))
			.thenReturn(DeleteObjectsResponse.builder().build());
		Deployment deployment = deployment();

		try {
			processor(true).doMainProcess(deployment, null, new ChangeSet(List.of(PAGE, IMAGE), List.of(), List.of(DELETED)),
				new ChangeSet());
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(expected.getMessage().contains(IMAGE));
			assertTrue(causedByMessage(expected, "upload failed"));
		}

		ArgumentCaptor<DeleteObjectsRequest> captor = ArgumentCaptor.forClass(DeleteObjectsRequest.class);
		verify(s3Client).deleteObjects(captor.capture());
		assertEquals("sites/acme/static-assets/old.png", captor.getValue().delete().objects().get(0).key());
		assertEquals(Set.of(PAGE), deployment.getParam(S3SyncProcessor.UPLOADED_FILES_PARAM_NAME));
		assertEquals(Set.of(DELETED), deployment.getParam(S3SyncProcessor.DELETED_FILES_PARAM_NAME));
	}

	@Test
	public void testConfirmedDeletesAreRecorded() throws Exception {
		when(s3Client.deleteObjects(any(DeleteObjectsRequest.class)))
			.thenReturn(DeleteObjectsResponse.builder().build());
		Deployment deployment = deployment();

		processor(true).doMainProcess(deployment, null, new ChangeSet(List.of(), List.of(), List.of(DELETED, OTHER_DELETED)),
			new ChangeSet());

		assertEquals(Set.of(DELETED, OTHER_DELETED), deployment.getParam(S3SyncProcessor.DELETED_FILES_PARAM_NAME));
	}

	@Test
	public void testFailedDeleteIsNotRecorded() throws Exception {
		when(s3Client.deleteObjects(any(DeleteObjectsRequest.class))).thenReturn(DeleteObjectsResponse.builder()
			.errors(S3Error.builder().key("sites/acme/static-assets/old.png").code("AccessDenied").build())
			.build());
		Deployment deployment = deployment();

		processor(true).doMainProcess(deployment, null, new ChangeSet(List.of(), List.of(), List.of(DELETED, OTHER_DELETED)),
			new ChangeSet());

		assertEquals(Set.of(OTHER_DELETED), deployment.getParam(S3SyncProcessor.DELETED_FILES_PARAM_NAME));
	}

	@Test
	public void testDeleteRequestFailureIsNotRecordedAndPropagates() throws Exception {
		when(s3Client.deleteObjects(any(DeleteObjectsRequest.class))).thenThrow(new RuntimeException("delete failed"));
		Deployment deployment = deployment();

		try {
			processor(true).doMainProcess(deployment, null, new ChangeSet(List.of(), List.of(), List.of(DELETED)),
				new ChangeSet());
			fail("Expected DeployerException");
		} catch (DeployerException expected) {
			assertTrue(causedByMessage(expected, "delete failed"));
		}

		assertEquals(Set.of(), deployment.getParam(S3SyncProcessor.DELETED_FILES_PARAM_NAME));
	}

	private void failUploadsOf(String fileName) {
		FileUpload failedUpload = mock(FileUpload.class);
		when(failedUpload.completionFuture())
			.thenReturn(CompletableFuture.failedFuture(new RuntimeException("upload failed")));
		when(transferManager.uploadFile(any(UploadFileRequest.class))).thenAnswer(invocation -> {
			UploadFileRequest request = invocation.getArgument(0);
			return request.putObjectRequest().key().endsWith(fileName) ? failedUpload : fileUpload;
		});
	}

	private static Deployment deployment() {
		Map<String, Object> params = new ConcurrentHashMap<>();
		Deployment deployment = mock(Deployment.class);
		when(deployment.getParam(anyString())).thenAnswer(invocation -> params.get(invocation.<String>getArgument(0)));
		doAnswer(invocation -> params.put(invocation.getArgument(0), invocation.getArgument(1)))
			.when(deployment).addParam(anyString(), any());
		return deployment;
	}

	private S3SyncProcessor processor(boolean ignoreBlobFiles) {
		return new S3SyncProcessor(executor, repo.toString(), ".blob") {
			{
				ignoreBlobs = ignoreBlobFiles;
				siteName = "acme";
				s3Url = S3Utilities.builder().region(Region.US_EAST_1).build()
					.parseUri(URI.create("s3://test-bucket/sites/acme/"));
			}

			@Override
			protected S3Client buildClient() {
				return s3Client;
			}

			@Override
			protected S3AsyncClient buildAsyncClient() {
				return null;
			}

			@Override
			protected S3TransferManager buildTransferManager(software.amazon.awssdk.services.s3.S3AsyncClient client) {
				return transferManager;
			}
		};
	}

	private static boolean causedByMessage(Throwable error, String message) {
		Throwable cause = error;
		while (cause != null) {
			if (cause.getMessage() != null && cause.getMessage().contains(message)) {
				return true;
			}
			cause = cause.getCause();
		}
		return false;
	}

	private static void deleteRecursively(Path root) throws IOException {
		if (Files.notExists(root)) {
			return;
		}
		try (var walk = Files.walk(root)) {
			walk.sorted((left, right) -> right.getNameCount() - left.getNameCount())
				.forEach(path -> {
					try {
						Files.deleteIfExists(path);
					} catch (IOException e) {
						throw new IllegalStateException(e);
					}
				});
		}
	}

}
