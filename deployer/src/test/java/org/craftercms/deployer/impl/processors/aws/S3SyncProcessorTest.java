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

import org.craftercms.deployer.api.exceptions.DeployerException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.S3Utilities;
import software.amazon.awssdk.transfer.s3.S3TransferManager;
import software.amazon.awssdk.transfer.s3.model.CompletedFileUpload;
import software.amazon.awssdk.transfer.s3.model.FileUpload;
import software.amazon.awssdk.transfer.s3.model.UploadFileRequest;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Stream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Tests for {@link S3SyncProcessor} tracking of the files confirmed as uploaded.
 */
@RunWith(MockitoJUnitRunner.class)
public class S3SyncProcessorTest {

    private static final String PAGE = "/site/website/index.xml";

    private static final String IMAGE = "/static-assets/hero.png";

    @Mock
    private S3TransferManager transferManager;

    @Mock
    private FileUpload fileUpload;

    private ThreadPoolTaskExecutor executor;

    private Path repo;

    @Before
    public void setUp() throws IOException {
        repo = Files.createTempDirectory("s3-sync");
        Files.createDirectories(repo.resolve("site/website"));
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
        executor.shutdown();
        try (Stream<Path> walk = Files.walk(repo)) {
            for (Path path : walk.sorted(Comparator.reverseOrder()).toList()) {
                Files.deleteIfExists(path);
            }
        }
    }

    @Test
    public void testConfirmedUploadIsRecorded() throws Exception {
        Files.writeString(repo.resolve("site/website/index.xml"), "<page/>");
        Files.writeString(repo.resolve("static-assets/hero.png.blob"), "pointer");
        Set<String> uploadedFiles = ConcurrentHashMap.newKeySet();

        processor().uploadFiles(null, List.of(PAGE, IMAGE), uploadedFiles);

        assertEquals(Set.of(PAGE), uploadedFiles);
    }

    @Test
    public void testFailedUploadIsNotRecordedAndFailsTheBatch() throws Exception {
        Files.writeString(repo.resolve("site/website/index.xml"), "<page/>");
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
            processor().uploadFiles(null, List.of(PAGE, IMAGE), uploadedFiles);
            fail("Expected DeployerException");
        } catch (DeployerException expected) {
            assertTrue(expected.getMessage().contains(IMAGE));
        }
        assertEquals(Set.of(PAGE), uploadedFiles);
    }

    private S3SyncProcessor processor() {
        return new S3SyncProcessor(executor, repo.toString(), ".blob") {
            {
                ignoreBlobs = true;
                siteName = "acme";
                s3Url = S3Utilities.builder().region(Region.US_EAST_1).build()
                        .parseUri(URI.create("s3://test-bucket/sites/acme/"));
            }

            @Override
            protected S3TransferManager buildTransferManager(S3AsyncClient client) {
                return transferManager;
            }
        };
    }

}
