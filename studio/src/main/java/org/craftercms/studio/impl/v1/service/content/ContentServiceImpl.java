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
package org.craftercms.studio.impl.v1.service.content;

import jakarta.validation.Valid;
import org.apache.commons.collections4.CollectionUtils;
import org.apache.commons.io.FilenameUtils;
import org.apache.commons.io.IOUtils;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.text.StringEscapeUtils;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.entitlements.exception.EntitlementException;
import org.craftercms.commons.entitlements.model.EntitlementType;
import org.craftercms.commons.entitlements.validator.EntitlementValidator;
import org.craftercms.commons.security.permissions.DefaultPermission;
import org.craftercms.commons.security.permissions.annotations.HasPermission;
import org.craftercms.commons.security.permissions.annotations.ProtectedResourceId;
import org.craftercms.commons.validation.ValidationException;
import org.craftercms.commons.validation.annotations.param.ValidSiteId;
import org.craftercms.commons.validation.annotations.param.ValidateSecurePathParam;
import org.craftercms.commons.validation.annotations.param.ValidateStringParam;
import org.craftercms.commons.validation.validators.impl.EsapiValidator;
import org.craftercms.studio.api.v1.constant.DmConstants;
import org.craftercms.studio.api.v1.constant.DmXmlConstants;
import org.craftercms.studio.api.v1.exception.ContentNotFoundException;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v1.exception.repository.InvalidRemoteUrlException;
import org.craftercms.studio.api.v1.exception.security.AuthenticationException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v1.executor.ProcessContentExecutor;
import org.craftercms.studio.api.v1.repository.ContentRepository;
import org.craftercms.studio.api.v1.repository.RepositoryItem;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v1.service.content.*;
import org.craftercms.studio.api.v1.service.dependency.DependencyDiffService;
import org.craftercms.studio.api.v1.service.dependency.DependencyService;
import org.craftercms.studio.api.v1.service.security.SecurityService;
import org.craftercms.studio.api.v1.to.*;
import org.craftercms.studio.api.v2.annotation.*;
import org.craftercms.studio.api.v2.annotation.policy.*;
import org.craftercms.studio.api.v2.dal.*;
import org.craftercms.studio.api.v2.event.content.ContentEvent;
import org.craftercms.studio.api.v2.event.content.DeleteContentEvent;
import org.craftercms.studio.api.v2.event.content.MoveContentEvent;
import org.craftercms.studio.api.v2.event.lock.LockContentEvent;
import org.craftercms.studio.api.v2.event.site.SyncFromRepoEvent;
import org.craftercms.studio.api.v2.exception.configuration.ConfigurationException;
import org.craftercms.studio.api.v2.exception.content.ContentExistException;
import org.craftercms.studio.api.v2.service.audit.internal.ActivityStreamServiceInternal;
import org.craftercms.studio.api.v2.service.audit.internal.AuditServiceInternal;
import org.craftercms.studio.api.v2.service.dependency.internal.DependencyServiceInternal;
import org.craftercms.studio.api.v2.service.item.internal.ItemServiceInternal;
import org.craftercms.studio.api.v2.service.policy.internal.PolicyServiceInternal;
import org.craftercms.studio.api.v2.service.security.internal.UserServiceInternal;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.service.workflow.internal.WorkflowServiceInternal;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.api.v2.utils.StudioUtils;
import org.craftercms.studio.impl.v1.util.ContentFormatUtils;
import org.craftercms.studio.impl.v1.util.ContentItemOrderComparator;
import org.craftercms.studio.impl.v1.util.ContentUtils;
import org.craftercms.studio.impl.v2.utils.DateUtils;
import org.craftercms.studio.impl.v2.utils.TimeUtils;
import org.craftercms.studio.impl.v2.utils.spring.ContentResource;
import org.craftercms.studio.model.policy.Action;
import org.craftercms.studio.model.policy.Type;
import org.craftercms.studio.model.policy.ValidationResult;
import org.craftercms.studio.model.rest.Person;
import org.dom4j.Document;
import org.dom4j.DocumentException;
import org.dom4j.Element;
import org.dom4j.Node;
import org.dom4j.io.SAXReader;
import org.jetbrains.annotations.NotNull;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ApplicationContextAware;
import org.springframework.core.io.Resource;
import org.springframework.validation.Validator;
import org.xml.sax.SAXException;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static java.lang.String.format;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.isNull;
import static org.apache.commons.collections4.CollectionUtils.isNotEmpty;
import static org.apache.commons.io.FilenameUtils.getFullPathNoEndSeparator;
import static org.apache.commons.io.FilenameUtils.getName;
import static org.apache.commons.lang3.StringUtils.isEmpty;
import static org.apache.commons.lang3.StringUtils.isNotEmpty;
import static org.apache.commons.lang3.StringUtils.removeEnd;
import static org.craftercms.commons.validation.annotations.param.EsapiValidationType.CONTENT_PATH_WRITE;
import static org.craftercms.studio.api.v1.constant.DmConstants.*;
import static org.craftercms.studio.api.v1.constant.DmXmlConstants.*;
import static org.craftercms.studio.api.v1.constant.StudioConstants.INDEX_FILE;
import static org.craftercms.studio.api.v1.constant.StudioConstants.*;
import static org.craftercms.studio.api.v1.constant.StudioXmlConstants.DOCUMENT_ELM_CONTENT_TYPE;
import static org.craftercms.studio.api.v2.dal.AuditLogConstants.*;
import static org.craftercms.studio.api.v2.dal.ItemState.*;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_SYSTEM_SITE;
import static org.craftercms.studio.controller.rest.ValidationUtils.validateValue;
import static org.craftercms.studio.controller.rest.v2.RequestConstants.*;
import static org.craftercms.studio.impl.v2.utils.DateUtils.getCurrentTimeIso;
import static org.craftercms.studio.permissions.StudioPermissionsConstants.PATH_RESOURCE_ID;
import static org.craftercms.studio.permissions.StudioPermissionsConstants.PERMISSION_CONTENT_WRITE;

/**
 * Content Services that other services may use
 * @author russdanner
 */
public class ContentServiceImpl implements ContentService, ApplicationContextAware {
    // TODO: SJ: Refactor in 2.7.x to leverage Crafter Core as this will automatically enable inheritance, caching and
    // TODO: SJ: make that feature available to end user.
    private static final Logger logger = LoggerFactory.getLogger(ContentServiceImpl.class);

    private static final String COPY_DEP_XPATH = "//*/text()[contains(normalize-space(.),'{copyDep}')]/parent::*";
    private static final String COPY_DEP = "{copyDep}";
    private static final String ELM_ORDER_DEFAULT_SELECTOR = "//" + DmXmlConstants.ELM_ORDER_DEFAULT;

    private ContentRepository _contentRepository;
    private org.craftercms.studio.api.v2.repository.ContentRepository contentRepository;
    protected ServicesConfig servicesConfig;
    protected DependencyService dependencyService;
    protected DependencyServiceInternal dependencyServiceV2;
    protected ProcessContentExecutor contentProcessor;
    protected SecurityService securityService;
    protected DmPageNavigationOrderService dmPageNavigationOrderService;
    protected DmContentLifeCycleService dmContentLifeCycleService;
    protected SitesService siteService;
    protected ContentItemIdGenerator contentItemIdGenerator;
    protected StudioConfiguration studioConfiguration;
    protected DependencyDiffService dependencyDiffService;
    protected ContentTypeService contentTypeService;
    protected EntitlementValidator entitlementValidator;
    protected AuditServiceInternal auditServiceInternal;
    protected ItemServiceInternal itemServiceInternal;
    protected WorkflowServiceInternal workflowServiceInternal;
    protected UserServiceInternal userServiceInternal;
    protected ApplicationContext applicationContext;
    protected ActivityStreamServiceInternal activityStreamServiceInternal;
    protected PolicyServiceInternal policyService;

    protected org.craftercms.studio.api.v2.service.content.ContentService contentServiceV2;

    /**
     * file and folder name patterns for copied files and folders
     */
    public final static Pattern COPY_FILE_PATTERN = Pattern.compile("(.+)-(\\d+)\\.(.+)");
    public final static Pattern COPY_FOLDER_PATTERN = Pattern.compile("(.+)-(\\d+)");

    public final static Pattern COPY_FILE_MODIFIER_PATTERN = Pattern.compile(".+(-copy-(\\d+))(.+)?(\\..*)?");
    public final static String COPY_FILE_MODIFIER_FORMAT = "%s-copy-%s%s";

    public final static String INTERNAL_NAME_MODIFIER_PATTERN = "\\s\\(Copy \\d+\\)";
    public final static String INTERNAL_NAME_MODIFIER_FORMAT = "%s (Copy %s)";

    @Deprecated
    @Override
    @Valid
    public boolean contentExists(@ValidSiteId String site,
                                 @ValidateSecurePathParam String path) {
        // TODO: SJ: Refactor in 2.7.x as this might already exists in Crafter Core (which is part of the new Studio)
        return this._contentRepository.contentExists(site, path);
    }

    @Override
    public void checkContentExists(String site, String path) throws ServiceLayerException {
        this.contentRepository.checkContentExists(site, path);
    }

    @Override
    @Valid
    public boolean shallowContentExists(String site,
                                        @ValidateSecurePathParam String path) {
        return this._contentRepository.shallowContentExists(site, path);
    }

    @Override
    @Valid
    public InputStream getContent(String site,
                                  @ValidateSecurePathParam String path)
            throws ContentNotFoundException {
        // TODO: SJ: Refactor in 4.x as this already exists in Crafter Core (which is part of the new Studio)
        if (StringUtils.equals(site, studioConfiguration.getProperty(CONFIGURATION_GLOBAL_SYSTEM_SITE))) {
            return this._contentRepository.getContent(StringUtils.EMPTY, path);
        } else {
            return this._contentRepository.getContent(site, path);
        }
    }

    @Override
    @Valid
    public long getContentSize(@ValidateStringParam String site,
                               @ValidateStringParam String path) {
        return contentRepository.getContentSize(site, path);
    }

    @Override
    @Valid
    public String getContentAsString(String site,
                                     @ValidateSecurePathParam String path) {
        return getContentAsString(site, path, null);
    }

    @Override
    @Valid
    public void checkWriteAssetPath(@ValidateStringParam String path) throws ServiceLayerException {
        if (path.startsWith(SLASH_SITE)) {
            throw new ServiceLayerException(format("Unable to write asset content to the path '%s'.", path));
        }
    }

    @Override
    @LogExecutionTime
    public String shallowGetContentAsString(String siteId, String path) {
        return getContentAsStringInternal(siteId, path, null, true);
    }

    @Override
    @Valid
    public String getContentAsString(@ValidSiteId String site,
                                     @ValidateSecurePathParam String path,
                                     String encoding)  {
        return getContentAsStringInternal(site, path, encoding, false);
    }

    private String getContentAsStringInternal(String site, String path, String encoding, boolean shallow) {
        return TimeUtils.logExecutionTime(() -> {
            String content = null;
            try (InputStream is = _contentRepository.getContent(site, path, shallow)) {
                if (is != null) {
                    if (isEmpty(encoding)) {
                        content = IOUtils.toString(is, UTF_8);
                    } else {
                        content = IOUtils.toString(is, encoding);
                    }
                }
            } catch (Exception e) {
                logger.debug("Failed to get content as string from site '{}' path '{}'", site, path, e);
            }
            return content;
        }, logger, format("Method 'ContentServiceImpl.getContentAsStringInternal(..)' with parameters %s", Arrays.asList(site, path, encoding, shallow)));
    }

    @Override
    @Valid
    public Document getContentAsDocument(@ValidateStringParam String site,
                                         @ValidateSecurePathParam String path)
            throws DocumentException {
        // TODO: SJ: Refactor in 4.x as this already exists in Crafter Core (which is part of the new Studio)
        Document retDocument = null;
        InputStream is = null;
        try {
            is = this.getContent(site, path);
        } catch (ContentNotFoundException e) {
            logger.debug("Content not found at site '{}' path '{}'", site, path, e);
        }

        if (is != null) {
            try {
                SAXReader saxReader = new SAXReader();
                try {
                    saxReader.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
                    saxReader.setFeature("http://xml.org/sax/features/external-general-entities", false);
                    saxReader.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
                } catch (SAXException e) {
                    logger.error("Unable to turn off external entity loading, This could be a security risk.", e);
                }
                retDocument = saxReader.read(is);
            }
            finally {
                try {
                    if (is != null) {
                        is.close();
                    }
                }
                catch (IOException e) {
                    logger.debug("Failed to close the stream for item at site '{}' path '{}'", site, path, e);
                }
            }
        }

        return retDocument;
    }

    @Override
    @Valid
    public Resource getContentAsResource(@ValidateStringParam String site,
                                         @ValidateSecurePathParam String path)
        throws ContentNotFoundException {
        if (contentExists(site, path)) {
            return new ContentResource(this, site, path);
        } else {
            throw new ContentNotFoundException(path, site,
                format("File '%s' not found in site '%s'", path, site));
        }
    }

    @Override
    @Valid
    @ValidateAction(type = Type.CREATE)
    @HasPermission(type = DefaultPermission.class, action = PERMISSION_CONTENT_WRITE)
    @RequireSiteExists
    public void writeContent(@SiteId String site,
                             @ProtectedResourceId(PATH_RESOURCE_ID) @ValidateSecurePathParam @ActionTargetPath String path,
                             @ActionTargetFilename String fileName,
                             @ActionContentType String contentType,
                             InputStream input,
                             String createFolders,
                             String edit,
                             String unlock)
            throws ServiceLayerException, UserNotFoundException, ValidationException {
        Validator pathValidator = new EsapiValidator(CONTENT_PATH_WRITE);
        validateValue(pathValidator, path, REQUEST_PARAM_PATH);
        validateValue(pathValidator, fileName, REQUEST_PARAM_NAME);
        writeContent(site, path, fileName, contentType, input, createFolders, edit, unlock, false);
    }

    @Override
    @Valid
    @ValidateAction(type = Type.CREATE)
    @HasPermission(type = DefaultPermission.class, action = PERMISSION_CONTENT_WRITE)
    public void writeContent(@SiteId final String site,
                             @ProtectedResourceId(PATH_RESOURCE_ID) @ActionTargetPath final String path,
                             @ActionTargetFilename final String fileName,
                             @ActionContentType final String contentType,
                             final InputStream input,
                             final String createFolders,
                             final String edit,
                             final String unlock,
                             final boolean skipAuditLogInsert) throws ServiceLayerException, UserNotFoundException {
        try {
            entitlementValidator.validateEntitlement(EntitlementType.ITEM, 1);
        } catch (EntitlementException e) {
            throw new ServiceLayerException("Unable to complete request due to entitlement limits. Please contact your "
                    + "system administrator.");
        }

        // Let's force path to include the filename
        String pathWithFilename = removeEnd(path.replaceAll("//", "/"), FILE_SEPARATOR);
        if (!path.endsWith(fileName)) {
            pathWithFilename += FILE_SEPARATOR + fileName;
        }

        Map<String, String> params = new HashMap<>();
        params.put(DmConstants.KEY_SITE, site);
        params.put(DmConstants.KEY_PATH, pathWithFilename);
        params.put(DmConstants.KEY_FILE_NAME, fileName);
        params.put(DmConstants.KEY_CONTENT_TYPE, contentType);
        params.put(DmConstants.KEY_CREATE_FOLDERS, createFolders);
        params.put(DmConstants.KEY_EDIT, edit);
        params.put(DmConstants.KEY_UNLOCK, unlock);
        params.put(DmConstants.KEY_SKIP_AUDIT_LOG_INSERT, String.valueOf(skipAuditLogInsert));

        // Check if the user is saving and closing (releasing the lock) or just saving and will continue to edit
        // If "unlock" is empty, it means it's a save and close operation
        // if "unlock" is set to "false", it also means it's a save and continue operation
        boolean isSaveAndClose = (StringUtils.isNotEmpty(unlock) && !unlock.equalsIgnoreCase("false"));

        doWriteContent(site, pathWithFilename, fileName, contentType, input, params, isSaveAndClose);
    }

