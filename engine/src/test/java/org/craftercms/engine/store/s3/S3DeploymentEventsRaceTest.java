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

package org.craftercms.engine.store.s3;

import org.craftercms.core.cache.impl.CacheImpl;
import org.craftercms.core.cache.impl.store.MapCacheStoreAdapter;
import org.craftercms.core.service.CachingOptions;
import org.craftercms.core.xml.mergers.DescriptorMerger;
import org.craftercms.core.xml.mergers.DescriptorMergeStrategyResolver;
import org.craftercms.core.store.ContentStoreAdapterRegistry;
import org.craftercms.core.service.impl.ContentStoreServiceImpl;
import org.craftercms.core.processors.ItemProcessorResolver;
import org.craftercms.commons.file.blob.BlobUrlResolver;
import org.craftercms.commons.file.blob.BlobStoreResolver;
import org.craftercms.core.service.Context;
import org.craftercms.core.service.impl.CacheServiceImpl;
import org.craftercms.core.util.cache.impl.DefaultCacheTemplate;
import org.craftercms.engine.event.SiteContextsBootstrappedEvent;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.service.context.SiteContextManager;
import org.craftercms.engine.store.s3.util.S3ClientBuilder;
import org.craftercms.engine.util.deployment.DeploymentEventsWatcher;
import org.junit.Before;
import org.junit.Test;
import org.springframework.validation.Validator;
import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.http.AbortableInputStream;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Uri;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Adapted from the reproduction in the issue report. Uses the real {@link DefaultCacheTemplate}, {@link S3ContentStoreAdapter},
 * {@link ContentStoreServiceImpl} and {@link DeploymentEventsWatcher} against a fake S3 client that fails with 412 when
 * {@code If-Unmodified-Since} is older than the object, to verify the watcher sees new deployment events
 * after the file was read with the default caching options and then replaced.
 */
public class S3DeploymentEventsRaceTest {

    private static final String BUCKET = "test-bucket-mysite";
    private static final String SITE_NAME = "mysite";
    private static final String EVENTS_FILE = "/deployment-events.properties";
    private static final String[] DEFAULT_CACHE_ALLOWED_PATHS = {
        "/config/.*",
        "/site/.*",
        "/scripts/.*",
        "/templates/.*",
        "/static-assets/css/.*",
        "/static-assets/js/.*",
        "/static-assets/fonts/.*",
        "/static-assets/app/.*",
        "/static-assets/seo/.*"
    };

    private record S3ObjectState(byte[] payload, Instant lastModified) {
    }

    private final AtomicReference<S3ObjectState> s3State = new AtomicReference<>();
    private final AtomicInteger eventsGetObjectCalls = new AtomicInteger();
    private S3ContentStoreAdapter adapter;
    private S3Context s3Context;
    private SiteContext siteContext;
    private DeploymentEventsWatcher watcher;

