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

package org.craftercms.studio.impl.v2.upgrade;

import org.apache.commons.collections4.IterableUtils;
import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.io.FileUtils;
import org.apache.commons.lang3.RegExUtils;
import org.craftercms.commons.upgrade.UpgradeOperation;
import org.craftercms.commons.upgrade.UpgradePipeline;
import org.craftercms.commons.upgrade.VersionProvider;
import org.craftercms.commons.upgrade.impl.UpgradeContext;
import org.craftercms.commons.upgrade.impl.configuration.YamlConfigurationProvider;
import org.craftercms.commons.upgrade.impl.pipeline.DefaultUpgradePipelineFactoryImpl;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageType;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.upgrade.operations.site.FindAndReplaceUpgradeOperation;
import org.craftercms.studio.impl.v2.utils.XsltUtils;
import org.junit.Test;
import org.springframework.context.ApplicationContext;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.FileSystemResource;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xmlunit.builder.DiffBuilder;
import org.xmlunit.builder.Input;
import org.xmlunit.diff.Diff;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.USERNAME;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.displayName;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.emailTemplates;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.model;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.normalize;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.render;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.withFiles;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A site config file keeps the version written by the 4.x release that created or last upgraded it. Pipelines
 * match versions exactly, so a version that is not listed gets an empty pipeline and the file is never upgraded.
 * These tests check that every 4.x version reaches the version of the shipped blueprints, and that the default
 * 4.x blueprint files upgrade to the shipped defaults.
 */
public class ConfigurationUpgradePipelineTest {

	private static final String[] BLUEPRINTS = {
		"1000_website_editorial",
		"2000_headless_store",
		"4000_empty",
		"5000_headless_blog"
	};

	/**
	 * Headless blueprints use Items (/site/items) where 4.x used Components (/site/components). That is a content
	 * model change that the upgrade does not make, so their upgraded ui.xml may differ from the shipped default
	 * only in the id, label and rootPath of that one path navigator section.
	 */
	private static final String[] HEADLESS_BLUEPRINTS = {
		"2000_headless_store",
		"5000_headless_blog"
	};

	private static final String PATH_NAVIGATOR_TREE = "craftercms.components.PathNavigatorTree";

	/** id, label id, label defaultMessage and rootPath of the section in the 4.x headless ui.xml */
	private static final String[] COMPONENTS_SECTION =
		{"Components", "pathNavigatorTree.components", "Components", "/site/components"};

	/** id, label id, label defaultMessage and rootPath of the section in the shipped headless ui.xml */
	private static final String[] ITEMS_SECTION =
		{"Items", "pathNavigatorTree.items", "Items", "/site/items"};

	private static final String CONFIG_LIST = "config-list";
	private static final String RESOLVER_CONFIG = "resolver-config";
	private static final String UI = "ui";
	private static final String PERMISSION_MAPPINGS = "permission-mappings-config";
	private static final String NOTIFICATION_CONFIG = "notification-config";

	/**
	 * A reference to the submitter or reviewer name without a default, which fails to render when the name is null
	 */
	private static final Pattern NAME_WITHOUT_DEFAULT =
		Pattern.compile("\\$\\{\\s*(submitter|reviewer)\\.(firstName|lastName)\\s*}");

	/**
	 * Versions written by 4.x releases. ui 4.2.1, 4.2.2 and 4.2.3 are the names an interim 4.2.x build used
	 * before they were renamed to 4.2.0.x.
	 */
	private static final Map<String, String[]> VERSIONS_4X = Map.of(
		CONFIG_LIST, new String[]{"4.0.1", "4.0.2", "4.0.3", "4.2.0.0"},
		RESOLVER_CONFIG, new String[]{"4.0.1", "4.0.1.1", "4.5.1.0"},
		UI, new String[]{"4.0.1", "4.0.2", "4.0.3", "4.0.4", "4.0.5", "4.0.6", "4.1.0", "4.1.1", "4.1.3.0",
			"4.1.3.1", "4.2.0", "4.2.0.1", "4.2.0.2", "4.2.0.3", "4.2.1", "4.2.2", "4.2.3", "4.5.0.0"},
		PERMISSION_MAPPINGS, new String[]{"4.0.1", "4.0.2", "4.0.3", "4.0.4", "4.0.5", "4.0.6", "4.0.7", "4.0.8",
			"4.0.9", "4.0.10", "4.0.11", "4.0.12", "4.1.0", "4.1.1", "4.1.2", "4.2.0.0", "4.2.0.1", "4.3.0.0"},
		NOTIFICATION_CONFIG, new String[]{"4.0.1", "4.0.2", "4.0.3"}
	);

