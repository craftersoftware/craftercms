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
package org.craftercms.studio.controller.rest.v2;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.commons.configuration2.interpol.EnvironmentLookup;
import org.craftercms.commons.config.YamlConfiguration;
import org.craftercms.commons.http.ManagementTokenUtils;
import org.craftercms.commons.monitoring.MemoryInfo;
import org.craftercms.commons.rest.ManagementToken;
import org.craftercms.studio.api.v2.service.marketplace.MarketplaceService;
import org.craftercms.studio.api.v2.service.monitor.MonitorService;
import org.craftercms.studio.api.v2.service.scripting.ScriptingService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.junit.Before;
import org.junit.Test;
import org.springframework.context.support.GenericXmlApplicationContext;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.craftercms.commons.monitoring.rest.MonitoringRestControllerBase.DISK_URL;
import static org.craftercms.commons.monitoring.rest.MonitoringRestControllerBase.MEMORY_URL;
import static org.craftercms.commons.monitoring.rest.MonitoringRestControllerBase.ROOT_URL;
import static org.craftercms.commons.monitoring.rest.MonitoringRestControllerBase.STATUS_URL;
import static org.craftercms.commons.monitoring.rest.MonitoringRestControllerBase.SYSINFO_URL;
import static org.craftercms.commons.monitoring.rest.MonitoringRestControllerBase.VERSION_URL;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_AUTHORIZATION_TOKEN;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_SITE_MANAGEMENT_TOKEN;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * An anonymous caller who only knows a management credential shipped in this repository must not read Studio
 * monitoring data, reload plugin scripts, or list deliverable sites.
 */
public class ShippedManagementTokenAccessTest {

	private static final String API = "/api/2";

	private RequestMatcher publicUrlMatcher;
	private List<String> managementTokens;
	private List<String> siteTokens;

	@Before
	public void setUp() throws Exception {
		GenericXmlApplicationContext context = new GenericXmlApplicationContext();
		context.load("classpath:crafter/studio/security/public-url-matcher-test-context.xml");
		context.refresh();
		try {
			publicUrlMatcher = context.getBean("publicUrlMatcher", RequestMatcher.class);
		} finally {
			context.close();
		}
		managementTokens = shippedTokens(
			yamlValue("studio.configuration.management.authorizationToken"),
			environmentDefault("STUDIO_MANAGEMENT_TOKEN",
				repoRoot().resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh")));
		siteTokens = shippedTokens(
			yamlValue("studio.configuration.management.siteManagementToken"),
			environmentDefault("STUDIO_SITE_MANAGEMENT_TOKEN",
				repoRoot().resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh")));
	}

	@Test
	public void anonymousCallerCannotUseShippedManagementToken() throws Exception {
		assertFalse("no shipped management credential was found to test", managementTokens.isEmpty());
		for (String token : managementTokens) {
			MonitorService monitor = mock(MonitorService.class);
			ScriptingService scripting = mock(ScriptingService.class);
			MockMvc mvc = mvc(token, siteTokens.isEmpty() ? null : siteTokens.get(0), monitor, scripting, mock(SitesService.class));

			assertRefused(perform(mvc, get(API + ROOT_URL + MEMORY_URL).header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + ROOT_URL + MEMORY_URL).param(ManagementToken.QUERY_PARAMETER, token)));
			assertRefused(perform(mvc, get(API + ROOT_URL + STATUS_URL).header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + ROOT_URL + VERSION_URL).header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + ROOT_URL + SYSINFO_URL).header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + ROOT_URL + "/log").param("since", "1")
				.header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + ROOT_URL + DISK_URL).header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + "/plugin/editorial/script/reload")
				.header(ManagementToken.HEADER_NAME, token)));
			assertRefused(perform(mvc, get(API + "/plugin/editorial/script/reload")
				.param(ManagementToken.QUERY_PARAMETER, token)));

