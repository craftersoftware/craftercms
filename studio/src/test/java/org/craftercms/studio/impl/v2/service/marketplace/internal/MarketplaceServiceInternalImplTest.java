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
package org.craftercms.studio.impl.v2.service.marketplace.internal;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.commons.collections4.IterableUtils;
import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.io.FileUtils;
import org.apache.commons.io.IOUtils;
import org.craftercms.commons.plugin.model.Installation;
import org.craftercms.commons.plugin.model.Plugin;
import org.craftercms.studio.api.v1.constant.GitRepositories;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.security.AuthenticationException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v2.exception.marketplace.PluginInstallationException;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.service.marketplace.registry.ConfigRecord;
import org.craftercms.studio.api.v2.utils.GitRepositoryHelper;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.dom4j.Document;
import org.dom4j.DocumentException;
import org.dom4j.DocumentHelper;
import org.mockito.ArgumentCaptor;
import org.mockito.Captor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.testng.annotations.BeforeTest;
import org.testng.annotations.DataProvider;
import org.testng.annotations.Test;
import org.xmlunit.builder.DiffBuilder;
import org.xmlunit.diff.Diff;

import javax.xml.transform.TransformerException;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Collections.emptyList;
import static org.apache.commons.io.IOUtils.toInputStream;
import static org.apache.commons.lang.text.StrSubstitutor.replace;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_SITE_CONFIG_BASE_PATH_PATTERN;
import static org.craftercms.studio.impl.v2.service.marketplace.internal.MarketplaceServiceInternalImpl.*;
import static org.craftercms.studio.impl.v2.utils.XsltUtils.executeTemplate;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.mockito.MockitoAnnotations.initMocks;
import static org.testng.Assert.assertEquals;
import static org.testng.Assert.assertNotNull;
import static org.testng.Assert.assertTrue;
import static org.testng.Assert.expectThrows;

/**
 * @author joseross
 * @since 4.0.0
 */
@SuppressWarnings("rawtypes")
public class MarketplaceServiceInternalImplTest {

	public static final String SITE_ID = "mySite";

	public static final String MODULE = "studio";

	@Mock
	private HierarchicalConfiguration widgetMapping;

	@Mock
	private ConfigurationService configurationService;

	@Mock
	private GitRepositoryHelper gitRepositoryHelper;

	@Mock
	private StudioConfiguration studioConfiguration;

	@InjectMocks
	private MarketplaceServiceInternalImpl marketplaceService;

	@Captor
	private ArgumentCaptor<InputStream> inputStreamCaptor;

	private static final ObjectMapper MAPPER = new ObjectMapper().findAndRegisterModules();

	@BeforeTest
	public void setUp() throws IOException, ServiceLayerException {
		initMocks(this);
		marketplaceService.widgetMapping = widgetMapping;

		for (Object[] args : getConfigWiringParameters()) {
			HierarchicalConfiguration mapping = mock(HierarchicalConfiguration.class);
			when(mapping.getString(MODULE_CONFIG_KEY)).thenReturn(MODULE);
			when(mapping.getString(PATH_CONFIG_KEY)).thenReturn((String) args[1]);
			when(mapping.getString(TEMPLATE_CONFIG_KEY)).thenReturn((String) args[2]);
			when(widgetMapping.configurationAt((String) args[0])).thenReturn(mapping);

			when(configurationService.getConfigurationAsString(SITE_ID, MODULE, (String) args[1], null))
				.thenReturn(IOUtils.toString(((Resource) args[4]).getInputStream(), UTF_8));
		}
	}