	private static final Map<String, String> CONFIG_PATHS = Map.of(
		CONFIG_LIST, "administration/config-list.xml",
		RESOLVER_CONFIG, "dependency/resolver-config.xml",
		UI, "ui.xml",
		PERMISSION_MAPPINGS, "permission-mappings-config.xml",
		NOTIFICATION_CONFIG, "workflow/notification-config.xml"
	);

	@Test
	public void every4xVersionEndsAtTheBlueprintVersion() throws Exception {
		for (Map.Entry<String, String[]> entry : VERSIONS_4X.entrySet()) {
			String config = entry.getKey();
			String target = blueprintVersion(config);
			for (String version : entry.getValue()) {
				List<String> versions = pipelineVersions(config, version);
				assertFalse(config + " " + version + " must get a pipeline", versions.isEmpty());
				assertEquals(config + " " + version + " must end at the blueprint version",
					target, versions.get(versions.size() - 1));
			}
		}
	}

	@Test
	public void default4xConfigListUpgradesToTheShippedDefault() throws Exception {
		for (String blueprint : BLUEPRINTS) {
			assertUpgradesToShippedDefault(CONFIG_LIST, blueprint);
		}
	}

	@Test
	public void default4xResolverConfigUpgradesToTheShippedDefault() throws Exception {
		for (String blueprint : BLUEPRINTS) {
			assertUpgradesToShippedDefault(RESOLVER_CONFIG, blueprint);
		}
	}

	@Test
	public void default4xUiUpgradesToTheShippedDefault() throws Exception {
		for (String blueprint : BLUEPRINTS) {
			if (!List.of(HEADLESS_BLUEPRINTS).contains(blueprint)) {
				assertUpgradesToShippedDefault(UI, blueprint);
			}
		}
	}

	/**
	 * The upgraded headless ui.xml must have the 4.x Components section where the shipped default has the Items
	 * section. Once that section's id, label and rootPath are set to the Items values, the documents must be equal.
	 */
	@Test
	public void default4xHeadlessUiUpgradesToTheShippedDefaultExceptTheItemsSection() throws Exception {
		for (String blueprint : HEADLESS_BLUEPRINTS) {
			Document upgraded = parse(upgrade(UI, blueprint));
			Document shipped = parse(read(shippedPath(UI, blueprint)));
			pathNavigatorSection(shipped, ITEMS_SECTION, "shipped " + blueprint);
			Element section = pathNavigatorSection(upgraded, COMPONENTS_SECTION, "upgraded " + blueprint);
			children(section, "id").get(0).setTextContent(ITEMS_SECTION[0]);
			children(section, "label").get(0).setAttribute("id", ITEMS_SECTION[1]);
			children(section, "label").get(0).setAttribute("defaultMessage", ITEMS_SECTION[2]);
			children(section, "rootPath").get(0).setTextContent(ITEMS_SECTION[3]);
			assertNoDifferences(UI + " " + blueprint, Input.fromDocument(shipped), Input.fromDocument(upgraded));
		}
	}

