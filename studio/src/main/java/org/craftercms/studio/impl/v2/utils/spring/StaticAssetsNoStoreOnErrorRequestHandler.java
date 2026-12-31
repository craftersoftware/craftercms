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

import org.craftercms.core.service.ContentStoreService;
import org.craftercms.engine.controller.StaticAssetsRequestHandler;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;

/**
 * Engine's {@link StaticAssetsRequestHandler} for Studio, which sends every failed request with
 * {@code Cache-Control: no-store} (craftersoftware/craftercms#9658, #9684): a 404, a read that fails and becomes a
 * 500, and any error status the handler answers itself, such as the 416 of a {@code Range} that can't be satisfied
 * ({@link org.springframework.web.servlet.resource.ResourceHttpRequestHandler} sends that one with {@code sendError}
 * and returns normally, so no exception reaches {@link #handleRequest}).
 * <p>
 * The cache interceptor of rendering-overlay-context.xml has already set its policy
 * ({@code studio.cache.assets.maxAge}, by default {@code max-age=0, must-revalidate}) when the handler runs, and
 * without this an error response would carry whatever policy was set when it failed. A 404 is thrown before the
 * handler applies its own {@code cacheControl}, so it would keep the interceptor's policy: with a raised
 * {@code maxAge}, a browser would reuse a 404 for a file that is deployed later (e.g. on a node of a cluster that is
 * still on the previous build) until {@code maxAge} expires. A read failure and the 416 come after the handler has
 * applied its {@code cacheControl} (ResourceHttpRequestHandler applies it before it writes the body or resolves the
 * range), so those would carry it too. {@code no-store} covers every case, whatever order the inherited handler uses.
 * Since craftersoftware/craftercms#9684, the no-cache header writer of security/common.xml skips every
 * {@code /static-assets/**} response, so nothing else stops an error response from being cached.
 * <p>
 * Everything else (content store lookup, MIME types, the configured {@code cacheControl}) is inherited.
 */
public class StaticAssetsNoStoreOnErrorRequestHandler extends StaticAssetsRequestHandler {

	@ConstructorProperties({"contentStoreService", "disableCaching"})
	public StaticAssetsNoStoreOnErrorRequestHandler(ContentStoreService contentStoreService, boolean disableCaching) {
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
	 * satisfiable range keep the policy of the file, as they are answers about a file that exists (the 304 is set by
	 * {@code crafter.etagFilter} after the handler returns, so it never passes through this wrapper).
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

}
