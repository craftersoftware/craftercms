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
package org.craftercms.engine.controller.rest;

import freemarker.template.Configuration;
import org.craftercms.commons.concurrency.locks.LockByKey;
import org.craftercms.commons.exceptions.InvalidManagementTokenException;
import org.craftercms.commons.lang.Callback;
import org.craftercms.commons.rest.ManagementToken;
import org.craftercms.core.cache.impl.CacheImpl;
import org.craftercms.core.cache.impl.store.MapCacheStoreAdapter;
import org.craftercms.core.controller.rest.CacheRestController;
import org.craftercms.core.service.CacheService;
import org.craftercms.core.service.CachingOptions;
import org.craftercms.core.service.Context;
import org.craftercms.core.service.impl.CacheServiceImpl;
import org.craftercms.core.util.cache.CacheTemplate;
import org.craftercms.engine.controller.rest.cache.SiteCacheRestOperationsImpl;
import org.craftercms.engine.controller.rest.cache.SystemSiteCacheRestOperations;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.service.context.SiteContextFactory;
import org.craftercms.engine.service.context.SiteContextManager;
import org.craftercms.engine.service.context.SiteContextRegistryAccess;
import org.junit.After;
import org.junit.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.servlet.view.freemarker.FreeMarkerConfig;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.fail;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A caller who only knows credentials published in the shipped configuration must not be able to
 * destroy a delivery site context, rebuild it, or clear its cache. No login is established on the request.
 */
public class ShippedManagementTokenDoesNotAuthorizeDeliveryOperationsTest {

	private static final String SITE = "publicsite";
	private static final String SCOPE = "delivery-scope";
	private static final String CACHE_KEY = "page";
	private static final String ENGINE_TOKEN_KEY = "crafter.engine.management.authorizationToken";
	private static final String CORE_TOKEN_KEY = "crafter.core.rest.management.authorizationToken";
	private static final Pattern SHELL_ENGINE_DEFAULT = Pattern.compile(
		"export\\s+ENGINE_MANAGEMENT_TOKEN=\\$\\{ENGINE_MANAGEMENT_TOKEN:=\"([^\"]*)\"\\}");
	private static final Pattern SHELL_DEFAULT_MARKER = Pattern.compile(
		"ENGINE_MANAGEMENT_TOKEN=\\$\\{ENGINE_MANAGEMENT_TOKEN:=\"");

	private final List<SiteContextManager> managers = new ArrayList<>();

	@After
	public void tearDown() {
		SiteContext.clear();
		for (SiteContextManager manager : managers) {
			SiteContextRegistryAccess.shutdown(manager);
		}
		managers.clear();
	}

	@Test
	public void publishedCredentialDoesNotDestroyOrRebuildTheSiteContext() throws Exception {
		List<String> credentials = publishedEngineCredentials();
		if (credentials.isEmpty()) {
			assertContextOperationsRejected(null);
			return;
		}
		for (String credential : credentials) {
			assertContextOperationsRejected(credential);
		}
	}

	@Test
	public void publishedCredentialDoesNotClearDeliveryOrCoreCaches() throws Exception {
		List<String> credentials = publishedEngineCredentials();
		if (credentials.isEmpty()) {
			assertCachesRejected(null);
			return;
		}
		for (String credential : credentials) {
			assertCachesRejected(credential);
		}
	}

	@Test
	public void publishedCredentialDoesNotReadMonitoring() throws Exception {
		List<String> credentials = publishedEngineCredentials();
		if (credentials.isEmpty()) {
			assertMonitoringRejected(null);
			return;
		}
		for (String credential : credentials) {
			assertMonitoringRejected(credential);
		}
	}

	private void assertContextOperationsRejected(String credential) throws Exception {
		for (boolean query : new boolean[] {false, true}) {
			RecordingFactory factory = new RecordingFactory();
			SiteContextManager manager = manager(factory);
			SiteContext site = new SiteContext();
			site.setSiteName(SITE);
			site.setGlobalApplicationContext(mock(org.springframework.context.ApplicationContext.class));
			SiteContextRegistryAccess.register(manager, SITE, site);
			SiteContextRestController controller = new SiteContextRestController(manager, configuredToken(credential));

			MockHttpServletRequest request = request(credential, query);
			SiteContext.setCurrent(site);
			try {
				assertThrows(InvalidManagementTokenException.class, () -> controller.destroy(request));
				assertSame(site, SiteContextRegistryAccess.registered(manager, SITE));
				assertFalse(site.getState() == SiteContext.State.DESTROYED);

				assertThrows(InvalidManagementTokenException.class, () -> controller.rebuild(request));
				assertFalse(factory.created);
				assertSame(site, SiteContextRegistryAccess.registered(manager, SITE));

				assertThrows(InvalidManagementTokenException.class, () -> controller.rebuildAll(request));
				assertFalse(factory.created);

				ObservableSiteContext graphqlSite = new ObservableSiteContext();
				graphqlSite.setSiteName(SITE);
				SiteContext.setCurrent(graphqlSite);
				assertThrows(InvalidManagementTokenException.class, () -> controller.rebuildSchema(request));
				assertFalse(graphqlSite.schemaRebuildStarted);

				SiteContext.setCurrent(site);
				org.craftercms.core.service.Context content = mock(org.craftercms.core.service.Context.class);
				when(content.getId()).thenReturn("context-id");
				site.setContext(content);
				assertThrows(InvalidManagementTokenException.class, () -> controller.getContextId(request));
				assertThrows(InvalidManagementTokenException.class, () -> controller.getStatus(request));
			} finally {
				SiteContext.clear();
			}
		}
	}