	/**
	 * Returns the only path navigator configuration with the given id, after checking its label and rootPath.
	 */
	private static Element pathNavigatorSection(Document document, String[] values, String description) {
		List<Element> matches = new ArrayList<>();
		NodeList widgets = document.getElementsByTagName("widget");
		for (int i = 0; i < widgets.getLength(); i++) {
			Element widget = (Element) widgets.item(i);
			if (!PATH_NAVIGATOR_TREE.equals(widget.getAttribute("id"))) {
				continue;
			}
			for (Element configuration : children(widget, "configuration")) {
				List<Element> ids = children(configuration, "id");
				if (ids.size() == 1 && values[0].equals(ids.get(0).getTextContent().trim())) {
					matches.add(configuration);
				}
			}
		}
		assertEquals(description + ": " + values[0] + " path navigator sections", 1, matches.size());
		Element section = matches.get(0);
		List<Element> labels = children(section, "label");
		List<Element> rootPaths = children(section, "rootPath");
		assertEquals(description + ": label", 1, labels.size());
		assertEquals(description + ": label id", values[1], labels.get(0).getAttribute("id"));
		assertEquals(description + ": label defaultMessage", values[2], labels.get(0).getAttribute("defaultMessage"));
		assertEquals(description + ": rootPath", 1, rootPaths.size());
		assertEquals(description + ": rootPath", values[3], rootPaths.get(0).getTextContent().trim());
		return section;
	}

	@Test
	public void default4xPermissionMappingsUpgradeToTheShippedDefault() throws Exception {
		for (String blueprint : BLUEPRINTS) {
			String upgraded = upgrade(PERMISSION_MAPPINGS, blueprint);
			String shipped = read(shippedPath(PERMISSION_MAPPINGS, blueprint));
			assertEquals(PERMISSION_MAPPINGS + " " + blueprint, keptPublish(permissions(shipped)), permissions(upgraded));
			assertEquals(PERMISSION_MAPPINGS + " " + blueprint, version(shipped), version(upgraded));
		}
	}

	@Test
	public void default4xNotificationConfigUpgradesToTemplatesThatRenderWithMissingNames() throws Exception {
		for (String blueprint : BLUEPRINTS) {
			String upgraded = upgrade(NOTIFICATION_CONFIG, blueprint);
			String description = NOTIFICATION_CONFIG + " " + blueprint;
			assertEquals(description, version(read(shippedPath(NOTIFICATION_CONFIG, blueprint))), version(upgraded));
			Matcher matcher = NAME_WITHOUT_DEFAULT.matcher(upgraded);
			if (matcher.find()) {
				fail(description + " must default " + matcher.group());
			}
			// The 4.x default templates already use the ?has_content form, which the upgrade keeps
			assertFalse(description, upgraded.contains("firstName!"));
			assertTrue(description, upgraded.contains(
				"${(submitter.firstName?has_content)?then(submitter.firstName, submitter.username)} ${submitter.lastName!\"\"}"));
			assertTrue(description, upgraded.contains(
				"${(reviewer.firstName?has_content)?then(reviewer.firstName, reviewer.username)} ${reviewer.lastName!\"\"}"));

			// The 4.x rejection template does not show the reviewer name
			Map<String, String[]> templates = emailTemplates(upgraded);
			for (String key : List.of("submittedForReview", "contentApproved", "contentRejected")) {
				for (String[] name : new String[][]{{"John", "Doe"}, {"John", null}, {"John", ""}, {null, "Doe"},
						{"", "Doe"}}) {
					Map<String, Object> model = withFiles(model(PackageType.ITEM_LIST, name[0], name[1]), key);
					render(key, templates.get(key)[0], model);
					String body = normalize(render(key, templates.get(key)[1], model));
					if (!key.equals("contentRejected")) {
						String displayName = displayName(name[0], name[1]);
						assertTrue(description + " " + key + " must show '" + displayName + "': " + body,
							body.contains(" " + displayName + " ") || body.contains(" " + displayName + ":"));
					}
				}
			}
		}
	}