    /**
     * Write content to the repository
     *
     * @param site           the site id
     * @param path           the path, including filename
     * @param fileName       the filename
     * @param contentType    the content type
     * @param input          content to be written
     * @param params         parameter map for the content processor pipeline
     * @param isSaveAndClose true if the user is saving and closing (releasing the lock) or just saving and will continue to edit
     * @throws ServiceLayerException if the content cannot be written
     * @throws UserNotFoundException if the user cannot be found
     */
    private void doWriteContent(final String site,
                                final String path,
                                final String fileName,
                                final String contentType,
                                final InputStream input,
                                final Map<String, String> params,
                                final boolean isSaveAndClose) throws ServiceLayerException, UserNotFoundException {

        String folderPath = removeEnd(path, FILE_SEPARATOR + fileName);
        String id = site + ":" + path + ":" + fileName + ":" + contentType;

        try {
            boolean shouldUpdateChildrenParent = false;
            if (contentExists(site, path)) {
                trySetSystemProcessing(site, path);
            } else {
                // Check if creating a new page to an existing folder
                boolean isPage = path.startsWith(ROOT_PATTERN_PAGES) && path.endsWith(FILE_SEPARATOR + INDEX_FILE);
                shouldUpdateChildrenParent = isPage && contentExists(site, folderPath);

                // Content does not exist; check for moved content and deleted content
                if (itemServiceInternal.previousPathExists(site, path)) {
                    logger.error("Content '{}' in site '{}', cannot be created " +
                            "because this name/URL was in use by another content item that has been moved or " +
                            "deleted but not yet published.", path, site);
                    throw new ServiceLayerException(format("Content '%s' in site '%s', cannot be created " +
                            "because this name/URL was in use by another content item that has been moved or " +
                            "deleted but not yet published.", path, site));
                }
            }

            // TODO: SJ: Content is being written here via the pipeline, this is not the best design and will be
            // TODO: SJ: refactored in 2.7.x
            processContent(site, id, input, true, params, getContentChainID(path));

            if (shouldUpdateChildrenParent) {
                // Update folder's children parentId, so they become this new page children instead
                itemServiceInternal.updateNewPageChildren(site, folderPath);
            }

            // TODO: SJ: Why is the item being loaded again? Why is the state being set to system not processing
            // TODO: SJ: again? Why would we insert the item into objectStateService again?
            // TODO: SJ: Refactor for 2.7.x
            ContentItemTO itemTo = getContentItem(site, path, 0);

            if (isSaveAndClose) {
                itemServiceInternal.updateStateBits(site, itemTo.getUri(), SAVE_AND_CLOSE_ON_MASK,
                        SAVE_AND_CLOSE_OFF_MASK);
            } else {
                itemServiceInternal.updateStateBits(site, itemTo.getUri(), SAVE_AND_NOT_CLOSE_ON_MASK,
                        SAVE_AND_NOT_CLOSE_OFF_MASK);
            }
        }  catch (RuntimeException e) {
            logger.error("Failed to write content at site '{}' path '{}'", site, path, e);
            itemServiceInternal.setSystemProcessing(site, path, false);
            throw e;
        }
    }

    /**
     * Tries to set the system processing flag for the given site and path. If the flag is already set, it throws an exception.
     * @param site the site
     * @param path the path
     * @throws ServiceLayerException if the flag is already set
     */
    private void trySetSystemProcessing(final String site, final String path) throws ServiceLayerException {
        if (itemServiceInternal.isSystemProcessing(site, path)) {
            // TODO: SJ: Review and refactor/redo
            logger.error("Failed to write content at site '{}' path '{}' because it is being processed " +
                    "(Object State is system processing)", site, path);
            throw new ServiceLayerException(format("Failed to write content at site '%s' path '%s' " +
                            "because it is being processed  (Object State is system processing)",
                    site, path));
        }
        itemServiceInternal.setSystemProcessing(site, path, true);
    }

    /**
     * Returns the content chain ID for the given path.
     * {@value DmConstants#CONTENT_CHAIN_FORM} for anything inside {@value DmConstants#SLASH_SITE},
     * {@value DmConstants#CONTENT_CHAIN_ASSET} otherwise.
     *
     * @param path the path
     * @return the content chain ID
     */
    @NotNull
    private static String getContentChainID(final String path) {
        // TODO: SJ: Item processing pipeline needs to be configurable without hardcoded paths
        // TODO: SJ: We need to consider various mechanics for pipeline choice other than path
        // TODO: SJ: Furthermore, we already have similar machinery in Crafter Core that might be a fit for some
        // TODO: SJ: of this work

        // default chain is asset type
        String chainID = DmConstants.CONTENT_CHAIN_ASSET;

        if (path.startsWith(SLASH_SITE)) {
            // anything inside site is a form based XML
            // example /site/website
            //         /site/components
            //         /site/books
            chainID = DmConstants.CONTENT_CHAIN_FORM;
        }
        return chainID;
    }

    @Override
    @Valid
    @ValidateAction(type = Type.CREATE)
    @HasPermission(type = DefaultPermission.class, action = PERMISSION_CONTENT_WRITE)
    @RequireSiteExists
    public void writeContentAndRename(@SiteId final String site,
                                      @ValidateSecurePathParam final String path,
                                      @ProtectedResourceId(PATH_RESOURCE_ID) @ValidateSecurePathParam @ActionTargetPath final String targetPath,
                                      @ValidateStringParam @ActionTargetFilename final String fileName,
                                      @ValidateStringParam @ActionContentType final String contentType,
                                      final InputStream input,
                                      @ValidateStringParam final String createFolders,
                                      @ValidateStringParam final  String edit,
                                      @ValidateStringParam final String unlock,
                                      final boolean createFolder) throws ServiceLayerException, ValidationException {
        // TODO: SJ: The parameters need to be properly typed. Can't have Strings that actually mean boolean. Fix in
        // TODO: SJ: 2.7.x
        // TODO: SJ: FIXME: Remove the log below after testing
        logger.debug("Write and rename item at site '{}' path '{}' targetPath '{}' "
                + "fileName '{}' content type '{}'", site, path, targetPath, fileName, contentType);

        Validator pathValidator = new EsapiValidator(CONTENT_PATH_WRITE);
        validateValue(pathValidator, path, REQUEST_PARAM_PATH);
        validateValue(pathValidator, targetPath, REQUEST_PARAM_TARGET);
        validateValue(pathValidator, fileName, REQUEST_PARAM_NAME);

        // Check if the target path already exists and prevent any operation
        boolean isIndexFile = targetPath.endsWith(FILE_SEPARATOR + INDEX_FILE);
        String checkPath = isIndexFile ? FilenameUtils.getFullPathNoEndSeparator(targetPath) : targetPath;
        if (contentExists(site, checkPath)) {
            throw new ServiceLayerException("Content " + path + " can't be renamed because target path " +
                    checkPath + " already exists");
        }
        try {
            //TODO: This should be made transactional, write will commit even if move fails
            writeContent(site, path, fileName, contentType, input, createFolders, edit, unlock, true);
            moveContent(site, path, targetPath);
        } catch (ServiceLayerException | RuntimeException | UserNotFoundException e) {
            logger.error("Failed to execute write and rename item at site '{}' path '{}' targetPath '{}' "
                    + "fileName '{}' content type '{}'", site, path, targetPath, fileName, contentType, e);
        }
    }

    /**
     * write content asset
     *
     * @param site
     * @param path
     * @param assetName
     * @param in
     * @param isImage
     * 			is this asset an image?
     * @param allowedWidth
     * 			specifies the allowed image width in pixel if the asset is an image
     * @param allowedHeight
     * 			specifies the allowed image height in pixel if the asset is an image
     * @param unlock
     * 			unlock the content upon edit?
     * @return content asset info
     * @throws ServiceLayerException
     */
    @Override
    @Valid
    @ValidateAction(type = Type.CREATE)
    @HasPermission(type = DefaultPermission.class, action = PERMISSION_CONTENT_WRITE)
    public Map<String, Object> writeContentAsset(@SiteId String site,
                                                 @ProtectedResourceId(PATH_RESOURCE_ID) @ValidateSecurePathParam @ActionTargetPath String path,
                                                 @ValidateStringParam @ActionTargetFilename String assetName,
                                                 InputStream in, String isImage, String allowedWidth,
                                                 String allowedHeight, String allowLessSize, String draft,
                                                 String unlock, String systemAsset) throws ServiceLayerException {

        try {
            entitlementValidator.validateEntitlement(EntitlementType.ITEM, 1);
        } catch (EntitlementException e) {
            throw new ServiceLayerException("Unable to complete request due to entitlement limits. Please contact your "
                + "system administrator.");
        }

        boolean isSystemAsset = Boolean.parseBoolean(systemAsset);

        Map<String, String> params = new HashMap<>();
        params.put(DmConstants.KEY_SITE, site);
        params.put(DmConstants.KEY_PATH, path);
        params.put(DmConstants.KEY_FILE_NAME, assetName);
        params.put(DmConstants.KEY_IS_IMAGE, isImage);
        params.put(DmConstants.KEY_ALLOW_LESS_SIZE, allowLessSize);
        params.put(DmConstants.KEY_ALLOWED_WIDTH, allowedWidth);
        params.put(DmConstants.KEY_ALLOWED_HEIGHT, allowedHeight);
        params.put(DmConstants.KEY_CONTENT_TYPE, "");
        params.put(DmConstants.KEY_CREATE_FOLDERS, "true");

        params.put(DmConstants.KEY_UNLOCK, unlock);
        params.put(DmConstants.KEY_SYSTEM_ASSET, String.valueOf(isSystemAsset));

        boolean exists = contentExists(site, path+ FILE_SEPARATOR + assetName);
        params.put(DmConstants.KEY_ACTIVITY_TYPE, (exists ? OPERATION_UPDATE : OPERATION_CREATE));

        String id = site + ":" + path + ":" + assetName + ":" + "";
        // processContent will close the input stream
        ContentItemTO item = null;
        try {
            path = path + FILE_SEPARATOR + assetName;
            item = getContentItem(site, path);

            if (item != null) {
                if (itemServiceInternal.isSystemProcessing(site, path)) {
                    logger.error("Failed to write content because item at site '{}' path '{}' is being processed " +
                            "(Object State is SYSTEM_PROCESSING)", site, path);
					// TODO: Review the exception below
                    throw new RuntimeException(format("Failed to write content because item at site '%s' path '%s' " +
                            "is being processed (Object State is SYSTEM_PROCESSING)", site, path));
                }
                itemServiceInternal.setSystemProcessing(site, path, true);
            }

            if (itemServiceInternal.previousPathExists(site, path)) {
                throw new ServiceLayerException(format("Content '%s' in site '%s' cannot be created because "
                    + "this name/URL was in use by another content item that has been moved or deleted but "
                    + "not yet published.", path, site));
            }

            ResultTO result = processContent(site, id, in, false, params, DmConstants.CONTENT_CHAIN_ASSET);
            ContentAssetInfoTO assetInfoTO = (ContentAssetInfoTO)result.getItem();

            if (isSystemAsset) {
                path = path.replace(assetName, assetInfoTO.getFileName());
            }

            item = getContentItem(site, path);
            item.setSize(assetInfoTO.getSize());
            item.setSizeUnit(assetInfoTO.getSizeUnit());
            if (Boolean.parseBoolean(unlock)) {
                itemServiceInternal.updateStateBits(site, path, SAVE_AND_CLOSE_ON_MASK, SAVE_AND_CLOSE_OFF_MASK);
            } else {
                itemServiceInternal.updateStateBits(site, path, SAVE_AND_NOT_CLOSE_ON_MASK, SAVE_AND_NOT_CLOSE_OFF_MASK);
            }

            Map<String, Object> toRet = new HashMap<>();
            toRet.put("success", true);
            toRet.put("message", item);
            return toRet;
        } catch (Exception e) {
            logger.error("Failed to process content at site '{}' path '{}'", site, path, e);
            Map<String, Object> toRet = new HashMap<>();
            toRet.put("success", false);
            toRet.put("message", e.getMessage());
            toRet.put("error", e);
            return toRet;
        } finally {
            if (item != null) {
                itemServiceInternal.setSystemProcessing(site, path, false);
            }
        }
    }

    // This method is used for writing configuration files, this needs to be refactored in 3.1+
    @Override
    @Valid
    @HasPermission(type = DefaultPermission.class, action = PERMISSION_CONTENT_WRITE)
    public String writeContent(@SiteId String siteId,
                                @ProtectedResourceId(PATH_RESOURCE_ID) @ValidateSecurePathParam String path,
                                InputStream content)
            throws ServiceLayerException {
        boolean result;

        String commitId = _contentRepository.writeContent(siteId, path, content);

        result = StringUtils.isNotEmpty(commitId);
        if (result && isNotEmpty(siteId)) {
            applicationContext.publishEvent(new SyncFromRepoEvent(siteId));
        }
        return commitId;
    }

    @Override
    @Valid
    @HasPermission(type = DefaultPermission.class, action = PERMISSION_CONTENT_WRITE)
    public boolean writeContentAndNotify(@SiteId String site,
                                @ProtectedResourceId(PATH_RESOURCE_ID) @ValidateSecurePathParam String path,
                                InputStream content)
            throws ServiceLayerException {
        boolean result = isNotEmpty(writeContent(site, path, content));
        if (result) {
            notifyContentEvent(site, path);
        }

        return result;
    }

    /**
     * Notify when there is a content update
     * @param site site name
     * @param path path name
     */
    @Override
    @Valid
    public void notifyContentEvent(@ValidateStringParam String site, @ValidateSecurePathParam String path) {
        applicationContext.publishEvent(new ContentEvent(securityService.getAuthentication(), site, path));
    }

    @Override
    @RequireSiteExists
    public boolean validateAndCreateFolder(@SiteId String site, String path, String name)
            throws ServiceLayerException, UserNotFoundException, ValidationException {
        Validator pathValidator = new EsapiValidator(CONTENT_PATH_WRITE);
        validateValue(pathValidator, path, REQUEST_PARAM_PATH);
        validateValue(pathValidator, name, REQUEST_PARAM_NAME);

        return this.createFolder(site, path, name);
    }

