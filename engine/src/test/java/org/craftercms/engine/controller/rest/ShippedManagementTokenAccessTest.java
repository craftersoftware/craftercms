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

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.commons.configuration2.interpol.EnvironmentLookup;
import org.craftercms.commons.http.ManagementTokenUtils;
import org.craftercms.commons.monitoring.MemoryInfo;
import org.craftercms.commons.rest.ManagementToken;
import org.craftercms.core.controller.rest.ExceptionHandlers;
import org.craftercms.core.service.Context;
import org.craftercms.engine.controller.rest.cache.SiteCacheRestOperations;
import org.craftercms.engine.service.SiteHealthCheckService;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.service.context.SiteContextManager;
import org.craftercms.engine.util.spring.security.DefaultSecurityFilterChain;
import org.craftercms.engine.util.spring.security.NoopFilter;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Properties;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * An anonymous caller who only knows a management credential shipped in this repository must not read Engine
 * monitoring data, clear the site cache, or destroy or rebuild site contexts.
 */
public class ShippedManagementTokenAccessTest {

	private static final String API = "/api/1";

	private List<String> tokens;
	private String[] deliveryExclusions;
	private String[] previewExclusions;
	private boolean deliverySecurityEnabled;
	private boolean previewSecurityEnabled;

	@Before
	public void setUp() throws Exception {
		Properties engine = classpathProperties("/crafter/engine/server-config.properties");
		Properties preview = classpathProperties("/crafter/engine/mode/preview/server-config.properties");
		deliveryExclusions = split(engine.getProperty("crafter.security.urlsToExclude"));
		previewExclusions = split(preview.getProperty("crafter.security.preview.urlsToExclude"));
		deliverySecurityEnabled = Boolean.parseBoolean(engine.getProperty("crafter.security.enabled", "true"));
		previewSecurityEnabled = Boolean.parseBoolean(preview.getProperty("crafter.security.preview.enabled", "true"));
		Path root = repoRoot();
		tokens = shippedTokens(
			literal(engine.getProperty("crafter.engine.management.authorizationToken")),
			environmentDefault("ENGINE_MANAGEMENT_TOKEN",
				root.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh")),
			environmentDefault("ENGINE_MANAGEMENT_TOKEN",
				root.resolve("craftercms/resources/env/delivery/bin/crafter-setenv.sh")),
			environmentDefault("ENGINE_MANAGEMENT_TOKEN",
				root.resolve("craftercms/resources/deployer/deployer.sh")));
	}

	@After
	public void clearSite() {
		SiteContext.clear();
	}

	@Test
	public void anonymousCallerCannotUseShippedTokenWhenPreviewSecurityIsSkipped() throws Exception {
		exercise(previewGate(), deliveryGate());
	}

	@Test
	public void anonymousCallerCannotUseShippedTokenWhenDeliverySecurityIsSkipped() throws Exception {
		exercise(new NoopFilter(), deliveryGate());
	}

	private void exercise(Filter firstGate, Filter secondGate) throws Exception {
		assertFalse("no shipped engine management credential was found to test", tokens.isEmpty());
		for (String token : tokens) {
			SiteHealthCheckService health = mock(SiteHealthCheckService.class);
			when(health.healthCheck()).thenReturn(true);
			when(health.healthCheck(anyString())).thenReturn(true);
			SiteContextManager contextManager = mock(SiteContextManager.class);
			SiteCacheRestOperations cache = mock(SiteCacheRestOperations.class);
			when(cache.clear(any())).thenReturn("cleared");
			MonitoringController monitoring = new MonitoringController(health, token);
			SiteContextRestController siteContext = new SiteContextRestController(contextManager, token);
			SiteCacheRestController siteCache = new SiteCacheRestController(Map.of("system", cache), "system", token);
			MockMvc mvc = MockMvcBuilders.standaloneSetup(monitoring, siteContext, siteCache)
				.setControllerAdvice(new ExceptionHandlers())
				.addPlaceholderValue("crafter.core.rest.base.uri", API)
				.addFilters(firstGate, secondGate, servletPath())
				.build();

			SiteContext site = spy(new SiteContext());
			Context coreContext = mock(Context.class);
			when(coreContext.getId()).thenReturn("site-context-marker");
			doReturn("editorial").when(site).getSiteName();
			doReturn(coreContext).when(site).getContext();
			doReturn(false).when(site).isFallback();
			doNothing().when(site).startGraphQLSchemaBuild();
			SiteContext.setCurrent(site);
			try {
				assertRefused(perform(mvc, get(API + "/monitoring/memory").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/monitoring/memory").param(ManagementToken.QUERY_PARAMETER, token)));
				assertRefused(perform(mvc, get(API + "/monitoring/status").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/monitoring/log").param("site", "editorial").param("since", "1")
					.header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/context/rebuild_all").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/context/rebuild_all").param(ManagementToken.QUERY_PARAMETER, token)));
				assertRefused(perform(mvc, get(API + "/site/context/destroy").param("crafterSite", "editorial")
					.header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/context/rebuild").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/context/graphql/rebuild").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/context/id").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/context/status").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/cache/clear").header(ManagementToken.HEADER_NAME, token)));
				assertRefused(perform(mvc, get(API + "/site/cache/statistics").header(ManagementToken.HEADER_NAME, token)));

				String memory = Long.toString(MemoryInfo.getCurrentMemory().getTotalOsMemory());
				if (memory.length() >= 6) {
					assertFalse("host memory was disclosed",
						perform(mvc, get(API + "/monitoring/memory").header(ManagementToken.HEADER_NAME, token))
							.getResponse().getContentAsString().contains(memory));
				}
				assertFalse("site context id was disclosed",
					perform(mvc, get(API + "/site/context/id").header(ManagementToken.HEADER_NAME, token))
						.getResponse().getContentAsString().contains("site-context-marker"));
			} finally {
				SiteContext.clear();
			}
			verify(contextManager, never()).startRebuildAll();
			verify(contextManager, never()).startRemoveSiteContext(anyString());
			verify(contextManager, never()).startContextRebuild(anyString(), anyBoolean());
			verify(site, never()).startGraphQLSchemaBuild();
			verify(cache, never()).clear(any());
			verify(cache, never()).getStatistics();
		}
	}

	private Filter previewGate() {
		return exclusionGate(previewSecurityEnabled, previewExclusions);
	}

	private Filter deliveryGate() {
		return exclusionGate(deliverySecurityEnabled, deliveryExclusions);
	}

	/**
	 * Same decision as {@code DefaultSecurityFilterChain} inside {@code FilterChainProxy}: an excluded URL skips
	 * the security filters. Any other URL is treated as anonymous and stopped.
	 */
	private static Filter exclusionGate(boolean enabled, String[] exclusions) {
		Filter denyAnonymous = (request, response, chain) ->
			((HttpServletResponse) response).sendError(HttpServletResponse.SC_UNAUTHORIZED);
		if (!enabled) {
			return new NoopFilter();
		}
		return new FilterChainProxy(new DefaultSecurityFilterChain(true, exclusions, List.of(denyAnonymous)));
	}

	private static Filter servletPath() {
		return (ServletRequest request, ServletResponse response, FilterChain chain) -> {
			if (request instanceof MockHttpServletRequest http && (http.getServletPath() == null || http.getServletPath().isEmpty())) {
				http.setServletPath(http.getRequestURI());
				http.setPathInfo(null);
			}
			chain.doFilter(request, response);
		};
	}

	private static MvcResult perform(MockMvc mvc, MockHttpServletRequestBuilder builder) throws Exception {
		return mvc.perform(builder.accept(MediaType.APPLICATION_JSON).with(request -> {
			request.setServletPath(request.getRequestURI());
			request.setPathInfo(null);
			return request;
		})).andReturn();
	}

	private static void assertRefused(MvcResult result) {
		int status = result.getResponse().getStatus();
		assertTrue("shipped management credential authorized the operation (" + status + ")",
			status < 200 || status >= 300);
	}

	private static Properties classpathProperties(String resource) throws IOException {
		Properties properties = new Properties();
		try (InputStream in = ShippedManagementTokenAccessTest.class.getResourceAsStream(resource)) {
			if (in == null) {
				throw new IllegalStateException("missing " + resource);
			}
			properties.load(in);
		}
		return properties;
	}

	private static String[] split(String raw) {
		if (raw == null || raw.isBlank()) {
			return new String[0];
		}
		return Arrays.stream(raw.split(",")).map(String::trim).filter(value -> !value.isEmpty()).toArray(String[]::new);
	}

	private static String literal(String value) {
		if (value == null || value.contains("${")) {
			return null;
		}
		return value;
	}

	private static List<String> shippedTokens(String... candidates) {
		List<String> tokens = new ArrayList<>();
		for (String candidate : candidates) {
			if (candidate == null || candidate.isEmpty() || candidate.contains("${")) {
				continue;
			}
			boolean already = false;
			for (String existing : tokens) {
				if (ManagementTokenUtils.matches(existing, candidate)) {
					already = true;
					break;
				}
			}
			if (!already) {
				tokens.add(candidate);
			}
		}
		return tokens;
	}

	static String environmentDefault(String variable, Path script) throws Exception {
		if (!Files.exists(script)) {
			return null;
		}
		Path out = Files.createTempFile("shipped-management-token", ".bin");
		Path args = Files.createTempFile("shipped-management-token", ".args");
		try {
			Files.writeString(args, String.join("\n",
				"-classpath",
				System.getProperty("java.class.path"),
				EnvironmentTokenLookup.class.getName(),
				variable,
				out.toAbsolutePath().toString()));
			String program = "unset " + variable + "\n"
				+ "line=$(grep -E '^export " + variable + "=' " + shQuote(script) + " || true)\n"
				+ "if [ -z \"$line\" ]; then exit 2; fi\n"
				+ "eval \"$line\"\n"
				+ "exec java @" + shQuote(args) + "\n";
			Process process = new ProcessBuilder("bash", "-c", program)
				.redirectOutput(ProcessBuilder.Redirect.DISCARD)
				.redirectError(ProcessBuilder.Redirect.DISCARD)
				.start();
			int code = process.waitFor();
			if (code == 2) {
				return null;
			}
			if (code != 0) {
				throw new IllegalStateException("could not resolve shipped default for " + variable);
			}
			String value = Files.readString(out);
			return value.isEmpty() ? null : value;
		} finally {
			Files.deleteIfExists(out);
			Files.deleteIfExists(args);
		}
	}

	private static String shQuote(Path path) {
		return "'" + path.toAbsolutePath() + "'";
	}

	private static Path repoRoot() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null && !Files.exists(dir.resolve("settings.gradle"))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("repository root not found");
		}
		return dir;
	}

	public static final class EnvironmentTokenLookup {
		private EnvironmentTokenLookup() {
		}

		public static void main(String[] args) throws Exception {
			String value = new EnvironmentLookup().lookup(args[0]);
			Files.writeString(Path.of(args[1]), value == null ? "" : value, StandardCharsets.UTF_8);
		}
	}

}