	@Test
	public void customizedNotificationTemplatesOnlyChangeNameReferencesWithoutACustomDefault() throws Exception {
		String upgraded = upgradeXml(NOTIFICATION_CONFIG,
			read("crafter/studio/upgrade/customized-4x/" + CONFIG_PATHS.get(NOTIFICATION_CONFIG)));
		assertEquals(read("crafter/studio/upgrade/customized-4x/workflow/notification-config-upgraded.xml"),
			upgraded);
		// The rewritten first name references fall back to the username for a whitespace-only first name
		Map<String, String[]> templates = emailTemplates(upgraded);
		for (String key : List.of("submittedForReview", "contentApproved", "contentRejected")) {
			Map<String, Object> model = withFiles(model(PackageType.ITEM_LIST, "  ", "Doe"), key);
			String body = normalize(render(key, templates.get(key)[1], model));
			for (String label : List.of("First name:", "First name, leading space:", "First name, spaces on both sides:",
					"Space after the default:", "Spaced:", "Spaces around the default:", "Space before the default:",
					"First name, trailing space:")) {
				if (templates.get(key)[1].contains(label)) {
					assertTrue(key + " " + label + ": " + body, body.contains(label + " " + USERNAME + "</p>"));
				}
			}
		}
		// Running the 5.0 step again does not change the upgraded templates
		assertEquals(upgraded, upgradeXml(NOTIFICATION_CONFIG,
			upgraded.replaceFirst("<version>[^<]*</version>", "<version>5.0-t</version>")));
	}

	/**
	 * The site config upgrade runs the ui pipeline once for the base ui.xml and once for each environment ui.xml.
	 * Each run must update its own file.
	 */
	@Test
	@SuppressWarnings("rawtypes")
	public void environmentUiFilesGetTheFindAndReplaceUpgrades() throws Exception {
		Path repo = Files.createTempDirectory("ui-upgrade");
		try {
			String fixture = read("crafter/studio/upgrade/environment-ui/ui.xml");
			List<String> configPaths = List.of("/config/studio/ui.xml", "/config/studio/env/preview/ui.xml");
			for (String configPath : configPaths) {
				Path file = repo.resolve(configPath.substring(1));
				Files.createDirectories(file.getParent());
				Files.writeString(file, fixture, UTF_8);
			}

			HierarchicalConfiguration<?> pipelines = productionPipelines();
			for (String configPath : configPaths) {
				Path file = repo.resolve(configPath.substring(1));
				StudioUpgradeContext context = mock(StudioUpgradeContext.class);
				when(context.getTarget()).thenReturn("test");
				when(context.getRepositoryPath()).thenReturn(repo);
				when(context.getCurrentConfigPath()).thenReturn(configPath);
				when(context.getRelativePath(any(Path.class))).thenAnswer(invocation ->
					repo.relativize(invocation.getArgument(0)).toString());

				String next = version(Files.readString(file, UTF_8));
				for (Object item : pipelines.configurationsAt(pipelineKey(UI))) {
					HierarchicalConfiguration step = (HierarchicalConfiguration) item;
					if (!next.equals(step.getString("currentVersion"))) {
						continue;
					}
					String current = next;
					next = step.getString("nextVersion");
					for (Object operationItem : step.configurationsAt("operations")) {
						HierarchicalConfiguration operation = (HierarchicalConfiguration) operationItem;
						switch (operation.getString("type")) {
							case "xsltFileUpgrader" -> Files.writeString(file, transform(operation.getString("template"),
								Files.readString(file, UTF_8), Map.of("site", "test", "version", next)), UTF_8);
							case "findAndReplaceUpgrader" -> {
								FindAndReplaceUpgradeOperation findAndReplace =
									new FindAndReplaceUpgradeOperation(mock(StudioConfiguration.class), null);
								findAndReplace.init(current, next, operation);
								findAndReplace.execute(context);
							}
							default -> fail("unexpected operation " + operation.getString("type"));
						}
					}
				}
			}

			for (String configPath : configPaths) {
				String upgraded = Files.readString(repo.resolve(configPath.substring(1)), UTF_8);
				assertFalse(configPath + ": " + upgraded, upgraded.contains("ItemStatesManagement"));
				assertTrue(configPath + ": " + upgraded,
					upgraded.contains("craftercms.components.WorkflowStateManagement"));
				assertFalse(configPath + ": " + upgraded, upgraded.contains("formatselect"));
				assertTrue(configPath + ": " + upgraded, upgraded.contains("\"toolbar1\": \"blocks | bold italic\""));
			}
		} finally {
			FileUtils.deleteDirectory(repo.toFile());
		}
	}

	private void assertUpgradesToShippedDefault(String config, String blueprint) throws Exception {
		assertNoDifferences(config + " " + blueprint, read(shippedPath(config, blueprint)), upgrade(config, blueprint));
	}