    /**
     * Validates the folder creation action against policies and returns the modified folder path if applicable.
     * It also validates the result path if the policy validation results in a modification.
     *
     * @param site       the site where the folder is being created
     * @param folderPath the full path of the folder being created (including the new folder name)
     * @return the modified folder path if the policy validation results in a modification, otherwise returns the original folder path
     * @throws ServiceLayerException if the folder creation is denied by policy or if there is an error during validation
     */
    private String validateCreateFolder(String site, String folderPath) throws ServiceLayerException {
        Action action = new Action();
        action.setType(Type.CREATE);
        action.setTarget(folderPath);
        List<ValidationResult> results = null;
        try {
            results = policyService.validate(site, List.of(action));
            boolean denied = results.stream().anyMatch(result -> !result.isAllowed());
            if (denied) {
                throw new ServiceLayerException(format(
                        "Folder creation denied by policy for site '%s' path '%s'", site, folderPath));
            }
            var modified = results.stream()
                    .filter(result -> isNotEmpty(result.getModifiedValue()))
                    .findFirst();
            if (modified.isPresent()) {
                ValidationResult result = modified.get();
                Validator pathValidator = new EsapiValidator(CONTENT_PATH_WRITE);
                validateValue(pathValidator, result.getModifiedValue(), REQUEST_PARAM_PATH);
                return result.getModifiedValue();
            }

            return folderPath;
        } catch (ConfigurationException e) {
            throw new ServiceLayerException(format("Error while validating folder creation for site '%s' path '%s'", site, folderPath), e);
        } catch (ValidationException e) {
            throw new ServiceLayerException(format("Validation error while validating folder creation for site '%s' path '%s'", site, folderPath), e);
        }
    }

    @Override
    @Valid
    @ValidateAction(type = Type.CREATE)
    public boolean createFolder(@ValidateStringParam @SiteId String site,
                                @ValidateSecurePathParam @ActionTargetPath String path,
                                @ValidateStringParam @ActionTargetFilename String name)
            throws ServiceLayerException, UserNotFoundException {
        String modifiedValue = validateCreateFolder(site,path + FILE_SEPARATOR + name);
        path = getFullPathNoEndSeparator(modifiedValue);
        name = getName(modifiedValue);
        String folderPath = path + FILE_SEPARATOR + name;

        if (_contentRepository.contentExists(site, folderPath)) {
            throw new ContentExistException(format("Folder '%s' already exists in site '%s'", folderPath, site));
        }

        String commitId = _contentRepository.createFolder(site, path, name);
        if (commitId == null) {
            return false;
        }
        Item parentItem = itemServiceInternal.getItem(site, path, true);
        if (isNull(parentItem)) {
            parentItem = createMissingParentItem(site, path, commitId);
        }
        itemServiceInternal.persistItemAfterCreateFolder(site, folderPath, name, securityService.getCurrentUser(),
                commitId, parentItem.getId());

        String username = securityService.getCurrentUser();
        Site siteFeed = siteService.getSite(site);
        AuditLog auditLog = auditServiceInternal.createAuditLogEntry();
        auditLog.setOperation(OPERATION_CREATE);
        auditLog.setCommitId(commitId);
        auditLog.setSiteId(siteFeed.getId());
        auditLog.setActorId(username);
        // TODO: SJ: There should be a helper method to consistently create these keys/paths
        auditLog.setPrimaryTargetId(site + ":" + folderPath);
        auditLog.setPrimaryTargetType(TARGET_TYPE_FOLDER);
        auditLog.setPrimaryTargetValue(folderPath);
        auditServiceInternal.insertAuditLog(auditLog);
        applicationContext.publishEvent(new SyncFromRepoEvent(site));
        applicationContext.publishEvent(new ContentEvent(securityService.getAuthentication(), site, folderPath));

        return true;
    }

    private Item createMissingParentItem(String site, String parentPath, String commitId)
            throws UserNotFoundException, ServiceLayerException {
        String ancestorPath = ContentUtils.getParentUrl(parentPath);
        String name = ContentUtils.getPageName(parentPath);
        Item ancestor = itemServiceInternal.getItem(site, ancestorPath, true);
        if (isNull(ancestor)) {
            createMissingParentItem(site, ancestorPath, commitId);
            ancestor = itemServiceInternal.getItem(site, ancestorPath, true);
        }
        itemServiceInternal.persistItemAfterCreateFolder(site, parentPath, name, securityService.getCurrentUser(),
                commitId, ancestor.getId());
        return itemServiceInternal.getItem(site, parentPath, true);
    }

    @Override
    @Valid
    public boolean deleteContent(@ValidateStringParam String site,
                                 @ValidateSecurePathParam String path,
                                 @ValidateStringParam String approver)
            throws ServiceLayerException, UserNotFoundException {
        return deleteContent(site, path, true, approver);
    }

    @Override
    @Valid
    public boolean deleteContent(@ValidateStringParam String site,
                                 @ValidateSecurePathParam String path, boolean generateActivity,
                                 @ValidateStringParam String approver)
            throws ServiceLayerException, UserNotFoundException {
        String commitId;
        boolean toReturn = false;
        if (generateActivity) {
            generateDeleteActivity(site, path, approver);
        }
        commitId = _contentRepository.deleteContent(site, path, approver);

        itemServiceInternal.deleteItem(site, path);
        try {
            dependencyServiceV2.deleteItemDependencies(site, path);
        } catch (ServiceLayerException e) {
            logger.error("Failed to delete dependencies for item at site '{}' path '{}'", site, path, e);
        }

        applicationContext.publishEvent(new DeleteContentEvent(securityService.getAuthentication(), site, path));

        // TODO: SJ: Add commitId to database for this item in version 2.7.x

        if (commitId != null) {
            toReturn = true;
        }

        return toReturn;
    }

    protected void generateDeleteActivity(String site, String path, String approver)
            throws ServiceLayerException, UserNotFoundException {
        // This method creates a database record to show the activity of deleting a file
        // TODO: SJ: This type of thing needs to move to the audit service which handles all records related to
        // TODO: SJ: activities. Fix in 3.1+ by introducing the audit service and refactoring accordingly
        if (isEmpty(approver)) {
            approver = securityService.getCurrentUser();
        }
        boolean exists = contentExists(site, path);
        if (exists) {
            User user = userServiceInternal.getUserByIdOrUsername(-1, approver);
            Item it = itemServiceInternal.getItem(site, path);
            ContentItemTO item = getContentItem(site, path, 0);
            logger.debug("Post delete activity for site '{}' path '{}' approved by '{}'", site, path, approver);
            Site siteFeed = siteService.getSite(site);
            AuditLog auditLog = auditServiceInternal.createAuditLogEntry();
            auditLog.setOperation(OPERATION_DELETE);
            auditLog.setSiteId(siteFeed.getId());
            auditLog.setActorId(approver);
            auditLog.setPrimaryTargetId(site + ":" + path);
            auditLog.setPrimaryTargetType(TARGET_TYPE_CONTENT_ITEM);
            auditLog.setPrimaryTargetValue(path);
            auditLog.setPrimaryTargetSubtype(getContentTypeClass(site, path));
            auditServiceInternal.insertAuditLog(auditLog);

            activityStreamServiceInternal.insertActivity(siteFeed.getId(), user.getId(), OPERATION_DELETE,
                    DateUtils.getCurrentTime(), it, null);

            // process content life cycle
            if (path.endsWith(DmConstants.XML_PATTERN)) {

                String contentType = item.getContentType();
                dmContentLifeCycleService.process(site, approver, path,
                        contentType, DmContentLifeCycleService.ContentLifeCycleOperation.DELETE, null);
            }
        }
    }

    @Override
    @Valid
    @ValidateAction(type = Type.COPY)
    public String copyContent(@ValidateStringParam @SiteId String site,
                              @ValidateSecurePathParam @ActionSourcePath String fromPath,
                              @ValidateSecurePathParam @ActionTargetPath String toPath)
            throws ServiceLayerException, UserNotFoundException {
        return copyContent(site, fromPath, toPath, new HashSet<>());
    }

    /**
     * internal method copy that handles
     * Get dependencies is already recursive
     */
    protected String copyContent(String site, String fromPath, String toPath, Set<String> processedPaths)
            throws ServiceLayerException, UserNotFoundException {
        String retNewFileName = null;

        String lifecycleOp = DmContentLifeCycleService.ContentLifeCycleOperation.COPY.toString();
        String user = securityService.getCurrentUser();
        String copyPath = null;

        try {
            PastedPathMap copyPathMap = constructNewPathForCutCopy(site, fromPath, toPath, true);
            copyPath = copyPathMap.filePath;
            String copyPathModifier = copyPathMap.modifier;
            String copyPathFileName = copyPathMap.fileName;
            String copyPathFolder = copyPathMap.fileFolder;

            String copyPathOnly = copyPath.substring(0, copyPath.lastIndexOf(FILE_SEPARATOR));
            String copyFileName = copyPath.substring(copyPath.lastIndexOf(FILE_SEPARATOR)+1);

            if(!processedPaths.contains(copyPath)) {
                ContentItemTO fromItem = getContentItem(site, fromPath, 0);

                if (fromItem.isFolder()) {
                    createFolder(site, copyPathOnly, copyFileName);
                    // copy was successful, return the new name
                    retNewFileName = copyPath;
                } else {
                    InputStream copyContent = null;
                    try {
                        String contentType = fromItem.getContentType();
                        InputStream fromContent = getContent(site, fromPath);
                        if (fromPath.endsWith(DmConstants.XML_PATTERN)) {
                            Document fromDocument = ContentUtils.convertStreamToXml(fromContent);

                            Map<String, String> fromPageIds = getContentIds(fromDocument);

                            logger.debug("Copy item in site '{}' from '{}' to '{}', new name is '{}'",
                                    site, fromPath, toPath, copyPath);

                            // come up with a new object ID and group ID for the object
                            Map<String, String> copyObjectIds = contentItemIdGenerator.getIds();

                            Map<String, String> copyDependencies = getCopyDependencies(site, fromPath,
                                    fromPath);
                            copyDependencies = getItemSpecificDependencies(site, fromPath, fromDocument,
                                    copyDependencies);

                            logger.debug("Calculated copy dependencies for item at site '{}' path '{}' " +
                                            "dependencies '{}'",
                                            site, fromPath, copyDependencies);

                            // Duplicate the children
                            for (String dependencyKey : copyDependencies.keySet()) {
                                String dependencyPath = copyDependencies.get(dependencyKey);
                                String copyDepPath = dependencyPath;

                                // try a simple substitution
                                copyDepPath = copyDepPath.replaceAll(
                                        fromPageIds.get(KEY_PAGE_ID),
                                        copyObjectIds.get(KEY_PAGE_ID));

                                copyDepPath = copyDepPath.replaceAll(
                                        fromPageIds.get(KEY_PAGE_GROUP_ID),
                                        copyObjectIds.get(KEY_PAGE_GROUP_ID));

                                ContentItemTO targetPathItem = getContentItem(site, copyDepPath);
                                if (targetPathItem != null && targetPathItem.isFolder()) {
                                    copyDepPath = copyDepPath + FILE_SEPARATOR + FilenameUtils.getName(dependencyKey);
                                    copyDepPath = copyDepPath.replaceAll(FILE_SEPARATOR + FILE_SEPARATOR,
                                            FILE_SEPARATOR);
                                } else if (!copyDepPath.endsWith(DmConstants.XML_PATTERN)) {
                                    copyDepPath = ContentUtils.getParentUrl(copyDepPath);
                                }

                                logger.debug("Translated dependency path in site '{}' from '{}' to '{}'",
                                        site, dependencyPath, copyDepPath);

                                String newCopyDepthPath = copyContent(site, dependencyKey, copyDepPath, processedPaths);
                                fromDocument = replaceCopyDependency(fromDocument, dependencyKey, newCopyDepthPath);
                            }

                            // update the file name / folder values
                            Document copyDocument = updateContentOnCopy(fromDocument, copyPathFileName, copyPathFolder,
                                    copyObjectIds, copyPathModifier);

                            copyContent = ContentUtils.convertDocumentToStream(copyDocument, CONTENT_ENCODING);
                        }

                        // This code is very similar to what is in writeContent. Consolidate this code?
                        Map<String, String> params = new HashMap<>();
                        params.put(DmConstants.KEY_SITE, site);
                        params.put(DmConstants.KEY_PATH, copyPathOnly);
                        params.put(DmConstants.KEY_FILE_NAME, copyFileName);
                        params.put(DmConstants.KEY_USER, user);
                        params.put(DmConstants.KEY_CONTENT_TYPE, contentType);
                        params.put(DmConstants.KEY_CREATE_FOLDERS, "true");
                        params.put(DmConstants.KEY_EDIT, "true");
                        params.put(DmConstants.KEY_ACTIVITY_TYPE, "false");
                        params.put(DmConstants.KEY_SKIP_CLEAN_PREVIEW, "true");
                        params.put(DmConstants.KEY_COPIED_CONTENT, "true");
                        params.put(DmConstants.CONTENT_LIFECYCLE_OPERATION, lifecycleOp);

                        String id = site + ":" + copyPathOnly + ":" + copyFileName + ":" + contentType;

                        // processContent will close the input stream
                        if (copyFileName.endsWith(DmConstants.XML_PATTERN)) {
                            processContent(site, id, copyContent, true, params, DmConstants.CONTENT_CHAIN_FORM);
                        } else {
                            processContent(site, id, fromContent, false, params, DmConstants.CONTENT_CHAIN_ASSET);
                        }

                        itemServiceInternal.setSystemProcessing(site, copyPath, false);

                        // copy was successful, return the new name
                        retNewFileName = copyPath;

                        // track that we already copied, so we don't follow a circular dependency
                        processedPaths.add(copyPath);
                    } catch (ContentNotFoundException e) {
                        logger.debug("Content not found while copying in site '{}' from '{}' to '{}', " +
                                "new name is '{}'", site, fromPath, toPath, copyPath, e);
                    } catch (DocumentException e) {
                        logger.error("Failed to copy content in site '{}' from '{}' to '{}', " +
                                "new name is '{}'", site, fromPath, toPath, copyPath, e);
                    } finally {
                        IOUtils.closeQuietly(copyContent);
                    }
                }
            } else {
                // no need to process
                retNewFileName = copyPath;
            }

            applicationContext.publishEvent(new ContentEvent(securityService.getAuthentication(), site, toPath));
        } catch(ServiceLayerException | UserNotFoundException e) {
            logger.info("Failed to copy content in site '{}' from '{}' to '{}', new name is '{}'",
                    site, fromPath, toPath, copyPath, e);
            throw e;
        }

        return retNewFileName;
    }

    protected Document replaceCopyDependency(Document document, String depPath, String copyDepPath) {
        Element root = document.getRootElement();
        List<Node> includes = root.selectNodes(COPY_DEP_XPATH.replace(COPY_DEP, depPath));
        if (includes != null) {
            for (Node includeNode : includes) {
                includeNode.setText(includeNode.getText().replace(depPath, copyDepPath));
            }
        }
        return document;
    }

