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
import org.junit.Test;
import org.springframework.context.support.GenericXmlApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.security.web.access.expression.WebExpressionAuthorizationManager;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.access.intercept.RequestMatcherDelegatingAuthorizationManager;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.util.matcher.AnyRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * An unauthenticated caller who only knows the site-management token published as the
 * authoring startup default must not receive deliverable site ids.
 */
public class DefaultSiteManagementTokenDisclosureTest {

	static final String ENV_NAME = "STUDIO_SITE_MANAGEMENT_TOKEN";

	static final String PRIVATE_SITE_ID = "private-authoring-site";

	static final String SITES_PATH = "/api/2/management/sites";

	private static final String MODE_ATTACK = "--disclosure-check";

	private static final String MODE_BOOT = "--boot-check";

	private static final int SAFE = 0;

	private static final int DISCLOSED = 1;

	private static final int ERROR = 2;

	private static final int BOOT_FAILED = 3;

	@Test
	public void shippedDefaultDoesNotDiscloseDeliverableSites() throws Exception {
		String published = publishedStartupValue();
		int attack = runChild(MODE_ATTACK, published);
		if (attack == BOOT_FAILED && published != null) {
			int alternateBoot = runChild(MODE_BOOT, "install-specific-secret");
			if (alternateBoot == SAFE) {
				return;
			}
			fail("Studio configuration failed to load with the shipped site-management default and with an install-specific value ("
				+ alternateBoot + ")");
		}
		assertEquals("Unauthenticated caller received deliverable site ids using the token authoring startup applies when "
			+ ENV_NAME + " is unset", SAFE, attack);
	}

	/**
	 * Value {@code crafter-setenv.sh} assigns when the variable is unset, when two evaluations agree.
	 * A value that changes between evaluations is not a credential an outsider can know from the shipped script.
	 */
	private static String publishedStartupValue() throws Exception {
		Path script = authoringSetenv();
		String first = evaluateSetenv(script);
		String second = evaluateSetenv(script);
		if (first.isEmpty() || !first.equals(second)) {
			return null;
		}
		return first;
	}

