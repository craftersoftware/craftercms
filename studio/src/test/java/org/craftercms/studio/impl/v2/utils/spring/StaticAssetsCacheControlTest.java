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
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import com.google.common.cache.CacheBuilder;
import jakarta.servlet.Filter;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.craftercms.core.service.Content;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Context;
import org.craftercms.engine.servlet.filter.ConfigAwareEtagFilter;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.utils.StudioConfigurationImpl;
import org.junit.After;
import org.junit.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.beans.factory.config.RuntimeBeanReference;
import org.springframework.beans.factory.support.RootBeanDefinition;
import org.springframework.beans.factory.xml.XmlBeanDefinitionReader;
import org.springframework.context.ApplicationListener;
import org.springframework.context.support.PropertySourcesPlaceholderConfigurer;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.CacheControl;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.springframework.util.ClassUtils;
import org.springframework.web.HttpRequestHandler;
import org.springframework.web.context.support.GenericWebApplicationContext;
import org.springframework.web.servlet.HandlerExecutionChain;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.handler.SimpleUrlHandlerMapping;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Checks the cache headers Studio sends for its UI files (T1, craftersoftware/craftercms#9658, ledger L11/L149/L164)
 * and for the rest of {@code /static-assets/} (craftersoftware/craftercms#9684).
 * Content-hashed build files under {@code /static-assets/app/assets/} must be cached for a year without revalidation;
 * everything else under {@code /static-assets/} (entry pages, the shared worker, the monaco workers) must keep
 * revalidating so a new build is picked up on the next load. Those responses must not carry {@code Pragma} or
 * {@code Expires}: either one makes Chrome revalidate on every load, whatever {@code Cache-Control} says, and
 * {@code studio.cache.assets.maxAge} then has no effect. HTML ({@code /login}) and API responses keep the no-cache
 * headers.
 * <p>
 * Each request goes through what Studio runs for it, built from the production bean definitions: the secure header
 * filter of security/common.xml (whose no-cache writer runs before the request is handled and must skip
 * {@code /static-assets/**}, or its Pragma: no-cache and Expires: 0 make browsers revalidate them anyway), then
 * Engine's ETag filter (crafter.etagFilter, which adds the ETag and answers a matching If-None-Match with a 304),
 * then the handler mapping, the cache interceptor and the static asset handlers of
 * extension/rendering-overlay-context.xml. Only the beans these need are created (every other definition of the two
 * files is made lazy, and their post-processors and listeners, which need the rest of Studio, are dropped). The
 * content store is a mock that serves any path except ones containing "missing" (not found) or "unreadable" (a read
 * that fails), and studioConfiguration reads the real studio-config.yaml, with single properties overridden per test.
 * <p>
 * Engine's controller-context.xml builds the handler mapping from crafter.urlMappings, and its
 * main-services-context.xml defines crafter.etagFilter; {@link #start} defines the same two beans, since those files
 * need the rest of Engine.
 */
public class StaticAssetsCacheControlTest {

	private static final String IMMUTABLE = "max-age=31536000, immutable";
	/** studio.cache.assets.maxAge in studio-config.yaml */
	private static final String REVALIDATE = "max-age=0, must-revalidate";
	private static final String NO_CACHE = "no-cache, no-store, max-age=0, must-revalidate";
	private static final String NO_STORE = CacheControl.noStore().getHeaderValue();
	private static final String CONTEXT_PATH = "/studio";

	private GenericWebApplicationContext appContext;
	private SimpleUrlHandlerMapping handlerMapping;
	private Filter secureHeaderWriterFilter;
	private Filter etagFilter;
	private ContentStoreService contentStoreService;
	private Context storeContext;

	/** Builds the beans with studio-config.yaml, after replacing the given properties */
	private void start(Map<String, String> propertyOverrides) throws Exception {
		contentStoreService = mock(ContentStoreService.class);
		Content content = mock(Content.class);
		byte[] body = "test".getBytes(StandardCharsets.UTF_8);
		when(content.getLength()).thenReturn((long) body.length);
		when(content.getInputStream()).thenAnswer(invocation -> new ByteArrayInputStream(body));
		// A file whose content can't be read: the handler fails with an IOException while writing the body
		Content unreadable = mock(Content.class);
		when(unreadable.getLength()).thenReturn((long) body.length);
		when(unreadable.getInputStream()).thenThrow(new IOException("read failed"));
		when(contentStoreService.findContent(any(Context.class), anyString())).thenAnswer(invocation -> {
			String path = invocation.getArgument(1);
			return path.contains("missing") ? null : path.contains("unreadable") ? unreadable : content;
		});

		StudioConfigurationImpl yamlConfiguration =
				new StudioConfigurationImpl(CacheBuilder.newBuilder().build(), "crafter/studio/studio-config.yaml");
		yamlConfiguration.init();
		StudioConfiguration studioConfiguration = spy(yamlConfiguration);
		propertyOverrides.forEach((key, value) -> doReturn(value).when(studioConfiguration).getProperty(key));

		appContext = new GenericWebApplicationContext(new MockServletContext());
		XmlBeanDefinitionReader reader = new XmlBeanDefinitionReader(appContext);
		reader.loadBeanDefinitions(new ClassPathResource("crafter/studio/security/common.xml"));
		reader.loadBeanDefinitions(new ClassPathResource("crafter/studio/extension/rendering-overlay-context.xml"));
		for (String name : appContext.getBeanDefinitionNames()) {
			BeanDefinition definition = appContext.getBeanDefinition(name);
			Class<?> type = definition.getBeanClassName() == null ? null :
					ClassUtils.resolveClassName(definition.getBeanClassName(), getClass().getClassLoader());
			if (type != null && (BeanPostProcessor.class.isAssignableFrom(type) ||
					BeanFactoryPostProcessor.class.isAssignableFrom(type) ||
					ApplicationListener.class.isAssignableFrom(type))) {
				appContext.removeBeanDefinition(name);
			} else {
				definition.setLazyInit(true);
			}
		}

		// The property files Studio's Engine context reads: Engine's defaults, then Studio's overrides
		PropertySourcesPlaceholderConfigurer placeholders = new PropertySourcesPlaceholderConfigurer();
		placeholders.setLocations(new ClassPathResource("crafter/engine/server-config.properties"),
				new ClassPathResource("crafter/studio/extension/overlay-config.properties"));
		placeholders.setIgnoreUnresolvablePlaceholders(true);
		appContext.addBeanFactoryPostProcessor(placeholders);

		appContext.getBeanFactory().registerSingleton("studioConfiguration", studioConfiguration);
		appContext.getBeanFactory().registerSingleton("crafter.contentStoreService", contentStoreService);
		// Engine beans crafter.urlMappings refers to, which these tests don't request
		appContext.getBeanFactory().registerSingleton("crafter.restScriptsController", mock(HttpRequestHandler.class));
		appContext.getBeanFactory().registerSingleton("crafter.pageRenderController", mock(HttpRequestHandler.class));

		// crafter.mainHandlerMapping of Engine's controller-context.xml: AntPathMatcher matching (patternParser null),
		// and the MappedInterceptor of <mvc:interceptors> (the cache interceptor) picked up from the context
		RootBeanDefinition mapping = new RootBeanDefinition(SimpleUrlHandlerMapping.class);
		mapping.getPropertyValues().add("urlMap", new RuntimeBeanReference("crafter.urlMappings"));
		mapping.getPropertyValues().add("patternParser", null);
		appContext.registerBeanDefinition("test.mainHandlerMapping", mapping);

		// crafter.etagFilter of Engine's main-services-context.xml, with the same properties (Studio's
		// overlay-config.properties limits it to /static-assets/** and a few APIs)
		RootBeanDefinition etag = new RootBeanDefinition(ConfigAwareEtagFilter.class);
		etag.getConstructorArgumentValues().addGenericArgumentValue("${crafter.engine.header.etag.enable}");
		etag.getConstructorArgumentValues().addGenericArgumentValue("${crafter.engine.header.etag.include.urls}");
		appContext.registerBeanDefinition("test.etagFilter", etag);

		appContext.refresh();
		handlerMapping = appContext.getBean("test.mainHandlerMapping", SimpleUrlHandlerMapping.class);
		secureHeaderWriterFilter = appContext.getBean("crafter.secureHeaderWriterFilter", Filter.class);
		etagFilter = appContext.getBean("test.etagFilter", Filter.class);

		// Studio serves its UI as Engine's default site, whose static assets folder is /static-assets
		storeContext = mock(Context.class);
		SiteContext siteContext = new SiteContext();
		siteContext.setContext(storeContext);
		siteContext.setStaticAssetsPath("/static-assets");
		SiteContext.setCurrent(siteContext);
	}

	private void start() throws Exception {
		start(Map.of());
	}

	@After
	public void tearDown() {
		SiteContext.clear();
		if (appContext != null) {
			appContext.close();
		}
	}

	/**
	 * Runs a GET for the path (within the Studio webapp) through the secure header filter, the ETag filter and the
	 * dispatcher, in web.xml's order, the way Tomcat calls them with the dispatcher servlet mapped to /* (empty
	 * servletPath, path as pathInfo). A missing file
	 * becomes a 404 as DispatcherServlet's default exception resolver makes it, which keeps the headers already set.
	 */
	private MockHttpServletResponse get(String path) throws Exception {
		return get(path, null, null);
	}

	/** Same as {@link #get(String)}, with the given request header (e.g. Range) when {@code headerName} isn't null */
	private MockHttpServletResponse get(String path, String headerName, String headerValue) throws Exception {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", CONTEXT_PATH + path);
		request.setContextPath(CONTEXT_PATH);
		request.setServletPath("");
		request.setPathInfo(path);
		if (headerName != null) {
			request.addHeader(headerName, headerValue);
		}
		MockHttpServletResponse response = new MockHttpServletResponse();
		HttpServlet dispatcher = new HttpServlet() {
			@Override
			protected void service(HttpServletRequest req, HttpServletResponse res) throws ServletException, IOException {
				try {
					dispatch(req, res);
				} catch (NoResourceFoundException e) {
					res.sendError(HttpServletResponse.SC_NOT_FOUND);
				} catch (ServletException | IOException | RuntimeException e) {
					throw e;
				} catch (Exception e) {
					throw new ServletException(e);
				}
			}
		};
		new MockFilterChain(dispatcher, secureHeaderWriterFilter, etagFilter).doFilter(request, response);
		return response;
	}

	/**
	 * Runs a GET through the production secure header filter and a servlet that writes a 200, without the static
	 * asset handlers. Used for HTML and API paths, which keep the no-cache writer.
	 */
	private MockHttpServletResponse getThroughHeaderFilter(String path) throws Exception {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", CONTEXT_PATH + path);
		request.setContextPath(CONTEXT_PATH);
		request.setServletPath("");
		request.setPathInfo(path);
		MockHttpServletResponse response = new MockHttpServletResponse();
		HttpServlet servlet = new HttpServlet() {
			@Override
			protected void service(HttpServletRequest req, HttpServletResponse res) throws IOException {
				res.setStatus(HttpServletResponse.SC_OK);
				res.getWriter().write("ok");
			}
		};
		new MockFilterChain(servlet, secureHeaderWriterFilter).doFilter(request, response);
		return response;
	}

	/** What DispatcherServlet does for these handlers: finds the handler, runs the interceptors, then the handler */
	private void dispatch(HttpServletRequest request, HttpServletResponse response) throws Exception {
		HandlerExecutionChain chain = handlerMapping.getHandler(request);
		assertNotNull("No handler for " + request.getRequestURI(), chain);
		for (HandlerInterceptor interceptor : chain.getInterceptorList()) {
			interceptor.preHandle(request, response, chain.getHandler());
		}
		((HttpRequestHandler) chain.getHandler()).handleRequest(request, response);
	}

	private static void assertImmutable(String path, MockHttpServletResponse response) {
		assertEquals(path, 200, response.getStatus());
		assertEquals(path, IMMUTABLE, response.getHeader("Cache-Control"));
		assertNoPragmaOrExpires(path, response);
	}

	/** Either header makes browsers revalidate (Expires: 0 is a date in the past), whatever Cache-Control says */
	private static void assertNoPragmaOrExpires(String path, MockHttpServletResponse response) {
		assertNull(path, response.getHeader("Pragma"));
		assertNull(path, response.getHeader("Expires"));
	}

	private static void assertNoCacheHeaders(String path, MockHttpServletResponse response) {
		assertEquals(path, NO_CACHE, response.getHeader("Cache-Control"));
		assertEquals(path, "no-cache", response.getHeader("Pragma"));
		assertEquals(path, "0", response.getHeader("Expires"));
	}

	@Test
	public void hashedBuildFileIsImmutable() throws Exception {
		start();
		String path = "/static-assets/app/assets/main-D9871T5A.js";
		MockHttpServletResponse response = get(path);
		assertImmutable(path, response);
		// Only the no-cache writer skips static assets; the other secure headers are still written
		assertEquals("nosniff", response.getHeader("X-Content-Type-Options"));
		assertEquals("SAMEORIGIN", response.getHeader("X-Frame-Options"));
		// Served from the same file the general /static-assets/** handler would read
		verify(contentStoreService).findContent(eq(storeContext), eq(path));
	}

	@Test
	public void nestedFileUnderAssetsIsImmutable() throws Exception {
		start();
		String path = "/static-assets/app/assets/sub/chunk-AbC_12-x.css";
		assertImmutable(path, get(path));
		verify(contentStoreService).findContent(eq(storeContext), eq(path));
	}

	@Test
	public void unhashedFilesKeepRevalidating() throws Exception {
		start();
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
			MockHttpServletResponse response = get(path);
			assertEquals(path, REVALIDATE, response.getHeader("Cache-Control"));
			assertNoPragmaOrExpires(path, response);
			// Only the no-cache writer skips static assets; the other secure headers are still written
			assertEquals(path, "nosniff", response.getHeader("X-Content-Type-Options"));
			assertEquals(path, "SAMEORIGIN", response.getHeader("X-Frame-Options"));
		}
	}

	/**
	 * craftersoftware/craftercms#9684: the login page and an API URL go through the production secure header filter
	 * and must keep Cache-Control, Pragma and Expires from the no-cache writer, which only skips
	 * {@code /static-assets/**} (covered by {@link #unhashedFilesKeepRevalidating}).
	 */
	@Test
	public void loginAndApiKeepNoCacheHeaders() throws Exception {
		start();
		assertNoCacheHeaders("/login", getThroughHeaderFilter("/login"));
		assertNoCacheHeaders("/api/2/users/me", getThroughHeaderFilter("/api/2/users/me"));
	}

	@Test
	public void raisedMaxAgeTakesEffectWithoutPragma() throws Exception {
		start(Map.of("studio.cache.assets.maxAge", "3600"));
		String path = "/static-assets/app/shared-worker.js";
		MockHttpServletResponse response = get(path);
		assertEquals(path, "max-age=3600, must-revalidate", response.getHeader("Cache-Control"));
		assertNoPragmaOrExpires(path, response);
	}

	@Test
	public void missingUnhashedFileIsNotCachedWithRaisedMaxAge() throws Exception {
		start(Map.of("studio.cache.assets.maxAge", "3600"));
		// A missing unhashed file fails with a 404 before the handler applies its cacheControl, so it would otherwise
		// keep the cache interceptor's max-age=3600, must-revalidate, and with no Pragma/Expires a browser could reuse
		// that 404 for an hour. It is no-store, as a missing hashed file is.
		for (String path : new String[] {"/static-assets/app/missing-worker.js", "/static-assets/images/missing.svg",
				"/static-assets/app/assets/missing-AAAAAAAA.js"}) {
			MockHttpServletResponse response = get(path);
			assertEquals(path, 404, response.getStatus());
			assertEquals(path, NO_STORE, response.getHeader("Cache-Control"));
			assertNoPragmaOrExpires(path, response);
		}
	}

	@Test
	public void missingHashedFileIsNotCached() throws Exception {
		start();
		MockHttpServletResponse response = get("/static-assets/app/assets/missing-AAAAAAAA.js");
		assertEquals(404, response.getStatus());
		assertEquals(NO_STORE, response.getHeader("Cache-Control"));
	}

	@Test
	public void hashedFileThatFailsToReadIsNotCached() throws Exception {
		start();
		String path = "/static-assets/app/assets/unreadable-AAAAAAAA.js";
		MockHttpServletRequest request = new MockHttpServletRequest("GET", CONTEXT_PATH + path);
		request.setContextPath(CONTEXT_PATH);
		request.setServletPath("");
		request.setPathInfo(path);
		MockHttpServletResponse response = new MockHttpServletResponse();
		// The failure reaches the servlet container, which sends a 500 with the headers already set
		assertThrows(IOException.class, () -> dispatch(request, response));
		assertEquals(NO_STORE, response.getHeader("Cache-Control"));
	}

	@Test
	public void unsatisfiableRangeOfHashedFileIsNotCached() throws Exception {
		start();
		// ResourceHttpRequestHandler answers a Range that starts past the end of the file (the test file has 4 bytes) with
		// sendError(416) and returns normally, so no exception reaches the handler's catch: the error status itself must
		// switch the cache policy, or the 416 would be cached for a year with the immutable policy set before it.
		String path = "/static-assets/app/assets/main-D9871T5A.js";
		MockHttpServletResponse response = get(path, "Range", "bytes=100-200");
		assertEquals(416, response.getStatus());
		assertEquals(NO_STORE, response.getHeader("Cache-Control"));
		assertNull("Pragma/Expires aren't part of the policy for hashed files", response.getHeader("Pragma"));
	}

	@Test
	public void satisfiableRangeOfHashedFileStaysImmutable() throws Exception {
		start();
		// A partial answer about a file that never changes keeps the policy of the file
		String path = "/static-assets/app/assets/main-D9871T5A.js";
		MockHttpServletResponse response = get(path, "Range", "bytes=0-1");
		assertEquals(206, response.getStatus());
		assertEquals(IMMUTABLE, response.getHeader("Cache-Control"));
	}

	@Test
	public void notModifiedHashedFileStaysImmutable() throws Exception {
		start();
		// HashedBuildFilesRequestHandler's javadoc says a 304 keeps the immutable policy. The handler sets no ETag itself;
		// crafter.etagFilter adds one from the body of the 200 and turns the response into a 304 when If-None-Match
		// matches it, after the handler has set the immutable policy. A 304 renews the browser's cached copy with the
		// headers it carries, so a revalidating policy there (e.g. after a forced reload) would make the file revalidate
		// on later loads again, which is what the immutable policy is for avoiding.
		String path = "/static-assets/app/assets/main-D9871T5A.js";
		String etag = get(path).getHeader("ETag");
		assertNotNull("The ETag filter covers hashed files", etag);
		MockHttpServletResponse response = get(path, "If-None-Match", etag);
		assertEquals(304, response.getStatus());
		assertEquals(IMMUTABLE, response.getHeader("Cache-Control"));
		assertNull(response.getHeader("Pragma"));
		assertNull(response.getHeader("Expires"));
	}

	@Test
	public void assetsFolderItselfIsNotFound() throws Exception {
		start();
		for (String path : new String[] {"/static-assets/app/assets", "/static-assets/app/assets/"}) {
			MockHttpServletResponse response = get(path);
			assertEquals(path, 404, response.getStatus());
			assertNotEquals(path, IMMUTABLE, response.getHeader("Cache-Control"));
		}
	}

	@Test
	public void hashedBuildFileIsImmutableWithSecureHeadersDisabled() throws Exception {
		start(Map.of("studio.security.headers.enabled", "false"));
		String path = "/static-assets/app/assets/main-D9871T5A.js";
		assertImmutable(path, get(path));
	}

	@Test
	public void assetCachingDisabledGivesNoStore() throws Exception {
		start(Map.of("studio.cache.assets.enabled", "false"));
		assertEquals(NO_STORE, get("/static-assets/app/assets/main-D9871T5A.js").getHeader("Cache-Control"));
		assertEquals(NO_STORE, get("/static-assets/app/index.html").getHeader("Cache-Control"));
	}

	@Test
	public void cacheControlFactoryValues() throws Exception {
		CacheControlFactory immutable = new CacheControlFactory(true, 31536000);
		immutable.setImmutable(true);
		assertEquals(IMMUTABLE, headerValue(immutable));
		CacheControlFactory disabled = new CacheControlFactory(false, 31536000);
		disabled.setImmutable(true);
		assertEquals(NO_STORE, headerValue(disabled));
		assertEquals(REVALIDATE, headerValue(new CacheControlFactory(true, 0)));
		assertEquals("max-age=3600, must-revalidate", headerValue(new CacheControlFactory(true, 3600)));
	}

	private static String headerValue(CacheControlFactory factory) throws Exception {
		factory.afterPropertiesSet();
		return factory.getObject().getHeaderValue();
	}

}