    private Map<String, String> getCopyDependencies(@ValidateStringParam String site,
                                                    @ValidateSecurePathParam String sourceContentPath,
                                                    @ValidateSecurePathParam String dependencyPath)
            throws ServiceLayerException {
        Map<String, String> copyDependency = new HashMap<>();
        if(sourceContentPath.endsWith(DmConstants.XML_PATTERN) && dependencyPath.endsWith(DmConstants.XML_PATTERN)){
            ContentItemTO dependencyItem = getContentItem(site, sourceContentPath);
            if (dependencyItem != null) {
                String contentType = dependencyItem.getContentType();
                List<CopyDependencyConfigTO> copyDependencyPatterns =
                        servicesConfig.getCopyDependencyPatterns(site, contentType);
                if (copyDependencyPatterns != null && copyDependencyPatterns.size() > 0) {
                    logger.debug("Copy Pattern provided for contentType '{}' in site '{}'", contentType, site);
                    Set<String> dependencies = dependencyService.getItemDependencies(site, dependencyPath, 1);
                    if (isNotEmpty(dependencies)) {
                        for (String dependency : dependencies) {
                            for (CopyDependencyConfigTO copyConfig : copyDependencyPatterns) {
                                if (contentExists(site, dependency) &&
                                        StringUtils.isNotEmpty(copyConfig.getPattern()) &&
                                        StringUtils.isNotEmpty(copyConfig.getTarget()) &&
                                        dependency.matches(copyConfig.getPattern())) {
                                    copyDependency.put(dependency, copyConfig.getTarget());
                                }
                            }
                        }
                    }
                } else {
                    logger.debug("Copy Pattern is not provided for contentType '{}' in site '{}'", contentType, site);
                }
            } else {
                logger.debug("Dependency not found at site '{}' path '{}'", site, sourceContentPath);
            }
        }
        return copyDependency;
    }

    @Override
    @Valid
    @ValidateAction(type = Type.MOVE)
    public String moveContent(@ValidateStringParam @SiteId String siteId,
                              @ValidateSecurePathParam @ActionSourcePath String fromPath,
                              @ValidateSecurePathParam @ActionTargetPath String toPath) {
        String movePath = null;
        try {
            String sourcePath = (fromPath.contains(FILE_SEPARATOR + DmConstants.INDEX_FILE)) ?
                    fromPath.substring(0, fromPath.lastIndexOf(FILE_SEPARATOR)) : fromPath;
            String sourcePathOnly = fromPath.substring(0, fromPath.lastIndexOf(FILE_SEPARATOR));

            PastedPathMap movePathMap = constructNewPathForCutCopy(siteId, fromPath, toPath, true);
            movePath = movePathMap.filePath;
            String moveFileName = movePathMap.fileName;
            String movePathOnly = movePath.substring(0, movePath.lastIndexOf(FILE_SEPARATOR));
            boolean moveAltFileName = movePathMap.altName;
            boolean targetIsIndex = DmConstants.INDEX_FILE.equals(moveFileName);
            boolean sourceIsIndex = DmConstants.INDEX_FILE.equals(fromPath);

            String targetPath = movePathOnly;
            if(movePathOnly.equals(sourcePathOnly)
                    || (moveAltFileName && !targetIsIndex)
                    ||  (!sourceIsIndex && !targetIsIndex)) {
                // we never send index.xml to the repo, we move folders (and the folder has the rename)
                // SO otherwise, this is a rename and we need to forward the full path
                targetPath = movePath;
            }

            logger.debug("Move file in siteId '{}' from '{}' to '{}', sourcePath '{}' to target path '{}'",
                    siteId, fromPath, toPath, sourcePath, targetPath);

            // NOTE: IN WRITE SCENARIOS the repository OP IS PART of this PIPELINE, for some reason,
            // historically with MOVE it is not
            String commitId = _contentRepository.moveContent(siteId, sourcePath, targetPath);

            if (commitId != null) {
                String targetLabel = moveFileName;
                // For page and components: update label in both DB and xml
                Document movedDocument = null;
                if (movePath.endsWith(DmConstants.XML_PATTERN)) {
                    InputStream movedContentStream = getContent(siteId, movePath);
                    movedDocument = ContentUtils.convertStreamToXml(movedContentStream);
                    if (movedDocument != null) {
                        Element root = movedDocument.getRootElement();
                        updateContentOnMove(root, moveFileName, movePathMap.fileFolder, movePathMap.modifier);
                        Node internalNameNode = root.selectSingleNode(INTERNAL_NAME_XPATH);
                        if (internalNameNode != null) {
                            targetLabel = internalNameNode.getText();
                        }
                    }
                }

                applicationContext.publishEvent(new SyncFromRepoEvent(siteId));
                if (movedDocument != null) {
                    writeContent(siteId, movePath, ContentUtils.convertDocumentToStream(movedDocument, CONTENT_ENCODING));
                }

                // Update the database with the commitId for the target item
                var newParent = itemServiceInternal.getItem(siteId, toPath, true);
                Long parentId = newParent != null ? newParent.getId() : null;
                updateDatabaseOnMove(siteId, fromPath, movePath, parentId, targetLabel, movePathMap.fileFolder, commitId);
                updateChildrenOnMove(siteId, fromPath, movePath, commitId);
            } else {
                logger.error("Failed to move item in siteId '{}' from '{}' to '{}'", siteId, sourcePath, targetPath);
                movePath = fromPath;
            }

            applicationContext.publishEvent(new MoveContentEvent(securityService.getAuthentication(), siteId, fromPath, movePath));
        } catch(ServiceLayerException e) {
            logger.error("Failed to move item. Content not found while moving content in siteId '{}' from '{}' to '{}'," +
                            " new name is '{}'",
                            siteId, fromPath, toPath, movePath, e);
        } catch(UserNotFoundException e) {
            logger.error("Current user could not be found while moving content for siteId '{}' from '{}' to '{}', new name is '{}'",
                    siteId, fromPath, toPath, movePath, e);
        } catch (DocumentException e) {
            logger.error("Failed to update XML while moving content for siteId '{}' from '{}' to '{}', new name is '{}'",
                    siteId, fromPath, toPath, movePath, e);
        }

        return movePath;
    }

    protected void updateDatabaseOnMove(String site, String fromPath, String movePath, String commitId)
            throws ServiceLayerException, UserNotFoundException {
        updateDatabaseOnMove(site, fromPath, movePath, null, null, null, commitId);
    }

    protected void updateDatabaseOnMove(String site, String fromPath, String movePath, Long parentId, String label, String folderLabel, String commitId)
            throws ServiceLayerException, UserNotFoundException {
        logger.debug("updateDatabaseOnMove from '{}' to '{}'", fromPath, movePath);

        String user = securityService.getCurrentUser();

        Map<String, String> params = new HashMap<>();
        params.put(DmConstants.KEY_SOURCE_PATH, fromPath);
        params.put(DmConstants.KEY_TARGET_PATH, movePath);

        ContentItemTO renamedItem = getContentItem(site, movePath, 0);
        String contentType = renamedItem.getContentType();
        if (!renamedItem.isFolder()) {
            dmContentLifeCycleService.process(site, user, movePath, contentType, DmContentLifeCycleService
                    .ContentLifeCycleOperation.RENAME, params);
            renamedItem = getContentItem(site, movePath, 0);
        }

        // Item update
        itemServiceInternal.moveItem(site, fromPath, movePath, parentId, label);
        // Update folder when we are moving a /index.xml
        if (fromPath.contains(FILE_SEPARATOR + DmConstants.INDEX_FILE)) {
            String sourcePath = fromPath.substring(0, fromPath.lastIndexOf(FILE_SEPARATOR));
            String targetPath = movePath.substring(0, movePath.lastIndexOf(FILE_SEPARATOR));
            itemServiceInternal.moveItem(site, sourcePath, targetPath, parentId, folderLabel);
        }

        // write activity stream
        Site siteFeed = siteService.getSite(site);
        AuditLog auditLog = auditServiceInternal.createAuditLogEntry();
        auditLog.setOperation(OPERATION_MOVE);
        auditLog.setSiteId(siteFeed.getId());
        auditLog.setCommitId(commitId);
        auditLog.setActorId(user);
        auditLog.setPrimaryTargetId(site + ":" + movePath);
        if (renamedItem.isFolder()) {
            auditLog.setPrimaryTargetType(TARGET_TYPE_FOLDER);
        } else {
            auditLog.setPrimaryTargetType(TARGET_TYPE_CONTENT_ITEM);
        }
        auditLog.setPrimaryTargetValue(movePath);
        auditLog.setPrimaryTargetSubtype(getContentTypeClass(site, movePath));
        auditServiceInternal.insertAuditLog(auditLog);

        Item item = itemServiceInternal.getItem(site, movePath);
        // This is not required, the current user is already loaded in memory
        User u = userServiceInternal.getUserByIdOrUsername(-1, user);
        activityStreamServiceInternal.insertActivity(siteFeed.getId(), u.getId(), OPERATION_MOVE,
                DateUtils.getCurrentTime(), item, null);

        updateDependenciesOnMove(site, fromPath, movePath);
    }

    protected void updateDependenciesOnMove(String site, String fromPath, String movePath) {
        try {
            dependencyServiceV2.deleteItemDependencies(site, fromPath);
        } catch (ServiceLayerException e) {
            logger.error("Failed to delete dependencies at site '{}' path '{}", site, fromPath, e);
        }
        try {
            dependencyServiceV2.upsertDependencies(site, movePath);
        } catch (ServiceLayerException e) {
            logger.error("Failed to update dependencies on move content at site '{}' path '{}'", site, movePath, e);
        }
    }

    protected void updateChildrenOnMove(String site, String fromPath, String movePath, String commitId)
            throws ServiceLayerException, UserNotFoundException {
        logger.debug("updateChildrenOnMove for site '{}' from '{}' to '{}'", site, fromPath, movePath);

        // get the list of children
        ContentItemTO movedTO = getContentItem(site, movePath, 2);
        List<ContentItemTO> childrenTOs = movedTO.getChildren();

        for (ContentItemTO childTO : childrenTOs) {
            // calculate the child's from path by looking at it's parent's from path and the child new path
            // (parent move operation has already happened)
            String childToPath = childTO.getUri();

            String oldParentFolderPath = fromPath.replace(SLASH_INDEX_FILE, "");
            String parentFolderPath = movePath.replace(SLASH_INDEX_FILE, "");

            String childFromPath = childToPath.replace(parentFolderPath, oldParentFolderPath);

            logger.debug("updateChildrenOnMove handle child in site '{}' from '{}' to '{}'", site,
                    childFromPath, childToPath);

            // update database, preview, cache etc
            updateDatabaseOnMove(site, childFromPath, childToPath, commitId);

            // handle this child's children
            updateChildrenOnMove(site, childFromPath, childToPath, commitId);
        }
    }

    protected PastedPathMap constructNewPathForCutCopy(String site, String fromPath, String toPath,
                                                             boolean adjustOnCollide) throws ServiceLayerException {
        PastedPathMap result = new PastedPathMap();

        // The following rules apply to content under the site folder
        String fromPathOnly = fromPath.substring(0, fromPath.lastIndexOf(FILE_SEPARATOR));
        String fromFileNameOnly = fromPath.substring(fromPath.lastIndexOf(FILE_SEPARATOR) + 1);
        boolean fromFileIsIndex = (INDEX_FILE.equals(fromFileNameOnly));
        logger.debug("Cut/copy name rules for site '{}' from path '{}' name '{}'", site,
                fromPathOnly, fromFileNameOnly);

        if (fromFileIsIndex) {
            fromFileNameOnly = fromPathOnly.substring(fromPathOnly.lastIndexOf(FILE_SEPARATOR)+1);
            fromPathOnly = fromPathOnly.substring(0, fromPathOnly.lastIndexOf(FILE_SEPARATOR));
            logger.debug("Cut/copy name rules index for site '{}' from path '{}' name '{}'", site,
                    fromPathOnly, fromFileNameOnly);
        }

        String newPathOnly = (toPath.contains(".xml")) ?
                toPath.substring(0, toPath.lastIndexOf(FILE_SEPARATOR)) : toPath;
        String newFileNameOnly = (toPath.contains(".xml")) ?
                toPath.substring(toPath.lastIndexOf(FILE_SEPARATOR)+1) : fromFileNameOnly;

        boolean newFileIsIndex = (INDEX_FILE.equals(newFileNameOnly));
        logger.debug("Cut/copy name rules for site '{}' to path '{}' name '{}'", site, newPathOnly, newFileNameOnly);
        if (newFileIsIndex) {
            newFileNameOnly = newPathOnly.substring(newPathOnly.lastIndexOf(FILE_SEPARATOR) + 1);
            newPathOnly = newPathOnly.substring(0, newPathOnly.lastIndexOf(FILE_SEPARATOR));
            logger.debug("Cut/copy name rules index for site '{}' to path '{}' name '{}'", site,
                    newPathOnly, newFileNameOnly);
        }

        String proposedDestPath;
        String proposedDestPath_filename;
        String proposedDestPath_folder;
        boolean targetPathExistsPriorToOp = contentExists(site, toPath);

        if (fromFileIsIndex && newFileIsIndex) {
            // Example MOVE LOCATION, INDEX FILES
            // fromPath: "/site/website/search/index.xml"
            // toPath:   "/site/website/products/index.xml"
            // newPath:  "/site/website/products/search/index.xml"
            //
            // Example RENAME, INDEX FILES
            // fromPath: "/site/website/en/services/index.xml"
            // toPath:   "/site/website/en/services-updated/index.xml"
            // newPath:  "/site/website/en/services-updated/index.xml
            if (newPathOnly.equals(fromPathOnly) && !targetPathExistsPriorToOp) {
                // this is a rename
                proposedDestPath = newPathOnly + FILE_SEPARATOR + newFileNameOnly + FILE_SEPARATOR +
                        DmConstants.INDEX_FILE;
                proposedDestPath_filename = DmConstants.INDEX_FILE;
                proposedDestPath_folder = newFileNameOnly;
            } else {
                // this is a location move
                proposedDestPath = newPathOnly + FILE_SEPARATOR + newFileNameOnly + FILE_SEPARATOR +
                        fromFileNameOnly + FILE_SEPARATOR + DmConstants.INDEX_FILE;
                proposedDestPath_filename = DmConstants.INDEX_FILE;
                proposedDestPath_folder = newFileNameOnly;
            }
        } else if (fromFileIsIndex) {
            // Example MOVE LOCATION, INDEX TO FOLDER
            // fromPath: "/site/website/search/index.xml"
            // toPath:   "/site/website/a-folder"
            // newPath:  "/site/website/a-folder/search/index.xml"
            proposedDestPath = newPathOnly + FILE_SEPARATOR + fromFileNameOnly + FILE_SEPARATOR +
                    DmConstants.INDEX_FILE;
            proposedDestPath_filename = DmConstants.INDEX_FILE;
            proposedDestPath_folder = fromFileNameOnly;
        } else if (newFileIsIndex) {
            proposedDestPath = newPathOnly + FILE_SEPARATOR + newFileNameOnly + FILE_SEPARATOR + fromFileNameOnly;
            proposedDestPath_filename = fromFileNameOnly;
            proposedDestPath_folder = newFileNameOnly;
        } else {
            // Example NON INDEX FILES MOVE TO FOLDER
            // fromPath: "/site/website/search.xml"
            // toPath:   "/site/website/a-folder"
            // newPath:  "/site/website/products/a-folder/search.xml"
            //
            // Example  INDEX FILES MOVE to FOLDER
            // fromPath: "/site/website/search.xml"
            // toPath:   "/site/website/products/search.xml"
            // newPath:  "/site/website/products/search.xml"
            if (fromFileNameOnly.equals(newFileNameOnly)) {
                // Move location
                if (!_contentRepository.contentExists(site, newPathOnly) ||
                        _contentRepository.isFolder(site, newPathOnly)) {
                    proposedDestPath = newPathOnly + FILE_SEPARATOR + fromFileNameOnly;
                } else {
                    proposedDestPath = newPathOnly;
                }
                proposedDestPath_filename = fromFileNameOnly;
            } else {
                // rename
                proposedDestPath = newPathOnly + FILE_SEPARATOR + newFileNameOnly;
                proposedDestPath_filename = newFileNameOnly;
            }
            proposedDestPath_folder = newPathOnly.substring(0, newPathOnly.lastIndexOf(FILE_SEPARATOR));
        }

        logger.debug("Initial Proposed Path '{}' for site '{}' ", proposedDestPath, site);

        result.filePath = proposedDestPath;
        result.fileName = proposedDestPath_filename;
        result.fileFolder = proposedDestPath_folder;
        result.modifier = "";

        if (adjustOnCollide && contentExists(site, proposedDestPath)) {
            adjustOnCollide(site, result, fromFileIsIndex, newFileIsIndex, newPathOnly, proposedDestPath, proposedDestPath_filename, proposedDestPath_folder);
        }

        logger.debug("Final proposed path in site '{}' from '{}' to '{}' final name '{}'", site, fromPath, toPath,
                proposedDestPath);
        return result;
    }

