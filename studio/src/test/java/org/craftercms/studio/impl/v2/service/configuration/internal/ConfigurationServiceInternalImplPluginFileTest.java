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

package org.craftercms.studio.impl.v2.service.configuration.internal;

import org.craftercms.studio.api.v1.exception.ContentNotFoundException;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.exception.InvalidParametersException;
import org.craftercms.studio.api.v2.service.content.ContentService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;

import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.PLUGIN_BASE_PATTERN;

/**
 * Covers how {@link ConfigurationServiceInternalImpl#getPluginFile} maps a plugin id and a path to the file of the site
 * repository (craftersoftware/craftercms#9656):
 * <ul>
 *     <li>for plugins with an id the path is relative to the root of the plugin, so a file at the root, a file in a
 *     {@code type}/{@code name} folder and a file in any other folder are all read;</li>
 *     <li>the {@code (type, name, filename)} signature (the 4.x URL) reads the same file as the path
 *     {@code <type>/<name>/<filename>}, and keeps working without a filename, in which case it requests the folder;</li>
 *     <li>for plugins without an id the root is the plugins folder of the site, so the path must have at least the
 *     {@code type}, the {@code name} and the file (this doesn't apply to the 4.x signature);</li>
 *     <li>with a plugin folder pattern that doesn't end with {@code /${type}/${name}} there is no plugin root, so
 *     {@code <type>/<name>/<file>} paths and the 4.x signature are read with the pattern and other paths are rejected.
 *     The same applies when what is left of the pattern after removing that suffix still has a {@code ${type}} or
 *     {@code ${name}} placeholder, because the root only substitutes the plugin id;</li>
 *     <li>the file must stay inside the root once the path is normalized, whatever the way to leave it (parent
 *     segments, backslashes, a file in the plugins folder shared by every plugin).</li>
 * </ul>
 */
public class ConfigurationServiceInternalImplPluginFileTest {

	private static final String SITE_ID = "editorial";
	private static final String PLUGIN_ID = "org.acme.plugin";
	private static final String ID_ROOT = "/config/studio/static-assets/plugins/org/acme/plugin";
	private static final String NO_ID_ROOT = "/config/studio/plugins";

	private ContentService contentService;
	private StudioConfiguration studioConfiguration;
	private ServicesConfig servicesConfig;
	private ConfigurationServiceInternalImpl service;
	private final Resource resource = new ByteArrayResource(new byte[0]);

	@Before
	public void setUp() throws Exception {
		contentService = mock(ContentService.class);
		studioConfiguration = mock(StudioConfiguration.class);
		servicesConfig = mock(ServicesConfig.class);
		when(studioConfiguration.getProperty(PLUGIN_BASE_PATTERN))
			.thenReturn("/config/studio/static-assets/plugins/${id}/${type}/${name}");
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("/config/studio/plugins/${type}/${name}");
		when(contentService.getContentAsResource(anyString(), anyString())).thenReturn(resource);

		service = new ConfigurationServiceInternalImpl();
		service.setContentService(contentService);
		service.setStudioConfiguration(studioConfiguration);
		service.setServicesConfig(servicesConfig);
	}

	private void assertReads(String expectedPath, String pluginId, String path) throws Exception {
		assertSame(resource, service.getPluginFile(SITE_ID, pluginId, path));
		verify(contentService).getContentAsResource(SITE_ID, expectedPath);
	}

	@Test
	public void fileAtThePluginRootIsRead() throws Exception {
		assertReads(ID_ROOT + "/_studio-runtime-1a2b3c.mjs", PLUGIN_ID, "_studio-runtime-1a2b3c.mjs");
	}

	@Test
	public void fileInAnEntryFolderIsRead() throws Exception {
		assertReads(ID_ROOT + "/control/my-control/dist/index.js", PLUGIN_ID, "control/my-control/dist/index.js");
	}

	@Test
	public void fileInAFolderOutsideTheEntriesIsRead() throws Exception {
		assertReads(ID_ROOT + "/shared/util.mjs", PLUGIN_ID, "shared/util.mjs");
	}

	// A browser resolves 'control/x/index.mjs' importing '../../shared.mjs' to the plugin root, the URL of that import
	// never gets '..' but a client could still send it, and it is fine as long as the file stays in the plugin.
	@Test
	public void parentSegmentsThatStayInsideThePluginAreResolved() throws Exception {
		assertReads(ID_ROOT + "/shared.mjs", PLUGIN_ID, "control/my-control/../../shared.mjs");
	}

