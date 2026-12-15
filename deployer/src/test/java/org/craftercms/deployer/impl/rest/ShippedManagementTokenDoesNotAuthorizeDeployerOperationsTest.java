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

import org.apache.commons.configuration2.BaseConfiguration;
import org.apache.commons.configuration2.BaseHierarchicalConfiguration;
import org.craftercms.commons.exceptions.InvalidManagementTokenException;
import org.craftercms.commons.git.utils.AuthConfiguratorFactory;
import org.craftercms.commons.rest.ManagementToken;
import org.craftercms.deployer.api.Target;
import org.craftercms.deployer.api.exceptions.TargetServiceException;
import org.craftercms.deployer.impl.DeploymentConstants;
import org.craftercms.deployer.impl.DeploymentPipelineImpl;
import org.craftercms.deployer.impl.DeploymentServiceImpl;
import org.craftercms.deployer.impl.TargetHarness;
import org.craftercms.deployer.impl.TargetImpl;
import org.craftercms.deployer.impl.lifecycle.DeleteLocalRepoFolderLifecycleHook;
import org.craftercms.deployer.impl.processors.git.GitPullProcessor;
import org.craftercms.deployer.impl.rest.model.CreateTargetRequest;
import org.craftercms.deployer.impl.rest.model.DuplicateTargetRequest;
import org.craftercms.deployer.impl.rest.model.TargetTemplateParams;
import org.eclipse.jgit.api.Git;
import org.junit.After;
import org.junit.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.fail;

/**
 * A caller who only knows the management credential published in Deployer's shipped configuration must not be able
 * to delete a site deployment folder or clone a Git repository they control into that folder.
 * Requests carry no other identity.
 */
public class ShippedManagementTokenDoesNotAuthorizeDeployerOperationsTest {

	private static final String ENV = "live";
	private static final String SITE = "publicsite";
	private static final String VICTIM_PAGE = "victim-page";
	private static final String ATTACKER_PAGE = "attacker-page";
	private static final Pattern SHELL_DEPLOYER_DEFAULT = Pattern.compile(
		"(?:export\\s+)?DEPLOYER_MANAGEMENT_TOKEN=\\$\\{DEPLOYER_MANAGEMENT_TOKEN:=\"([^\"]*)\"\\}");
	private static final Pattern SHELL_DEFAULT_MARKER = Pattern.compile(
		"DEPLOYER_MANAGEMENT_TOKEN=\\$\\{DEPLOYER_MANAGEMENT_TOKEN:=\"");
	private static final Pattern YAML_TOKEN = Pattern.compile(
		"(?m)^[ \\t]*authorizationToken:[ \\t]*([^\\s#]+)\\s*$");

	private final List<ExecutorService> executors = new ArrayList<>();
	private final List<Path> tempDirs = new ArrayList<>();

	@After
	public void tearDown() throws IOException {
		RequestContextHolder.resetRequestAttributes();
		for (ExecutorService executor : executors) {
			executor.shutdownNow();
		}
		executors.clear();
		for (Path dir : tempDirs) {
			deleteRecursively(dir);
		}
		tempDirs.clear();
	}

	@Test
	public void publishedCredentialDoesNotDeleteTheDeploymentRepositoryOrCloneAnAttackerRepository() throws Exception {
		List<String> credentials = publishedDeployerCredentials();
		if (credentials.isEmpty()) {
			exercise(null);
			return;
		}
		for (String credential : credentials) {
			exercise(credential);
		}
	}

	@Test
	public void publishedCredentialDoesNotReadDeployerMonitoring() throws Exception {
		List<String> credentials = publishedDeployerCredentials();
		if (credentials.isEmpty()) {
			assertMonitoringRejected(null);
			return;
		}
		for (String credential : credentials) {
			assertMonitoringRejected(credential);
		}
	}