	private void assertCachesRejected(String credential) throws Exception {
		for (boolean query : new boolean[] {false, true}) {
			CacheImpl cache = new CacheImpl(new MapCacheStoreAdapter());
			cache.addScope(SCOPE, 100);
			cache.put(SCOPE, CACHE_KEY, "original-page");
			CacheService cacheService = new CacheServiceImpl(cache);
			Context context = mock(Context.class);
			when(context.isCacheOn()).thenReturn(true);
			when(context.getCacheScope()).thenReturn(SCOPE);

			SiteContext site = new SiteContext();
			site.setSiteName(SITE);
			site.setContext(context);
			site.setCacheTemplate(template(cacheService));
			Configuration freemarker = new Configuration(Configuration.VERSION_2_3_32);
			FreeMarkerConfig freeMarkerConfig = mock(FreeMarkerConfig.class);
			when(freeMarkerConfig.getConfiguration()).thenReturn(freemarker);
			site.setFreeMarkerConfig(freeMarkerConfig);

			SystemSiteCacheRestOperations system = new SystemSiteCacheRestOperations(cacheService);
			SiteCacheRestOperationsImpl application = new SiteCacheRestOperationsImpl(cacheService);
			SiteCacheRestController siteCache = new SiteCacheRestController(
				Map.of("system", system, "application", application), "system", configuredToken(credential));
			CacheRestController coreCache = new CacheRestController(template(cacheService), null, configuredToken(credential));

			MockHttpServletRequest request = request(credential, query);
			SiteContext.setCurrent(site);
			try {
				assertThrows(InvalidManagementTokenException.class, () -> siteCache.clear(request, null));
				assertThrows(InvalidManagementTokenException.class, () -> siteCache.clear(request, "application"));
				assertThrows(InvalidManagementTokenException.class, () -> coreCache.clearAllScopes(request));
				assertThrows(InvalidManagementTokenException.class,
					() -> coreCache.clearScope("context-id", request));
				assertNotNull("published credential cleared the delivery cache", cache.get(SCOPE, CACHE_KEY));
				Thread.sleep(300);
				assertNotNull("published credential cleared the delivery cache", cache.get(SCOPE, CACHE_KEY));
			} finally {
				SiteContext.clear();
				site.destroy();
			}
		}
	}

	private void assertMonitoringRejected(String credential) throws Exception {
		for (boolean query : new boolean[] {false, true}) {
			MonitoringController controller = new MonitoringController(null, configuredToken(credential));
			MockHttpServletRequest request = request(credential, query);
			assertThrows(InvalidManagementTokenException.class, () -> controller.getCurrentMemory(request));
			assertThrows(InvalidManagementTokenException.class, () -> controller.getCurrentVersion(request));
			assertThrows(InvalidManagementTokenException.class, () -> controller.getCurrentSysInfo(request));
			assertThrows(InvalidManagementTokenException.class, () -> controller.getLoggedEvents(SITE, 0L, request));
		}
	}

	private static String configuredToken(String credential) {
		return credential == null ? "" : credential;
	}

	private static MockHttpServletRequest request(String credential, boolean query) {
		MockHttpServletRequest request = new MockHttpServletRequest();
		if (credential == null) {
			return request;
		}
		if (query) {
			request.setParameter(ManagementToken.QUERY_PARAMETER, credential);
		} else {
			request.addHeader(ManagementToken.HEADER_NAME, credential);
		}
		return request;
	}

	private SiteContextManager manager(RecordingFactory factory) {
		SiteContextManager manager = new SiteContextManager(factory, factory, () -> null, false, Runnable::run,
			SITE, 1, 1L, 1, false, new String[0], new String[0], 1, 1, new LockByKey<>());
		manager.setApplicationContext(mock(org.springframework.context.ApplicationContext.class));
		managers.add(manager);
		return manager;
	}

