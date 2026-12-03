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

package org.craftercms.engine.cache;

import org.craftercms.commons.file.blob.BlobStoreResolver;
import org.craftercms.commons.file.blob.BlobUrlResolver;
import org.craftercms.core.cache.impl.CacheImpl;
import org.craftercms.core.cache.impl.store.MapCacheStoreAdapter;
import org.craftercms.core.processors.ItemProcessorResolver;
import org.craftercms.core.service.impl.CacheServiceImpl;
import org.craftercms.core.service.impl.ContentStoreServiceImpl;
import org.craftercms.core.store.ContentStoreAdapterRegistry;
import org.craftercms.core.util.cache.impl.DefaultCacheTemplate;
import org.craftercms.core.xml.mergers.DescriptorMergeStrategyResolver;
import org.craftercms.core.xml.mergers.DescriptorMerger;
import org.craftercms.engine.event.SiteContextsBootstrappedEvent;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.service.context.SiteContextManager;
import org.craftercms.engine.store.s3.S3ContentStoreAdapter;
import org.craftercms.engine.store.s3.S3Context;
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

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * A custom events path under a preloaded folder must still be read from the store after it is
 * uploaded, even if it was absent when the folder was warmed.
 */
public class CacheWarmingDeploymentEventsTest {

    private static final String BUCKET = "test-bucket-mysite";
    private static final String SITE_NAME = "mysite";
    private static final String EVENTS_PATH = "/site/deployment-events.properties";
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
    private SiteContext siteContext;
    private DeploymentEventsWatcher watcher;

    @Before
    public void setUp() throws Exception {
        S3Client s3Client = mock(S3Client.class);
        when(s3Client.getObject(any(GetObjectRequest.class))).thenAnswer(invocation -> {
            GetObjectRequest request = invocation.getArgument(0);
            if (!request.key().endsWith("site/deployment-events.properties")) {
                throw NoSuchKeyException.builder().message("not found").build();
            }
            S3ObjectState current = s3State.get();
            if (current == null) {
                throw NoSuchKeyException.builder().message("not found").build();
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

        S3ContentStoreAdapter adapter = new S3ContentStoreAdapter(pathValidator, ".xml", ".meta.xml", cacheTemplate,
            clientBuilder, 10 * 1024 * 1024, DEFAULT_CACHE_ALLOWED_PATHS);
        adapter.setDeploymentEventsFileUrl(EVENTS_PATH);
        adapter.afterPropertiesSet();

        S3Uri s3Uri = S3Uri.builder()
            .uri(URI.create("s3://" + BUCKET + "/" + SITE_NAME))
            .bucket(BUCKET)
            .key(SITE_NAME)
            .build();
        S3Context actualContext = new S3Context("ctx-1", adapter, "s3://" + BUCKET + "/" + SITE_NAME,
            false, true, 1000, true, s3Uri, Map.of());
        cacheService.addScope(actualContext);

        CacheWarmingAwareContentStoreAdapterDecorator decorator =
            new CacheWarmingAwareContentStoreAdapterDecorator(true, cacheService);
        decorator.setActualStoreAdapter(adapter);
        decorator.setDeploymentEventsFileUrl(EVENTS_PATH);

        PreloadedFoldersAwareContext warmedContext =
            new PreloadedFoldersAwareContext(actualContext, decorator, cacheService);
        cacheService.addScope(warmedContext);
        // Warm /site to depth 3 while the events file is still absent
        warmedContext.setPreloadedFolders(List.of(new PreloadedFolder("/site", 3, Set.of("/site"))));

        BlobUrlResolver blobUrlResolver = mock(BlobUrlResolver.class);
        when(blobUrlResolver.getBlobUrl(anyString())).thenReturn(EVENTS_PATH + ".blob");
        ContentStoreServiceImpl contentStoreService = new ContentStoreServiceImpl(
            cacheTemplate, mock(ContentStoreAdapterRegistry.class),
            mock(DescriptorMergeStrategyResolver.class), mock(DescriptorMerger.class),
            mock(ItemProcessorResolver.class), blobUrlResolver, mock(BlobStoreResolver.class),
            "source", "sourceType", "content-type");

        siteContext = mock(SiteContext.class);
        when(siteContext.getSiteName()).thenReturn(SITE_NAME);
        when(siteContext.getContext()).thenReturn(warmedContext);
        when(siteContext.getStoreService()).thenReturn(contentStoreService);

        SiteContextManager siteContextManager = mock(SiteContextManager.class);
        when(siteContextManager.listContexts()).thenReturn(List.of(siteContext));

        watcher = new DeploymentEventsWatcher(siteContextManager);
        watcher.setDeploymentEventsFileUrl(EVENTS_PATH);
        watcher.onApplicationEvent(new SiteContextsBootstrappedEvent(siteContextManager));
    }

    @Test
    public void testEventsFileUploadedAfterFolderWarmupIsSeenOnNextPoll() {
        watcher.checkForEvents();
        verify(siteContext, never()).startCacheClear(any());

        s3State.set(new S3ObjectState(
            "events.deployment.clearCache=2026-11-03T08:55:00Z\n".getBytes(StandardCharsets.UTF_8),
            Instant.parse("2026-11-03T08:55:00Z")));

        watcher.checkForEvents();
        verify(siteContext, times(1)).startCacheClear(any());
    }

}
