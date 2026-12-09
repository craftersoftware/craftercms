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

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

import org.craftercms.core.service.Content;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Context;
import org.craftercms.engine.service.context.SiteContext;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.beans.factory.xml.XmlBeanDefinitionReader;
import org.springframework.http.CacheControl;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.springframework.web.HttpRequestHandler;
import org.springframework.web.context.support.GenericWebApplicationContext;
import org.springframework.web.servlet.HandlerExecutionChain;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.handler.SimpleUrlHandlerMapping;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Checks the Cache-Control header Studio sends for its UI files (T1, craftersoftware/craftercms#9658, ledger
 * L11/L149). Hashed build files under {@code /static-assets/app/assets/} must be cached for a year without
 * revalidation; everything else under {@code /static-assets/} (entry pages, the shared worker, the monaco workers) must
 * keep revalidating so a new build is picked up on the next load.
 * <p>
 * Requests go through the handler mapping and handlers defined in static-assets-cache-test-context.xml, which mirrors
 * rendering-overlay-context.xml, with a mock content store that serves any path except ones containing "missing".
 */
public class StaticAssetsCacheControlTest {

	private static final String IMMUTABLE = "max-age=31536000, immutable";
	/** studio.cache.assets.maxAge in studio-config.yaml */
	private static final String REVALIDATE = "max-age=3600, must-revalidate";

	private GenericWebApplicationContext appContext;
	private SimpleUrlHandlerMapping handlerMapping;
	private ContentStoreService contentStoreService;
	private Context storeContext;

	@Before
	public void setUp() throws Exception {
		contentStoreService = mock(ContentStoreService.class);
		Content content = mock(Content.class);
		byte[] body = "test".getBytes(StandardCharsets.UTF_8);
		when(content.getLength()).thenReturn((long) body.length);
		when(content.getInputStream()).thenAnswer(invocation -> new ByteArrayInputStream(body));
		when(contentStoreService.findContent(any(Context.class), anyString())).thenAnswer(invocation ->
				((String) invocation.getArgument(1)).contains("missing") ? null : content);

		appContext = new GenericWebApplicationContext(new MockServletContext());
		appContext.getBeanFactory().registerSingleton("crafter.contentStoreService", contentStoreService);
		new XmlBeanDefinitionReader(appContext)
				.loadBeanDefinitions("classpath:crafter/studio/extension/static-assets-cache-test-context.xml");
		appContext.refresh();
		handlerMapping = appContext.getBean("mainHandlerMapping", SimpleUrlHandlerMapping.class);

		// Studio serves its UI as Engine's default site, whose static assets folder is /static-assets
		storeContext = mock(Context.class);
		SiteContext siteContext = new SiteContext();
		siteContext.setContext(storeContext);
		siteContext.setStaticAssetsPath("/static-assets");
		SiteContext.setCurrent(siteContext);
	}

	@After
	public void tearDown() {
		SiteContext.clear();
		appContext.close();
	}

	/** Runs a GET for the path and returns the response */
	private MockHttpServletResponse get(String path) throws Exception {
		MockHttpServletResponse response = new MockHttpServletResponse();
		dispatch(new MockHttpServletRequest("GET", path), response);
		return response;
	}

	/**
	 * Does what DispatcherServlet does for these handlers: finds the handler, runs the interceptors (the cache
	 * interceptor, and the mapping's own one that exposes the path within the mapping, which the handler reads), then
	 * runs the handler.
	 */
	private void dispatch(MockHttpServletRequest request, MockHttpServletResponse response) throws Exception {
		HandlerExecutionChain chain = handlerMapping.getHandler(request);
		assertNotNull("No handler for " + request.getRequestURI(), chain);
		for (HandlerInterceptor interceptor : chain.getInterceptorList()) {
			interceptor.preHandle(request, response, chain.getHandler());
		}
		((HttpRequestHandler) chain.getHandler()).handleRequest(request, response);
	}

	@Test
	public void hashedBuildFileIsImmutable() throws Exception {
		MockHttpServletResponse response = get("/static-assets/app/assets/main-D9871T5A.js");
		assertEquals(200, response.getStatus());
		assertEquals(IMMUTABLE, response.getHeader("Cache-Control"));
		// Served from the same file the general /static-assets/** handler would read
		verify(contentStoreService).findContent(eq(storeContext), eq("/static-assets/app/assets/main-D9871T5A.js"));
	}

	@Test
	public void nestedFileUnderAssetsIsImmutable() throws Exception {
		assertEquals(IMMUTABLE, get("/static-assets/app/assets/sub/chunk-AbC_12-x.css").getHeader("Cache-Control"));
		verify(contentStoreService).findContent(eq(storeContext), eq("/static-assets/app/assets/sub/chunk-AbC_12-x.css"));
	}

	@Test
	public void unhashedFilesKeepRevalidating() throws Exception {
		// Entry page, files copied verbatim from ui/app/public, the monaco workers, and other static-assets folders
		String[] paths = {
				"/static-assets/app/index.html",
				"/static-assets/app/pages/login.html",
				"/static-assets/app/shared-worker.js",
				"/static-assets/app/favicon.ico",
				"/static-assets/app/studio/static-assets/app/monacoeditorwork/editor.worker.bundle.js",
				"/static-assets/app/assets.js",
				"/static-assets/images/logo.svg"
		};
		for (String path : paths) {
			assertEquals(path, REVALIDATE, get(path).getHeader("Cache-Control"));
		}
	}

	@Test
	public void missingHashedFileIsNotCached() throws Exception {
		MockHttpServletResponse response = new MockHttpServletResponse();
		assertThrows(NoResourceFoundException.class, () ->
				dispatch(new MockHttpServletRequest("GET", "/static-assets/app/assets/missing-AAAAAAAA.js"), response));
		// The cache interceptor's revalidating value may be present; the immutable one must not be
		assertNotEquals(IMMUTABLE, response.getHeader("Cache-Control"));
	}

	@Test
	public void cacheControlFactoryValues() throws Exception {
		CacheControlFactory immutable = new CacheControlFactory(true, 31536000);
		immutable.setImmutable(true);
		assertEquals(IMMUTABLE, headerValue(immutable));
		// studio.cache.assets.enabled: false turns caching off for hashed files too
		CacheControlFactory disabled = new CacheControlFactory(false, 31536000);
		disabled.setImmutable(true);
		assertEquals(CacheControl.noStore().getHeaderValue(), headerValue(disabled));
		assertEquals(REVALIDATE, headerValue(new CacheControlFactory(true, 3600)));
	}

	private static String headerValue(CacheControlFactory factory) throws Exception {
		factory.afterPropertiesSet();
		return factory.getObject().getHeaderValue();
	}

}
