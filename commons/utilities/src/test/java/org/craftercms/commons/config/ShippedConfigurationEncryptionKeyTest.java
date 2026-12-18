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
package org.craftercms.commons.config;

import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.atomic.AtomicReference;

import org.apache.commons.configuration2.CombinedConfiguration;
import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.configuration2.tree.DefaultExpressionEngine;
import org.apache.commons.configuration2.tree.DefaultExpressionEngineSymbols;
import org.apache.commons.configuration2.tree.ExpressionEngine;
import org.apache.commons.configuration2.tree.OverrideCombiner;
import org.apache.commons.lang3.StringUtils;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;
import org.junit.Test;
import org.springframework.beans.factory.config.YamlPropertiesFactoryBean;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.context.support.PropertySourcesPlaceholderConfigurer;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.FileSystemResource;

import static org.junit.Assert.fail;

/**
 * A person who only has the files this product ships, plus a site repository, must not be able to
 * recover configuration values that were encrypted for that installation.
 */
public class ShippedConfigurationEncryptionKeyTest {

	private static final String PLACEHOLDER = "configuration-secret-placeholder";
	private static final String KEY_VARIABLE = "CRAFTER_ENCRYPTION_KEY";
	private static final String SALT_VARIABLE = "CRAFTER_ENCRYPTION_SALT";
	private static final int RECOVERABLE = 2;
	private static final Object ENV_LOCK = new Object();

	/**
	 * Child process entry. The parent supplies the encryption environment that a default startup would export.
	 * Exit 0 when that material cannot recover a configuration secret, or 2 when it can.
	 */
	public static void main(String[] args) {
		if (args.length < 2 || !"probe".equals(args[0])) {
			System.err.println("probe arguments were not provided");
			System.exit(1);
		}
		try {
			String kind = args[1];
			Material effective = switch (kind) {
				case "studio" -> new ShippedConfigurationEncryptionKeyTest().resolveStudioMaterial(
						Path.of(args[2]), Path.of(args[3]));
				case "engine" -> new ShippedConfigurationEncryptionKeyTest().resolveEngineMaterial(
						Path.of(args[2]), Path.of(args[3]));
				case "deployer" -> new ShippedConfigurationEncryptionKeyTest().resolveDeployerMaterial(Path.of(args[2]));
				default -> throw new IllegalArgumentException("unknown installation");
			};
			ShippedConfigurationEncryptionKeyTest test = new ShippedConfigurationEncryptionKeyTest();
			if (effective == null || StringUtils.isBlank(effective.password) || StringUtils.isBlank(effective.salt)) {
				System.exit(0);
			}
			if (!test.shippedDistributionContains(effective.password) || !test.shippedDistributionContains(effective.salt)) {
				System.exit(0);
			}
			System.exit(test.recoversPlaceholder(effective) ? RECOVERABLE : 0);
		} catch (Throwable ex) {
			System.err.println(ex.getClass().getName());
			System.exit(1);
		}
	}

	@Test
	public void authoringStudioConfigurationSecretsAreNotRecoverableFromShippedMaterial() throws Exception {
		assertShippedMaterialDoesNotRecoverSecrets("authoring studio",
				repoPath("craftercms/resources/env/authoring/bin/crafter-setenv.sh"),
				"studio",
				repoPath("studio/src/main/resources/crafter/studio/studio-config.yaml").toString(),
				repoPath("craftercms/resources/env/authoring/tomcat-config/crafter/studio/extension/studio-config-override.yaml").toString());
	}

	@Test
	public void authoringEngineConfigurationSecretsAreNotRecoverableFromShippedMaterial() throws Exception {
		assertShippedMaterialDoesNotRecoverSecrets("authoring engine",
				repoPath("craftercms/resources/env/authoring/bin/crafter-setenv.sh"),
				"engine",
				repoPath("engine/src/main/resources/crafter/engine/server-config.properties").toString(),
				repoPath("craftercms/resources/env/authoring/tomcat-config/crafter/engine/extension/server-config.properties").toString());
	}

	@Test
	public void deliveryEngineConfigurationSecretsAreNotRecoverableFromShippedMaterial() throws Exception {
		assertShippedMaterialDoesNotRecoverSecrets("delivery engine",
				repoPath("craftercms/resources/env/delivery/bin/crafter-setenv.sh"),
				"engine",
				repoPath("engine/src/main/resources/crafter/engine/server-config.properties").toString(),
				repoPath("craftercms/resources/env/delivery/tomcat-config/crafter/engine/extension/server-config.properties").toString());
	}

