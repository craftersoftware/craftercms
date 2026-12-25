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
package org.craftercms.commons.crypto.impl;

import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.craftercms.commons.config.ConfigurationException;
import org.craftercms.commons.config.EncryptionAwareConfigurationReader;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.fail;

/**
 * Configuration secrets encrypted with a key and salt that ship in this repository must not be recoverable.
 * Studio, Engine, and Deployer all build {@link PbkAesTextEncryptor} from these settings and
 * {@link EncryptionAwareConfigurationReader} decrypts {@code enc} values in site configuration.
 */
public class ShippedConfigurationEncryptionDefaultsTest {

	private static final String PLACEHOLDER_SECRET = "placeholder-configuration-secret";

	private static final Pattern PROPERTY_LINE = Pattern.compile(
		"^(studio\\.security\\.encryption\\.(?:key|salt)|crafter\\.security\\.encryption\\.(?:key|salt))\\s*[=:]\\s*(.*)$");
	private static final Pattern NESTED_ENCRYPTION_LINE = Pattern.compile("^\\s+(key|salt)\\s*:\\s*(.*)$");
	private static final Pattern SHELL_DEFAULT = Pattern.compile(
		"^export\\s+(CRAFTER_ENCRYPTION_KEY|CRAFTER_ENCRYPTION_SALT)=\\$\\{\\1:=(?:\"([^\"]*)\"|'([^']*)'|([^}\\s]+))\\}\\s*$");
	private static final Pattern PLACEHOLDER = Pattern.compile("^\\$\\{(?:env:)?([A-Za-z0-9_]+)(?::([^}]*))?\\}$");

	@Test
	public void shippedDefaultsDoNotRecoverConfigurationSecrets() throws Exception {
		List<String> recoveredFrom = new ArrayList<>();
		for (KeyMaterial material : shippedMaterials()) {
			if (recoversSecret(material)) {
				recoveredFrom.add(material.source);
			}
		}
		if (!recoveredFrom.isEmpty()) {
			fail("A configuration secret encrypted with shipped default key material was recovered from: "
				+ recoveredFrom);
		}
	}

