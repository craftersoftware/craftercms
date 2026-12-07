/*
 * Copyright (C) 2007-2024 Crafter Software Corporation. All Rights Reserved.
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

import org.apache.commons.io.FilenameUtils;
import org.apache.commons.io.IOUtils;
import org.apache.http.HttpStatus;
import org.craftercms.commons.lang.RegexUtils;
import org.craftercms.core.exception.AuthenticationException;
import org.craftercms.core.exception.InvalidContextException;
import org.craftercms.core.exception.RootFolderNotFoundException;
import org.craftercms.core.exception.StoreException;
import org.craftercms.core.service.CachingOptions;
import org.craftercms.core.service.Content;
import org.craftercms.core.service.Context;
import org.craftercms.core.store.impl.File;
import org.craftercms.core.util.ContentStoreUtils;
import org.craftercms.core.util.cache.CacheTemplate;
import org.craftercms.core.util.cache.impl.CachingAwareList;
import org.craftercms.engine.exception.s3.S3BucketNotConfiguredException;
import org.craftercms.engine.store.AbstractCachedFileBasedContentStoreAdapter;
import org.craftercms.engine.store.s3.util.S3ClientBuilder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.validation.Validator;
import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Uri;
import software.amazon.awssdk.services.s3.model.*;
import software.amazon.awssdk.services.s3.paginators.ListObjectsV2Iterable;

import java.beans.ConstructorProperties;
import java.io.InputStream;
import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static java.lang.String.format;
import static org.apache.commons.lang3.StringUtils.*;
import static org.apache.commons.lang3.Strings.CS;

/**
 * Implementation of {@link org.craftercms.core.store.ContentStoreAdapter} to read files from AWS S3.
 *
 * @author joseross
 */
public class S3ContentStoreAdapter extends AbstractCachedFileBasedContentStoreAdapter implements InitializingBean, DisposableBean {

    private static final Logger logger = LoggerFactory.getLogger(S3ContentStoreAdapter.class);

    public static final String DELIMITER = "/";

    public static final String DEFAULT_DEPLOYMENT_EVENTS_FILE_URL = "deployment-events.properties";

    protected final S3ClientBuilder clientBuilder;
    protected S3Client client;
    protected final int contentMaxLength;
    protected final String[] cacheAllowedPaths;

    /**
     * Store path of the deployment events file. This file is always read in a single request,
     * regardless of the allowed paths.
     */
    protected String deploymentEventsFileUrl = DEFAULT_DEPLOYMENT_EVENTS_FILE_URL;

    @ConstructorProperties({"pathValidator", "descriptorFileExtension", "metadataFileExtension", "cacheTemplate",
                            "clientBuilder", "contentMaxLength", "cacheAllowedPaths"})
    public S3ContentStoreAdapter(Validator pathValidator, String descriptorFileExtension,
                                 String metadataFileExtension, CacheTemplate cacheTemplate,
                                 final S3ClientBuilder clientBuilder, final int contentMaxLength, final String[] cacheAllowedPaths) {
        super(pathValidator, descriptorFileExtension, metadataFileExtension, cacheTemplate);
        this.clientBuilder = clientBuilder;
        this.contentMaxLength = contentMaxLength;
        this.cacheAllowedPaths = cacheAllowedPaths;
    }

    @Override
    public void afterPropertiesSet() throws Exception {
        client = clientBuilder.getClient();
    }

    public void destroy() {
        client.close();
    }

    public void setDeploymentEventsFileUrl(String deploymentEventsFileUrl) {
        this.deploymentEventsFileUrl = deploymentEventsFileUrl;
    }

    /**
     * Indicates if the given store path is the deployment events file.
     */
    protected boolean isDeploymentEventsFile(String path) {
        if (isEmpty(deploymentEventsFileUrl)) {
            return false;
        }
        return ContentStoreUtils.normalizePath(deploymentEventsFileUrl).equals(ContentStoreUtils.normalizePath(path));
    }

    /**
     * Check if the result of listing S3 object response is empty
     *
     * @param result instance of {@link ListObjectsV2Response}
     * @return true if the result is empty, false otherwise
     */
    protected boolean isResultEmpty(ListObjectsV2Response result) {
        return (!result.hasCommonPrefixes() || result.commonPrefixes().isEmpty())
               && (!result.hasContents() || result.contents().isEmpty());
    }