	@Test
	public void deployerConfigurationSecretsAreNotRecoverableFromShippedMaterial() throws Exception {
		assertShippedMaterialDoesNotRecoverSecrets("deployer",
				repoPath("craftercms/resources/env/authoring/bin/crafter-setenv.sh"),
				"deployer",
				repoPath("craftercms/resources/deployer/config/application.yaml").toString());
	}

	private void assertShippedMaterialDoesNotRecoverSecrets(String installation, Path setenvScript,
															String probeKind, String... configPaths) throws Exception {
		synchronized (ENV_LOCK) {
			SourcedEnvironment sourced = sourceEncryptionEnvironment(setenvScript);
			if (!sourced.startedWithEncryptionMaterial()) {
				return;
			}
			int status = runProbe(sourced, probeKind, configPaths);
			if (status == 0) {
				return;
			}
			if (status == RECOVERABLE) {
				fail(installation + " configuration ciphertext is recoverable from material shipped with the product");
			}
			fail(installation + " configuration encryption probe failed with status " + status);
		}
	}

	/**
	 * Encrypts with the installation material the way the configuration encryptor does, then reads the ciphertext
	 * back through the configuration reader and through a second encryptor built the same way.
	 */
	private boolean recoversPlaceholder(Material material) throws IOException {
		final String token;
		try {
			token = new PbkAesTextEncryptor(material.password, material.salt).encrypt(PLACEHOLDER);
		} catch (CryptoException | IllegalArgumentException ex) {
			return false;
		}

		String direct = null;
		try {
			direct = new PbkAesTextEncryptor(material.password, material.salt).decrypt(token);
		} catch (CryptoException | IllegalArgumentException | IllegalStateException ex) {
			direct = null;
		}

		EncryptionAwareConfigurationReader reader;
		try {
			reader = new EncryptionAwareConfigurationReader(new PbkAesTextEncryptor(material.password, material.salt));
		} catch (CryptoException | IllegalArgumentException ex) {
			return PLACEHOLDER.equals(direct);
		}

		String xmlValue = null;
		String xml = "<configuration><secret>${enc:" + token + "}</secret></configuration>";
		try {
			HierarchicalConfiguration<?> xmlConfiguration = reader.readXmlConfiguration(
					new ByteArrayResource(xml.getBytes(StandardCharsets.UTF_8)).getInputStream(), Map.of());
			xmlValue = xmlConfiguration.getString("secret");
		} catch (ConfigurationException ex) {
			xmlValue = null;
		}

		String yamlValue = null;
		String yaml = "secret: \"${enc:" + token + "}\"\n";
		try {
			HierarchicalConfiguration<?> yamlConfiguration = reader.readYamlConfiguration(new StringReader(yaml));
			yamlValue = yamlConfiguration.getString("secret");
		} catch (ConfigurationException ex) {
			yamlValue = null;
		}

		return PLACEHOLDER.equals(direct) || PLACEHOLDER.equals(xmlValue) || PLACEHOLDER.equals(yamlValue);
	}

	private Material resolveStudioMaterial(Path baseYaml, Path overrideYaml)
			throws org.apache.commons.configuration2.ex.ConfigurationException, IOException {
		ExpressionEngine expressionEngine = studioExpressionEngine();
		YamlConfiguration baseConfig = readStudioYaml(baseYaml, expressionEngine);
		YamlConfiguration overrideConfig = readStudioYaml(overrideYaml, expressionEngine);
		if (overrideConfig.isEmpty()) {
			return materialFrom(baseConfig);
		}
		CombinedConfiguration combined = new CombinedConfiguration(new OverrideCombiner());
		combined.setExpressionEngine(expressionEngine);
		combined.addConfiguration(overrideConfig);
		combined.addConfiguration(baseConfig);
		return materialFrom(combined);
	}

	private Material resolveEngineMaterial(Path classpathProperties, Path extensionProperties) {
		String mergedKey = resolvePropertyFileValue(classpathProperties, extensionProperties,
				"crafter.security.encryption.key");
		String mergedSalt = resolvePropertyFileValue(classpathProperties, extensionProperties,
				"crafter.security.encryption.salt");
		return new Material(mergedKey, mergedSalt);
	}