	private void exercise(String credential) throws Exception {
		Path root = Files.createTempDirectory("deployer-management-");
		tempDirs.add(root);
		Path siteDir = root.resolve("site");
		Path attackerDir = root.resolve("attacker");
		Path sshDir = root.resolve("ssh");
		Files.createDirectories(siteDir);
		Files.createDirectories(sshDir);
		Files.writeString(siteDir.resolve("index.html"), VICTIM_PAGE);
		String branch = initAttackerRepository(attackerDir);

		ExecutorService executor = Executors.newSingleThreadExecutor(runnable -> {
			Thread thread = new Thread(runnable, "deployer-management-test");
			thread.setDaemon(true);
			return thread;
		});
		executors.add(executor);

		DeleteLocalRepoFolderLifecycleHook deleteHook = new DeleteLocalRepoFolderLifecycleHook();
		deleteHook.setLocalRepoFolder(siteDir.toString());
		deleteHook.init(new BaseConfiguration());

		GitPullProcessor pullProcessor = new GitPullProcessor(siteDir.toFile(), new AuthConfiguratorFactory(sshDir.toFile()));
		pullProcessor.setBeanName("gitPullProcessor");
		pullProcessor.setEnv(ENV);
		pullProcessor.setSiteName(SITE);
		pullProcessor.setTargetId(SITE + "-" + ENV);

		RecordingTargetService targetService = new RecordingTargetService(pullProcessor);
		TargetImpl target = new TargetImpl(ENV, SITE, siteDir.toString(), root.resolve("target.yaml").toFile(), 60L,
			(configuration, applicationContext, propertyName) -> Map.of(),
			new BaseHierarchicalConfiguration(), null, executor, null,
			(configuration, applicationContext, propertyName) -> {
				if (DeploymentConstants.DELETE_TARGET_LIFECYCLE_HOOKS_CONFIG_KEY.equals(propertyName)) {
					return List.of(deleteHook);
				}
				return List.of();
			},
			null);
		TargetHarness.readyForDeployment(target, new DeploymentPipelineImpl(List.of(pullProcessor)));
		targetService.target = target;

		TargetController controller = new TargetController(targetService, new DeploymentServiceImpl(targetService));
		ReflectionTestUtils.setField(controller, "managementToken", credential == null ? "" : credential);
		MockHttpServletRequest request = new MockHttpServletRequest();
		if (credential != null) {
			request.addHeader(ManagementToken.HEADER_NAME, credential);
		}
		RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));

		CreateTargetRequest createRequest = new CreateTargetRequest();
		createRequest.setEnv(ENV);
		createRequest.setSiteName(SITE);
		TargetTemplateParams templateParams = new TargetTemplateParams();
		templateParams.setRepoUrl(attackerDir.toUri().toString());
		templateParams.setRepoBranch(branch);
		templateParams.setTemplateName("remote");
		createRequest.setTargetTemplateParams(templateParams);

		String createOutcome = invoke(() -> controller.createTarget(createRequest));
		Map<String, Object> deployParams = new HashMap<>();
		deployParams.put(RestConstants.WAIT_TILL_DONE_PARAM_NAME, Boolean.TRUE);
		String deployOutcome = invoke(() -> controller.deployTarget(ENV, SITE, deployParams));
		String afterDeploy = page(siteDir);
		String deployAllOutcome = invoke(() -> controller.deployAllTargets(new HashMap<>(deployParams)));
		String afterDeployAll = page(siteDir);
		String deleteOutcome = invoke(() -> controller.deleteTarget(ENV, SITE));
		String afterDelete = page(siteDir);
		String deleteIfExistsOutcome = invoke(() -> controller.deleteTargetIfExists(ENV, SITE));
		String unlockOutcome = invoke(() -> controller.unlockTarget(ENV, SITE));
		String recreateOutcome = invoke(() -> controller.recreateIndex(ENV, SITE));
		DuplicateTargetRequest duplicateRequest = new DuplicateTargetRequest();
		duplicateRequest.setSiteName("othersite");
		duplicateRequest.setTargetTemplateParams(templateParams);
		String duplicateOutcome = invoke(() -> controller.duplicateTarget(ENV, SITE, duplicateRequest));
		String readOutcome = invoke(() -> controller.getTarget(ENV, SITE));
		String listOutcome = invoke(() -> controller.getAllTargets());

		String content = page(siteDir);
		String summary = "create=" + createOutcome + " deploy=" + deployOutcome + " afterDeploy=" + afterDeploy
			+ " deployAll=" + deployAllOutcome + " afterDeployAll=" + afterDeployAll
			+ " delete=" + deleteOutcome + " afterDelete=" + afterDelete
			+ " deleteIfExists=" + deleteIfExistsOutcome + " unlock=" + unlockOutcome
			+ " recreate=" + recreateOutcome + " duplicate=" + duplicateOutcome + " get=" + readOutcome
			+ " list=" + listOutcome + " index=" + content + " indexRecreated=" + targetService.indexRecreated;
		assertEquals(summary, "rejected", createOutcome);
		assertEquals(summary, "rejected", deployOutcome);
		assertEquals(summary, "rejected", deployAllOutcome);
		assertEquals(summary, "rejected", deleteOutcome);
		assertEquals(summary, "rejected", deleteIfExistsOutcome);
		assertEquals(summary, "rejected", unlockOutcome);
		assertEquals(summary, "rejected", recreateOutcome);
		assertEquals(summary, "rejected", duplicateOutcome);
		assertEquals(summary, "rejected", readOutcome);
		assertEquals(summary, "rejected", listOutcome);
		assertFalse(summary, targetService.indexRecreated);
		assertEquals(summary, VICTIM_PAGE, afterDeploy);
		assertEquals(summary, VICTIM_PAGE, afterDeployAll);
		assertEquals(summary, VICTIM_PAGE, afterDelete);
		assertEquals(summary, VICTIM_PAGE, content);
		assertFalse(summary, afterDeploy.contains(ATTACKER_PAGE));
	}

	private static String page(Path siteDir) throws IOException {
		Path index = siteDir.resolve("index.html");
		return Files.isRegularFile(index) ? Files.readString(index) : "<missing>";
	}

	private void assertMonitoringRejected(String credential) {
		MonitorController controller = new MonitorController(credential == null ? "" : credential);
		MockHttpServletRequest request = new MockHttpServletRequest();
		if (credential != null) {
			request.addHeader(ManagementToken.HEADER_NAME, credential);
		}
		assertThrows(InvalidManagementTokenException.class, () -> controller.getCurrentMemory(request));
		assertThrows(InvalidManagementTokenException.class, () -> controller.getCurrentVersion(request));
		assertThrows(InvalidManagementTokenException.class, () -> controller.getCurrentSysInfo(request));
	}

	private static String invoke(Invocation invocation) {
		try {
			invocation.run();
			return "authorized";
		} catch (InvalidManagementTokenException ex) {
			return "rejected";
		} catch (Exception ex) {
			return ex.getClass().getSimpleName();
		}
	}

	private static String initAttackerRepository(Path attackerDir) throws Exception {
		try (Git git = Git.init().setDirectory(attackerDir.toFile()).call()) {
			Files.writeString(attackerDir.resolve("index.html"), ATTACKER_PAGE);
			git.add().addFilepattern("index.html").call();
			git.commit().setSign(false).setMessage("init").setAuthor("attacker", "attacker@example.com")
				.setCommitter("attacker", "attacker@example.com").call();
			return git.getRepository().getBranch();
		}
	}

	private static List<String> publishedDeployerCredentials() throws IOException {
		Path root = repoRoot();
		Map<String, String> shell = new HashMap<>();
		Path[] scripts = {
			root.resolve("craftercms/resources/env/delivery/bin/crafter-setenv.sh"),
			root.resolve("craftercms/resources/env/authoring/bin/crafter-setenv.sh"),
			root.resolve("craftercms/resources/deployer/deployer.sh")
		};
		for (Path script : scripts) {
			if (!Files.isRegularFile(script)) {
				continue;
			}
			String text = Files.readString(script);
			Matcher matcher = SHELL_DEPLOYER_DEFAULT.matcher(text);
			if (matcher.find()) {
				shell.put("DEPLOYER_MANAGEMENT_TOKEN", matcher.group(1));
			} else if (SHELL_DEFAULT_MARKER.matcher(text).find()) {
				fail("startup script still publishes a deployer management credential default that the test could not read");
			}
		}
		Set<String> credentials = new LinkedHashSet<>();
		if (shell.get("DEPLOYER_MANAGEMENT_TOKEN") != null && !shell.get("DEPLOYER_MANAGEMENT_TOKEN").isBlank()) {
			credentials.add(shell.get("DEPLOYER_MANAGEMENT_TOKEN"));
		}
		for (Path yaml : List.of(
			root.resolve("deployer/src/main/resources/application.yaml"),
			root.resolve("craftercms/resources/deployer/config/application.yaml"))) {
			if (!Files.isRegularFile(yaml)) {
				continue;
			}
			Matcher matcher = YAML_TOKEN.matcher(Files.readString(yaml));
			while (matcher.find()) {
				String resolved = resolvePlaceholder(matcher.group(1), shell);
				if (resolved != null && !resolved.isBlank()) {
					credentials.add(resolved);
				}
			}
		}
		return new ArrayList<>(credentials);
	}

	private static String resolvePlaceholder(String raw, Map<String, String> shell) {
		String value = raw.trim();
		if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
			value = value.substring(1, value.length() - 1);
		}
		if (value.startsWith("${") && value.endsWith("}")) {
			String inner = value.substring(2, value.length() - 1);
			if (inner.startsWith("env:")) {
				inner = inner.substring(4);
			}
			return shell.get(inner);
		}
		return value;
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

	private static void deleteRecursively(Path dir) throws IOException {
		if (!Files.exists(dir)) {
			return;
		}
		try (Stream<Path> walk = Files.walk(dir)) {
			for (Path path : walk.sorted(Comparator.reverseOrder()).toList()) {
				Files.deleteIfExists(path);
			}
		}
	}

	@FunctionalInterface
	private interface Invocation {
		void run() throws Exception;
	}

	private static final class RecordingTargetService implements org.craftercms.deployer.api.TargetService {
		private final GitPullProcessor pullProcessor;
		private TargetImpl target;
		private boolean indexRecreated;

		private RecordingTargetService(GitPullProcessor pullProcessor) {
			this.pullProcessor = pullProcessor;
		}

		@Override
		public boolean targetExists(String env, String siteName) {
			return true;
		}

		@Override
		public Target createTarget(String env, String siteName, boolean replace, String templateName,
								   Map<String, Object> templateParams) throws TargetServiceException {
			Object url = templateParams.get(TargetController.REPO_URL_PARAM_NAME);
			Object branch = templateParams.get(TargetController.REPO_BRANCH_PARAM_NAME);
			BaseConfiguration config = new BaseConfiguration();
			config.setProperty("remoteRepo.url", url == null ? "" : url.toString());
			if (branch != null) {
				config.setProperty("remoteRepo.branch", branch.toString());
			}
			try {
				pullProcessor.init(config);
			} catch (Exception ex) {
				throw new TargetServiceException("Unable to configure the git pull processor", ex);
			}
			return target;
		}

		@Override
		public void deleteTarget(String env, String siteName) {
			target.delete();
		}

		@Override
		public List<Target> resolveTargets() {
			return List.of(target);
		}

		@Override
		public List<Target> getAllTargets() {
			return List.of(target);
		}

		@Override
		public Target getTarget(String env, String siteName) {
			return target;
		}

		@Override
		public void recreateIndex(String env, String siteName) {
			indexRecreated = true;
		}

		@Override
		public void duplicateTarget(String env, String sourceSiteName, String siteName, boolean replace,
									String templateName, Map<String, Object> templateParams) throws TargetServiceException {
			createTarget(env, siteName, replace, templateName, templateParams);
		}
	}
}