	private static void assertNoDifferences(String description, Object expected, Object actual) {
		Diff diff = DiffBuilder.compare(expected)
			.withTest(actual)
			.normalizeWhitespace()
			.ignoreComments()
			.checkForSimilar()
			.build();
		assertEquals(description + ": " + diff, 0, IterableUtils.size(diff.getDifferences()));
	}

	/**
	 * Upgrades the 4.x default file of a blueprint
	 */
	private String upgrade(String config, String blueprint) throws Exception {
		return upgradeXml(config,
			read("crafter/studio/upgrade/default-4x/" + blueprint + "/" + CONFIG_PATHS.get(config)));
	}

	/**
	 * Runs the XSLT and find-and-replace operations of the production pipeline over a 4.x file, then sets the final
	 * version like the pipeline does.
	 */
	@SuppressWarnings("rawtypes")
	private String upgradeXml(String config, String xml) throws Exception {
		String next = version(xml);
		HierarchicalConfiguration<?> pipelines = productionPipelines();
		String key = pipelineKey(config);
		// A pipeline with 'requires' lists its steps under 'versions'
		if (pipelines.containsKey(key + ".requires")) {
			key += ".versions";
		}
		for (Object item : pipelines.configurationsAt(key)) {
			HierarchicalConfiguration step = (HierarchicalConfiguration) item;
			if (!next.equals(step.getString("currentVersion"))) {
				continue;
			}
			next = step.getString("nextVersion");
			for (Object operationItem : step.configurationsAt("operations")) {
				HierarchicalConfiguration operation = (HierarchicalConfiguration) operationItem;
				switch (operation.getString("type")) {
					case "xsltFileUpgrader" ->
						xml = transform(operation.getString("template"), xml, Map.of("site", "test", "version", next));
					case "findAndReplaceUpgrader" -> xml = RegExUtils.replaceAll(xml, operation.getString("pattern"),
						operation.getString("replacement"));
					case "multiFindAndReplaceUpgrader" -> {
						for (Object ruleItem : operation.configurationsAt("rules")) {
							HierarchicalConfiguration rule = (HierarchicalConfiguration) ruleItem;
							xml = RegExUtils.replaceAll(xml, rule.getString("pattern"), rule.getString("replacement"));
						}
					}
					default -> fail("unexpected operation " + operation.getString("type"));
				}
			}
		}
		return xml.replaceFirst("<version>[^<]*</version>", "<version>" + next + "</version>");
	}

	private static String transform(String template, String xml, Map<String, Object> params) throws Exception {
		try (InputStream templateIs = new ClassPathResource(template).getInputStream();
		     InputStream contentIs = new ByteArrayInputStream(xml.getBytes(UTF_8))) {
			ByteArrayOutputStream output = new ByteArrayOutputStream();
			XsltUtils.executeTemplate(templateIs, params, null, contentIs, output);
			return output.toString(UTF_8);
		}
	}

	private static String blueprintVersion(String config) throws Exception {
		String version = null;
		for (String blueprint : BLUEPRINTS) {
			String current = version(read(shippedPath(config, blueprint)));
			if (version != null) {
				assertEquals(config + " version in " + blueprint, version, current);
			}
			version = current;
		}
		return version;
	}

	private static String shippedPath(String config, String blueprint) {
		return "repo-bootstrap/global/blueprints/" + blueprint + "/config/studio/" + CONFIG_PATHS.get(config);
	}

	private static String pipelineKey(String config) {
		return "configurations." + config + ".pipeline";
	}

	/**
	 * Test resources ship a stub {@code pipelines.yaml} on the same classpath path, so this loads the
	 * production file that sits next to the upgrade templates.
	 */
	private static File productionPipelinesFile() throws Exception {
		File schema = new ClassPathResource("crafter/studio/database/createDDL.sql").getFile();
		File pipelines = schema.toPath().getParent().getParent().resolve("upgrade/pipelines.yaml").toFile();
		assertTrue(pipelines.getAbsolutePath(), pipelines.isFile());
		return pipelines;
	}