	/**
	 * Provides the set of data to run the tests. Every array must follow this structure:
	 * [0]: wiring type
	 * [1]: config file name
	 * [2]: path of the xslt template to use
	 * [3]: resource with the content for the plugin object
	 * [4]: resource with the content for the config file
	 * [5]: resource with the content for the expected config file
	 * [6]: boolean to indicate if the config should change or not (skip config comparison)
	 */
	@DataProvider(name = "wiringParameters")
	public Object[][] getConfigWiringParameters() {
		return new Object[][]{
			new Object[]{
				"no-parent",
				"no-parent.xml",
				"crafter/studio/marketplace/wiring/datasource.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/expected.xml"),
				true
			},
			new Object[]{
				"nothing",
				"nothing.xml",
				"crafter/studio/marketplace/wiring/ui.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-nothing/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-nothing/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-nothing/expected.xml"),
				true
			},
			new Object[]{
				"empty",
				"empty.xml",
				"crafter/studio/marketplace/wiring/ui.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-empty/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-empty/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-empty/expected.xml"),
				true
			},
			new Object[]{
				"section",
				"section.xml",
				"crafter/studio/marketplace/wiring/ui.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-section/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-section/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-section/expected.xml"),
				true
			},
			new Object[]{
				"existing",
				"existing.xml",
				"crafter/studio/marketplace/wiring/ui.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-existing/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-existing/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-existing/expected.xml"),
				true
			},
			new Object[]{
				"repeated",
				"repeated.xml",
				"crafter/studio/marketplace/wiring/ui.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-repeated/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-repeated/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-repeated/expected.xml"),
				false
			}
		};
	}

	// TODO: This needs to be updated to use git instead of contentService, disabled for now
	@Test(dataProvider = "wiringParameters", enabled = false)
	public void configWiringTest(String key, String configFile, String template, Resource pluginJson,
				     Resource config, Resource expectedXml, boolean shouldUpdate)
		throws ServiceLayerException, IOException, UserNotFoundException, TransformerException, DocumentException, AuthenticationException {
		try (InputStream pluginContent = pluginJson.getInputStream();
		     InputStream expectedContent = expectedXml.getInputStream()) {
			// load the plugin object from the given resource
			Plugin plugin = MAPPER.readValue(pluginContent, Plugin.class);

			// execute the wiring
			marketplaceService.performConfigurationWiring(plugin, SITE_ID, emptyList(), null);

			if (shouldUpdate) {
				// check that the right service was called
				verify(configurationService).writeConfiguration(
					eq(SITE_ID), eq(MODULE), eq(configFile), eq(null), inputStreamCaptor.capture());

				// compare the argument sent with the expected configuration
				Diff diff = DiffBuilder
					.compare(expectedContent)
					.withTest(inputStreamCaptor.getValue())
					.ignoreWhitespace()
					.ignoreComments()
					.build();

				// there should not be any differences
				assertEquals(IterableUtils.size(diff.getDifferences()), 0, diff.toString());
			} else {
				// check that the service was never called
				verify(configurationService, never()).writeConfiguration(
					eq(SITE_ID), eq(MODULE), eq(configFile), eq(null), any());
			}
		}
	}

	/**
	 * Runs control.xslt and datasource.xslt the same way {@code performConfigurationWiring} does:
	 * parent-xpath substitution, then {@code executeTemplate} with {@code newXml} and {@code pluginId}.
	 */
	@DataProvider(name = "catalogXslt")
	public Object[][] catalogXslt() {
		return new Object[][]{
			new Object[]{
				"crafter/studio/marketplace/wiring/datasource.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/expected.xml"),
				"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/dataSources/myPlugin"
			},
			new Object[]{
				"crafter/studio/marketplace/wiring/control.xslt",
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/config.xml"),
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/plugin.json"),
				new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/expected.xml"),
				"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/controls/control[@id='myPlugin']"
			}
		};
	}

	@Test(dataProvider = "catalogXslt")
	public void catalogXsltAppendsEntryUnderContentTypeManagement(String templatePath, Resource config,
								      Resource pluginJson, Resource expectedXml,
								      String elementXpath)
		throws IOException, TransformerException, DocumentException {
		try (InputStream pluginContent = pluginJson.getInputStream();
		     InputStream configContent = config.getInputStream();
		     InputStream expectedContent = expectedXml.getInputStream();
		     InputStream templateContent = new ClassPathResource(templatePath).getInputStream()) {
			Plugin plugin = MAPPER.readValue(pluginContent, Plugin.class);
			Installation installation = plugin.getInstallation().getFirst();
			String template = IOUtils.toString(templateContent, UTF_8);
			template = replace(template, Map.of(PARAM_PARENT_XPATH, installation.getParentXpath().replace("\"", "'")));

			String newXml = marketplaceService.buildXml(installation.getElement()).asXML();
			Map<String, Object> params = new HashMap<>();
			params.put(PARAM_NEW_XML, newXml);
			params.put(PARAM_PLUGIN_ID, plugin.getId());

			ByteArrayOutputStream output = new ByteArrayOutputStream();
			executeTemplate(toInputStream(template, UTF_8), params, null, configContent, output);

			String result = output.toString(UTF_8);
			Document document = DocumentHelper.parseText(result);
			assertNotNull(document.selectSingleNode(elementXpath), result);

			Diff diff = DiffBuilder
				.compare(expectedContent)
				.withTest(result)
				.ignoreWhitespace()
				.ignoreComments()
				.checkForSimilar()
				.build();
			assertEquals(IterableUtils.size(diff.getDifferences()), 0, diff.toString());
		}
	}

	@Test
	public void wiringWritesControlWhenCatalogParentExists() throws Exception {
		Path repo = repoWithConfig(new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/config.xml"));
		try {
			Path uiXml = repo.resolve("config/studio/ui.xml");
			Plugin plugin;
			try (InputStream pluginContent =
				     new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/plugin.json").getInputStream()) {
				plugin = MAPPER.readValue(pluginContent, Plugin.class);
			}
			List<String> changedFiles = new ArrayList<>();
			List<ConfigRecord> wiring = new ArrayList<>();

			marketplaceService.performConfigurationWiring(plugin, SITE_ID, changedFiles, wiring);

			Document document = DocumentHelper.parseText(Files.readString(uiXml));
			assertNotNull(document.selectSingleNode(
				"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/controls/control[@id='myPlugin']"));
			assertEquals(changedFiles, List.of("config/studio/ui.xml"));
			assertEquals(wiring.size(), 1);
			assertEquals(wiring.getFirst().getType(), "form-control");
			assertEquals(wiring.getFirst().getElementXpath(), "//control[@id='myPlugin']");
		} finally {
			FileUtils.deleteDirectory(repo.toFile());
		}
	}

	@Test
	public void wiringIgnoresParentXpathForCatalogTypes() throws Exception {
		// controls holds exactly one <control>: descending into it would swap the new element for its <plugin> child
		Path repo = repoWithConfig(new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/config.xml"));
		try {
			Path uiXml = repo.resolve("config/studio/ui.xml");
			Plugin plugin;
			try (InputStream pluginContent =
				     new ClassPathResource("crafter/studio/marketplace/wiring-parent-xpath-control/plugin.json").getInputStream()) {
				plugin = MAPPER.readValue(pluginContent, Plugin.class);
			}
			List<String> changedFiles = new ArrayList<>();
			List<ConfigRecord> wiring = new ArrayList<>();

			marketplaceService.performConfigurationWiring(plugin, SITE_ID, changedFiles, wiring);

			Document document = DocumentHelper.parseText(Files.readString(uiXml));
			assertNotNull(document.selectSingleNode(
				"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/controls/control[@id='myPlugin']/plugin"));
			assertNotNull(document.selectSingleNode(
				"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/controls/control[@id='input']"));
			assertEquals(changedFiles, List.of("config/studio/ui.xml"));
			assertEquals(wiring.size(), 1);
		} finally {
			FileUtils.deleteDirectory(repo.toFile());
		}
	}

	@Test
	public void wiringThrowsWhenCatalogParentIsMissing() throws Exception {
		Resource config = new ClassPathResource("crafter/studio/marketplace/wiring-missing-catalog/config.xml");
		Path repo = repoWithConfig(config);
		try {
			Path uiXml = repo.resolve("config/studio/ui.xml");
			byte[] original = Files.readAllBytes(uiXml);
			Plugin plugin;
			try (InputStream pluginContent =
				     new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/plugin.json").getInputStream()) {
				plugin = MAPPER.readValue(pluginContent, Plugin.class);
			}
			List<String> changedFiles = new ArrayList<>();
			List<ConfigRecord> wiring = new ArrayList<>();

			expectThrows(PluginInstallationException.class, () ->
				marketplaceService.performConfigurationWiring(plugin, SITE_ID, changedFiles, wiring));

			assertEquals(changedFiles.size(), 0);
			assertEquals(wiring.size(), 0);
			assertTrue(Arrays.equals(original, Files.readAllBytes(uiXml)));
		} finally {
			FileUtils.deleteDirectory(repo.toFile());
		}
	}

	@Test
	public void wiringRecordsNonCatalogTypeWhenElementXpathDoesNotMatch() throws Exception {
		Path repo = repoWithConfig(new ClassPathResource("crafter/studio/marketplace/wiring-preview-app-no-match/config.xml"),
			"preview-app", "crafter/studio/marketplace/wiring/ui.xslt");
		try {
			Path uiXml = repo.resolve("config/studio/ui.xml");
			Plugin plugin;
			try (InputStream pluginContent =
				     new ClassPathResource("crafter/studio/marketplace/wiring-preview-app-no-match/plugin.json").getInputStream()) {
				plugin = MAPPER.readValue(pluginContent, Plugin.class);
			}
			List<String> changedFiles = new ArrayList<>();
			List<ConfigRecord> wiring = new ArrayList<>();

			marketplaceService.performConfigurationWiring(plugin, SITE_ID, changedFiles, wiring);

			Document document = DocumentHelper.parseText(Files.readString(uiXml));
			assertNotNull(document.selectSingleNode(
				"//widget[@id='craftercms.components.ToolsPanel']/configuration/widgets/widget[@id='org.craftercms.plugin.test.Panel']"));
			assertEquals(changedFiles, List.of("config/studio/ui.xml"));
			assertEquals(wiring.size(), 1);
			assertEquals(wiring.getFirst().getType(), "preview-app");
			assertEquals(wiring.getFirst().getElementXpath(), "//plugin[@id='org.craftercms.plugin.test']");
		} finally {
			FileUtils.deleteDirectory(repo.toFile());
		}
	}

	@Test
	public void wiringThrowsWhenElementXpathIsEmpty() throws Exception {
		Path repo = repoWithConfig(new ClassPathResource("crafter/studio/marketplace/wiring-preview-app-no-match/config.xml"),
			"preview-app", "crafter/studio/marketplace/wiring/ui.xslt");
		try {
			Path uiXml = repo.resolve("config/studio/ui.xml");
			byte[] original = Files.readAllBytes(uiXml);
			Plugin plugin;
			try (InputStream pluginContent =
				     new ClassPathResource("crafter/studio/marketplace/wiring-empty-xpath/plugin.json").getInputStream()) {
				plugin = MAPPER.readValue(pluginContent, Plugin.class);
			}
			List<String> changedFiles = new ArrayList<>();
			List<ConfigRecord> wiring = new ArrayList<>();

			PluginInstallationException e = expectThrows(PluginInstallationException.class, () ->
				marketplaceService.performConfigurationWiring(plugin, SITE_ID, changedFiles, wiring));

			assertTrue(e.getMessage().contains("org.craftercms.plugin.test"), e.getMessage());
			assertTrue(e.getMessage().contains("config/studio/ui.xml"), e.getMessage());
			assertEquals(changedFiles.size(), 0);
			assertEquals(wiring.size(), 0);
			assertTrue(Arrays.equals(original, Files.readAllBytes(uiXml)));
		} finally {
			FileUtils.deleteDirectory(repo.toFile());
		}
	}

	private Path repoWithConfig(Resource config) throws IOException {
		return repoWithConfig(config, "form-control", "crafter/studio/marketplace/wiring/control.xslt");
	}

	private Path repoWithConfig(Resource config, String wiringType, String templatePath) throws IOException {
		Path repo = Files.createTempDirectory("plugin-wiring");
		Path uiXml = repo.resolve("config/studio/ui.xml");
		Files.createDirectories(uiXml.getParent());
		try (InputStream in = config.getInputStream()) {
			Files.copy(in, uiXml);
		}

		when(gitRepositoryHelper.buildRepoPath(GitRepositories.SANDBOX, SITE_ID)).thenReturn(repo);
		when(studioConfiguration.getProperty(CONFIGURATION_SITE_CONFIG_BASE_PATH_PATTERN)).thenReturn("/config/{module}");

		HierarchicalConfiguration mapping = mock(HierarchicalConfiguration.class);
		when(mapping.getString(MODULE_CONFIG_KEY)).thenReturn(MODULE);
		when(mapping.getString(PATH_CONFIG_KEY)).thenReturn("ui.xml");
		when(mapping.getString(TEMPLATE_CONFIG_KEY)).thenReturn(templatePath);
		when(widgetMapping.configurationAt(wiringType)).thenReturn(mapping);
		return repo;
	}


	// ---- FE2 catalog entry validation (#9277 follow-up) ----

	private static final String REGISTRY_PATH = "config/plugins/registry.yaml";

	private static final String LEGACY_CONTROL_DESCRIPTOR = """
		descriptorVersion: 2
		plugin:
		  type: form-control
		  id: org.craftercms.plugin.legacy
		  name: Legacy Control
		  version:
		    major: 1
		    minor: 0
		    patch: 0
		  installation:
		    - type: form-control
		      elementXpath: //control/plugin[name='legacy-control']
		      element:
		        name: control
		        children:
		          - name: plugin
		            children:
		              - name: type
		                value: control
		              - name: name
		                value: legacy-control
		              - name: filename
		                value: main.js
		          - name: icon
		            children:
		              - name: class
		                value: fa-pencil
		""";

	private static final String LEGACY_DATASOURCE_DESCRIPTOR = """
		descriptorVersion: 2
		plugin:
		  type: form-datasource
		  id: org.craftercms.plugin.legacy
		  name: Legacy Data Source
		  version:
		    major: 1
		    minor: 0
		    patch: 0
		  installation:
		    - type: form-datasource
		      elementXpath: //datasource/plugin[name='legacy-ds']
		      element:
		        name: datasource
		        children:
		          - name: plugin
		            children:
		              - name: type
		                value: datasource
		              - name: name
		                value: legacy-ds
		              - name: filename
		                value: main.js
		          - name: icon
		            children:
		              - name: class
		                value: fa-database
		""";

	private static final String DATASOURCE_WITHOUT_DESCRIPTOR = """
		descriptorVersion: 2
		plugin:
		  type: form-datasource
		  id: org.craftercms.plugin.legacy
		  name: Data Source Without Descriptor
		  version:
		    major: 1
		    minor: 0
		    patch: 0
		  installation:
		    - type: form-datasource
		      elementXpath: //dataSource[@id='legacyDs']
		      element:
		        name: dataSource
		        attributes:
		          - name: id
		            value: legacyDs
		        children:
		          - name: plugin
		            children:
		              - name: name
		                value: legacy-ds
		""";

	private static final String FE2_CONTROL_DESCRIPTOR = """
		descriptorVersion: 2
		plugin:
		  type: form-control
		  id: org.craftercms.plugin.fe2
		  name: FE2 Control
		  website:
		    name: FE2 Control
		    url: https://example.com
		  version:
		    major: 1
		    minor: 0
		    patch: 0
		  installation:
		    - type: form-control
		      elementXpath: //control[@id='myPlugin']
		      element:
		        name: control
		        attributes:
		          - name: id
		            value: myPlugin
		        children:
		          - name: icon
		            attributes:
		              - name: id
		                value: '@mui/icons-material/ExtensionOutlined'
		          - name: descriptor
		            children:
		              - name: name
		                value: My Plugin
		              - name: type
		                value: myPlugin
		""";

	private static final String FE2_DATASOURCE_DESCRIPTOR = """
		descriptorVersion: 2
		plugin:
		  type: form-datasource
		  id: org.craftercms.plugin.fe2
		  name: FE2 Data Source
		  website:
		    name: FE2 Data Source
		    url: https://example.com
		  version:
		    major: 1
		    minor: 0
		    patch: 0
		  installation:
		    - type: form-datasource
		      elementXpath: //dataSource[@id='myDs']
		      element:
		        name: dataSource
		        attributes:
		          - name: id
		            value: myDs
		        children:
		          - name: descriptor
		            children:
		              - name: name
		                value: My Data Source
		              - name: type
		                value: myDs
		""";

	@Mock
	private org.craftercms.commons.plugin.PluginDescriptorReader pluginDescriptorReader;

	@Mock
	private org.craftercms.studio.api.v2.repository.RetryingRepositoryOperationFacade retryingRepositoryOperationFacade;

	@Mock
	private org.craftercms.studio.api.v2.service.content.ContentService contentService;

	private static void setField(Object target, String name, Object value) throws Exception {
		java.lang.reflect.Field field = MarketplaceServiceInternalImpl.class.getDeclaredField(name);
		field.setAccessible(true);
		field.set(target, value);
	}

	/**
	 * Studio enables background measurement of filesystem timestamps in JGit. JGit writes .probe-*
	 * files into the directory that first requests this information and may continue writing after
	 * the repository is closed. Complete that measurement in a separate directory before creating
	 * repositories that these tests delete.
	 */
	private static void prepareJGitFileStoreAttributes() throws Exception {
		java.lang.reflect.Field attributesField =
			org.eclipse.jgit.util.FS.FileStoreAttributes.class.getDeclaredField("attributeCache");
		attributesField.setAccessible(true);
		Map<?, ?> attributes = (Map<?, ?>) attributesField.get(null);
		java.lang.reflect.Field locksField =
			org.eclipse.jgit.util.FS.FileStoreAttributes.class.getDeclaredField("locks");
		locksField.setAccessible(true);
		Map<?, ?> locks = (Map<?, ?>) locksField.get(null);

		Path temp = Path.of(System.getProperty("java.io.tmpdir"));
		java.nio.file.FileStore store = Files.getFileStore(temp);
		if (attributes.containsKey(store) && !locks.containsKey(store)) {
			return;
		}
		Path probeRoot = Files.createTempDirectory("plugin-jgit-probe");
		try {
			org.eclipse.jgit.util.FS.getFileStoreAttributes(probeRoot);
			long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(30);
			// JGit caches the resolution before it finishes measuring the racy interval.
			while (!attributes.containsKey(store) || locks.containsKey(store)) {
				if (System.nanoTime() - deadline >= 0) {
					throw new AssertionError("JGit did not finish measuring filesystem timestamps");
				}
				Thread.sleep(10);
			}
		} finally {
			FileUtils.deleteDirectory(probeRoot.toFile());
		}
	}

	private Path pluginSourceRepo(String descriptor) throws Exception {
		Path src = Files.createTempDirectory("plugin-source");
		Files.writeString(src.resolve("craftercms-plugin.yaml"), descriptor);
		try (org.eclipse.jgit.api.Git git = org.eclipse.jgit.api.Git.init().setDirectory(src.toFile()).setInitialBranch("main").call()) {
			git.add().addFilepattern(".").call();
			git.commit().setMessage("plugin").setAuthor("t", "t@example.com").setCommitter("t", "t@example.com").call();
		}
		return src;
	}

	private Path siteRepo(Resource uiXml) throws Exception {
		Path repo = Files.createTempDirectory("plugin-site");
		Path ui = repo.resolve("config/studio/ui.xml");
		Files.createDirectories(ui.getParent());
		try (InputStream in = uiXml.getInputStream()) {
			Files.copy(in, ui);
		}
		Path registry = repo.resolve(REGISTRY_PATH);
		Files.createDirectories(registry.getParent());
		Files.writeString(registry, "plugins: []\n");
		try (org.eclipse.jgit.api.Git git = org.eclipse.jgit.api.Git.init().setDirectory(repo.toFile()).setInitialBranch("main").call()) {
			git.add().addFilepattern(".").call();
			git.commit().setMessage("site").setAuthor("t", "t@example.com").setCommitter("t", "t@example.com").call();
		}
		return repo;
	}

	private MarketplaceServiceInternalImpl installService(Path site, Path source, String type) throws Exception {
		MarketplaceServiceInternalImpl service = spy(marketplaceService);
		setField(service, "pluginDescriptorReader", pluginDescriptorReader);
		setField(service, "retryingRepositoryOperationFacade", retryingRepositoryOperationFacade);
		service.pluginRegistryPath = REGISTRY_PATH;
		service.pluginsFolder = "plugins";
		setField(service, "folderMapping", new HashMap<String, String>());
		service.templateMapping = new HashMap<>();
		service.mapper = new ObjectMapper(new com.fasterxml.jackson.dataformat.yaml.YAMLFactory()).findAndRegisterModules();
		service.installableTypes = List.of("form-control", "form-datasource");
		setField(service, "pluginDescriptorFilename", "craftercms-plugin.yaml");

		when(retryingRepositoryOperationFacade.call(any(org.eclipse.jgit.api.GitCommand.class)))
			.thenAnswer(inv -> ((org.eclipse.jgit.api.GitCommand<?>) inv.getArgument(0)).call());

		org.craftercms.studio.api.v2.service.marketplace.MarketplacePlugin mp =
			new org.craftercms.studio.api.v2.service.marketplace.MarketplacePlugin();
		mp.setId(source == null ? "" : readPluginId(source));
		mp.setType(type);
		mp.setSource("GIT");
		mp.setUrl(source == null ? "" : source.toUri().toString());
		mp.setRef("main");
		org.craftercms.commons.plugin.model.Version v = new org.craftercms.commons.plugin.model.Version();
		v.setMajor(1);
		mp.setVersion(v);
		doReturn(mp).when(service).getDescriptor(any(), any());

		when(gitRepositoryHelper.buildRepoPath(GitRepositories.SANDBOX, SITE_ID)).thenReturn(site);
		when(gitRepositoryHelper.getCurrentUserIdent()).thenReturn(new org.eclipse.jgit.lib.PersonIdent("t", "t@example.com"));
		when(studioConfiguration.getProperty(CONFIGURATION_SITE_CONFIG_BASE_PATH_PATTERN)).thenReturn("/config/{module}");
		when(studioConfiguration.getProperty(PLUGIN_CONFIG_MODULE_CONFIG_KEY)).thenReturn("plugins");
		when(studioConfiguration.getProperty(PLUGIN_CONFIG_FILENAME_CONFIG_KEY)).thenReturn("config.xml");
		when(contentService.contentExists(eq(SITE_ID), any())).thenAnswer(inv ->
			Files.exists(site.resolve((String) inv.getArgument(1))));
		when(contentService.getContent(eq(SITE_ID), any())).thenAnswer(inv ->
			Files.newInputStream(site.resolve((String) inv.getArgument(1))));

		try (InputStream in = Files.newInputStream(source.resolve("craftercms-plugin.yaml"))) {
			when(pluginDescriptorReader.read(any(InputStream.class)))
				.thenReturn(new org.craftercms.commons.plugin.impl.PluginDescriptorReaderImpl().read(in));
		}

		HierarchicalConfiguration mapping = mock(HierarchicalConfiguration.class);
		when(mapping.getString(MODULE_CONFIG_KEY)).thenReturn(MODULE);
		when(mapping.getString(PATH_CONFIG_KEY)).thenReturn("ui.xml");
		when(mapping.getString(TEMPLATE_CONFIG_KEY)).thenReturn("crafter/studio/marketplace/wiring/" +
			("form-control".equals(type) ? "control.xslt" : "datasource.xslt"));
		when(widgetMapping.configurationAt(type)).thenReturn(mapping);
		return service;
	}

	private String readPluginId(Path source) throws IOException {
		String yaml = Files.readString(source.resolve("craftercms-plugin.yaml"));
		for (String line : yaml.split("\n")) {
			if (line.trim().startsWith("id:")) {
				return line.trim().substring(3).trim();
			}
		}
		throw new IllegalStateException("no id");
	}

	private void assertLegacyRejected(String descriptor, String type, Resource uiXml) throws Exception {
		prepareJGitFileStoreAttributes();
		Path source = pluginSourceRepo(descriptor);
		Path site = siteRepo(uiXml);
		try {
			Path ui = site.resolve("config/studio/ui.xml");
			Path registry = site.resolve(REGISTRY_PATH);
			byte[] uiBefore = Files.readAllBytes(ui);
			byte[] registryBefore = Files.readAllBytes(registry);
			MarketplaceServiceInternalImpl service = installService(site, source, type);
			String pluginId = readPluginId(source);

			PluginInstallationException e = expectThrows(PluginInstallationException.class, () ->
				service.installPlugin(SITE_ID, pluginId, new org.craftercms.commons.plugin.model.Version(), Map.of()));

			assertTrue(e.getMessage().contains(pluginId), e.getMessage());
			assertTrue(e.getMessage().contains("legacy FE1 format"), e.getMessage());
			assertTrue(Arrays.equals(uiBefore, Files.readAllBytes(ui)), "ui.xml changed");
			assertTrue(Arrays.equals(registryBefore, Files.readAllBytes(registry)), "registry changed");
			try (java.util.stream.Stream<Path> walk = Files.walk(site)) {
				assertEquals(walk.filter(Files::isRegularFile).filter(p -> !p.toString().contains("/.git/")).count(), 2L,
					"site files were written");
			}
			try (org.eclipse.jgit.api.Git git = org.eclipse.jgit.api.Git.open(site.toFile())) {
				assertTrue(git.status().call().isClean(), "site repo has uncommitted changes");
			}
		} finally {
			FileUtils.deleteDirectory(site.toFile());
			FileUtils.deleteDirectory(source.toFile());
		}
	}

	private void assertFe2Installed(String descriptor, String type, Resource uiXml, String xpath) throws Exception {
		prepareJGitFileStoreAttributes();
		Path source = pluginSourceRepo(descriptor);
		Path site = siteRepo(uiXml);
		try {
			MarketplaceServiceInternalImpl service = installService(site, source, type);
			String pluginId = readPluginId(source);

			service.installPlugin(SITE_ID, pluginId, new org.craftercms.commons.plugin.model.Version(), Map.of());

			Document document = DocumentHelper.parseText(Files.readString(site.resolve("config/studio/ui.xml")));
			assertNotNull(document.selectSingleNode(xpath), Files.readString(site.resolve("config/studio/ui.xml")));
			assertTrue(Files.readString(site.resolve(REGISTRY_PATH)).contains(pluginId), "registry not updated");
		} finally {
			FileUtils.deleteDirectory(site.toFile());
			FileUtils.deleteDirectory(source.toFile());
		}
	}

	@Test
	public void installRejectsLegacyFe1FormControl() throws Exception {
		assertLegacyRejected(LEGACY_CONTROL_DESCRIPTOR, "form-control",
			new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/config.xml"));
	}

	@Test
	public void installRejectsLegacyFe1FormDatasourceElement() throws Exception {
		assertLegacyRejected(LEGACY_DATASOURCE_DESCRIPTOR, "form-datasource",
			new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/config.xml"));
	}

	@Test
	public void installRejectsFormDatasourceWithoutDescriptor() throws Exception {
		assertLegacyRejected(DATASOURCE_WITHOUT_DESCRIPTOR, "form-datasource",
			new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/config.xml"));
	}

	@Test
	public void installWritesValidFe2FormControl() throws Exception {
		assertFe2Installed(FE2_CONTROL_DESCRIPTOR, "form-control",
			new ClassPathResource("crafter/studio/marketplace/wiring-no-parent-control/config.xml"),
			"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/controls/control[@id='myPlugin']/descriptor");
	}

	@Test
	public void installWritesValidFe2FormDatasource() throws Exception {
		assertFe2Installed(FE2_DATASOURCE_DESCRIPTOR, "form-datasource",
			new ClassPathResource("crafter/studio/marketplace/wiring-no-parent/config.xml"),
			"//widget[@id='craftercms.components.ContentTypeManagement']/configuration/dataSources/dataSource[@id='myDs']/descriptor");
	}
}