    private void adjustOnCollide(final String site, final PastedPathMap result, final boolean fromFileIsIndex, final boolean newFileIsIndex,
                                 final String newPathOnly, final String initialDestPath, final String initialDestFilename,
                                 final String initialDestFolder) throws ServiceLayerException {
        logger.debug("File already found at path '{}' in site '{}', create a new name", initialDestPath, site);
        try {
            String adjustedDestPath = initialDestPath;
            String adjustedDestFilename = initialDestFilename;
            String adjustedDestFolder = initialDestFolder;
            String pasteTargetFolder = newFileIsIndex ?
                    newPathOnly + File.separator + adjustedDestFolder :
                    newPathOnly;
            var siblings = _contentRepository.getContentChildren(site, pasteTargetFolder);
            var modifier = 1;
            var collisionFound = true;
            while (collisionFound) {
                var matcher = COPY_FILE_MODIFIER_PATTERN.matcher(adjustedDestPath);
                // check if the file already has a modifier (it is a copy of something)
                if (matcher.matches()) {
                    // extract the values from the path
                    var existingModifier = matcher.group(1); // the full modifier
                    var modifierVersion = matcher.group(2); // the number of the modifier
                    // remove the existing modifier
                    adjustedDestPath = adjustedDestPath.replaceFirst(existingModifier, "");
                    // calculate the new modifier
                    modifier = Integer.parseInt(modifierVersion) + 1;
                }
                if (!adjustedDestPath.contains(FILE_SEPARATOR + DmConstants.INDEX_FILE)) {
                    int pdpli = adjustedDestPath.lastIndexOf(".");
                    if (pdpli == -1) pdpli = adjustedDestPath.length();
                    adjustedDestPath = format(COPY_FILE_MODIFIER_FORMAT,
                            adjustedDestPath.substring(0, pdpli), modifier, adjustedDestPath.substring(pdpli));

                    // a regex would be better
                    adjustedDestFilename =
                            adjustedDestPath.substring(adjustedDestPath.lastIndexOf(FILE_SEPARATOR) + 1);
                    adjustedDestFolder =
                            adjustedDestPath.substring(0, adjustedDestPath.lastIndexOf(FILE_SEPARATOR));
                } else {
                    adjustedDestPath = format(COPY_FILE_MODIFIER_FORMAT,
                            adjustedDestPath.substring(0,
                                    adjustedDestPath.indexOf(FILE_SEPARATOR + DmConstants.INDEX_FILE)),
                            modifier,
                            adjustedDestPath.substring(
                                    adjustedDestPath.lastIndexOf(FILE_SEPARATOR + DmConstants.INDEX_FILE)));

                    adjustedDestFilename = DmConstants.INDEX_FILE;
                    adjustedDestFolder =
                            adjustedDestPath.replace(FILE_SEPARATOR + DmConstants.INDEX_FILE, "");
                }
                adjustedDestFolder =
                        adjustedDestFolder.substring(adjustedDestFolder.lastIndexOf(FILE_SEPARATOR) + 1);
                // for pages, we have to check the parent folder, in any other case the full path
                String newCollisionCheck = fromFileIsIndex ?
                        pasteTargetFolder + File.separator + adjustedDestFolder :
                        adjustedDestPath;
                collisionFound = Stream.of(siblings)
                        .map(item -> item.path + File.separator + item.name)
                        .anyMatch(newCollisionCheck::equals);
            }

            result.filePath = adjustedDestPath;
            result.fileName = adjustedDestFilename;
            result.fileFolder = adjustedDestFolder;
            result.modifier = Integer.toString(modifier);
            result.altName = true;
        } catch (Exception e) {
            throw new ServiceLayerException(format("Unable to generate an alternate path " +
                    "for the name collision '%s' in site '%s'", initialDestPath, site), e);
        }
    }

    protected Map<String, String> getItemSpecificDependencies(String site, String path, Document document,
                                                              Map<String, String> copyDependencies)
            throws ServiceLayerException {
        Set<String> dependencies = dependencyService.getItemSpecificDependencies(site, path, 1);
        for (String dep : dependencies) {
            copyDependencies.put(dep, dep);
        }

        //update pageId and groupId with the new one
        Element root = document.getRootElement();

        List<Node> keys = root.selectNodes("//key");
        if (keys != null) {
            for(Node keyNode : keys) {
                String keyValue = keyNode.getText();
                if(keyValue.contains("/page")) {
                    copyDependencies.put(keyValue, keyValue);
                }
            }
        }

        List<Node> includes = root.selectNodes("//include");
        if (includes != null) {
            for(Node includeNode : includes) {
                String includeValue = includeNode.getText();
                if(includeValue.contains("/page")) {
                    copyDependencies.put(includeValue, includeValue);
                }
            }
        }

        return copyDependencies;
    }

    /**
     * Return the values for PageID and GroupID provided a Document
     * @param document DOM to search
     * @return Map of IDs
     */
    protected Map<String, String> getContentIds(Document document) {
        Map<String, String> ids = new HashMap<>();
        if (document != null) {
            Element root = document.getRootElement();
            Node pageIdNode = root.selectSingleNode("//" + ELM_PAGE_ID);
            if (pageIdNode != null) {
                ids.put(KEY_PAGE_ID, pageIdNode.getText());
            }

            Node groupIdNode = root.selectSingleNode("//" + ELM_GROUP_ID);
            if (groupIdNode != null) {
                ids.put(KEY_PAGE_GROUP_ID, groupIdNode.getText());
            }
        }
        return ids;
    }

    /**
     * Helper method to update a single node element with the indicated value
     * @param root root element
     * @param nodeName name of the node to update
     * @param value new text value of the node, if found
     */
    private void updateSingleDocumentNode(final Element root, final String nodeName, final String value) {
        Node node = root.selectSingleNode(format("//%s", nodeName));
        if (node != null) {
            node.setText(value);
        }
    }

    /**
     * Updates the XML after a move operation.
     *
     * @param root     root element
     * @param filename new filename
     * @param folder   new folder
     * @param modifier numeric modifier used to update the internal-name. e.g.: for modifier 3, the internal-name
     *                 will set to something like "Initial Name (Copy 3)"
     */
    protected void updateContentOnMove(final Element root, final String filename, final String folder,
                                           final String modifier) {
        updateSingleDocumentNode(root, ELM_FILE_NAME, filename);
        updateSingleDocumentNode(root, ELM_FOLDER_NAME, folder);

        if (StringUtils.isNotEmpty(modifier)) {
            Node internalNameNode = root.selectSingleNode(INTERNAL_NAME_XPATH);
            if (internalNameNode != null) {
                String internalNameValue = internalNameNode.getText().replaceFirst(INTERNAL_NAME_MODIFIER_PATTERN, "");
                internalNameNode.setText(format(INTERNAL_NAME_MODIFIER_FORMAT, internalNameValue, modifier));
            }
        }

        String nowFormatted = getCurrentTimeIso();
        updateSingleDocumentNode(root, ELM_LAST_MODIFIED_DATE, nowFormatted);
        updateSingleDocumentNode(root, ELM_LAST_MODIFIED_DATE_DT, nowFormatted);
    }

    protected Document updateContentOnCopy(Document document, String filename, String folder, Map<String,
        String> params, String modifier) {

        //update pageId and groupId with the new one
        Element root = document.getRootElement();
        String originalPageId = null;
        String originalGroupId = null;

        updateSingleDocumentNode(root, ELM_FILE_NAME, filename);
        updateSingleDocumentNode(root, ELM_FOLDER_NAME, folder);

        Node pageIdNode = root.selectSingleNode("//" + ELM_PAGE_ID);
        if (pageIdNode != null) {
            originalPageId = pageIdNode.getText();
            pageIdNode.setText(params.get(KEY_PAGE_ID));
        }

        if (StringUtils.isNotEmpty(modifier)) {
            Node internalNameNode = root.selectSingleNode(INTERNAL_NAME_XPATH);
            if (internalNameNode != null) {
                String internalNameValue = internalNameNode.getText().replaceFirst(INTERNAL_NAME_MODIFIER_PATTERN, "");
                internalNameNode.setText(format(INTERNAL_NAME_MODIFIER_FORMAT, internalNameValue, modifier));
            }
        }

        Node groupIdNode = root.selectSingleNode("//" + ELM_GROUP_ID);
        if (groupIdNode != null) {
            originalGroupId = groupIdNode.getText();
            groupIdNode.setText(params.get(KEY_PAGE_GROUP_ID));
        }

        List<Node> keys = root.selectNodes("//key");
        if (keys != null) {
            for(Node keyNode : keys) {
                String keyValue = keyNode.getText();
                if (StringUtils.isNotEmpty(originalPageId)) {
                    keyValue = keyValue.replaceAll(originalPageId, params.get(KEY_PAGE_ID));
                }
                if (StringUtils.isNotEmpty(originalGroupId)) {
                    keyValue = keyValue.replaceAll(originalGroupId, params.get(KEY_PAGE_GROUP_ID));
                }

                if(keyValue.contains("/page")) {
                    keyNode.setText(keyValue);
                }
            }
        }

        List<Node> includes = root.selectNodes("//include");
        if (includes != null) {
            for(Node includeNode : includes) {
                String includeValue = includeNode.getText();
                if (StringUtils.isNotEmpty(originalPageId)) {
                    includeValue = includeValue.replaceAll(originalPageId, params.get(KEY_PAGE_ID));
                }
                if (StringUtils.isNotEmpty(originalGroupId)) {
                    includeValue = includeValue.replaceAll(originalGroupId, params.get(KEY_PAGE_GROUP_ID));
                }

                if(includeValue.contains("/page")) {
                    includeNode.setText(includeValue);
                }
            }
        }

        String nowFormatted = getCurrentTimeIso();
        updateSingleDocumentNode(root, ELM_CREATED_DATE, nowFormatted);
        updateSingleDocumentNode(root, ELM_CREATED_DATE_DT, nowFormatted);
        updateSingleDocumentNode(root, ELM_LAST_MODIFIED_DATE, nowFormatted);
        updateSingleDocumentNode(root, ELM_LAST_MODIFIED_DATE_DT, nowFormatted);

        return document;
    }

 /* ======================== */

    protected ContentItemTO createNewContentItemTO(String site, String contentPath) {
        ContentItemTO item = new ContentItemTO();
        // FIXME: SJ: This is another workaround for UI issues
        contentPath = FilenameUtils.normalize(contentPath, true);

        item.uri = contentPath;
        item.path = contentPath.substring(0, contentPath.lastIndexOf(FILE_SEPARATOR));
        item.name = contentPath.substring(contentPath.lastIndexOf(FILE_SEPARATOR) + 1);

        item.site = site;
        item.internalName = item.name;
        item.contentType = CONTENT_TYPE_UNKNOWN;
        item.disabled = false;
        item.savedAsDraft = false;
        item.floating = false;
        item.hideInAuthoring = false;

        item.page = false;
        item.previewable = false;
        item.isPreviewable = false;
        item.component = false;
        item.document = false;
        item.asset = true;
        item.browserUri = "";

        // populate with workflow states and other metadata
        item.isNew = true;
        item.submitted = false;
        item.scheduled = false;
        item.deleted = false;
        item.submittedForDeletion = false;
        item.inProgress = true;
        item.live = false;
        // TODO: DB: Review again in 3.1+
        item.folder = _contentRepository.isFolder(site, contentPath);

        return item;
    }

