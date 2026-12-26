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
package org.craftercms.studio.impl.v2.utils.spring;

import java.beans.ConstructorProperties;

import jakarta.servlet.http.HttpServletRequest;

import org.apache.commons.lang3.StringUtils;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.engine.controller.StaticAssetsRequestHandler;
import org.springframework.core.io.Resource;
import org.springframework.web.servlet.HandlerMapping;

/**
 * Serves Studio's content-hashed UI build files ({@code /static-assets/app/assets/**}), which are cached as immutable
 * (T1, craftersoftware/craftercms#9658, ledger L164). It is {@link StaticAssetsNoStoreOnErrorRequestHandler}, which
 * sends every failed request with {@code Cache-Control: no-store}, with one more difference: a request for the folder
 * itself ({@code /static-assets/app/assets} or {@code .../assets/}) is a 404. Its path within the handler mapping is
 * empty, which {@link StaticAssetsRequestHandler#getPath} rejects with an {@link IllegalStateException}, so it would
 * otherwise be a 500.
 * <p>
 * The {@code no-store} on errors matters most here: these files are cached for a year, and a 404 would otherwise keep
 * the cache interceptor's policy ({@code studio.cache.assets.maxAge}), while a read failure and the 416 of a
 * {@code Range} that can't be satisfied would keep {@code max-age=31536000, immutable}, so Studio would fail to load
 * for up to a year. A browser that asks a node still on the previous build for a new file (e.g. during a cluster
 * upgrade) must not reuse that 404.
 * <p>
 * Everything else (content store lookup, MIME types, the configured {@code cacheControl}) is inherited. ETags, and the
 * 304 for a matching {@code If-None-Match}, come from Engine's {@code crafter.etagFilter} (a
 * {@link org.springframework.web.filter.ShallowEtagHeaderFilter}) around the handler, since the handler sets no ETag of
 * its own (no ETag generator, and Engine's resources have no last-modified time).
 */
public class HashedBuildFilesRequestHandler extends StaticAssetsNoStoreOnErrorRequestHandler {

	@ConstructorProperties({"contentStoreService", "disableCaching"})
	public HashedBuildFilesRequestHandler(ContentStoreService contentStoreService, boolean disableCaching) {
		super(contentStoreService, disableCaching);
	}

	@Override
	protected Resource getResource(HttpServletRequest request) {
		// No resource, so ResourceHttpRequestHandler answers with its usual NoResourceFoundException (404)
		if (StringUtils.isEmpty((String) request.getAttribute(HandlerMapping.PATH_WITHIN_HANDLER_MAPPING_ATTRIBUTE))) {
			return null;
		}
		return super.getResource(request);
	}

}
