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
package org.craftercms.deployer.aws;

import org.junit.Test;
import org.springframework.core.io.ClassPathResource;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.Construct;
import org.yaml.snakeyaml.constructor.SafeConstructor;
import org.yaml.snakeyaml.nodes.Node;
import org.yaml.snakeyaml.nodes.Tag;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;

/**
 * Asserts the serverless delivery CloudFront template uses viewer policy TLSv1.3_2025
 * and origin protocol TLSv1.2.
 */
public class ServerlessSiteStackTemplateTest {

	private static final String TEMPLATE = "aws/cloudformation/serverless-site-stack.yaml";

	@Test
	@SuppressWarnings("unchecked")
	public void testViewerCertificateAndOriginSslProtocols() throws IOException {
		Map<String, Object> template = loadTemplate();
		Map<String, Object> resources = (Map<String, Object>) template.get("Resources");
		Map<String, Object> distribution = (Map<String, Object>) resources.get("CloudFrontDistribution");
		Map<String, Object> properties = (Map<String, Object>) distribution.get("Properties");
		Map<String, Object> config = (Map<String, Object>) properties.get("DistributionConfig");
		Map<String, Object> viewerCertificate = (Map<String, Object>) config.get("ViewerCertificate");

		assertEquals("TLSv1.3_2025", viewerCertificate.get("MinimumProtocolVersion"));

		List<Map<String, Object>> origins = (List<Map<String, Object>>) config.get("Origins");
		List<List<String>> originSslProtocols = new ArrayList<>();
		for (Map<String, Object> origin : origins) {
			Map<String, Object> customOrigin = (Map<String, Object>) origin.get("CustomOriginConfig");
			if (customOrigin != null) {
				originSslProtocols.add((List<String>) customOrigin.get("OriginSSLProtocols"));
			}
		}

		assertEquals(1, originSslProtocols.size());
		assertEquals(List.of("TLSv1.2"), originSslProtocols.get(0));
	}

	private static Map<String, Object> loadTemplate() throws IOException {
		Yaml yaml = new Yaml(new CloudFormationConstructor());
		try (InputStream in = new ClassPathResource(TEMPLATE).getInputStream()) {
			return yaml.load(in);
		}
	}

	/**
	 * Reads CloudFormation short-form intrinsics ({@code !Ref}, {@code !If}, and the rest)
	 * as ordinary YAML values. The template test only asserts plain fields.
	 */
	private static final class CloudFormationConstructor extends SafeConstructor {

		private CloudFormationConstructor() {
			super(new LoaderOptions());
		}

		@Override
		protected Construct getConstructor(Node node) {
			if (yamlConstructors.containsKey(node.getTag())) {
				return yamlConstructors.get(node.getTag());
			}
			return switch (node.getNodeId()) {
				case scalar -> yamlConstructors.get(Tag.STR);
				case sequence -> yamlConstructors.get(Tag.SEQ);
				case mapping -> yamlConstructors.get(Tag.MAP);
				default -> super.getConstructor(node);
			};
		}
	}
}