	private static boolean recoversSecret(KeyMaterial material) throws ConfigurationException {
		TextEncryptor writer;
		try {
			writer = new PbkAesTextEncryptor(material.key, material.salt);
		} catch (CryptoException | RuntimeException ex) {
			return false;
		}
		final String ciphertext;
		try {
			ciphertext = writer.encrypt(PLACEHOLDER_SECRET);
		} catch (CryptoException | RuntimeException ex) {
			return false;
		}

		boolean recovered = false;
		try {
			TextEncryptor attacker = new PbkAesTextEncryptor(material.key, material.salt);
			recovered = PLACEHOLDER_SECRET.equals(attacker.decrypt(ciphertext));
		} catch (CryptoException | RuntimeException ex) {
			recovered = false;
		}

		EncryptionAwareConfigurationReader reader = new EncryptionAwareConfigurationReader(writer);
		String xml = "<configuration><credential>${enc:" + ciphertext + "}</credential></configuration>";
		try {
			HierarchicalConfiguration<?> xmlConfig = reader.readXmlConfiguration(
				new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)), Map.of());
			recovered = recovered || PLACEHOLDER_SECRET.equals(xmlConfig.getString("credential"));
		} catch (ConfigurationException | RuntimeException ex) {
			// Refusing to read the value keeps the secret unavailable.
		}

		String yaml = "credential: \"${enc:" + ciphertext + "}\"\n";
		try {
			HierarchicalConfiguration<?> yamlConfig = reader.readYamlConfiguration(new StringReader(yaml));
			recovered = recovered || PLACEHOLDER_SECRET.equals(yamlConfig.getString("credential"));
		} catch (ConfigurationException | RuntimeException ex) {
			// Refusing to read the value keeps the secret unavailable.
		}
		return recovered;
	}

	private static List<KeyMaterial> shippedMaterials() throws IOException {
		Path root = repositoryRoot();
		List<KeyMaterial> materials = new ArrayList<>();

		Map<String, String> authoringEnv = shellDefaults(root.resolve(
			"craftercms/resources/env/authoring/bin/crafter-setenv.sh"));
		Map<String, String> deliveryEnv = shellDefaults(root.resolve(
			"craftercms/resources/env/delivery/bin/crafter-setenv.sh"));

		addShellMaterial(materials, "craftercms/resources/env/authoring/bin/crafter-setenv.sh", authoringEnv);
		addShellMaterial(materials, "craftercms/resources/env/delivery/bin/crafter-setenv.sh", deliveryEnv);

		addPropertyMaterial(materials, root, "studio/src/main/resources/crafter/studio/studio-config.yaml", Map.of());
		addPropertyMaterial(materials, root, "engine/src/main/resources/crafter/engine/server-config.properties", Map.of());
		addPropertyMaterial(materials, root,
			"craftercms/resources/env/authoring/tomcat-config/crafter/studio/extension/studio-config-override.yaml",
			authoringEnv);
		addPropertyMaterial(materials, root,
			"craftercms/resources/env/authoring/tomcat-config/crafter/engine/extension/server-config.properties",
			authoringEnv);
		addPropertyMaterial(materials, root,
			"craftercms/resources/env/delivery/tomcat-config/crafter/engine/extension/server-config.properties",
			deliveryEnv);
		addPropertyMaterial(materials, root, "craftercms/resources/deployer/config/application.yaml", authoringEnv);
		addPropertyMaterial(materials, root, "craftercms/resources/deployer/config/application.yaml", deliveryEnv);
		addPropertyMaterial(materials, root,
			"kubernetes-deployments/authoring/cluster/resources/config/studio/studio-config-override.yaml", Map.of());
		return materials;
	}

	private static void addShellMaterial(List<KeyMaterial> materials, String source, Map<String, String> defaults) {
		String key = defaults.get("CRAFTER_ENCRYPTION_KEY");
		String salt = defaults.get("CRAFTER_ENCRYPTION_SALT");
		if (isConcrete(key) && isConcrete(salt)) {
			materials.add(new KeyMaterial(source, key, salt));
		}
	}

	private static void addPropertyMaterial(List<KeyMaterial> materials, Path root, String relativePath,
						Map<String, String> envDefaults) throws IOException {
		Path file = root.resolve(relativePath);
		String key = null;
		String salt = null;
		boolean nested = relativePath.endsWith("deployer/config/application.yaml");
		for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
			String trimmed = line.trim();
			if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith("!")) {
				continue;
			}
			Matcher properties = PROPERTY_LINE.matcher(trimmed);
			if (properties.matches()) {
				String name = properties.group(1);
				String value = resolve(properties.group(2), envDefaults);
				if (name.endsWith(".key")) {
					key = value;
				} else {
					salt = value;
				}
				continue;
			}
			if (nested) {
				Matcher encryption = NESTED_ENCRYPTION_LINE.matcher(line);
				if (encryption.matches()) {
					String value = resolve(encryption.group(2), envDefaults);
					if ("key".equals(encryption.group(1))) {
						key = value;
					} else {
						salt = value;
					}
				}
			}
		}
		if (isConcrete(key) && isConcrete(salt)) {
			materials.add(new KeyMaterial(relativePath, key, salt));
		}
	}

	private static Map<String, String> shellDefaults(Path script) throws IOException {
		Map<String, String> defaults = new LinkedHashMap<>();
		for (String line : Files.readAllLines(script, StandardCharsets.UTF_8)) {
			Matcher matcher = SHELL_DEFAULT.matcher(line.trim());
			if (!matcher.matches()) {
				continue;
			}
			String value = firstNonNull(matcher.group(2), matcher.group(3), matcher.group(4));
			if (isConcrete(value)) {
				defaults.put(matcher.group(1), value);
			}
		}
		return defaults;
	}

	private static String resolve(String raw, Map<String, String> envDefaults) {
		String value = stripQuotes(raw.trim());
		Matcher placeholder = PLACEHOLDER.matcher(value);
		if (!placeholder.matches()) {
			return value.contains("${") ? null : value;
		}
		String fromEnv = envDefaults.get(placeholder.group(1));
		if (isConcrete(fromEnv)) {
			return fromEnv;
		}
		String inlineDefault = placeholder.group(2);
		if (inlineDefault != null) {
			String resolved = stripQuotes(inlineDefault.trim());
			return isConcrete(resolved) ? resolved : null;
		}
		return null;
	}

	private static String stripQuotes(String value) {
		if (value.length() >= 2) {
			char first = value.charAt(0);
			char last = value.charAt(value.length() - 1);
			if ((first == '"' && last == '"') || (first == '\'' && last == '\'')) {
				return value.substring(1, value.length() - 1);
			}
		}
		return value;
	}

	private static boolean isConcrete(String value) {
		return value != null && !value.isBlank();
	}

	private static String firstNonNull(String... values) {
		for (String value : values) {
			if (value != null) {
				return value;
			}
		}
		return null;
	}

	private static Path repositoryRoot() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null && !Files.exists(dir.resolve("settings.gradle"))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("Could not locate the repository root");
		}
		return dir;
	}

	private static final class KeyMaterial {
		private final String source;
		private final String key;
		private final String salt;

		private KeyMaterial(String source, String key, String salt) {
			this.source = source;
			this.key = key;
			this.salt = salt;
		}
	}
}
