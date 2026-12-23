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

import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import org.craftercms.commons.file.blob.impl.AbstractBlobStore.Mapping;
import org.craftercms.studio.api.v2.exception.blob.BlobStoreNotWritableModeException;
import org.junit.Before;
import org.junit.Test;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.CopyObjectResponse;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Copying blobs between publishing targets of a store. The S3 bucket is kept in memory.
 */
public class StudioAwsS3BlobStoreCopyBlobsTest {

	private static final String BUCKET = "shared-bucket";
	private static final String ASSET_PATH = "/static-assets/images/logo.png";
	private static final String LIVE_KEY = BUCKET + "/live/static-assets/images/logo.png";
	private static final String STAGING_KEY = BUCKET + "/staging/static-assets/images/logo.png";
	private static final String LIVE_BYTES = "older live image";
	private static final String STAGING_BYTES = "newer staged image";

	private final Map<String, String> objects = new ConcurrentHashMap<>();
	private S3AsyncClient asyncClient;
	private ThreadPoolTaskExecutor taskExecutor;

	@Before
	public void setUp() {
		objects.put(LIVE_KEY, LIVE_BYTES);
		objects.put(STAGING_KEY, STAGING_BYTES);
		asyncClient = mock(S3AsyncClient.class);
		taskExecutor = mock(ThreadPoolTaskExecutor.class);
	}

	@Test
	public void readOnlyStoreDoesNotOverwriteTheSamePathWithDifferentBytes() {
		TestBlobStore store = new TestBlobStore(taskExecutor, asyncClient, true);

		assertThrows(BlobStoreNotWritableModeException.class,
			() -> store.copyBlobs(store, "live", "staging", List.of(ASSET_PATH)));

		assertEquals(STAGING_BYTES, objects.get(STAGING_KEY));
		assertEquals(LIVE_BYTES, objects.get(LIVE_KEY));
		verifyNoInteractions(asyncClient, taskExecutor);
	}

	@Test
	public void writableStoreCopiesTheSourceBytes() throws Exception {
		ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		try {
			when(taskExecutor.getThreadPoolExecutor()).thenReturn(executor);
			when(asyncClient.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
				CopyObjectRequest request = invocation.getArgument(0);
				objects.put(request.destinationBucket() + "/" + request.destinationKey(),
					objects.get(request.sourceBucket() + "/" + request.sourceKey()));
				return CompletableFuture.completedFuture(CopyObjectResponse.builder().build());
			});
			TestBlobStore store = new TestBlobStore(taskExecutor, asyncClient, false);

			store.copyBlobs(store, "live", "staging", List.of(ASSET_PATH));

			assertEquals(LIVE_BYTES, objects.get(STAGING_KEY));
		} finally {
			executor.shutdownNow();
		}
	}

	private static Mapping mapping(String prefix) {
		Mapping mapping = new Mapping();
		mapping.target = BUCKET;
		mapping.prefix = prefix;
		return mapping;
	}

	/**
	 * Store with a live and a staging mapping in the same bucket, using the given client.
	 */
	private static class TestBlobStore extends StudioAwsS3BlobStore {

		private final S3AsyncClient client;

		TestBlobStore(ThreadPoolTaskExecutor taskExecutor, S3AsyncClient client, boolean readOnly) {
			super(taskExecutor);
			this.client = client;
			this.readOnly = readOnly;
			this.id = "s3-store";
			this.mappings = Map.of("live", mapping("live"), "staging", mapping("staging"));
		}

		@Override
		protected S3AsyncClient getAsyncClient() {
			return client;
		}
	}
}