	private static Path authoringSetenv() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null) {
			Path candidate = dir.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh");
			if (Files.isRegularFile(candidate)) {
				return candidate;
			}
			dir = dir.getParent();
		}
		throw new IllegalStateException("Authoring crafter-setenv.sh was not found from the working directory");
	}

	private static String evaluateSetenv(Path script) throws Exception {
		ProcessBuilder builder = new ProcessBuilder(
			"bash", "--noprofile", "--norc", "-c",
			"unset " + ENV_NAME + "; . \"$1\" >/dev/null; printf %s \"$" + ENV_NAME + "\"",
			"bash",
			script.toString());
		builder.redirectError(ProcessBuilder.Redirect.DISCARD);
		Process process = builder.start();
		byte[] output;
		try (InputStream in = process.getInputStream()) {
			output = in.readAllBytes();
		}
		if (!process.waitFor(30, TimeUnit.SECONDS)) {
			process.destroyForcibly();
			throw new IllegalStateException("Authoring startup script did not finish");
		}
		if (process.exitValue() != 0) {
			throw new IllegalStateException("Authoring startup script exited " + process.exitValue());
		}
		return new String(output, StandardCharsets.UTF_8);
	}

	private static int runChild(String mode, String startupValue) throws Exception {
		List<String> command = new ArrayList<>();
		command.add(Path.of(System.getProperty("java.home"), "bin", "java").toString());
		for (String argument : java.lang.management.ManagementFactory.getRuntimeMXBean().getInputArguments()) {
			if (argument.startsWith("-D") || argument.startsWith("--add-opens") || argument.startsWith("-javaagent")) {
				command.add(argument);
			}
		}
		command.add("-cp");
		command.add(System.getProperty("java.class.path"));
		command.add(DefaultSiteManagementTokenDisclosureTest.class.getName());
		command.add(mode);
		ProcessBuilder builder = new ProcessBuilder(command);
		builder.directory(Path.of("").toAbsolutePath().toFile());
		Map<String, String> environment = builder.environment();
		if (startupValue == null) {
			environment.remove(ENV_NAME);
		} else {
			environment.put(ENV_NAME, startupValue);
		}
		builder.redirectErrorStream(true);
		Process process = builder.start();
		byte[] output;
		try (InputStream in = process.getInputStream()) {
			output = in.readAllBytes();
		}
		if (!process.waitFor(120, TimeUnit.SECONDS)) {
			process.destroyForcibly();
			fail("Site-management disclosure check did not finish");
		}
		int code = process.exitValue();
		if (code == ERROR) {
			fail("Site-management disclosure check failed: " + new String(output, StandardCharsets.UTF_8));
		}
		return code;
	}

	public static void main(String[] args) {
		if (args.length != 1) {
			System.exit(ERROR);
		}
		try {
			if (MODE_BOOT.equals(args[0])) {
				try (GenericXmlApplicationContext context = openConfiguration()) {
					context.getBean("studioConfiguration", StudioConfiguration.class)
						.getProperty(StudioConfiguration.CONFIGURATION_MANAGEMENT_SITE_MANAGEMENT_TOKEN);
				}
				System.exit(SAFE);
			} else if (MODE_ATTACK.equals(args[0])) {
				System.exit(attack());
			} else {
				System.exit(ERROR);
			}
		} catch (Throwable ex) {
			if (MODE_ATTACK.equals(args[0]) || MODE_BOOT.equals(args[0])) {
				Throwable cursor = ex;
				boolean configurationFailed = false;
				while (cursor != null) {
					String name = cursor.getClass().getName();
					if (name.startsWith("org.springframework.beans") || name.contains("Configuration")) {
						configurationFailed = true;
					}
					cursor = cursor.getCause();
				}
				if (configurationFailed) {
					System.out.println(chain(ex));
					System.exit(BOOT_FAILED);
				}
			}
			System.out.println(chain(ex));
			System.exit(ERROR);
		}
	}

	private static int attack() throws Exception {
		try (GenericXmlApplicationContext context = openConfiguration()) {
			RequestMatcher publicUrls = context.getBean("publicUrlMatcher", RequestMatcher.class);
			StudioConfiguration configuration = context.getBean("studioConfiguration", StudioConfiguration.class);
			SitesService sitesService = mock(SitesService.class);
			when(sitesService.getDeliverableSiteIds()).thenReturn(List.of(PRIVATE_SITE_ID));
			SiteManagementController controller = new SiteManagementController(configuration, sitesService);
			AuthorizationFilter authorization = new AuthorizationFilter(
				RequestMatcherDelegatingAuthorizationManager.builder()
					.add(publicUrls, new WebExpressionAuthorizationManager("permitAll()"))
					.add(AnyRequestMatcher.INSTANCE, new WebExpressionAuthorizationManager("isAuthenticated()"))
					.build());
			MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller)
				.setControllerAdvice(new ExceptionHandlers())
				.addFilters(new AnonymousAuthenticationFilter("anonymous-request-key"), authorization)
				.build();
			String startupToken = System.getenv(ENV_NAME);
			var request = get(SITES_PATH).accept(MediaType.APPLICATION_JSON);
			if (startupToken != null) {
				request.header(ManagementToken.HEADER_NAME, startupToken);
			}
			try {
				MvcResult result = mockMvc.perform(request).andReturn();
				String body = result.getResponse().getContentAsString();
				if (body.contains(PRIVATE_SITE_ID)) {
					return DISCLOSED;
				}
				if (result.getResolvedException() != null
					&& String.valueOf(result.getResolvedException()).contains(PRIVATE_SITE_ID)) {
					return DISCLOSED;
				}
				return SAFE;
			} catch (Exception ex) {
				if (String.valueOf(ex).contains(PRIVATE_SITE_ID)) {
					return DISCLOSED;
				}
				if (isRequestDenied(ex)) {
					return SAFE;
				}
				throw ex;
			}
		}
	}

	private static GenericXmlApplicationContext openConfiguration() {
		GenericXmlApplicationContext context = new GenericXmlApplicationContext();
		context.load("classpath:crafter/studio/security/public-url-matcher-test-context.xml");
		context.refresh();
		return context;
	}

	private static boolean isRequestDenied(Throwable ex) {
		Throwable cursor = ex;
		while (cursor != null) {
			String name = cursor.getClass().getName();
			if (name.endsWith("AuthorizationDeniedException")
				|| name.endsWith("AccessDeniedException")
				|| name.endsWith("AuthenticationCredentialsNotFoundException")
				|| name.endsWith("InvalidManagementTokenException")) {
				return true;
			}
			cursor = cursor.getCause();
		}
		return false;
	}

	private static String chain(Throwable ex) {
		StringBuilder builder = new StringBuilder();
		Throwable cursor = ex;
		while (cursor != null) {
			if (!builder.isEmpty()) {
				builder.append(" <- ");
			}
			builder.append(cursor.getClass().getName());
			cursor = cursor.getCause();
		}
		return builder.toString();
	}

}