	@Test
	public void leadingAndRepeatedSlashesAreIgnored() throws Exception {
		assertReads(ID_ROOT + "/control/my-control/index.js", PLUGIN_ID, "/control//my-control/index.js");
	}

	@Test
	public void typeNameAndFilenameSignatureReadsTheSameFileAsThePath() throws Exception {
		assertSame(resource, service.getPluginFile(SITE_ID, PLUGIN_ID, "control", "my-control", "dist/index.js"));

		verify(contentService).getContentAsResource(SITE_ID, ID_ROOT + "/control/my-control/dist/index.js");
	}

	@Test
	public void typeNameAndFilenameSignatureReadsTheSameFileAsThePathForEveryKindOfPlugin() throws Exception {
		service.getPluginFile(SITE_ID, PLUGIN_ID, "control", "my-control", "/dist/index.js");
		service.getPluginFile(SITE_ID, PLUGIN_ID, "control/my-control/dist/index.js");
		service.getPluginFile(SITE_ID, null, "control", "my-control", "/dist/index.js");
		service.getPluginFile(SITE_ID, null, "control/my-control/dist/index.js");

		verify(contentService, times(2)).getContentAsResource(SITE_ID, ID_ROOT + "/control/my-control/dist/index.js");
		verify(contentService, times(2)).getContentAsResource(SITE_ID, NO_ID_ROOT + "/control/my-control/dist/index.js");
	}

	@Test
	public void typeNameAndFilenameSignatureReadsPluginsWithoutId() throws Exception {
		service.getPluginFile(SITE_ID, null, "control", "my-control", "dist/index.js");
		service.getPluginFile(SITE_ID, "", "control", "my-control", "index.js");

		verify(contentService).getContentAsResource(SITE_ID, NO_ID_ROOT + "/control/my-control/dist/index.js");
		verify(contentService).getContentAsResource(SITE_ID, NO_ID_ROOT + "/control/my-control/index.js");
	}

	@Test
	public void typeNameAndFilenameSignatureRejectsTheFilesOutsideTheEntryFolder() {
		for (String pluginId : new String[] {PLUGIN_ID, null}) {
			assertThrows(InvalidParametersException.class,
				() -> service.getPluginFile(SITE_ID, pluginId, "control", "my-control", "../../../x.js"));
			assertThrows(InvalidParametersException.class,
				() -> service.getPluginFile(SITE_ID, pluginId, "control", "my-control", "../other/x.js"));
		}
		verifyNoInteractions(contentService);
	}

	// The 4.x URL accepted a missing filename and requested the folder of the entry, with or without plugin id. The
	// minimum of segments is a rule of the path signature only.
	@Test
	public void typeNameAndFilenameSignatureWithoutFilenameRequestsTheEntryFolder() throws Exception {
		service.getPluginFile(SITE_ID, PLUGIN_ID, "control", "my-control", null);
		service.getPluginFile(SITE_ID, null, "control", "my-control", null);
		service.getPluginFile(SITE_ID, "", "control", "my-control", "");

		verify(contentService).getContentAsResource(SITE_ID, ID_ROOT + "/control/my-control");
		verify(contentService, times(2)).getContentAsResource(SITE_ID, NO_ID_ROOT + "/control/my-control");
	}

	@Test
	public void pluginWithoutIdReadsFromThePluginsFolder() throws Exception {
		assertReads(NO_ID_ROOT + "/control/my-control/index.js", null, "control/my-control/index.js");
	}

	@Test
	public void pluginWithoutIdUsesThePluginFolderPatternOfTheSite() throws Exception {
		when(servicesConfig.getPluginFolderPattern("other")).thenReturn("/config/studio/ui-plugins/${type}/${name}");

		service.getPluginFile("other", "", "control/my-control/index.js");

		verify(contentService).getContentAsResource("other", "/config/studio/ui-plugins/control/my-control/index.js");
	}