	private Material resolveDeployerMaterial(Path applicationYaml) {
		YamlPropertiesFactoryBean yaml = new YamlPropertiesFactoryBean();
		yaml.setResources(new FileSystemResource(applicationYaml));
		Properties properties = yaml.getObject();
		if (properties == null) {
			return new Material(null, null);
		}
		DefaultListableBeanFactory factory = new DefaultListableBeanFactory();
		PropertySourcesPlaceholderConfigurer configurer = new PropertySourcesPlaceholderConfigurer();
		configurer.setEnvironment(new StandardEnvironment());
		configurer.setIgnoreUnresolvablePlaceholders(true);
		configurer.setProperties(properties);
		configurer.postProcessBeanFactory(factory);
		return new Material(
				factory.resolveEmbeddedValue("${deployer.main.security.encryption.key}"),
				factory.resolveEmbeddedValue("${deployer.main.security.encryption.salt}"));
	}

	private String resolvePropertyFileValue(Path classpathProperties, Path extensionProperties, String name) {
		DefaultListableBeanFactory factory = new DefaultListableBeanFactory();
		PropertySourcesPlaceholderConfigurer configurer = new PropertySourcesPlaceholderConfigurer();
		configurer.setEnvironment(new StandardEnvironment());
		configurer.setIgnoreUnresolvablePlaceholders(true);
		configurer.setLocations(
				new FileSystemResource(classpathProperties),
				new FileSystemResource(extensionProperties));
		configurer.postProcessBeanFactory(factory);
		String resolved = factory.resolveEmbeddedValue("${" + name + "}");
		return resolved;
	}

	private YamlConfiguration readStudioYaml(Path path, ExpressionEngine expressionEngine)
			throws IOException, org.apache.commons.configuration2.ex.ConfigurationException {
		YamlConfiguration configuration = new YamlConfiguration();
		configuration.setExpressionEngine(expressionEngine);
		try (var in = Files.newInputStream(path)) {
			configuration.read(in);
		}
		return configuration;
	}

	/**
	 * Same expression engine {@code StudioConfigurationImpl} installs so dotted keys stay intact.
	 */
	private ExpressionEngine studioExpressionEngine() {
		DefaultExpressionEngineSymbols symbols =
				new DefaultExpressionEngineSymbols.Builder(DefaultExpressionEngineSymbols.DEFAULT_SYMBOLS)
						.setPropertyDelimiter("/")
						.setEscapedDelimiter("\\/")
						.create();
		return new DefaultExpressionEngine(symbols);
	}

	private Material materialFrom(HierarchicalConfiguration<?> configuration) {
		return new Material(
				configuration.getString("studio.security.encryption.key"),
				configuration.getString("studio.security.encryption.salt"));
	}

	private SourcedEnvironment sourceEncryptionEnvironment(Path setenvScript) throws Exception {
		Path home = Files.createTempDirectory("crafter-encryption-material");
		String command = """
				unset %s %s
				export CRAFTER_HOME=%s
				export CRAFTER_BIN_DIR=%s
				source %s
				status=$?
				printf 'MATERIAL_START\\n'
				printf '%%s\\n' "$%s"
				printf '%%s\\n' "$%s"
				printf 'MATERIAL_END\\n'
				exit $status
				""".formatted(
				KEY_VARIABLE, SALT_VARIABLE,
				shellQuote(home.toString()),
				shellQuote(home.resolve("bin").toString()),
				shellQuote(setenvScript.toString()),
				KEY_VARIABLE, SALT_VARIABLE);
		Process process = new ProcessBuilder("bash", "-c", command)
				.redirectErrorStream(false)
				.start();
		String stdout = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
		String stderr = new String(process.getErrorStream().readAllBytes(), StandardCharsets.UTF_8);
		int exit = process.waitFor();
		String password = "";
		String salt = "";
		int start = stdout.indexOf("MATERIAL_START\n");
		int end = stdout.indexOf("\nMATERIAL_END");
		if (start >= 0 && end > start) {
			String body = stdout.substring(start + "MATERIAL_START\n".length(), end);
			int split = body.indexOf('\n');
			if (split >= 0) {
				password = body.substring(0, split);
				salt = body.substring(split + 1);
			}
		}
		boolean scriptDeclaresDefault = scriptDeclaresDefault(setenvScript);
		if (exit != 0 && StringUtils.isAllBlank(password, salt) && scriptDeclaresDefault) {
			throw new IllegalStateException("Could not evaluate the shipped encryption environment ("
					+ exit + "): " + stderr);
		}
		return new SourcedEnvironment(password, salt, exit == 0 || StringUtils.isNoneBlank(password, salt));
	}