    protected ContentItemTO populateContentDrivenProperties(String site, ContentItemTO item)
            throws Exception {
        // This method load an XML content item and populates properties in the TO from the XML
        // TODO: SJ: Two problems here that need to be fixed in 3.1+
        // TODO: SJ: Use Crafter Core for some/all of this work
        // TODO: SJ: Much of this seems hardcoded and must be extensible/configurable via key:xpath in config
        String contentPath = item.uri;

        logger.debug("Populate the page props at site '{}' path '{}'", site, contentPath);
        item.setLevelDescriptor(item.name.equals(servicesConfig.getLevelDescriptorName(site)));
        item.page = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getPagePatterns(site));
        item.isPage = item.page;
        item.previewable = item.page;               // TODO: SJ: This and item below are duplicated due to UI issues
        item.isPreviewable = item.previewable;      // TODO: SJ: Fix this in 3.1+
        item.component = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getComponentPatterns(site)) ||
                item.isLevelDescriptor();
        item.isComponent = item.component;
        item.asset = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getAssetPatterns(site));
        item.isAsset = item.asset;
        item.document = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getDocumentPatterns(site));
        item.isDocument = item.document;

        item.uri = contentPath;
        // TODO: SJ: This is hokey, fix in 3.1+
        item.path = contentPath.substring(0, contentPath.lastIndexOf(FILE_SEPARATOR));
        // TODO: SJ: This is hokey, fix in 3.1+
        item.name = contentPath.substring(contentPath.lastIndexOf(FILE_SEPARATOR) + 1);
        item.browserUri = contentPath;

        if (item.page) {
            // TODO: SJ: This is hokey, fix in 4.x
            // TODO: Also fix to use File.separator
            /* Use to be:
             contentPath.replace(FILE_SEPARATOR + "site" + FILE_SEPARATOR + "website", "")
                            .replace(FILE_SEPARATOR + DmConstants.INDEX_FILE, ""); */
            item.browserUri =
                    contentPath.replace(SLASH_SITE_WEBSITE, "")
                            .replace(SLASH_INDEX_FILE, "");
        }

        Document contentDoc = this.getContentAsDocument(site, contentPath);
        if(contentDoc != null) {
            Element rootElement = contentDoc.getRootElement();

            String internalName = rootElement.valueOf("internal-name");
            String contentType = rootElement.valueOf("content-type");
            String disabled = rootElement.valueOf("disabled");
            String savedAsDraft = rootElement.valueOf("savedAsDraft");
            String navigation = rootElement.valueOf("placeInNav");
            String hideInAuthoring = rootElement.valueOf("hideInAuthoring");
            String displayTemplate = rootElement.valueOf("display-template");

            item.internalName = internalName;
            item.contentType = contentType;
            item.disabled = "true".equalsIgnoreCase(disabled);
            item.savedAsDraft = "true".equalsIgnoreCase(savedAsDraft);
            item.hideInAuthoring = "true".equalsIgnoreCase(hideInAuthoring);

            item.navigation = "true".equalsIgnoreCase(navigation);
            item.floating = !item.navigation;

            item.setOrders(getItemOrders(rootElement.selectNodes(ELM_ORDER_DEFAULT_SELECTOR)));

            if(displayTemplate != null) {
                RenderingTemplateTO template = new RenderingTemplateTO();
                template.uri = displayTemplate;
                template.name = "DEFAULT";      // FIXME: SJ: 3.1+

                item.renderingTemplates.add(template);
            }
        } else {
            logger.debug("Failed to load the XML document at site '{}' path '{}'", site, contentPath);
        }

        Pattern taxonomyPattern = Pattern.compile(CONTENT_TYPE_TAXONOMY_REGEX);
        Matcher matcher = taxonomyPattern.matcher(contentPath);
        if (matcher.matches()) {
            item.contentType = CONTENT_TYPE_TAXONOMY;
        }

        return item;
    }

    /**
     * add order value to the list of orders
     *
     * @param orders
     * @param orderName
     * @param orderStr
     */
    protected void addOrderValue(List<DmOrderTO> orders, String orderName, String orderStr) {
        Double orderValue = null;
        try {
            orderValue = Double.parseDouble(orderStr);
        } catch (NumberFormatException e) {
            logger.debug("'{}', '{}' is not a valid order value pair.", orderName, orderStr);
        }
        if (!isEmpty(orderName) && orderValue != null) {
            DmOrderTO order = new DmOrderTO();
            order.setId(orderName);
            order.setOrder(orderValue);
            orders.add(order);
        }
    }

    /**
     * get WCM content item order metadata
     *
     * @param nodes
     * @return item orders metadata
     */
    protected List<DmOrderTO> getItemOrders(List<Node> nodes) {
        // TODO: SJ: Rewrite this and the whole order/sort system; 3.1+
        if (nodes == null) {
            return null;
        }
        List<DmOrderTO> orders = new ArrayList<>(nodes.size());
        for (Node node : nodes) {

            String orderName = DmConstants.JSON_KEY_ORDER_DEFAULT;
            String orderStr = node.getText();
            addOrderValue(orders, orderName, orderStr);
        }
        return orders;
    }

    protected ContentItemTO populateItemChildren(ContentItemTO item, int depth) {
        // TODO: SJ: Refactor  in 3.1+
        String contentPath = item.uri;

        item.children = new ArrayList<>();
        item.numOfChildren = 0;

        if(contentPath.contains(FILE_SEPARATOR + DmConstants.INDEX_FILE)
                || !contentPath.contains(".")) { // item.isFolder?

            if (contentPath.contains(FILE_SEPARATOR + DmConstants.INDEX_FILE)) {
                contentPath = contentPath.replace(FILE_SEPARATOR + DmConstants.INDEX_FILE, "");
            }

            RepositoryItem[] childRepoItems = _contentRepository.getContentChildren(item.site, contentPath);
            boolean indexFound = false;

            if(childRepoItems != null) {
                item.numOfChildren = childRepoItems.length;
                if (item.numOfChildren != 0) {
                    item.isContainer = true;
                    item.container = true;
                }

                // TODO: Fix the mixed use of constants here and eliminate unnecessary string concatenation during
                // TODO: execution
                List<ContentItemTO> children = new ArrayList<>();
                logger.debug("Check if '{}' has an index.xml", contentPath);
                for (RepositoryItem childRepoItem : childRepoItems) {
                    if (INDEX_FILE.equals(childRepoItem.name)) {
                        if (!item.uri.contains(FILE_SEPARATOR + DmConstants.INDEX_FILE)) {
                            item.path = item.uri;
                            item.uri = item.uri + DmConstants.SLASH_INDEX_FILE;
                        }
                        item.numOfChildren--;
                        indexFound = true;
                    } else {
                        if (depth > 1) {
                            String childPath = childRepoItem.path + FILE_SEPARATOR + childRepoItem.name;
                            // TODO: Consider using shallowContentExists
                            if (childPath.startsWith(FILE_SEPARATOR + "site" + FILE_SEPARATOR + "website" +
                                    FILE_SEPARATOR) && childRepoItem.isFolder &&
                                    contentExists(item.site, childPath + FILE_SEPARATOR + DmConstants.INDEX_FILE)) {
                                children.add(getContentItem(item.site, childPath + FILE_SEPARATOR +
                                        DmConstants.INDEX_FILE, depth - 1));
                            } else {
                                children.add(getContentItem(item.site, childPath, depth - 1));
                            }
                        }
                    }
                }

                if(!indexFound && _contentRepository.isFolder(item.site, contentPath)) {
                    // ITEM IS A FOLDER
                    item.folder = true;
                    item.isContainer = true;
                    item.container = true;

                    item.page = false;
                    item.asset = false;
                    item.component = false;
                    item.previewable = false;
                    item.isPreviewable = false;

                    item.internalName = item.name;
                    // TODO: Switch to a proper constant
                    item.contentType = "folder";
                    item.path = item.uri;
                }

                // ORDER THE CHILDREN
                // level descriptors first
                // nav pages by order
                // floating pages via Alpha
                Comparator<ContentItemTO> comparator =
                        new ContentItemOrderComparator("default", true, true, true);
                children.sort(comparator);
                item.children = children;

            } else {
                // ITEM HAS NO CHILDREN
                item.isContainer = true;
                item.container = true;
            }
        }
        else {
            // ITEM IS A STAND-ALONE XML
            item.isContainer = false;
            item.container = false;
        }

        if(item.internalName == null) item.internalName = item.name;

        return item;
    }

    @Override
    @Valid
    public ContentItemTO getContentItem(@ValidateStringParam String site,
                                        @ValidateSecurePathParam String path) {
        return getContentItem(site, path, 2);
    }

    @Override
    @Valid
    @LogExecutionTime
    public ContentItemTO getContentItem(@ValidSiteId String site,
                                        @ValidateSecurePathParam String path,
                                        int depth) {
        ContentItemTO item = null;
        logger.debug("Get content item at site '{}' path '{}' depth '{}'", site, path, depth);

        try {
            if (contentExists(site, path)) {
                // get item from cache
                item = loadContentItem(site, path);

                if (depth != 0) {
                    item = populateItemChildren(item, depth);
                }

                // POPULATE LOCK STATUS
                populateMetadata(site, item);

                // POPULATE WORKFLOW STATUS
                if (!item.isFolder() || item.isContainer()) {
                    populateWorkflowProperties(site, item);
                } else {
                    item.setNew(!itemServiceInternal.isNew(site, item.getUri()));
                    item.isNew = item.isNew();
                }
            } else {
                item = createDummyDmContentItemForDeletedNode(site, path);
            }
        } catch(Exception e) {
            logger.debug("Failed to construct the item at site '{}' path '{}'", site, path, e);
        }

        return item;
    }

    @Override
    @RequireSiteExists
    public String getItemContentType(@SiteId String site, String path) throws DocumentException, SiteNotFoundException {
        List<Item> items = itemServiceInternal.getItems(site, List.of(path), false);
        if (CollectionUtils.isEmpty(items)) {
            return getContentTypeClass(site, path);
        }
        Pattern taxonomyPattern = Pattern.compile(CONTENT_TYPE_TAXONOMY_REGEX);
        Matcher matcher = taxonomyPattern.matcher(path);
        if (matcher.matches()) {
            return CONTENT_TYPE_TAXONOMY;
        }
        Item item = items.get(0);
        if (isNotEmpty(item.getContentTypeId())) {
            return item.getContentTypeId();
        }
        if (CONTENT_TYPE_FOLDER.equals(item.getSystemType())) {
            return CONTENT_TYPE_FOLDER;
        }
        if (path.endsWith(XML_PATTERN) && !path.startsWith(CONFIG_PATH_ROOT)) {
            Document contentDoc = this.getContentAsDocument(site, path);
            if (contentDoc != null) {
                Element rootElement = contentDoc.getRootElement();
                return rootElement.valueOf(DOCUMENT_ELM_CONTENT_TYPE);
            }
        }
        return getContentTypeClass(site, path);
    }

    protected ContentItemTO loadContentItem(String site, String path) {
        // TODO: SJ: Refactor such that the populate of non-XML is also a method in 3.1+
        ContentItemTO item = createNewContentItemTO(site, path);

        // TODO: Fix to use proper constants
        if (item.uri.endsWith(".xml") && !item.uri.startsWith("/config/")) {

            try {
                item = populateContentDrivenProperties(site, item);
            } catch (Exception e) {
                logger.debug("Failed to construct the item at site '{}' path '{}'", site, path, e);
            }
        } else {
            item.setLevelDescriptor(item.name.equals(servicesConfig.getLevelDescriptorName(site)));
            item.page = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getPagePatterns(site));
            item.isPage = item.page;
            item.previewable = item.page;
            item.isPreviewable = item.previewable;
            item.asset = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getAssetPatterns(site)) ||
                    ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getRenderingTemplatePatterns(site)) ||
                    ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getScriptsPatterns(site));
            item.isAsset = item.asset;
            item.component = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getComponentPatterns(site)) ||
                    item.isLevelDescriptor() || item.asset;
            item.isComponent = item.component;
            item.document = ContentUtils.matchesPatterns(item.getUri(), servicesConfig.getDocumentPatterns(site));
            item.isDocument = item.document;
            item.browserUri =item.getUri();
            item.setContentType(getContentTypeClass(site, path));
        }

        loadContentTypeProperties(site, item, item.contentType);

        String mimeType = StudioUtils.getMimeType(item.getName());
        if (StringUtils.isNotEmpty(mimeType)) {
            item.setMimeType(mimeType);
        }
        return item;
    }

    protected void loadContentTypeProperties(String site, ContentItemTO item, String contentType) {
        // TODO: SJ: Refactor in 2.7.x
        if (item.isFolder()) {
            item.setContentType(CONTENT_TYPE_FOLDER);
        } else {
            // TODO: Use constants instead of string literals
            if (contentType != null && !contentType.equals(CONTENT_TYPE_FOLDER) && !contentType.equals("asset") &&
                    !contentType.equals(CONTENT_TYPE_UNKNOWN)) {
                ContentTypeConfigTO config = servicesConfig.getContentTypeConfig(site, contentType);
                if (config != null) {
                    item.setForm(config.getForm());
                    item.setFormPagePath(config.getFormPath());
                    item.setPreviewable(config.isPreviewable());
                    item.isPreviewable = item.previewable;
                }
            } else {
                String mimeType = StudioUtils.getMimeType(item.getName());
                if (mimeType != null && !isEmpty(mimeType)) {
                    item.setPreviewable(ContentUtils.matchesPatterns(mimeType, servicesConfig
                            .getPreviewableMimetypesPaterns(site)));
                    item.isPreviewable = item.previewable;
                }
            }
        }
        // TODO CodeRev:but what if the config is null?
    }

    protected void populateWorkflowProperties(String site, ContentItemTO item) {
        Item it = itemServiceInternal.getItem(site, item.getUri());
        if (it != null) {
            if (item.isFolder()) {
                boolean liveFolder = isLive(it.getState());
                item.setNew(!liveFolder);
                item.setLive(liveFolder);
            } else {
                item.setNew(isNew(it.getState()));
                item.setLive(isLive(it.getState()));
                item.setStaged(isStaged(it.getState()));
            }
            item.isNew = item.isNew();
            item.isLive = item.isLive();
            item.isStaged = item.isStaged();
            item.setInProgress(!item.isLive());
            item.isInProgress = item.isInProgress();
            item.setScheduled(isScheduled(it.getState()));
            item.isScheduled = item.isScheduled();
            item.setSubmitted(isInWorkflow(it.getState()));
            item.isSubmitted = item.isSubmitted();
            item.setInFlight(isSystemProcessing(it.getState()));
            item.isInFlight = item.isInFlight();
        } else {
            if (item.isFolder()) {
                boolean liveFolder = isLive(it.getState());
                boolean stagedFolder = isStaged(it.getState());
                item.setNew(!liveFolder);
                item.setLive(liveFolder);
                item.setStaged(stagedFolder);
                item.isNew = item.isNew();
                item.isLive = item.isLive();
                item.isStaged = item.isStaged();
                item.setInProgress(!item.isLive());
                item.isInProgress = item.isInProgress();
            }
        }
    }

    protected void populateMetadata(String site, ContentItemTO item)
            throws ServiceLayerException, UserNotFoundException {
        // TODO: SJ: Refactor to return a ContentItemTO instead of changing the parameter
        // TODO: SJ: Change method name to be getContentItemMetadata or similar
        // TODO: SJ: 3.1+

        // TODO: SJ: Create a method String getValueIfNotNull(String) to use to return not null/empty string if null
        // TODO: SJ: Use that method to reduce redundant code here. 3.1+
        Item metadata = itemServiceInternal.getItem(site, item.getUri());
        WorkflowItem workflowItem = workflowServiceInternal.getWorkflowEntry(site, item.getUri());
        if (metadata != null) {
            // Set the lock owner to empty string if we get a null to not confuse the UI, or set it to what's in the
            // database if it's not null
            if (isNull(metadata.getLockOwner())) {
                item.setLockOwner("");
            } else {
                item.setLockOwner(metadata.getLockOwner().getUsername());
            }


            // Set the scheduled date
            if (workflowItem != null && workflowItem.getSchedule() != null) {
                item.scheduledDate = workflowItem.getSchedule();
                item.setScheduledDate(workflowItem.getSchedule());
            }

            Person modifier = metadata.getModifier();
            String modifierUsername = modifier != null ? modifier.getUsername() : null;
            // Set the modifier (user) if known
            if (isEmpty(modifierUsername)) {
                item.setUser("");
                item.setUserLastName("");
                item.setUserFirstName("");
            } else {
                User u = userServiceInternal.getUserByIdOrUsername(-1, modifierUsername);
                item.user = modifierUsername;
                item.setUser(modifierUsername);
                item.userFirstName = u.getFirstName();
                item.setUserFirstName(u.getFirstName());
                item.userLastName = u.getLastName();
                item.setUserLastName(u.getLastName());
            }

            if (metadata.getLastModifiedOn() != null) {
                item.lastEditDate = metadata.getLastModifiedOn();
                item.eventDate = metadata.getLastModifiedOn();
                item.setLastEditDate(metadata.getLastModifiedOn());
                item.setEventDate(metadata.getLastModifiedOn());
            }

            if (metadata.getLastPublishedOn() != null) {
                item.published = true;
                item.setPublished(true);
                item.publishedDate = metadata.getLastPublishedOn();
                item.setPublishedDate(metadata.getLastPublishedOn());
            }

            if (workflowItem != null && StringUtils.isNotEmpty(workflowItem.getSubmitterComment())) {
                item.setSubmissionComment(workflowItem.getSubmitterComment());
            }
            if (workflowItem != null && StringUtils.isNotEmpty(workflowItem.getTargetEnvironment())) {
                item.setSubmittedToEnvironment(workflowItem.getTargetEnvironment());
            }
            if (Objects.nonNull(workflowItem)) {
                item.isSubmitted = true;
                item.setSubmitted(true);
            }
        } else {
            item.setLockOwner("");
        }
    }

    @Override
    @Valid
    @LogExecutionTime
    public ContentItemTO getContentItemTree(@ValidateStringParam String site,
                                            @ValidateSecurePathParam String path,
                                            int depth) {
        logger.debug("Get the content item tree for item at site '{}' path '{}' with depth '{}'", site, path, depth);

        boolean isPages = (path.contains(DmConstants.SLASH_SITE_WEBSITE));
        ContentItemTO root;

        if (isPages && contentExists(site, path + DmConstants.SLASH_INDEX_FILE)) {
            if (depth > 1) {
                root = getContentItem(site, path + DmConstants.SLASH_INDEX_FILE, depth);
            } else {
                root = getContentItem(site, path + DmConstants.SLASH_INDEX_FILE);
            }
        } else {
            if (depth > 1) {
                root = getContentItem(site, path, depth);
            } else {
                root = getContentItem(site, path);
            }
        }

        return root;
    }

    @Override
    @Valid
    public VersionTO[] getContentItemVersionHistory(@ValidateStringParam String site,
                                                    @ValidateSecurePathParam String path) {
        // TODO: SJ: Switch this to return a collection and rely on Groovy to change it up for the UI
        return _contentRepository.getContentVersionHistory(site, path);
    }

    @Override
    @Valid
    public boolean revertContentItem(@ValidateStringParam String site,
                                     @ValidateSecurePathParam String path,
                                     @ValidateStringParam() String version, boolean major,
                                     @ValidateStringParam() String comment)
            throws ServiceLayerException, UserNotFoundException {
        contentServiceV2.lockContent(site, path);
        try {
            String commitId = _contentRepository.revertContent(site, path, version, major, comment);

            // TODO: The repository should throw an exception instead of returning a boolean
            if (isEmpty(commitId)) {
                return false;
            }

            try {
                dependencyServiceV2.upsertDependencies(site, path);
            } catch (ServiceLayerException e) {
                logger.error("Failed to extract the dependencies for reverted content at " +
                        "site '{}' path '{}' version '{}'", site, path, version);
            }

            String username = securityService.getCurrentUser();
            // Update the database for the target item
            itemServiceInternal.persistItemAfterWrite(site, path, username, commitId, true);


            // This is not required, the current user is already loaded in memory
            User user = userServiceInternal.getUserByIdOrUsername(-1, username);
            Site siteFeed = siteService.getSite(site);
            AuditLog auditLog = auditServiceInternal.createAuditLogEntry();
            auditLog.setOperation(OPERATION_REVERT);
            auditLog.setSiteId(siteFeed.getId());
            auditLog.setActorId(username);
            auditLog.setPrimaryTargetId(site + ":" + path);
            auditLog.setPrimaryTargetType(TARGET_TYPE_CONTENT_ITEM);
            auditLog.setPrimaryTargetValue(path);
            auditLog.setPrimaryTargetSubtype(getContentTypeClass(site, path));
            auditServiceInternal.insertAuditLog(auditLog);

            Item item = itemServiceInternal.getItem(site, path);
            activityStreamServiceInternal.insertActivity(siteFeed.getId(), user.getId(), OPERATION_REVERT,
                    DateUtils.getCurrentTime(), item, null);
            applicationContext.publishEvent(new ContentEvent(securityService.getAuthentication(), site, path));

            return true;
        } finally {
            contentServiceV2.unlockContent(site, path);
        }
    }

    @Override
    @Valid
    public Optional<Resource> getContentVersion(@ValidateStringParam String site,
                                                @ValidateSecurePathParam String path,
                                                @ValidateStringParam() String commitId)
            throws ContentNotFoundException {
        return contentRepository.getContentByCommitId(site, path, commitId);
    }

    @Override
    @Valid
    public String getContentVersionAsString(@ValidateStringParam String site,
                                            @ValidateSecurePathParam String path,
                                            @ValidateStringParam() String version) {
        try {
            Optional<Resource> resource = getContentVersion(site, path, version);
            if (resource.isPresent()) {
                try (InputStream is = resource.get().getInputStream()) {
                    return IOUtils.toString(is, UTF_8);
                }
            }
        } catch(Exception e) {
            logger.debug("Failed to get content as a string from site '{}' path '{}'", site, path, e);
        }

        return null;
    }

    @Override
    @Valid
    public ContentItemTO createDummyDmContentItemForDeletedNode(@ValidateStringParam String site,
                                                                @ValidateSecurePathParam()
                                                                        String relativePath) {
        // TODO: SJ: Think of another way to do this in 3.1+
        ContentItemTO item = new ContentItemTO();
        item.timezone = servicesConfig.getDefaultTimezone(site);
        String name = ContentUtils.getPageName(relativePath);
        // TODO: Use a helper method to remove the leading '/', consider StringUtils.removeStart or similar
        String folderPath = (name.equals(DmConstants.INDEX_FILE)) ?
                relativePath.replace(FILE_SEPARATOR + name, "") : relativePath;
        item.path = folderPath;
        /*
         * Internal name should be just folder name
         */
        String internalName = folderPath;
        int index = folderPath.lastIndexOf(FILE_SEPARATOR);
        if (index != -1)
            internalName = folderPath.substring(index + 1);

        item.internalName = internalName;
        item.isDisabled = false;
        item.isNavigation = false;
        item.name = name;
        item.uri = relativePath;

        //set content type based on the relative Path
        String contentTypeClass = getContentTypeClass(site, relativePath);
        item.contentType = contentTypeClass;
        if (contentTypeClass.equals(CONTENT_TYPE_COMPONENT)) {
            item.component = true;
        } else if (contentTypeClass.equals(CONTENT_TYPE_DOCUMENT)) {
            item.document = true;
        }
        // set if the content is new
        item.isDeleted = true;
        item.deleted = true;
        item.isContainer = false;
        item.container = false;
        item.isNew = false;
        item.isInProgress = false;
        item.timezone = servicesConfig.getDefaultTimezone(site);
        item.isPreviewable = false;
        item.browserUri = getBrowserUri(item);

        return item;
    }

    protected String getBrowserUri(ContentItemTO item) {
        String replacePattern;

        if (item.isComponent) {
            replacePattern = DmConstants.ROOT_PATTERN_COMPONENTS;
        } else if (item.isAsset) {
            replacePattern = DmConstants.ROOT_PATTERN_ASSETS;
        } else if (item.isDocument) {
            replacePattern = DmConstants.ROOT_PATTERN_DOCUMENTS;
        } else {
            replacePattern = DmConstants.ROOT_PATTERN_PAGES;
        }

        boolean isPage = !(item.isComponent || item.isAsset || item.isDocument);

        return getBrowserUri(item.uri, replacePattern, isPage);
    }

    protected static String getBrowserUri(String uri, String replacePattern, boolean isPage) {
        String browserUri = uri.replaceFirst(replacePattern, "");
        browserUri = browserUri.replaceFirst(DmConstants.SLASH_INDEX_FILE, "");
        if (browserUri.length() == 0) {
            browserUri = FILE_SEPARATOR;
        }
        // TODO: come up with a better way of doing this.
        if (isPage) {
            browserUri = browserUri.replaceFirst("\\.xml", ".html");
        }
        return browserUri;
    }

    @Override
    @Valid
    public String getContentTypeClass(@ValidateStringParam String site, String uri) {
        // TODO: SJ: This reads: if can't guess what it is, it's a page. This is to be replaced in 3.1+
        if (uri.endsWith(FILE_SEPARATOR + servicesConfig.getLevelDescriptorName(site))) {
            return CONTENT_TYPE_LEVEL_DESCRIPTOR;
        } else if (matchesPatterns(uri, servicesConfig.getPagePatterns(site))) {
            return CONTENT_TYPE_PAGE;
        } else if (matchesPatterns(uri, servicesConfig.getComponentPatterns(site))) {
            return CONTENT_TYPE_COMPONENT;
        } else if (matchesPatterns(uri, servicesConfig.getDocumentPatterns(site))) {
            return CONTENT_TYPE_DOCUMENT;
        } else if (matchesPatterns(uri, servicesConfig.getAssetPatterns(site))) {
            return CONTENT_TYPE_ASSET;
        } else if (matchesPatterns(uri, servicesConfig.getRenderingTemplatePatterns(site))) {
            return CONTENT_TYPE_RENDERING_TEMPLATE;
        } else if (StringUtils.startsWith(uri, contentTypeService.getConfigPath())) {
            return CONTENT_TYPE_CONTENT_TYPE;
        } else if (matchesPatterns(uri, List.of(CONTENT_TYPE_TAXONOMY_REGEX))) {
            return CONTENT_TYPE_TAXONOMY;
        } else if (matchesPatterns(uri, servicesConfig.getScriptsPatterns(site))) {
            return CONTENT_TYPE_SCRIPT;
        } else if (matchesPatterns(uri, servicesConfig.getConfigurationPatterns(site))) {
            return CONTENT_TYPE_CONFIGURATION;
        }

        return CONTENT_TYPE_FILE;
    }

    protected boolean matchesPatterns(String uri, List<String> patterns) {
        if (patterns != null) {
            for (String pattern : patterns) {
                if (uri.matches(pattern)) {
                    return true;
                }
            }
        }
        return false;
    }

    @Valid
    protected ResultTO processContent(String siteId, String id, InputStream input, boolean isXml,
                                   Map<String, String> params,
                                   String contentChainForm)
            throws ServiceLayerException, UserNotFoundException {
        // TODO: SJ: Pipeline Processor is not defined right, we need to refactor in 3.1+
        // TODO: SJ: Pipeline should take input, and give you back output
        // TODO: SJ: Presently, this takes action and performs the action as a side effect of the processor chain
        // TODO: SJ: Furthermore, we have redundancy in the code of the processors

        long startTime = 0;
        if (logger.isDebugEnabled()) {
            startTime = System.currentTimeMillis();
        }
        ResultTO to = contentProcessor.processContent(id, input, isXml, params, contentChainForm);

        if (logger.isDebugEnabled()) {
            logger.debug("Write completed for '{}' in '{}' milliseconds.",
                    id, (System.currentTimeMillis() - startTime));
        }

        return to;
    }

    @Override
    @Valid
    public String getNextAvailableName(@ValidateStringParam String site,
                                       @ValidateSecurePathParam String path) {
        // TODO: SJ: Refactor to be faster, and make it work regardless (seems to fail above 10) in 3.1+
        String[] levels = path.split(FILE_SEPARATOR);
        int length = levels.length;
        if (length > 0) {
            ContentItemTO item = getContentItem(site, path, 0);
            if (item != null) {
                String name = ContentUtils.getPageName(path);
                String parentPath = ContentUtils.getParentUrl(path);
                ContentItemTO parentItem = getContentItemTree(site, parentPath, 1);
                // if parent doesn't exist, it is new item so the current name is available one
                if (parentItem != null) {
                    int lastIndex = name.lastIndexOf(".");
                    String ext = (item.isFolder()) ? "" : name.substring(lastIndex);
                    String originalName = (item.isFolder() ||
                            item.isContainer()) ? name : name.substring(0, lastIndex);
                    List<ContentItemTO> children = parentItem.getChildren();
                    // pattern matching doesn't work here
                    // String childNamePattern = originalName + "%" + ext;
                    int lastNumber = 0;
                    String namePattern = originalName + "-\\d+" + ext;
                    if (children != null && children.size() > 0) {
                        // since it is already sorted, we only care about the last matching item
                        for (ContentItemTO child : children) {
                            if (((item.isFolder() || item.isContainer()) == (child.isFolder() ||
                                    child.isContainer()))) {
                                String childName = child.getName();
                                if ((child.isFolder() || child.isContainer())) {
                                    childName = ContentUtils.getPageName(child.getBrowserUri());
                                }
                                if (childName.matches(namePattern)) {
                                    Pattern pattern = (item.isFolder() ||
                                            item.isContainer()) ? COPY_FOLDER_PATTERN : COPY_FILE_PATTERN;
                                    Matcher matcher = pattern.matcher(childName);
                                    if (matcher.matches()) {
                                        int helper = ContentFormatUtils.getIntValue(matcher.group(2));
                                        lastNumber = Math.max(helper, lastNumber);
                                    }
                                }
                            }
                        }
                    }
                    return originalName + "-" + ++lastNumber + ext;
                }
            }
        } else {
            // cannot generate a name
            return "";
        }
        // if not found the current name is available
        return levels[length - 1];
    }

    @Override
    @Valid
    public GoLiveDeleteCandidates getDeleteCandidates(@ValidateStringParam String site,
                                                      @ValidateSecurePathParam()
                                                              String relativePath) throws ServiceLayerException {
        ContentItemTO contentItem = getContentItem(site, relativePath);
        GoLiveDeleteCandidates deletedItems = new GoLiveDeleteCandidates(site, this, itemServiceInternal);
        if (contentItem != null) {
            childDeleteItems(site, contentItem, deletedItems);
            //update summary for all uri's delete
        }
        return deletedItems;
    }

    /**
     * Iterate over all paths inside the folder
     */
    protected void childDeleteItems(String site, ContentItemTO contentItem, GoLiveDeleteCandidates items)
            throws ServiceLayerException {
        // TODO: SJ: Reconsider to be iterative instead of recursive in 3.1+
        // TODO: SJ: Reconsider having bulk operations in the underlying repository to speed things up and result
        // TODO: SJ: in less database writes and repo commits

        if (contentItem.isFolder()) {
            contentItem = getContentItemTree(site, contentItem.getUri(), 1);
            if (contentItem.getChildren() != null && contentItem.getNumOfChildren() > 0) {
                for (ContentItemTO child : contentItem.getChildren()) {
                    childDeleteItems(site, child, items);
                }
            }
        } else {
            addDependenciesToDelete(site, contentItem.getUri(), items);
            addRemovedDependenciesToDelete(site, contentItem.getUri(), items);
        }
        //add the child path
        items.getPaths().add(contentItem.getUri());
    }

    protected void addDependenciesToDelete(String site, String sourceContentPath, GoLiveDeleteCandidates candidates)
            throws ServiceLayerException {
        //add dependencies as well
        Set<String> dependencies = dependencyService.getDeleteDependencies(site, sourceContentPath);
        for (String dependency : dependencies) {
            candidates.addDependency(dependency);
            logger.debug("Add dependency '{}' to delete deps for the item at site '{}' path '{}'",
                    dependency, site, sourceContentPath);
        }
    }

    protected void addRemovedDependenciesToDelete(String site, String relativePath, GoLiveDeleteCandidates candidates)
            throws ServiceLayerException {
        if (relativePath.endsWith(DmConstants.XML_PATTERN) && !itemServiceInternal.isNew(site, relativePath)) {
            DependencyDiffService.DiffRequest diffRequest = new DependencyDiffService.DiffRequest(site, relativePath,
                    null, null, site, true);
            List<String> deleted = getRemovedDependencies(diffRequest, true);
            logger.debug("Remove dependencies for site '{}' path '{}:{}'", site, relativePath, deleted);
            for (String dependency : deleted) {
                candidates.getLiveDependencyItems().add(dependency);
            }
        }
    }

    protected List<String> getRemovedDependencies(DependencyDiffService.DiffRequest diffRequest,
                                                  boolean matchDeletePattern) throws ServiceLayerException {
        DependencyDiffService.DiffResponse diffResponse = dependencyDiffService.diff(diffRequest);
        List<String> removedDep = diffResponse.getRemovedDependencies();
        if(matchDeletePattern){
            removedDep = filterDependenciesMatchingDeletePattern(diffRequest.getSite(), diffRequest.getSourcePath(),
                    diffResponse.getRemovedDependencies());
        }
        return removedDep;
    }

    protected List<String> filterDependenciesMatchingDeletePattern(String site, String sourcePath,
                                                                   List<String> dependencies) {
        List<String> matchingDep = new ArrayList<>();
        if(sourcePath.endsWith(DmConstants.XML_PATTERN) && sourcePath.endsWith(DmConstants.XML_PATTERN)){
            List<DeleteDependencyConfigTO> deleteAssociations = getDeletePatternConfig(site,sourcePath);
            if (deleteAssociations != null && deleteAssociations.size() > 0) {
                for(String dependency:dependencies){
                    for (DeleteDependencyConfigTO deleteAssoc : deleteAssociations) {
                        if (dependency.matches(deleteAssoc.getPattern())) {
                            matchingDep.add(dependency);
                        }
                    }
                }
            }
        }
        return matchingDep;
    }

    protected List<DeleteDependencyConfigTO> getDeletePatternConfig(String site, String relativePath) {
        List<DeleteDependencyConfigTO> deleteAssociations;
        ContentItemTO dependencyItem = getContentItem(site, relativePath, 0);
        String contentType = dependencyItem.getContentType();
        deleteAssociations  = servicesConfig.getDeleteDependencyPatterns(site, contentType);
        return deleteAssociations;
    }

    @Override
    @Valid
    public void lockContent(@ValidateStringParam String site,
                            @ValidateSecurePathParam String path)
            throws UserNotFoundException, ServiceLayerException {
        // TODO: SJ: Where is the object state update to indicate item is now locked?
        // TODO: SJ: Dejan to look into this
        itemServiceInternal.lockItemByPath(site, path, securityService.getCurrentUser());
        applicationContext.publishEvent(new LockContentEvent(securityService.getAuthentication(), site, path, true));
    }

    @Override
    @Valid
    public List<DmOrderTO> getItemOrders(@ValidateStringParam String site,
                                         @ValidateSecurePathParam String path) {
        List<DmOrderTO> dmOrderTOs = getOrders(site, path, "default", false);
        for (DmOrderTO dmOrderTO : dmOrderTOs) {
            dmOrderTO.setName(StringEscapeUtils.escapeJava(dmOrderTO.getName()));
        }
        return dmOrderTOs;
    }

    private List<DmOrderTO> getOrders(String site, String relativePath, String orderName, boolean includeFloating) {
        // TODO: SJ: Refactor this in 3.1+
        // TODO: SJ: Crafter Core already does some of this, refactor/redo
        // if the path ends with index.xml, remove index.xml and also remove the last folder
        // otherwise remove the file name only
        if (!isEmpty(relativePath)) {
            if (relativePath.endsWith(DmConstants.XML_PATTERN)) {
                int index = relativePath.lastIndexOf(FILE_SEPARATOR);
                if (index > 0) {
                    String fileName = relativePath.substring(index + 1);
                    String path = relativePath.substring(0, index);
                    if (DmConstants.INDEX_FILE.equals(fileName)) {
                        int secondIndex = path.lastIndexOf(FILE_SEPARATOR);
                        if (secondIndex > 0) {
                            path = path.substring(0, secondIndex);
                        }
                    }
                    relativePath = path;
                }
            }
        }
        // get the root item and its children
        ContentItemTO item = getContentItem(site, relativePath);
        if (item.getChildren() != null) {
            List<DmOrderTO> orders = new ArrayList<>(item.getChildren().size());
            String pathIndex = relativePath + FILE_SEPARATOR + DmConstants.INDEX_FILE;
            for (ContentItemTO child : item.getChildren()) {
                // exclude index.xml, the level descriptor and floating pages at the path
                if (!(pathIndex.equals(child.getUri()) || child.isLevelDescriptor() || child.isDeleted()) &&
                        (!child.isFloating() || includeFloating)) {
                    DmOrderTO order = new DmOrderTO();
                    order.setId(child.getUri());
                    Double orderNumber = child.getOrder(orderName);
                    // add only if the page contains order information
                    if (orderNumber != null && orderNumber > 0) {
                        order.setOrder(child.getOrder(orderName));
                        order.setName(child.getInternalName());
                        if (child.isDisabled())
                            order.setDisabled("true");
                        else
                            order.setDisabled("false");

                        if (child.isNavigation())
                            order.setPlaceInNav("true");
                        else
                            order.setPlaceInNav("false");

                        orders.add(order);
                    }
                }
            }
            return orders;
        }
        return null;
    }

    @Override
    @Valid
    public double reorderItems(@ValidateStringParam String site,
                               @ValidateSecurePathParam() String relativePath,
                               @ValidateSecurePathParam() String before,
                               @ValidateSecurePathParam() String after,
                               @ValidateStringParam() String orderName) {
        Double beforeOrder = null;
        Double afterOrder = null;
        DmOrderTO beforeOrderTO = null;
        DmOrderTO afterOrderTO = null;
        // get the order of the content before
        // if the path is not provided, the order is 0
        if (!isEmpty(before)) {
            ContentItemTO beforeItem = getContentItem(site, before, 0);
            beforeOrder = beforeItem.getOrder(orderName);
            beforeOrderTO = new DmOrderTO();
            beforeOrderTO.setId(before);
            if (beforeOrder != null && beforeOrder > 0) {
                beforeOrderTO.setOrder(beforeOrder);
            }
        }
        // get the order of the content after
        // if the path is not provided, the order is the order of before +
        // ORDER_INCREMENT
        if (!isEmpty(after)) {
            ContentItemTO afterItem = getContentItem(site, after, 0);
            afterOrder = afterItem.getOrder(orderName);
            afterOrderTO = new DmOrderTO();
            afterOrderTO.setId(after);
            if (afterOrder != null && afterOrder > 0) {
                afterOrderTO.setOrder(afterOrder);
            }
        }

        // if no after and before provided, the initial value is ORDER_INCREMENT
        if (afterOrder == null && beforeOrder == null) {
            return dmPageNavigationOrderService.getNewNavOrder(site,
                    ContentUtils.getParentUrl(relativePath.replace(DmConstants.SLASH_INDEX_FILE, "")));
        } else if (beforeOrder == null) {
            return (0 + afterOrder) / 2;
        } else if (afterOrder == null) {
            return dmPageNavigationOrderService.getNewNavOrder(site,
                    ContentUtils.getParentUrl(relativePath.replace(DmConstants.SLASH_INDEX_FILE,
                            "")), beforeOrder);
        } else {
            //return (beforeOrder + afterOrder) / 2;
            return computeReorder(site, relativePath, beforeOrderTO, afterOrderTO, orderName);
        }
    }

    /**
     * Will need to include the floating pages as well for orderValue computation
     * Since the beforeOrder and afterOrder in the UI does not include floating pages will need to do special processing
     */
    protected double computeReorder(String site, String relativePath, DmOrderTO beforeOrderTO, DmOrderTO afterOrderTO,
                                    String orderName) {
        // TODO: SJ: This seems excessive, all we need is: double result = (getBefore + getAfter) / 2; return result;

        List<DmOrderTO> orderTO = getOrders(site, relativePath, orderName, true);
        Collections.sort(orderTO);

        int beforeIndex = orderTO.indexOf(beforeOrderTO);
        int afterIndex = orderTO.indexOf(afterOrderTO);

        if (!(beforeIndex + 1 == afterIndex)) {
            beforeOrderTO = orderTO.get(afterIndex - 1);
        }
        return (beforeOrderTO.getOrder() + afterOrderTO.getOrder()) / 2;
    }

    @Override
    @Valid
    @ValidateAction(type = Type.RENAME)
    @RequireContentExists
    public boolean renameContent(@ValidateStringParam @SiteId String siteId,
                                @ValidateSecurePathParam @ActionTargetPath @ContentPath String path,
                                @ValidateStringParam @ActionTargetFilename String name)
            throws ServiceLayerException, UserNotFoundException, ValidationException {
        Validator pathValidator = new EsapiValidator(CONTENT_PATH_WRITE);
        validateValue(pathValidator, path, REQUEST_PARAM_PATH);
        validateValue(pathValidator, name, REQUEST_PARAM_NAME);

        boolean toRet = false;
        String parentPath = FILE_SEPARATOR + FilenameUtils.getPathNoEndSeparator(path);
        String targetPath = parentPath + FILE_SEPARATOR + name;

        if (contentExists(siteId, targetPath)) {
            throw new ContentExistException(format("Content '%s' in siteId '%s', cannot be renamed " +
                                "because an item with the name '%s' already exists.", path, siteId, name));
        }

        ContentItemTO sourceContentItem = getContentItem(siteId, path);
        boolean isFolder = sourceContentItem.isFolder();
        String contentType = sourceContentItem.getContentType();

        if (!SUPPORT_RENAME_CONTENT_TYPES.contains(contentType)) {
            throw new ServiceLayerException(format("Failed to rename content at siteId '%s' path '%s' " +
                    "with content type '%s'", siteId, path, contentType));
        }

        logger.debug("Rename folder at siteId '{}' sourcePath '{}' to target path '{}'", siteId, path, targetPath);
        // NOTE: IN WRITE SCENARIOS the repository OP IS PART of this PIPELINE, for some reason,
        // historically with MOVE it is not
        String commitId = _contentRepository.moveContent(siteId, path, targetPath);

        if (commitId != null) {
            // Update the database with the commitId for the target item
            updateDatabaseOnMove(siteId, path, targetPath, commitId);
            if (isEmpty(commitId)) commitId = contentRepository.getRepoLastCommitId(siteId);

            itemServiceInternal.persistItemAfterRenameContent(siteId, targetPath, name,
                    securityService.getCurrentUser(), commitId, contentType);

            if (isFolder) {
                updateChildrenOnMove(siteId, path, targetPath, commitId);
            }
            applicationContext.publishEvent(new SyncFromRepoEvent(siteId));
            applicationContext.publishEvent(new MoveContentEvent(securityService.getAuthentication(), siteId, path, targetPath));
            toRet = true;

        } else {
            logger.error("Failed to move item in siteId '{}' from '{}' to '{}'", siteId, path, targetPath);
        }
        return toRet;
    }

    @Override
    public boolean pushToRemote(String siteId, String remoteName, String remoteBranch)
            throws ServiceLayerException, InvalidRemoteUrlException, AuthenticationException, CryptoException {
        if (!siteService.exists(siteId)) {
            throw new SiteNotFoundException();
        }

        boolean toRet = _contentRepository.pushToRemote(siteId, remoteName, remoteBranch);
        Site siteFeed = siteService.getSite(siteId);
        AuditLog auditLog = auditServiceInternal.createAuditLogEntry();
        auditLog.setOperation(OPERATION_PUSH_TO_REMOTE);
        auditLog.setSiteId(siteFeed.getId());
        auditLog.setActorId(userServiceInternal.getCurrentUser().getUsername());
        auditLog.setPrimaryTargetId(remoteName + File.separator + remoteBranch);
        auditLog.setPrimaryTargetType(TARGET_TYPE_REMOTE_REPOSITORY);
        auditLog.setPrimaryTargetValue(remoteName + File.separator + remoteBranch);
        auditServiceInternal.insertAuditLog(auditLog);

        return toRet;
    }

    @Override
    public boolean pullFromRemote(String siteId, String remoteName, String remoteBranch)
            throws ServiceLayerException, InvalidRemoteUrlException, AuthenticationException, CryptoException {
        if (!siteService.exists(siteId)) {
            throw new SiteNotFoundException(siteId);
        }
        boolean toRet = _contentRepository.pullFromRemote(siteId, remoteName, remoteBranch);
        Site siteFeed = siteService.getSite(siteId);
        AuditLog auditLog = auditServiceInternal.createAuditLogEntry();
        auditLog.setOperation(OPERATION_PULL_FROM_REMOTE);
        auditLog.setSiteId(siteFeed.getId());
        auditLog.setActorId(userServiceInternal.getCurrentUser().getUsername());
        auditLog.setPrimaryTargetId(remoteName + "/" + remoteBranch);
        auditLog.setPrimaryTargetType(TARGET_TYPE_REMOTE_REPOSITORY);
        auditLog.setPrimaryTargetValue(remoteName + "/" + remoteBranch);
        auditServiceInternal.insertAuditLog(auditLog);

        return toRet;
    }

    @Override
    public void setApplicationContext(ApplicationContext applicationContext) {
        this.applicationContext = applicationContext;
    }

    public void setContentRepository(ContentRepository contentRepository) {
        this._contentRepository = contentRepository;
    }

    public void setServicesConfig(ServicesConfig servicesConfig) {
        this.servicesConfig = servicesConfig;
    }

    public void setDependencyService(DependencyService dependencyService) {
        this.dependencyService = dependencyService;
    }

    public void setDependencyServiceV2(DependencyServiceInternal dependencyServiceV2) {
        this.dependencyServiceV2 = dependencyServiceV2;
    }

    public void setContentProcessor(ProcessContentExecutor contentProcessor) {
        this.contentProcessor = contentProcessor;
    }

    public void setSecurityService(SecurityService securityService) {
        this.securityService = securityService;
    }

    public void setDmPageNavigationOrderService(DmPageNavigationOrderService dmPageNavigationOrderService) {
        this.dmPageNavigationOrderService = dmPageNavigationOrderService;
    }

    public void setDmContentLifeCycleService(DmContentLifeCycleService dmContentLifeCycleService) {
        this.dmContentLifeCycleService = dmContentLifeCycleService;
    }

    public void setSiteService(final SitesService siteService) {
        this.siteService = siteService;
    }

    public void setContentItemIdGenerator(ContentItemIdGenerator contentItemIdGenerator) {
        this.contentItemIdGenerator = contentItemIdGenerator;
    }

    public void setStudioConfiguration(StudioConfiguration studioConfiguration) {
        this.studioConfiguration = studioConfiguration;
    }

    public void setDependencyDiffService(DependencyDiffService dependencyDiffService) {
        this.dependencyDiffService = dependencyDiffService;
    }

    public void setContentTypeService(ContentTypeService contentTypeService) {
        this.contentTypeService = contentTypeService;
    }

    public void setEntitlementValidator(final EntitlementValidator entitlementValidator) {
        this.entitlementValidator = entitlementValidator;
    }

    public void setAuditServiceInternal(AuditServiceInternal auditServiceInternal) {
        this.auditServiceInternal = auditServiceInternal;
    }

    public void setContentRepositoryV2(org.craftercms.studio.api.v2.repository.ContentRepository contentRepository) {
        this.contentRepository = contentRepository;
    }

    public void setItemServiceInternal(ItemServiceInternal itemServiceInternal) {
        this.itemServiceInternal = itemServiceInternal;
    }

    public void setWorkflowServiceInternal(WorkflowServiceInternal workflowServiceInternal) {
        this.workflowServiceInternal = workflowServiceInternal;
    }

    public void setUserServiceInternal(UserServiceInternal userServiceInternal) {
        this.userServiceInternal = userServiceInternal;
    }

    public void setActivityStreamServiceInternal(ActivityStreamServiceInternal activityStreamServiceInternal) {
        this.activityStreamServiceInternal = activityStreamServiceInternal;
    }

    public void setContentServiceV2(org.craftercms.studio.api.v2.service.content.ContentService contentServiceV2) {
        this.contentServiceV2 = contentServiceV2;
    }

    public void setPolicyService(PolicyServiceInternal policyService) {
        this.policyService = policyService;
    }

    /**
     * Simple Object to hold result of calculating target paths for copy/cut and paste operation.
     */
    protected static class PastedPathMap {
        protected String filePath;
        protected String fileName;
        protected String fileFolder;
        protected String modifier;
        protected boolean altName;
    }

}