    /**
     * {@inheritDoc}
     */
    @Override
    public Context createContext(final String id, final String rootFolderPath, final boolean mergingOn,
                                 final boolean cacheOn, final int maxAllowedItemsInCache,
                                 final boolean ignoreHiddenFiles, Map<String, String> configurationVariables)
            throws RootFolderNotFoundException, StoreException, AuthenticationException {

        S3Uri uri = client.utilities().parseUri(URI.create(removeEnd(rootFolderPath, DELIMITER)));
        ListObjectsV2Request request = ListObjectsV2Request.builder()
                .bucket(uri.bucket().orElseThrow(S3BucketNotConfiguredException::new))
                .prefix(uri.key().orElse(""))
                .delimiter(DELIMITER).build();
        ListObjectsV2Response result = client.listObjectsV2(request);

        if (isResultEmpty(result)) {
            throw new RootFolderNotFoundException(format("Root folder '%s' not found", rootFolderPath));
        }

        return new S3Context(id, this, rootFolderPath, mergingOn, cacheOn, maxAllowedItemsInCache,
                ignoreHiddenFiles, uri, configurationVariables);
    }

    @Override
    protected Content getContent(Context context, CachingOptions cachingOptions,
                                 File file) throws InvalidContextException, StoreException {
        if (!(file instanceof S3Object s3Object)) {
            throw new StoreException(format("'%s' is not an S3 object", file));
        }

        return s3Object;
    }

    /**
     * {@inheritDoc}
     */
    @Override
    protected File doFindFile(Context context, String path) throws InvalidContextException, StoreException {
        if (context.ignoreHiddenFiles() && isHidden(path)) {
            return null;
        }

        S3Context s3Context = (S3Context) context;
        String bucketName = s3Context.getBucket();
        String key = toS3Key(s3Context, path);
        if (isDeploymentEventsFile(path)) {
            return getObject(s3Context, client, bucketName, key);
        }

        if (isEmpty(FilenameUtils.getExtension(key))) {
            // If it is a folder, check if there are objects with the prefix
            try {
                logger.debug("Checking if S3 prefix 's3://{}/{}' exists", bucketName, key);

                ListObjectsV2Request request = ListObjectsV2Request.builder()
                        .bucket(bucketName)
                        .prefix(appendIfMissing(key, DELIMITER))
                        .delimiter(DELIMITER)
                        .build();
                ListObjectsV2Response result = client.listObjectsV2(request);
                if (!isResultEmpty(result)) {
                    return new S3Prefix(bucketName, key);
                }
            } catch (S3Exception e) {
                if (e.statusCode() == HttpStatus.SC_NOT_FOUND) {
                    logger.debug("S3 prefix 's3://{}/{}' not found", bucketName, key);
                } else {
                    throw new StoreException(format("Error listing objects for S3 prefix 's3://%s/%s'", bucketName, key), e);
                }
            }
        } else {
            // If it is a file, get metadata and content for the file
            return getObject(s3Context, client, bucketName, key);
        }
        return null;
    }

    /**
     * {@inheritDoc}
     */
    @Override
    protected List<File> doGetChildren(Context context, File dir)
            throws InvalidContextException, StoreException {

        if (!(dir instanceof S3Prefix s3Prefix)) {
            throw new StoreException(format("'%s' is not an S3 prefix", dir));
        }

        S3Context s3Context = (S3Context) context;
        String bucketName = s3Context.getBucket();

        logger.debug("Listing objects for S3 prefix 's3://{}/{}'", bucketName, s3Prefix);

        List<File> children = new CachingAwareList<>();
        ListObjectsV2Request request = ListObjectsV2Request.builder()
                .bucket(bucketName)
                .prefix(s3Prefix.getPrefix())
                .delimiter(DELIMITER)
                .build();
        ListObjectsV2Iterable result = client.listObjectsV2Paginator(request);
        for (ListObjectsV2Response page : result) {
            page.commonPrefixes().stream()
                    .filter(p -> !context.ignoreHiddenFiles() || !isHidden(p.prefix()))
                    .forEach(p -> children.add(new S3Prefix(bucketName, p.prefix())));

            page.contents().stream()
                    .filter(s -> !context.ignoreHiddenFiles() || !isHidden(s.key()))
                    .forEach(s -> children.add(new S3File(bucketName, s.key())));
        }

        return children;
    }

