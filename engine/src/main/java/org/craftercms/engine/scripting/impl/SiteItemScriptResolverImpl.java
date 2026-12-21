/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

package org.craftercms.engine.scripting.impl;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.commons.collections4.CollectionUtils;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;
import org.craftercms.core.exception.CrafterException;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.engine.model.SiteItem;
import org.craftercms.engine.scripting.SiteItemScriptResolver;
import org.craftercms.engine.service.ContentPathPolicy;
import org.craftercms.engine.service.context.SiteContext;

/**
 * Default implementation of {@link SiteItemScriptResolver}. Script URLs listed in an item descriptor are only
 * returned when they are under one of the allowed script paths; others are ignored.
 *
 * @author Alfonso Vásquez
 */
public class SiteItemScriptResolverImpl implements SiteItemScriptResolver {

    private static final Log logger = LogFactory.getLog(SiteItemScriptResolverImpl.class);

	public static final String DEFAULT_ALLOWED_SCRIPT_PATHS = "/scripts";

    protected ContentStoreService storeService;
    protected String contentTypeXPathQuery;
    protected Pattern contentTypePattern;
    protected String scriptUrlFormat;
    protected String scriptsXPathQuery;
	protected List<String> allowedScriptPaths;

    public SiteItemScriptResolverImpl(ContentStoreService storeService, String contentTypeXPathQuery, String contentTypePattern,
                                      String scriptUrlFormat, String scriptsXPathQuery) {
		this(storeService, contentTypeXPathQuery, contentTypePattern, scriptUrlFormat, scriptsXPathQuery,
			DEFAULT_ALLOWED_SCRIPT_PATHS);
	}

	public SiteItemScriptResolverImpl(ContentStoreService storeService, String contentTypeXPathQuery, String contentTypePattern,
					  String scriptUrlFormat, String scriptsXPathQuery, String allowedScriptPaths) {
        this.storeService = storeService;
        this.contentTypeXPathQuery = contentTypeXPathQuery;
        this.contentTypePattern = Pattern.compile(contentTypePattern);
        this.scriptUrlFormat = scriptUrlFormat;
        this.scriptsXPathQuery = scriptsXPathQuery;
		this.allowedScriptPaths = ContentPathPolicy.parseAllowedPaths(allowedScriptPaths);
    }

    @Override
    public List<String> getScriptUrls(SiteItem item) {
        List<String> scriptUrls = null;
        SiteContext siteContext = SiteContext.getCurrent();

        if (siteContext != null) {
            String contentType = item.queryValue(contentTypeXPathQuery);

            if (StringUtils.isNotEmpty(contentType)) {
                String scriptUrl = getScriptUrlForContentType(contentType);
                if (StringUtils.isNotEmpty(scriptUrl)) {
                    try {
                        // Check that the script exists. If not, ignore.
                        if (storeService.exists(siteContext.getContext(), scriptUrl)) {
                            if (logger.isDebugEnabled()) {
                                logger.debug("Script for content type '" + contentType + "' found at " + scriptUrl);
                            }

                            scriptUrls = new ArrayList<>();
							// Not checked against allowedScriptPaths: this URL comes from the configured content-type format, and
							// the content store checks its path with SecurePathValidator when the script is loaded.
                            scriptUrls.add(scriptUrl);
						} else if (logger.isDebugEnabled()) {
                            logger.debug("No script for content type '" + contentType + "' found at " + scriptUrl);
                        }
                    } catch (CrafterException e) {
                        logger.error("Error retrieving script for content type '" + contentType + "' at " +
                                     scriptUrl, e);
                    }
                }
            }

			List<String> additionalUrls = item.queryValues(scriptsXPathQuery);
			if (CollectionUtils.isNotEmpty(additionalUrls)) {
				for (String additionalUrl : additionalUrls) {
					String allowedUrl = getAllowedScriptUrl(item, additionalUrl);
					if (allowedUrl != null) {
						if (scriptUrls == null) {
							scriptUrls = new ArrayList<>();
						}
						scriptUrls.add(allowedUrl);
					}
                }
            }
        }

        return scriptUrls;
    }

	/**
	 * Returns the normalized script URL if it is under one of the allowed script paths, otherwise {@code null}.
	 * Callers must execute the returned URL, not the original value from the descriptor.
	 */
	protected String getAllowedScriptUrl(SiteItem item, String scriptUrl) {
		String normalized = ContentPathPolicy.normalize(StringUtils.strip(scriptUrl));
		if (normalized == null) {
			return null;
		}

		// Ignore a trailing "/" when checking whether the URL is an allowed folder itself
		String withoutTrailingSeparator = normalized;
		while (withoutTrailingSeparator.length() > 1 && withoutTrailingSeparator.endsWith("/")) {
			withoutTrailingSeparator = withoutTrailingSeparator.substring(0, withoutTrailingSeparator.length() - 1);
		}

		for (String allowedPath : allowedScriptPaths) {
			if (!withoutTrailingSeparator.equals(allowedPath) && ContentPathPolicy.isUnder(normalized, allowedPath)) {
				return normalized;
			}
		}

		logger.warn("Ignoring script '" + normalized.replaceAll("\\p{Cntrl}", "?") + "' referenced by item '" +
			item.getStoreUrl() + "': not under the allowed script paths " + allowedScriptPaths);
		return null;
	}

    protected String getScriptUrlForContentType(String contentType) {
        Matcher contentTypeMatcher = contentTypePattern.matcher(contentType);
        if (contentTypeMatcher.matches()) {
            String contentTypeName = contentTypeMatcher.group(1);
            contentTypeName = StringUtils.strip(contentTypeName, "/");

            return String.format(scriptUrlFormat, contentTypeName);
        } else {
            return null;
        }
    }

}
