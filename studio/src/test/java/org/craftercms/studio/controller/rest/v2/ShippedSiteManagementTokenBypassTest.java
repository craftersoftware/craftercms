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

import org.craftercms.commons.rest.ManagementToken;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.context.support.GenericXmlApplicationContext;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.util.matcher.RequestMatcher;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_SITE_MANAGEMENT_TOKEN;
import static org.junit.Assert.fail;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * The public site-management URL must not list site ids for a caller who only presents the
 * site-management token value committed in the repository.
 */
public class ShippedSiteManagementTokenBypassTest {

	private static final String SETENV = "craftercms/resources/env/authoring/bin/crafter-setenv.sh";
	private static final String STUDIO_CONFIG = "studio/src/main/resources/crafter/studio/studio-config.yaml";
	private static final String AUTHORING_OVERRIDE =
		"craftercms/resources/env/authoring/tomcat-config/crafter/studio/extension/studio-config-override.yaml";
	private static final String TOKEN_KEY = "studio.configuration.management.siteManagementToken";
	private static final Pattern WHOLE_PLACEHOLDER = Pattern.compile("^\\$\\{([^}]+)}$");

	private GenericXmlApplicationContext context;
	private RequestMatcher publicUrlMatcher;

	@Before
	public void setUp() {
		context = new GenericXmlApplicationContext();
		context.load("classpath:crafter/studio/security/public-url-matcher-test-context.xml");
		context.refresh();
		publicUrlMatcher = context.getBean("publicUrlMatcher", RequestMatcher.class);
	}

	@After
	public void tearDown() {
		if (context != null) {
			context.close();
		}
	}

	@Test
	public void shippedSiteManagementTokenDoesNotListSitesWithoutLogin() throws Exception {
		String path = RequestMappingConstants.API_2 + RequestMappingConstants.MANAGEMENT_SITES;
		MockHttpServletRequest request = requestFor(path);
		if (!publicUrlMatcher.matches(request)) {
			return;
		}

		String shippedToken = shippedSiteManagementToken();
		StudioConfiguration configuration = mock(StudioConfiguration.class);
		when(configuration.getProperty(CONFIGURATION_MANAGEMENT_SITE_MANAGEMENT_TOKEN)).thenReturn(shippedToken);
		AtomicBoolean listed = new AtomicBoolean();
		SitesService sitesService = mock(SitesService.class);
		lenient().when(sitesService.getDeliverableSiteIds()).thenAnswer(invocation -> {
			listed.set(true);
			return List.of("editorial");
		});
		SiteManagementController controller = new SiteManagementController(configuration, sitesService);
		if (shippedToken != null) {
			request.addHeader(ManagementToken.HEADER_NAME, shippedToken);
		}

		try {
			controller.getDeliverableSites(request);
			fail("deliverable site ids were returned without a user login");
		} catch (Exception denied) {
			if (listed.get()) {
				fail("deliverable site ids were read for a caller without a user login");
			}
		}
	}

	private static String shippedSiteManagementToken() {
		String raw = yamlScalar(repoRoot().resolve(AUTHORING_OVERRIDE), TOKEN_KEY);
		if (raw == null) {
			raw = yamlScalar(repoRoot().resolve(STUDIO_CONFIG), TOKEN_KEY);
		}
		return resolveShipped(raw);
	}

	private static String resolveShipped(String value) {
		if (value == null) {
			return null;
		}
		String trimmed = unquote(value.trim());
		Matcher placeholder = WHOLE_PLACEHOLDER.matcher(trimmed);
		if (!placeholder.matches()) {
			return trimmed.isBlank() ? null : trimmed;
		}
		String name = placeholder.group(1);
		if (name.startsWith("env:")) {
			name = name.substring("env:".length());
		}
		return shippedLiteralDefault(repoRoot().resolve(SETENV), name);
	}

	private static String yamlScalar(Path file, String key) {
		if (!Files.exists(file)) {
			return null;
		}
		try {
			for (String line : Files.readAllLines(file)) {
				String trimmed = line.trim();
				if (trimmed.startsWith("#") || trimmed.startsWith(key + ":") == false) {
					continue;
				}
				String rest = trimmed.substring(key.length() + 1).trim();
				if (rest.isEmpty() || rest.equals(">") || rest.equals("|") || rest.equals(">-") || rest.equals("|-")) {
					return null;
				}
				return rest;
			}
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		return null;
	}

	private static String unquote(String value) {
		if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
			return value.substring(1, value.length() - 1);
		}
		return value;
	}

	private static MockHttpServletRequest requestFor(String url) {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", url);
		request.setServletPath(url);
		request.setPathInfo(null);
		return request;
	}

	static Path repoRoot() {
		Path dir = Path.of("").toAbsolutePath();
		for (int i = 0; i < 8 && dir != null; i++) {
			if (Files.exists(dir.resolve("settings.gradle"))) {
				return dir;
			}
			dir = dir.getParent();
		}
		throw new IllegalStateException("Could not locate the repository root");
	}

	static String shippedLiteralDefault(Path setenv, String variable) {
		if (!Files.exists(setenv)) {
			return null;
		}
		Pattern assignment = Pattern.compile(
			"^export\\s+" + Pattern.quote(variable) + "=\\$\\{" + Pattern.quote(variable) + ":=(\"[^\"]*\"|'[^']*'|[^}\\s#]+)\\}",
			Pattern.MULTILINE);
		String script;
		try {
			script = Files.readString(setenv);
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		Matcher matcher = assignment.matcher(script);
		if (!matcher.find()) {
			return null;
		}
		String raw = matcher.group(1);
		if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
			raw = raw.substring(1, raw.length() - 1);
		}
		if (raw.isBlank() || raw.contains("$(") || raw.contains("`") || raw.contains("${")) {
			return null;
		}
		return raw;
	}

}
