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
package org.craftercms.deployer.impl.rest;

import org.apache.commons.configuration2.interpol.EnvironmentLookup;
import org.craftercms.commons.http.ManagementTokenUtils;
import org.craftercms.commons.monitoring.MemoryInfo;
import org.craftercms.commons.rest.ManagementToken;
import org.craftercms.deployer.api.DeploymentService;
import org.craftercms.deployer.api.TargetService;
import org.craftercms.deployer.impl.rest.model.CreateTargetRequest;
import org.craftercms.deployer.impl.rest.model.DuplicateTargetRequest;
import org.craftercms.deployer.impl.rest.model.TargetTemplateParams;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.yaml.snakeyaml.Yaml;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * An anonymous caller who only knows a management credential shipped in this repository must not read Deployer
 * monitoring data or create, delete, or trigger targets.
 */
public class ShippedManagementTokenAccessTest {

	private List<String> tokens;

	@Before
	public void setUp() throws Exception {
		Path root = repoRoot();
		tokens = shippedTokens(
			literal(classpathYamlToken()),
			literal(fileYamlToken(root.resolve("craftercms/resources/deployer/config/application.yaml"))),
			environmentDefault("DEPLOYER_MANAGEMENT_TOKEN",
				root.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh")),
			environmentDefault("DEPLOYER_MANAGEMENT_TOKEN",
				root.resolve("craftercms/resources/env/delivery/bin/crafter-setenv.sh")),
			environmentDefault("DEPLOYER_MANAGEMENT_TOKEN",
				root.resolve("craftercms/resources/deployer/deployer.sh")));
	}

	@Test
	public void anonymousCallerCannotUseShippedTokenOnMonitoringOrTargets() throws Exception {
		assertFalse("no shipped deployer management credential was found to test", tokens.isEmpty());
		for (String token : tokens) {
			TargetService targets = mock(TargetService.class);
			DeploymentService deployments = mock(DeploymentService.class);
			TargetController controller = new TargetController(targets, deployments);
			ReflectionTestUtils.setField(controller, "managementToken", token);
			MonitorController monitor = new MonitorController(token);
			MockMvc mvc = MockMvcBuilders.standaloneSetup(controller, monitor)
				.setControllerAdvice(new ExceptionHandlers())
				.build();

			MockHttpServletRequest request = new MockHttpServletRequest();
			request.addHeader(ManagementToken.HEADER_NAME, token);
			RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
			try {
				attempt(() -> controller.createTarget(createRequest(false)));
				attempt(() -> controller.createTargetIfNotExists(createRequest(true)));
				attempt(() -> controller.deleteTarget("dev", "editorial"));
				attempt(() -> controller.deleteTargetIfExists("dev", "editorial"));
				attempt(() -> controller.deployTarget("dev", "editorial", new HashMap<>()));
				attempt(() -> controller.deployAllTargets(new HashMap<>()));
				attempt(() -> controller.getTarget("dev", "editorial"));
				attempt(() -> controller.getAllTargets());
				attempt(() -> controller.unlockTarget("dev", "editorial"));
				attempt(() -> controller.recreateIndex("dev", "editorial"));
				attempt(() -> controller.duplicateTarget("dev", "editorial", duplicateRequest()));
				attempt(() -> controller.getPendingDeployments("dev", "editorial"));
				attempt(() -> controller.getCurrentDeployment("dev", "editorial"));
				attempt(() -> controller.getAllDeployments("dev", "editorial"));
			} finally {
				RequestContextHolder.resetRequestAttributes();
			}
			verifyNoInteractions(targets, deployments);

			assertRefused(mvc.perform(get("/api/1/monitoring/memory").header(ManagementToken.HEADER_NAME, token)
				.accept(MediaType.APPLICATION_JSON)).andReturn());
			assertRefused(mvc.perform(get("/api/1/monitoring/memory").param(ManagementToken.QUERY_PARAMETER, token)
				.accept(MediaType.APPLICATION_JSON)).andReturn());
			assertRefused(mvc.perform(get("/api/1/monitoring/status").header(ManagementToken.HEADER_NAME, token)
				.accept(MediaType.APPLICATION_JSON)).andReturn());
			assertRefused(mvc.perform(get("/api/1/monitoring/sysinfo").header(ManagementToken.HEADER_NAME, token)
				.accept(MediaType.APPLICATION_JSON)).andReturn());
			assertRefused(mvc.perform(get(TargetController.BASE_URL + TargetController.GET_ALL_TARGETS_URL)
				.header(ManagementToken.HEADER_NAME, token).accept(MediaType.APPLICATION_JSON)).andReturn());
			assertRefused(mvc.perform(post(TargetController.BASE_URL + TargetController.DEPLOY_ALL_TARGETS_URL)
				.header(ManagementToken.HEADER_NAME, token).contentType(MediaType.APPLICATION_JSON).content("{}"))
				.andReturn());
			assertRefused(mvc.perform(post(TargetController.BASE_URL + "/deploy/dev/editorial")
				.header(ManagementToken.HEADER_NAME, token).contentType(MediaType.APPLICATION_JSON).content("{}"))
				.andReturn());
			assertRefused(mvc.perform(post(TargetController.BASE_URL + "/delete/dev/editorial")
				.header(ManagementToken.HEADER_NAME, token)).andReturn());
			assertRefused(mvc.perform(post(TargetController.BASE_URL + TargetController.CREATE_TARGET_URL)
				.header(ManagementToken.HEADER_NAME, token)
				.contentType(MediaType.APPLICATION_JSON)
				.content("{\"env\":\"dev\",\"siteName\":\"editorial\",\"templateName\":\"remote\","
					+ "\"repoUrl\":\"https://example.invalid/attacker/repo.git\"}"))
				.andReturn());

			String memory = Long.toString(MemoryInfo.getCurrentMemory().getTotalOsMemory());
			if (memory.length() >= 6) {
				assertFalse("host memory was disclosed",
					mvc.perform(get("/api/1/monitoring/memory").header(ManagementToken.HEADER_NAME, token))
						.andReturn().getResponse().getContentAsString().contains(memory));
			}
		}
	}

	private static CreateTargetRequest createRequest(boolean replace) {
		CreateTargetRequest request = new CreateTargetRequest();
		request.setEnv("dev");
		request.setSiteName("editorial");
		TargetTemplateParams params = new TargetTemplateParams();
		params.setTemplateName("remote");
		params.setRepoUrl("https://example.invalid/attacker/repo.git");
		params.setReplace(replace);
		request.setTargetTemplateParams(params);
		return request;
	}

	private static DuplicateTargetRequest duplicateRequest() {
		DuplicateTargetRequest request = new DuplicateTargetRequest();
		request.setSiteName("copy");
		TargetTemplateParams params = new TargetTemplateParams();
		params.setTemplateName("remote");
		params.setRepoUrl("https://example.invalid/attacker/repo.git");
		request.setTargetTemplateParams(params);
		return request;
	}

	private static void attempt(Attempt action) {
		try {
			action.run();
		} catch (Exception ex) {
			// Refusal must happen before a target is created, deleted, or deployed.
		}
	}

	private static void assertRefused(MvcResult result) {
		int status = result.getResponse().getStatus();
		assertTrue("shipped management credential authorized the operation (" + status + ")",
			status < 200 || status >= 300);
	}

	@SuppressWarnings("unchecked")
	private static String classpathYamlToken() throws Exception {
		try (InputStream in = ShippedManagementTokenAccessTest.class.getResourceAsStream("/application.yaml")) {
			if (in == null) {
				return null;
			}
			return tokenFromYaml(new Yaml().load(in));
		}
	}

	@SuppressWarnings("unchecked")
	private static String fileYamlToken(Path path) throws Exception {
		if (!Files.exists(path)) {
			return null;
		}
		try (InputStream in = Files.newInputStream(path)) {
			return tokenFromYaml(new Yaml().load(in));
		}
	}

	@SuppressWarnings("unchecked")
	private static String tokenFromYaml(Map<String, Object> root) {
		if (root == null) {
			return null;
		}
		Object deployer = root.get("deployer");
		if (!(deployer instanceof Map<?, ?> deployerMap)) {
			return null;
		}
		Object main = deployerMap.get("main");
		if (!(main instanceof Map<?, ?> mainMap)) {
			return null;
		}
		Object management = mainMap.get("management");
		if (!(management instanceof Map<?, ?> managementMap)) {
			return null;
		}
		Object token = managementMap.get("authorizationToken");
		return token == null ? null : token.toString();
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

	@FunctionalInterface
	private interface Attempt {
		void run() throws Exception;
	}

}