	private static HierarchicalConfiguration<?> productionPipelines() throws Exception {
		return new YamlConfigurationProvider(new FileSystemResource(productionPipelinesFile())).getConfiguration();
	}

	/**
	 * Builds the pipeline for the given version the same way the upgrade manager does and returns the versions
	 * it sets, in order.
	 */
	@SuppressWarnings({"rawtypes", "unchecked"})
	private static List<String> pipelineVersions(String config, String version) throws Exception {
		List<String> versions = new ArrayList<>();
		VersionProvider<String> versionProvider = mock(VersionProvider.class);
		ApplicationContext applicationContext = mock(ApplicationContext.class);
		UpgradeContext<String> context = mock(UpgradeContext.class);

		when(versionProvider.getVersion(context)).thenReturn(version);
		doAnswer(invocation -> {
			versions.add(invocation.getArgument(1));
			return null;
		}).when(versionProvider).setVersion(any(), anyString());
		when(applicationContext.getBean(anyString(), any(Class.class))).thenAnswer(invocation ->
			new UpgradeOperation<String>() {
				@Override
				public void init(String currentVersion, String nextVersion, HierarchicalConfiguration<?> config) {
				}

				@Override
				public void execute(UpgradeContext<String> upgradeContext) {
				}
			});

		DefaultUpgradePipelineFactoryImpl<String> factory = new DefaultUpgradePipelineFactoryImpl<>(
			config + ".pipeline", new YamlConfigurationProvider(new FileSystemResource(productionPipelinesFile())),
			versionProvider);
		factory.setPipelinePrefix("configurations.");
		factory.setApplicationContext(applicationContext);

		UpgradePipeline<String> pipeline = factory.getPipeline(context);
		pipeline.execute(context);
		return versions;
	}

	/**
	 * The 4.x defaults give publish to the developer and reviewer roles, which the upgrade keeps as publish_request
	 * and publish_review. The 5.0 defaults only give developers publish_request and reviewers publish_review.
	 */
	private static Map<String, Map<String, TreeSet<String>>> keptPublish(Map<String, Map<String, TreeSet<String>>> shipped) {
		shipped.get("developer").get(".*").add("publish_review");
		shipped.get("reviewer").get(".*").add("publish_request");
		return shipped;
	}

	/**
	 * Permissions per role and rule, ignoring order.
	 */
	private static Map<String, Map<String, TreeSet<String>>> permissions(String xml) throws Exception {
		Map<String, Map<String, TreeSet<String>>> result = new TreeMap<>();
		Element root = parse(xml).getDocumentElement();
		for (Element role : children(root, "role")) {
			Map<String, TreeSet<String>> rules = result.computeIfAbsent(role.getAttribute("name"),
				name -> new TreeMap<>());
			for (Element rule : children(role, "rule")) {
				TreeSet<String> permissions = rules.computeIfAbsent(rule.getAttribute("regex"),
					regex -> new TreeSet<>());
				for (Element allowed : children(rule, "allowed-permissions")) {
					for (Element permission : children(allowed, "permission")) {
						assertTrue("duplicate " + permission.getTextContent().trim() + " in " +
								role.getAttribute("name") + " " + rule.getAttribute("regex"),
							permissions.add(permission.getTextContent().trim()));
					}
				}
			}
		}
		return result;
	}

	private static List<Element> children(Element parent, String name) {
		List<Element> result = new ArrayList<>();
		NodeList nodes = parent.getChildNodes();
		for (int i = 0; i < nodes.getLength(); i++) {
			Node node = nodes.item(i);
			if (node instanceof Element && name.equals(node.getNodeName())) {
				result.add((Element) node);
			}
		}
		return result;
	}

	private static String version(String xml) throws Exception {
		NodeList versions = parse(xml).getElementsByTagName("version");
		assertTrue("missing version", versions.getLength() > 0);
		return versions.item(0).getTextContent().trim();
	}

	private static Document parse(String xml) throws Exception {
		DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
		factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
		factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
		return factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(UTF_8)));
	}

	private static String read(String path) throws Exception {
		try (InputStream input = new ClassPathResource(path).getInputStream()) {
			return new String(input.readAllBytes(), UTF_8);
		}
	}

}
