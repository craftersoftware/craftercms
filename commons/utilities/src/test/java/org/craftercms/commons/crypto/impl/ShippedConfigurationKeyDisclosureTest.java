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

import java.io.IOException;
import java.io.StringReader;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.craftercms.commons.config.EncryptionAwareConfigurationReader;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.junit.Test;

/**
 * Configuration secrets encrypted for storage in a site repository must not be recoverable from the
 * password and salt literals the product ships. Callers that are allowed to read configuration are
 * not granted the ability to decrypt those values.
 */
public class ShippedConfigurationKeyDisclosureTest {

	private static final String PLACEHOLDER_SECRET = "PLACEHOLDER_SITE_SECRET";

	private static final Pattern SHELL_DEFAULT = Pattern.compile(
		"^export\\s+(\\w+)=\\$\\{\\w+:={1,2}\"?(.*?)\"?\\}\\s*$");

	private static final Pattern PROPERTY_MATERIAL = Pattern.compile(
		"([\\w.-]*(?:encryption\\.key|encryption\\.salt|cipher\\.key|cipher\\.salt|token\\.key|token\\.salt))\\s*[:=]\\s*(\\S+)");

	private static final Pattern ENC_VALUE = Pattern.compile("\\$\\{enc:([^}]+)}");

	private static final List<String> SHIPPING_FILES = List.of(
		"craftercms/resources/env/authoring/bin/crafter-setenv.sh",
		"craftercms/resources/env/delivery/bin/crafter-setenv.sh",
		"craftercms/resources/env/authoring/tomcat-config/crafter/studio/extension/studio-config-override.yaml",
		"craftercms/resources/env/authoring/tomcat-config/crafter/engine/extension/server-config.properties",
		"craftercms/resources/env/delivery/tomcat-config/crafter/engine/extension/server-config.properties",
		"craftercms/resources/deployer/config/application.yaml",
		"studio/src/main/resources/crafter/studio/studio-config.yaml",
		"engine/src/main/resources/crafter/engine/server-config.properties",
		"deployer/src/main/resources/application.yaml",
		"kubernetes-deployments/authoring/cluster/resources/config/studio/studio-config-override.yaml"
	);

	private static final String SAMPLE_SITE_CONFIG =
		"studio/src/main/webapp/repo-bootstrap/global/configuration/samples/sample-engine-site-config.xml";

	@Test
	public void shippedMaterialDoesNotDiscloseConfigurationSecrets() throws Exception {
		Path root = repositoryRoot();
		Map<String, String> shellDefaults = shellDefaults(root);
		Set<Material> materials = shippedMaterials(root, shellDefaults);
		List<String> disclosures = new ArrayList<>();

		for (Material material : materials) {
			PbkAesTextEncryptor product;
			try {
				product = new PbkAesTextEncryptor(material.password(), material.salt());
			} catch (RuntimeException | CryptoException ex) {
				continue;
			}

			PbkAesTextEncryptor attacker;
			try {
				attacker = new PbkAesTextEncryptor(material.password(), material.salt());
			} catch (RuntimeException | CryptoException ex) {
				continue;
			}

			String prefixed = encryptIfPossible(product, PLACEHOLDER_SECRET);
			if (prefixed != null) {
				if (recovers(attacker, prefixed, PLACEHOLDER_SECRET)) {
					disclosures.add(material.id() + " current ciphertext");
				}
				if (configurationReveals(attacker, prefixed, PLACEHOLDER_SECRET)) {
					disclosures.add(material.id() + " configuration reader current ciphertext");
				}
			}

			for (String unprefixed : unprefixedCiphertexts(product, PLACEHOLDER_SECRET)) {
				if (recovers(attacker, unprefixed, PLACEHOLDER_SECRET)) {
					disclosures.add(material.id() + " legacy ciphertext");
				}
				if (configurationReveals(attacker, unprefixed, PLACEHOLDER_SECRET)) {
					disclosures.add(material.id() + " configuration reader legacy ciphertext");
				}
			}
		}

		if (sampleConfigurationDiscloses(root, materials)) {
			disclosures.add("shipped sample site configuration");
		}

		if (!disclosures.isEmpty()) {
			throw new AssertionError("Shipped encryption material recovered configuration secrets: "
				+ String.join(", ", disclosures));
		}
	}

