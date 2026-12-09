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

package org.craftercms.studio.controller.web.v1;

import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.service.content.ContentService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.controller.rest.v2.ExceptionHandlers;
import org.craftercms.studio.impl.v2.service.configuration.internal.ConfigurationServiceInternalImpl;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.server.PathContainer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.util.pattern.PathPatternParser;

import java.io.InputStream;
import java.net.URI;
import java.util.List;
import java.util.Properties;
import java.util.stream.Stream;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.PLUGIN_BASE_PATTERN;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Covers the plugin file URLs from the request to the site repository path (craftersoftware/craftercms#9656), using
 * the real {@link PluginController} and {@link ConfigurationServiceInternalImpl} with the repository mocked:
 * <ul>
 *     <li>a file at the root of a plugin, and one in a folder that is not a {@code type}/{@code name} entry, are
 *     served ({@code .../file/{pluginId}/{path}});</li>
 *     <li>the URL with the {@code type}, {@code name} and file after the plugin id and the deprecated 4.x query string
 *     URL read the same repository file;</li>
 *     <li>a plugin without id ({@code _}) needs the {@code type}, the {@code name} and the file, anything shorter is a
 *     400 and nothing is read;</li>
 *     <li>paths that leave the plugin, plain or encoded, are a 400 and nothing is read;</li>
 *     <li>all of those URLs are listed in the URLs that get an ETag and are revalidated.</li>
 * </ul>
 */
public class PluginFileRoutesTest {

	private static final String SITE_ID = "editorial";
	private static final String ID_ROOT = "/config/studio/static-assets/plugins/org/acme/plugin";
	private static final String NO_ID_ROOT = "/config/studio/plugins";

	private ContentService contentService;
	private MockMvc mvc;

	@Before
	public void setUp() throws Exception {
		contentService = mock(ContentService.class);
		StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
		ServicesConfig servicesConfig = mock(ServicesConfig.class);
		when(studioConfiguration.getProperty(PLUGIN_BASE_PATTERN))
			.thenReturn("/config/studio/static-assets/plugins/${id}/${type}/${name}");
		when(servicesConfig.getPluginFolderPattern(SITE_ID)).thenReturn("/config/studio/plugins/${type}/${name}");
		when(contentService.getContentAsResource(anyString(), anyString()))
			.thenReturn(new ByteArrayResource("content".getBytes()));

		ConfigurationServiceInternalImpl configurationService = new ConfigurationServiceInternalImpl();
		configurationService.setContentService(contentService);
		configurationService.setStudioConfiguration(studioConfiguration);
		configurationService.setServicesConfig(servicesConfig);
		mvc = MockMvcBuilders.standaloneSetup(new PluginController(configurationService))
			.setControllerAdvice(new ExceptionHandlers())
			.build();
	}

	private void assertServed(String url, String repositoryPath) throws Exception {
		mvc.perform(get(URI.create(url)))
			.andExpect(status().isOk())
			.andExpect(content().string("content"));
		verify(contentService).getContentAsResource(SITE_ID, repositoryPath);
	}

	private void assertRejected(String url) throws Exception {
		mvc.perform(get(URI.create(url)))
			.andExpect(status().isBadRequest());
		verify(contentService, never()).getContentAsResource(anyString(), anyString());
	}

	// The ETag filter (AntPathMatcher) and the cache interceptor (PathPattern) read the same list of urls
	@Test
	public void everyPluginFileUrlHasAnEtagAndIsRevalidated() throws Exception {
		Properties properties = new Properties();
		try (InputStream is = getClass().getResourceAsStream("/crafter/studio/extension/overlay-config.properties")) {
			properties.load(is);
		}
		String[] patterns = properties.getProperty("crafter.engine.header.etag.include.urls").split(",");
		AntPathMatcher antMatcher = new AntPathMatcher();

		for (String url : List.of("/1/plugin/editorial/file/org.acme.plugin/_studio-runtime-1a2b3c.mjs",
			"/1/plugin/editorial/file/org.acme.plugin/control/my-control/index.js",
			"/1/plugin/editorial/file/_/control/my-control/index.js", "/1/plugin/file")) {
			assertTrue(url, Stream.of(patterns).anyMatch(pattern -> antMatcher.match(pattern, url)));
			assertTrue(url, Stream.of(patterns).anyMatch(pattern ->
				PathPatternParser.defaultInstance.parse(pattern).matches(PathContainer.parsePath(url))));
		}
	}

	@Test
	public void fileAtThePluginRootIsServed() throws Exception {
		assertServed("/1/plugin/editorial/file/org.acme.plugin/_studio-runtime-1a2b3c.mjs",
			ID_ROOT + "/_studio-runtime-1a2b3c.mjs");
	}

	@Test
	public void fileInAFolderOutsideTheEntriesIsServed() throws Exception {
		assertServed("/1/plugin/editorial/file/org.acme.plugin/shared/chunks/util.mjs",
			ID_ROOT + "/shared/chunks/util.mjs");
	}

	// An entry that imports '../../_studio-runtime-<hash>.mjs' makes the browser request this URL
	@Test
	public void importFromAnEntryReachesTheRootOfThePlugin() throws Exception {
		URI entry = URI.create("http://localhost/studio/1/plugin/editorial/file/org.acme.plugin/control/my-control/index.mjs");
		URI shared = entry.resolve("../../_studio-runtime-1a2b3c.mjs");

		assertServed(shared.getPath().replace("/studio", ""), ID_ROOT + "/_studio-runtime-1a2b3c.mjs");
	}

	@Test
	public void allUrlFormsOfAnEntryFileReadTheSameRepositoryFile() throws Exception {
		String expected = ID_ROOT + "/control/my-control/dist/index.js";

		mvc.perform(get("/1/plugin/editorial/file/org.acme.plugin/control/my-control/dist/index.js"))
			.andExpect(status().isOk());
		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", "control")
				.param("name", "my-control")
				.param("filename", "dist/index.js")
				.param("pluginId", "org.acme.plugin"))
			.andExpect(status().isOk());

		verify(contentService, times(2)).getContentAsResource(SITE_ID, expected);
		verifyNoMoreInteractions(contentService);
	}

	@Test
	public void pluginWithoutIdIsReadFromThePluginsFolder() throws Exception {
		assertServed("/1/plugin/editorial/file/_/control/my-control/dist/index.js",
			NO_ID_ROOT + "/control/my-control/dist/index.js");
	}

	@Test
	public void legacyUrlWithoutPluginIdReadsTheSameFileAsTheUnderscoreUrl() throws Exception {
		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", "control")
				.param("name", "my-control")
				.param("filename", "index.js"))
			.andExpect(status().isOk());

		verify(contentService).getContentAsResource(SITE_ID, NO_ID_ROOT + "/control/my-control/index.js");
	}

	@Test
	public void pluginWithoutIdWithFewerThanThreeSegmentsIsRejected() throws Exception {
		for (String path : List.of("index.js", "control/index.js", "control/my-control", "control/my-control/")) {
			assertRejected("/1/plugin/editorial/file/_/" + path);
		}
		assertRejected("/1/plugin/editorial/file/_");
		verifyNoInteractions(contentService);
	}

	@Test
	public void pathsThatLeaveThePluginAreRejected() throws Exception {
		for (String path : List.of("../x.js", "control/../../x.js", "%2e%2e/%2e%2e/x.js", "control/%2e%2e/%2e%2e/x.js",
			"..%5cx.js", "control%5c..%5c..%5cx.js")) {
			assertRejected("/1/plugin/editorial/file/org.acme.plugin/" + path);
			assertRejected("/1/plugin/editorial/file/_/" + path);
		}
		verifyNoInteractions(contentService);
	}

}