	@Test
	public void pluginWithoutIdNeedsTypeNameAndFile() {
		for (String path : new String[] {"", "index.js", "control", "control/", "control/my-control", "/control/my-control/",
			"control/my-control/../x", "a/b/../c"}) {
			assertThrows(path, InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, null, path));
			assertThrows(path, InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, "", path));
		}
		verifyNoInteractions(contentService);
	}

	@Test
	public void fileOutsideThePluginRootIsRejected() {
		for (String path : new String[] {"../x.js", "../../x.js", "control/../../x.js", "..", "../plugin-sibling/x.js",
			"..\\x.js", "control\\..\\..\\x.js", "control/my-control/../../../../x.js"}) {
			assertThrows(path, InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, PLUGIN_ID, path));
		}
		verifyNoInteractions(contentService);
	}

	@Test
	public void fileOutsideThePluginsFolderIsRejectedForPluginsWithoutId() {
		for (String path : new String[] {"../x/y/z.js", "control/../../x/y/z.js", "../../static-assets/plugins/org/acme/a/b.js",
			"control\\..\\..\\x\\y.js"}) {
			assertThrows(path, InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, null, path));
		}
		verifyNoInteractions(contentService);
	}

	@Test
	public void pluginIdThatIsNotMadeOfNamesIsRejected() {
		for (String pluginId : new String[] {"../..", "a/../..", "a/b", "a\\b", "org..acme", ".acme", "acme.", "."}) {
			assertThrows(pluginId, InvalidParametersException.class,
				() -> service.getPluginFile(SITE_ID, pluginId, "x.js"));
		}
		verifyNoInteractions(contentService);
	}

	@Test
	public void missingFileIsNotFound() throws Exception {
		when(contentService.getContentAsResource(SITE_ID, ID_ROOT + "/missing.js"))
			.thenThrow(new ContentNotFoundException("missing.js", SITE_ID, "not found"));

		assertThrows(ContentNotFoundException.class, () -> service.getPluginFile(SITE_ID, PLUGIN_ID, "missing.js"));
	}

	// Patterns that don't end with /${type}/${name} have no root that can be derived, but the lookup that they always
	// supported (type, name and file replaced in the pattern) must keep working.
	@Test
	public void patternThatDoesNotEndWithTypeAndNameReadsTypeNameAndFilePaths() throws Exception {
		when(studioConfiguration.getProperty(PLUGIN_BASE_PATTERN)).thenReturn("/plugins/${id}/${name}/files/${type}");
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("/plugins/${type}-${name}/dist");

		service.getPluginFile(SITE_ID, PLUGIN_ID, "control/my-control/index.js");
		service.getPluginFile(SITE_ID, PLUGIN_ID, "control", "my-control", "index.js");
		service.getPluginFile(SITE_ID, null, "control/my-control/css/main.css");
		service.getPluginFile(SITE_ID, null, "control", "my-control", "css/main.css");

		verify(contentService, times(2)).getContentAsResource(SITE_ID, "/plugins/org/acme/plugin/my-control/files/control/index.js");
		verify(contentService, times(2)).getContentAsResource(SITE_ID, "/plugins/control-my-control/dist/css/main.css");
	}

	@Test
	public void patternWithTypeOrNameBeforeTheSuffixIsReadWithTypeNameAndFilePaths() throws Exception {
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("/plugins/${type}/${type}/${name}");

		service.getPluginFile(SITE_ID, null, "control/my-control/index.js");
		service.getPluginFile(SITE_ID, null, "control", "my-control", "index.js");

		verify(contentService, times(2)).getContentAsResource(SITE_ID, "/plugins/control/control/my-control/index.js");
		assertThrows(InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, null, "shared.mjs"));
	}

	@Test
	public void patternThatDoesNotEndWithTypeAndNameRejectsPathsWithoutTypeAndName() throws Exception {
		when(studioConfiguration.getProperty(PLUGIN_BASE_PATTERN)).thenReturn("/plugins/${id}/${name}/files/${type}");
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("/plugins/${type}-${name}/dist");

		for (String path : new String[] {"", "index.js", "control/index.js", "control/my-control", "../x/y/z.js"}) {
			assertThrows(path, InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, PLUGIN_ID, path));
			assertThrows(path, InvalidParametersException.class, () -> service.getPluginFile(SITE_ID, null, path));
		}
		verifyNoInteractions(contentService);
	}

	@Test
	public void patternThatDoesNotEndWithTypeAndNameKeepsTheFilesInsideTheEntryFolder() throws Exception {
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("/plugins/${type}-${name}/dist");

		assertThrows(InvalidParametersException.class,
			() -> service.getPluginFile(SITE_ID, null, "control/my-control/../../x/y.js"));
		assertThrows(InvalidParametersException.class,
			() -> service.getPluginFile(SITE_ID, null, "control", "my-control", "../other.js"));
		verifyNoInteractions(contentService);
	}

	@Test
	public void missingPatternIsAConfigurationError() throws Exception {
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("");

		assertThrows(IllegalStateException.class, () -> service.getPluginFile(SITE_ID, null, "a/b/index.js"));
	}

}