	private boolean scriptDeclaresDefault(Path setenvScript) throws IOException {
		String text = Files.readString(setenvScript);
		return text.contains("${" + KEY_VARIABLE + ":=")
				|| text.contains("${" + KEY_VARIABLE + ":-")
				|| text.contains("${" + SALT_VARIABLE + ":=")
				|| text.contains("${" + SALT_VARIABLE + ":-");
	}

	private boolean shippedDistributionContains(String value) throws IOException {
		if (StringUtils.isBlank(value)) {
			return false;
		}
		List<Path> roots = List.of(
				repoPath("craftercms/resources"),
				repoPath("studio/src/main"),
				repoPath("engine/src/main"),
				repoPath("deployer/src/main"),
				repoPath("commons"));
		for (Path root : roots) {
			if (!Files.isDirectory(root)) {
				continue;
			}
			AtomicReference<Boolean> found = new AtomicReference<>(false);
			Files.walkFileTree(root, new SimpleFileVisitor<>() {
				@Override
				public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
					String name = dir.getFileName().toString();
					if ("test".equals(name) || "build".equals(name) || "node_modules".equals(name)) {
						return FileVisitResult.SKIP_SUBTREE;
					}
					return FileVisitResult.CONTINUE;
				}

				@Override
				public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
					if (found.get() || !attrs.isRegularFile() || attrs.size() > 2_000_000) {
						return FileVisitResult.CONTINUE;
					}
					String name = file.getFileName().toString();
					if (!(name.endsWith(".sh") || name.endsWith(".yaml") || name.endsWith(".yml")
							|| name.endsWith(".properties") || name.endsWith(".xml") || name.endsWith(".java")
							|| name.endsWith(".gradle"))) {
						return FileVisitResult.CONTINUE;
					}
					if (Files.readString(file).contains(value)) {
						found.set(true);
						return FileVisitResult.TERMINATE;
					}
					return FileVisitResult.CONTINUE;
				}
			});
			if (found.get()) {
				return true;
			}
		}
		return false;
	}

	private int runProbe(SourcedEnvironment sourced, String probeKind, String... configPaths) throws Exception {
		String javaHome = System.getProperty("java.home");
		List<String> command = new java.util.ArrayList<>();
		command.add(Path.of(javaHome, "bin", "java").toString());
		command.add("-cp");
		command.add(System.getProperty("java.class.path"));
		command.add(ShippedConfigurationEncryptionKeyTest.class.getName());
		command.add("probe");
		command.add(probeKind);
		command.addAll(List.of(configPaths));
		ProcessBuilder builder = new ProcessBuilder(command);
		builder.environment().put(KEY_VARIABLE, sourced.password);
		builder.environment().put(SALT_VARIABLE, sourced.salt);
		Process process = builder.start();
		process.getOutputStream().close();
		process.getErrorStream().readAllBytes();
		process.getInputStream().readAllBytes();
		return process.waitFor();
	}

	private static Path repoRoot() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null && !Files.exists(dir.resolve("settings.gradle"))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("Repository root was not found from the working directory");
		}
		return dir;
	}

	private static Path repoPath(String relative) {
		return repoRoot().resolve(relative);
	}

	private static String shellQuote(String value) {
		return "'" + value.replace("'", "'\\''") + "'";
	}

	private static final class SourcedEnvironment {
		private final String password;
		private final String salt;
		private final boolean evaluated;

		private SourcedEnvironment(String password, String salt, boolean evaluated) {
			this.password = password;
			this.salt = salt;
			this.evaluated = evaluated;
		}

		private boolean startedWithEncryptionMaterial() {
			return evaluated && StringUtils.isNoneBlank(password, salt);
		}
	}

	private static final class Material {
		private final String password;
		private final String salt;

		private Material(String password, String salt) {
			this.password = password;
			this.salt = salt;
		}
	}

}