    @Before
    public void setUp() throws Exception {
        s3State.set(new S3ObjectState(
            "events.deployment.clearCache=2026-11-03T08:50:00Z\n".getBytes(StandardCharsets.UTF_8),
            Instant.parse("2026-11-03T08:50:00Z")));

        S3Client s3Client = mock(S3Client.class);
        when(s3Client.getObject(any(GetObjectRequest.class))).thenAnswer(invocation -> {
            GetObjectRequest request = invocation.getArgument(0);
            if (!request.key().endsWith("deployment-events.properties")) {
                throw NoSuchKeyException.builder().message("not found").build();
            }
            eventsGetObjectCalls.incrementAndGet();
            S3ObjectState current = s3State.get();
            if (request.ifUnmodifiedSince() != null && request.ifUnmodifiedSince().isBefore(current.lastModified())) {
                throw S3Exception.builder()
                    .statusCode(412)
                    .message("At least one of the pre-conditions you specified did not hold")
                    .build();
            }
            GetObjectResponse response = GetObjectResponse.builder()
                .lastModified(current.lastModified())
                .contentLength((long) current.payload().length)
                .build();
            return new ResponseInputStream<>(response,
                AbortableInputStream.create(new ByteArrayInputStream(current.payload())));
        });

        CacheServiceImpl cacheService = new CacheServiceImpl(new CacheImpl(new MapCacheStoreAdapter()));
        DefaultCacheTemplate cacheTemplate = new DefaultCacheTemplate(cacheService);

        S3ClientBuilder clientBuilder = mock(S3ClientBuilder.class);
        when(clientBuilder.getClient()).thenReturn(s3Client);
        Validator pathValidator = mock(Validator.class);
        when(pathValidator.supports(any())).thenReturn(true);

        adapter = new S3ContentStoreAdapter(pathValidator, ".xml", ".meta.xml", cacheTemplate, clientBuilder,
            10 * 1024 * 1024, DEFAULT_CACHE_ALLOWED_PATHS);
        adapter.afterPropertiesSet();

        S3Uri s3Uri = S3Uri.builder()
            .uri(URI.create("s3://" + BUCKET + "/" + SITE_NAME))
            .bucket(BUCKET)
            .key(SITE_NAME)
            .build();
        s3Context = new S3Context("ctx-1", adapter, "s3://" + BUCKET + "/" + SITE_NAME,
            false, true, 1000, true, s3Uri, Map.of());
        cacheService.addScope(s3Context);

        BlobUrlResolver blobUrlResolver = mock(BlobUrlResolver.class);
        when(blobUrlResolver.getBlobUrl(anyString())).thenReturn("/__no_such_blob__");
        ContentStoreServiceImpl contentStoreService = new ContentStoreServiceImpl(
            cacheTemplate, mock(ContentStoreAdapterRegistry.class),
            mock(DescriptorMergeStrategyResolver.class), mock(DescriptorMerger.class),
            mock(ItemProcessorResolver.class), blobUrlResolver, mock(BlobStoreResolver.class),
            "source", "sourceType", "content-type");

        siteContext = mock(SiteContext.class);
        when(siteContext.getSiteName()).thenReturn(SITE_NAME);
        when(siteContext.getContext()).thenReturn(s3Context);
        when(siteContext.getStoreService()).thenReturn(contentStoreService);

        SiteContextManager siteContextManager = mock(SiteContextManager.class);
        when(siteContextManager.listContexts()).thenReturn(List.of(siteContext));

        watcher = new DeploymentEventsWatcher(siteContextManager);
        watcher.onApplicationEvent(new SiteContextsBootstrappedEvent(siteContextManager));
    }

    @Test
    public void testWatcherSeesNewEventsAfterDefaultOptionsReadAndNewerUpload() {
        // Baseline poll at T0
        watcher.checkForEvents();

        // Something else reads the events file with the default caching options
        assertNotNull(adapter.findContent(s3Context, CachingOptions.DEFAULT_CACHING_OPTIONS, EVENTS_FILE));

        // The deployer uploads a newer events file
        s3State.set(new S3ObjectState(
            "events.deployment.clearCache=2026-11-03T08:55:00Z\n".getBytes(StandardCharsets.UTF_8),
            Instant.parse("2026-11-03T08:55:00Z")));

        // Every following poll reads the new file, with no 412 and without waiting for a cache clear
        watcher.checkForEvents();
        verify(siteContext, times(1)).startCacheClear(any());

        s3State.set(new S3ObjectState(
            "events.deployment.clearCache=2026-11-03T09:00:00Z\n".getBytes(StandardCharsets.UTF_8),
            Instant.parse("2026-11-03T09:00:00Z")));
        watcher.checkForEvents();
        verify(siteContext, times(2)).startCacheClear(any());
    }

    @Test
    public void testEventsFileIsReadInASingleRequestPerPoll() {
        watcher.checkForEvents();
        int callsAfterFirstPoll = eventsGetObjectCalls.get();
        assertEquals(1, callsAfterFirstPoll);

        watcher.checkForEvents();

        assertEquals(callsAfterFirstPoll + 1, eventsGetObjectCalls.get());
        verify(siteContext, never()).startCacheClear(any());
    }

}