			String memory = Long.toString(MemoryInfo.getCurrentMemory().getTotalOsMemory());
			if (memory.length() >= 6) {
				assertFalse("host memory was disclosed",
					perform(mvc, get(API + ROOT_URL + MEMORY_URL).header(ManagementToken.HEADER_NAME, token))
						.getResponse().getContentAsString().contains(memory));
			}
			verify(monitor, never()).getLogEvents(anyString(), anyLong());
			verify(monitor, never()).getDiskUsage();
			verify(scripting, never()).reload(anyString());
		}
	}

	@Test
	public void anonymousCallerCannotListSitesWithShippedSiteToken() throws Exception {
		assertFalse("no shipped site-management credential was found to test", siteTokens.isEmpty());
		for (String siteToken : siteTokens) {
			SitesService sites = mock(SitesService.class);
			String managementToken = managementTokens.isEmpty() ? null : managementTokens.get(0);
			MockMvc mvc = mvc(managementToken, siteToken, mock(MonitorService.class), mock(ScriptingService.class), sites);
			assertRefused(perform(mvc, get(API + "/management/sites").header(ManagementToken.HEADER_NAME, siteToken)));
			verify(sites, never()).getDeliverableSiteIds();
		}
	}

	private MockMvc mvc(String managementToken, String siteToken, MonitorService monitor, ScriptingService scripting,
						SitesService sites) {
		StudioConfiguration configuration = mock(StudioConfiguration.class);
		when(configuration.getProperty(CONFIGURATION_MANAGEMENT_AUTHORIZATION_TOKEN)).thenReturn(managementToken);
		when(configuration.getProperty(CONFIGURATION_MANAGEMENT_SITE_MANAGEMENT_TOKEN)).thenReturn(siteToken);
		return MockMvcBuilders.standaloneSetup(
				new MonitoringController(configuration, monitor),
				new PluginController(configuration, scripting, mock(MarketplaceService.class)),
				new SiteManagementController(configuration, sites))
			.setControllerAdvice(new ExceptionHandlers())
			.addFilters(anonymousUnlessPublic())
			.build();
	}

	/**
	 * Same decision as {@code api.xml}: a public URL is permitted and every other API URL requires an
	 * authenticated user. An anonymous caller stops before the controller when the URL is not public.
	 */
	private Filter anonymousUnlessPublic() {
		return (request, response, chain) -> {
			HttpServletRequest httpRequest = (HttpServletRequest) request;
			if (!publicUrlMatcher.matches(matcherRequest(httpRequest))) {
				((HttpServletResponse) response).sendError(HttpServletResponse.SC_UNAUTHORIZED);
				return;
			}
			chain.doFilter(request, response);
		};
	}

	private MvcResult perform(MockMvc mvc, MockHttpServletRequestBuilder builder) throws Exception {
		return mvc.perform(builder.accept(APPLICATION_JSON).with(request -> {
			request.setServletPath(request.getRequestURI());
			request.setPathInfo(null);
			return request;
		})).andReturn();
	}

	private static HttpServletRequest matcherRequest(HttpServletRequest request) {
		MockHttpServletRequest matcherRequest = new MockHttpServletRequest(request.getMethod(), request.getRequestURI());
		matcherRequest.setServletPath(request.getRequestURI());
		matcherRequest.setPathInfo(null);
		matcherRequest.setQueryString(request.getQueryString());
		return matcherRequest;
	}

	private static void assertRefused(MvcResult result) {
		int status = result.getResponse().getStatus();
		assertTrue("shipped management credential authorized the operation (" + status + ")",
			status < 200 || status >= 300);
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

	private static String yamlValue(String key) throws Exception {
		YamlConfiguration yaml = new YamlConfiguration();
		try (InputStream in = ShippedManagementTokenAccessTest.class.getResourceAsStream(
			"/crafter/studio/studio-config.yaml")) {
			yaml.read(in);
		}
		return yaml.getString(key);
	}

	/**
	 * Resolves the value the startup script exports when the operator has not set the variable,
	 * using the same environment lookup the configuration interpolator uses.
	 */
	static String environmentDefault(String variable, Path script) throws Exception {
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

	/**
	 * Writes the environment-lookup result for one variable. The value stays in the output file.
	 */
	public static final class EnvironmentTokenLookup {
		private EnvironmentTokenLookup() {
		}

		public static void main(String[] args) throws Exception {
			String value = new EnvironmentLookup().lookup(args[0]);
			Files.writeString(Path.of(args[1]), value == null ? "" : value, StandardCharsets.UTF_8);
		}
	}

}