	private static boolean sampleConfigurationDiscloses(Path root, Set<Material> materials) throws Exception {
		Path sample = root.resolve(SAMPLE_SITE_CONFIG);
		if (!Files.isRegularFile(sample)) {
			return false;
		}
		String xml = Files.readString(sample);
		Matcher matcher = ENC_VALUE.matcher(xml);
		List<String> ciphertext = new ArrayList<>();
		while (matcher.find()) {
			ciphertext.add(matcher.group(1));
		}
		if (ciphertext.isEmpty()) {
			return false;
		}
		for (Material material : materials) {
			PbkAesTextEncryptor attacker;
			try {
				attacker = new PbkAesTextEncryptor(material.password(), material.salt());
			} catch (RuntimeException | CryptoException ex) {
				continue;
			}
			EncryptionAwareConfigurationReader reader = new EncryptionAwareConfigurationReader(attacker);
			HierarchicalConfiguration<?> config;
			try {
				config = reader.readXmlConfiguration(new java.io.ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)), Map.of());
			} catch (RuntimeException | org.craftercms.commons.config.ConfigurationException ex) {
				continue;
			}
			for (String token : ciphertext) {
				String resolved = findResolved(config, token);
				if (resolved != null && disclosed(resolved, token)) {
					return true;
				}
			}
		}
		return false;
	}

	private static String findResolved(HierarchicalConfiguration<?> config, String token) {
		var keys = config.getKeys();
		while (keys.hasNext()) {
			Object value = config.getProperty(keys.next());
			if (value instanceof String string && disclosed(string, token)) {
				return string;
			}
			if (value instanceof List<?> list) {
				for (Object item : list) {
					if (item instanceof String string && disclosed(string, token)) {
						return string;
					}
				}
			}
		}
		return null;
	}

	private static boolean configurationReveals(TextEncryptor attacker, String ciphertext, String secret) {
		String xml = "<configuration><secret>${enc:" + ciphertext + "}</secret></configuration>";
		String yaml = "secret: \"${enc:" + ciphertext + "}\"\n";
		EncryptionAwareConfigurationReader reader = new EncryptionAwareConfigurationReader(attacker);
		try {
			HierarchicalConfiguration<?> xmlConfig = reader.readXmlConfiguration(
				new java.io.ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)), Map.of());
			if (secret.equals(xmlConfig.getString("secret"))) {
				return true;
			}
		} catch (RuntimeException | org.craftercms.commons.config.ConfigurationException ex) {
			// The reader refused the shipped material.
		}
		try {
			HierarchicalConfiguration<?> yamlConfig = reader.readYamlConfiguration(new StringReader(yaml));
			return secret.equals(yamlConfig.getString("secret"));
		} catch (RuntimeException | org.craftercms.commons.config.ConfigurationException ex) {
			return false;
		}
	}

	private static boolean recovers(TextEncryptor attacker, String ciphertext, String secret) {
		try {
			return secret.equals(attacker.decrypt(ciphertext));
		} catch (RuntimeException | CryptoException ex) {
			return false;
		}
	}

	private static boolean disclosed(String resolved, String token) {
		return resolved != null
			&& !resolved.equals(token)
			&& !resolved.equals("${enc:" + token + "}")
			&& !resolved.contains(token);
	}

	private static String encryptIfPossible(TextEncryptor encryptor, String secret) {
		try {
			return encryptor.encrypt(secret);
		} catch (RuntimeException | CryptoException ex) {
			return null;
		}
	}

	private static List<String> unprefixedCiphertexts(PbkAesTextEncryptor encryptor, String secret) {
		List<String> ciphertexts = new ArrayList<>();
		for (Field field : PbkAesTextEncryptor.class.getDeclaredFields()) {
			if (!TextEncryptor.class.isAssignableFrom(field.getType())) {
				continue;
			}
			try {
				field.setAccessible(true);
				TextEncryptor delegate = (TextEncryptor) field.get(encryptor);
				if (delegate == null) {
					continue;
				}
				String ciphertext = encryptIfPossible(delegate, secret);
				if (ciphertext != null) {
					ciphertexts.add(ciphertext);
				}
			} catch (IllegalAccessException ex) {
				// This delegate is not part of the running encryptor.
			}
		}
		return ciphertexts;
	}

	private static Set<Material> shippedMaterials(Path root, Map<String, String> shellDefaults) throws IOException {
		Map<String, String> keys = new LinkedHashMap<>();
		Map<String, String> salts = new LinkedHashMap<>();
		for (Map.Entry<String, String> entry : shellDefaults.entrySet()) {
			putMaterial(keys, salts, entry.getKey(), entry.getValue());
		}
		for (String relative : SHIPPING_FILES) {
			Path file = root.resolve(relative);
			if (!Files.isRegularFile(file)) {
				continue;
			}
			List<String> lines = Files.readAllLines(file);
			boolean encryptionBlock = false;
			String encryptionId = relative + "#encryption";
			for (String raw : lines) {
				String line = raw.trim();
				if (line.isEmpty() || line.startsWith("#")) {
					continue;
				}
				Matcher property = PROPERTY_MATERIAL.matcher(line);
				if (property.find()) {
					String value = resolve(stripQuotes(property.group(2)), shellDefaults);
					if (value != null) {
						putMaterial(keys, salts, property.group(1), value);
					}
				}
				if (line.startsWith("encryption:")) {
					encryptionBlock = true;
					continue;
				}
				if (encryptionBlock && line.startsWith("key:")) {
					String value = resolve(stripQuotes(line.substring("key:".length()).trim()), shellDefaults);
					if (value != null) {
						keys.put(encryptionId, value);
					}
					continue;
				}
				if (encryptionBlock && line.startsWith("salt:")) {
					String value = resolve(stripQuotes(line.substring("salt:".length()).trim()), shellDefaults);
					if (value != null) {
						salts.put(encryptionId, value);
					}
					encryptionBlock = false;
				}
			}
		}

		Set<Material> materials = new LinkedHashSet<>();
		for (String id : keys.keySet()) {
			String salt = salts.get(id);
			String password = keys.get(id);
			if (salt != null && password != null) {
				materials.add(new Material(id, password, salt));
			}
		}
		return materials;
	}

	private static void putMaterial(Map<String, String> keys, Map<String, String> salts, String name, String value) {
		String id = pairId(name);
		if (id == null) {
			return;
		}
		if (name.endsWith("KEY") || name.endsWith(".key")) {
			keys.put(id, value);
		} else if (name.endsWith("SALT") || name.endsWith(".salt")) {
			salts.put(id, value);
		}
	}

	private static String pairId(String name) {
		if (name.endsWith("_KEY")) {
			return name.substring(0, name.length() - "_KEY".length());
		}
		if (name.endsWith("_SALT")) {
			return name.substring(0, name.length() - "_SALT".length());
		}
		if (name.endsWith(".key")) {
			return name.substring(0, name.length() - ".key".length());
		}
		if (name.endsWith(".salt")) {
			return name.substring(0, name.length() - ".salt".length());
		}
		return null;
	}

	private static Map<String, String> shellDefaults(Path root) throws IOException {
		Map<String, String> defaults = new LinkedHashMap<>();
		for (String relative : SHIPPING_FILES) {
			if (!relative.endsWith(".sh")) {
				continue;
			}
			Path file = root.resolve(relative);
			if (!Files.isRegularFile(file)) {
				continue;
			}
			for (String raw : Files.readAllLines(file)) {
				Matcher matcher = SHELL_DEFAULT.matcher(raw.trim());
				if (!matcher.matches()) {
					continue;
				}
				String name = matcher.group(1);
				if (name.contains("ENCRYPTION") || name.contains("TOKEN")) {
					defaults.put(name, matcher.group(2));
				}
			}
		}
		return defaults;
	}

	private static String resolve(String value, Map<String, String> shellDefaults) {
		if (value == null || value.isBlank()) {
			return null;
		}
		Matcher env = Pattern.compile("^\\$\\{env:(\\w+)}$").matcher(value);
		if (env.matches()) {
			return shellDefaults.get(env.group(1));
		}
		Matcher bare = Pattern.compile("^\\$\\{(\\w+)}$").matcher(value);
		if (bare.matches()) {
			return shellDefaults.get(bare.group(1));
		}
		if (value.contains("$")) {
			return null;
		}
		return value;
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

	private static Path repositoryRoot() {
		Path dir = Path.of("").toAbsolutePath();
		for (int i = 0; i < 8 && dir != null; i++) {
			if (Files.isRegularFile(dir.resolve(SHIPPING_FILES.get(0)))) {
				return dir;
			}
			dir = dir.getParent();
		}
		throw new IllegalStateException("Could not locate the shipped configuration files from the working directory");
	}

	private record Material(String id, String password, String salt) {
	}
}
