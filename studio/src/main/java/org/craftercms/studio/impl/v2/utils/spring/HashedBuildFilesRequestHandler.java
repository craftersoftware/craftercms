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
import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletResponseWrapper;

import org.apache.commons.lang3.StringUtils;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.engine.controller.StaticAssetsRequestHandler;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.web.servlet.HandlerMapping;

/**
 * Serves Studio's content-hashed UI build files ({@code /static-assets/app/assets/**}), which are cached as immutable
 * (T1, craftersoftware/craftercms#9658, ledger L164). It is Engine's {@link StaticAssetsRequestHandler} with two
 * differences that only matter for a path whose successful responses are cached for a year:
 * <ul>
 *     <li>A failed request is sent with {@code Cache-Control: no-store}: a 404, a read that fails and becomes a 500,
 *     and any error status the handler answers itself, such as the 416 of a {@code Range} that can't be satisfied
 *     ({@link org.springframework.web.servlet.resource.ResourceHttpRequestHandler} sends that one with
 *     {@code sendError} and returns normally, so no exception reaches {@link #handleRequest}). The cache interceptor of
 *     rendering-overlay-context.xml has already set its policy ({@code studio.cache.assets.maxAge}, by default
 *     {@code max-age=0, must-revalidate}) when the handler runs, and without this an error response would carry
 *     whatever policy was set when it failed. A 404 is thrown before the handler applies its own {@code cacheControl},
 *     so it would keep the interceptor's revalidating policy: a browser that asks a node still on the previous build
 *     for a new file (e.g. during a cluster upgrade) would reuse that 404 until {@code maxAge} expires. A read failure and the 416
 *     come after the handler has applied {@code max-age=31536000, immutable} (ResourceHttpRequestHandler applies it
 *     before it writes the body or resolves the range), so those would be reused for up to a year, and Studio would
 *     fail to load for that long. {@code no-store} covers every case, whatever order the inherited handler uses.</li>
 *     <li>A request for the folder itself ({@code /static-assets/app/assets} or {@code .../assets/}) is a 404. Its path
 *     within the handler mapping is empty, which {@link StaticAssetsRequestHandler#getPath} rejects with an
 *     {@link IllegalStateException}, so it would otherwise be a 500.</li>
 * </ul>
 * Everything else (content store lookup, MIME types, the configured {@code cacheControl}) is inherited. ETags, and the
 * 304 for a matching {@code If-None-Match}, come from Engine's {@code crafter.etagFilter} (a
 * {@link org.springframework.web.filter.ShallowEtagHeaderFilter}) around the handler, since the handler sets no ETag of
 * its own (no ETag generator, and Engine's resources have no last-modified time).
 */
public class HashedBuildFilesRequestHandler extends StaticAssetsRequestHandler {

	@ConstructorProperties({"contentStoreService", "disableCaching"})
	public HashedBuildFilesRequestHandler(ContentStoreService contentStoreService, boolean disableCaching) {
		super(contentStoreService, disableCaching);
	}

	@Override
	public void handleRequest(HttpServletRequest request, HttpServletResponse response)
			throws ServletException, IOException {
		try {
			super.handleRequest(request, new NoStoreOnErrorResponse(response));
		} catch (ServletException | IOException | RuntimeException e) {
			// NoResourceFoundException (404) is a ServletException; anything else becomes a 500. Once the response is
			// committed its headers are sent and can't change.
			noStore(response);
			throw e;
		}
	}

	private static void noStore(HttpServletResponse response) {
		if (!response.isCommitted()) {
			response.setHeader(HttpHeaders.CACHE_CONTROL, CacheControl.noStore().getHeaderValue());
		}
	}

	/**
	 * Sets {@code no-store} when the handler answers with an error status itself (a 4xx or 5xx through
	 * {@code setStatus} or {@code sendError}), before the status is written. The check is on the status rather than on
	 * the cases known today, so a new error answer of the inherited handler is covered too; a 304 and the 206 of a
	 * satisfiable range keep the immutable policy, as they are answers about a file that doesn't change (the 304 is set
	 * by {@code crafter.etagFilter} after the handler returns, so it never passes through this wrapper).
	 */
	private static final class NoStoreOnErrorResponse extends HttpServletResponseWrapper {

		NoStoreOnErrorResponse(HttpServletResponse response) {
			super(response);
		}

		@Override
		public void setStatus(int status) {
			if (status >= HttpServletResponse.SC_BAD_REQUEST) {
				noStore((HttpServletResponse) getResponse());
			}
			super.setStatus(status);
		}

		@Override
		public void sendError(int status) throws IOException {
			noStore((HttpServletResponse) getResponse());
			super.sendError(status);
		}

		@Override
		public void sendError(int status, String message) throws IOException {
			noStore((HttpServletResponse) getResponse());
			super.sendError(status, message);
		}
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