    /**
     * {@inheritDoc}
     */
    @Override
    public boolean validate(final Context context) throws StoreException, AuthenticationException {
        S3Context s3Context = (S3Context) context;
        String bucketName = s3Context.getBucket();
        String rootPrefix = s3Context.getKey();

        logger.debug("Listing objects for S3 context root prefix 's3://{}/{}'", bucketName, rootPrefix);

        ListObjectsV2Request request = ListObjectsV2Request.builder()
                .bucket(bucketName)
                .prefix(rootPrefix)
                .delimiter(DELIMITER)
                .maxKeys(1)
                .build();
        ListObjectsV2Response result = client.listObjectsV2(request);

        return !isResultEmpty(result);
    }

    /**
     * {@inheritDoc}
     */
    @Override
    public void destroyContext(final Context context) throws StoreException, AuthenticationException {
        // Nothing to do ...
    }

    private boolean isHidden(final String path) {
        return FilenameUtils.getName(path).startsWith(".");
    }

    /**
     * Builds an S3 object key from the context base key and a store path.
     * An empty base key never produces a leading slash.
     */
    protected String toS3Key(S3Context context, String storePath) {
        String key = CS.appendIfMissing(context.getKey(), DELIMITER) + stripStart(storePath, DELIMITER);
        return stripStart(key, DELIMITER);
    }

    /**
     * Get S3 object metadata and content
     *
     * @param context the S3 context
     * @param client  instance of {@link S3Client}
     * @param bucket  bucket name
     * @param key     key name
     * @return the S3 object, metadata and content included
     */
    protected S3Object getObject(S3Context context, S3Client client, String bucket, String key) {
        GetObjectRequest getObjectRequest = GetObjectRequest.builder()
                .bucket(bucket)
                .key(key)
                .build();

        logger.debug("Getting S3 object 's3://{}/{}'", bucket, key);

        try (ResponseInputStream<GetObjectResponse> objectIS = client.getObject(getObjectRequest)) {
            GetObjectResponse objectResp = objectIS.response();
            long lastModified = objectResp.lastModified().toEpochMilli();
            long contentLength = objectResp.contentLength();

            if (shouldCache(context, key, contentLength)) {
                byte[] content = IOUtils.toByteArray(objectIS, contentLength);
                return new S3CachedObject(bucket, key, lastModified, contentLength, content);
            } else {
                objectIS.abort();

                return new S3Object(
                        bucket,
                        key,
                        lastModified,
                        contentLength,
                        getContentSupplierForS3Object(bucket, key, lastModified));
            }
        } catch (NoSuchKeyException e) {
            logger.debug("No S3 object found at 's3://{}/{}'", bucket, key);

            return null;
        } catch (Exception e) {
            throw new StoreException(format("Error getting S3 object 's3://%s/%s'", bucket, key), e);
        }
    }

    /**
     * Indicates if the content should be cached in memory.
     * Content is cached if path matches the 'cacheAllowedPaths` or is the deployment events file,
     * and the content length is not greater than contentMaxLength. The deployment events file is always read
     * in a single request, so it never depends on a conditional second request that can fail when the file
     * is replaced in between.
     *
     * @param context       the S3 context
     * @param key           the S3 object key
     * @param contentLength the S3 object content length
     * @return true if the content should be cached in memory, false otherwise
     */
    protected boolean shouldCache(S3Context context, String key, long contentLength) {
        String folderPrefix = context.getKey();
        String path = removeStart(stripStart(key, DELIMITER), stripStart(folderPrefix, DELIMITER));
        // Patterns are relative to the site root and start with a single delimiter, with or without a base key
        path = CS.prependIfMissing(path, DELIMITER);

        if (!isDeploymentEventsFile(path) && !RegexUtils.matchesAny(path, cacheAllowedPaths)) {
            return false;
        }

        return contentLength <= contentMaxLength;
    }

    protected Supplier<InputStream> getContentSupplierForS3Object(String bucket, String key, long lastModified) {
        GetObjectRequest getObjectRequest = GetObjectRequest.builder()
                .bucket(bucket)
                .key(key)
                .ifUnmodifiedSince(Instant.ofEpochMilli(lastModified))
                .build();

        return () -> client.getObject(getObjectRequest);
    }

}