	private static CacheTemplate template(CacheService cacheService) {
		return new CacheTemplate() {
			@Override
			public CacheService getCacheService() {
				return cacheService;
			}

			@Override
			public Object getKey(Object... keyElements) {
				throw new UnsupportedOperationException();
			}

			@Override
			public boolean hasObject(Context context, Object... keyElements) {
				throw new UnsupportedOperationException();
			}

			@Override
			public <T> T getObject(Context context, Callback<T> callback, Object... keyElements) {
				throw new UnsupportedOperationException();
			}

			@Override
			public <T> T getObject(Context context, CachingOptions cachingOptions, Callback<T> callback,
								   Object... keyElements) {
				throw new UnsupportedOperationException();
			}
		};
	}

	/**
	 * Credentials that ship as concrete values in engine, core, and the delivery startup scripts.
	 * Unresolved placeholders are not credentials an outsider can know.
	 */
	private static List<String> publishedEngineCredentials() throws IOException {
		Path root = repoRoot();
		Map<String, String> shell = shellDefaults(root);
		if (shell.containsKey("marker-without-value")) {
			fail("startup script still publishes an engine management credential default that the test could not read");
		}
		Set<String> credentials = new LinkedHashSet<>();
		addProperty(credentials, shell, root.resolve("engine/src/main/resources/crafter/engine/server-config.properties"),
			ENGINE_TOKEN_KEY);
		addProperty(credentials, shell, root.resolve("core/src/main/resources/crafter/core/core.properties"),
			CORE_TOKEN_KEY);
		addProperty(credentials, shell, root.resolve(
			"craftercms/resources/env/delivery/tomcat-config/crafter/engine/extension/server-config.properties"),
			ENGINE_TOKEN_KEY);
		addProperty(credentials, shell, root.resolve(
			"craftercms/resources/env/authoring/tomcat-config/crafter/engine/extension/server-config.properties"),
			ENGINE_TOKEN_KEY);
		for (String value : shell.values()) {
			if (!value.isBlank()) {
				credentials.add(value);
			}
		}
		return new ArrayList<>(credentials);
	}

	private static void addProperty(Set<String> credentials, Map<String, String> shell, Path file, String key)
		throws IOException {
		if (!Files.isRegularFile(file)) {
			return;
		}
		Properties properties = new Properties();
		try (InputStream input = Files.newInputStream(file)) {
			properties.load(input);
		}
		String resolved = resolvePlaceholder(properties.getProperty(key), shell);
		if (resolved != null && !resolved.isBlank()) {
			credentials.add(resolved);
		}
	}

	private static String resolvePlaceholder(String raw, Map<String, String> shell) {
		if (raw == null) {
			return null;
		}
		String value = raw.trim();
		if (value.startsWith("${") && value.endsWith("}")) {
			String inner = value.substring(2, value.length() - 1);
			if (inner.startsWith("env:")) {
				inner = inner.substring(4);
			}
			return shell.get(inner);
		}
		return value;
	}

	private static Map<String, String> shellDefaults(Path root) throws IOException {
		Map<String, String> defaults = new LinkedHashMap<>();
		Path[] scripts = {
			root.resolve("craftercms/resources/env/delivery/bin/crafter-setenv.sh"),
			root.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh")
		};
		for (Path script : scripts) {
			if (!Files.isRegularFile(script)) {
				continue;
			}
			String text = Files.readString(script);
			Matcher matcher = SHELL_ENGINE_DEFAULT.matcher(text);
			if (matcher.find()) {
				defaults.put("ENGINE_MANAGEMENT_TOKEN", matcher.group(1));
			} else if (SHELL_DEFAULT_MARKER.matcher(text).find()) {
				defaults.put("marker-without-value", "");
			}
		}
		return defaults;
	}

	private static Path repoRoot() {
		Path dir = Path.of(System.getProperty("user.dir")).toAbsolutePath();
		while (dir != null && !Files.exists(dir.resolve("settings.gradle"))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("repository root not found from the test working directory");
		}
		return dir;
	}

	private static final class RecordingFactory extends SiteContextFactory {
		private boolean created;

		private RecordingFactory() {
			super(null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
				null, null, null, null, null, false, null, null, null);
		}

		@Override
		public SiteContext createContext(String siteName) {
			created = true;
			SiteContext createdContext = new SiteContext();
			createdContext.setSiteName(siteName);
			createdContext.setGlobalApplicationContext(mock(org.springframework.context.ApplicationContext.class));
			return createdContext;
		}
	}

	private static final class ObservableSiteContext extends SiteContext {
		private boolean schemaRebuildStarted;

		@Override
		public void startGraphQLSchemaBuild() {
			schemaRebuildStarted = true;
			try {
				super.startGraphQLSchemaBuild();
			} catch (RuntimeException ex) {
				throw ex;
			} catch (Exception ex) {
				throw new IllegalStateException(ex);
			}
		}
	}
}
