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

import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.LoggerContext;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Property;
import org.craftercms.studio.api.v1.exception.ContentNotFoundException;
import org.craftercms.studio.api.v2.exception.InvalidParametersException;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.controller.rest.v2.ExceptionHandlers;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Covers the plugin file URLs served by {@link PluginController} (craftersoftware/craftercms#9656):
 * <ul>
 *     <li>the path form {@code /1/plugin/{siteId}/file/{pluginId|_}/{path}} passes the decoded path, relative to the
 *     root of the plugin, to the configuration service. That includes files at the plugin root (shared chunks), files
 *     in the {@code type}/{@code name} folders and nested files, so the relative imports and CSS assets of a file
 *     resolve against its own folder. {@code _} is mapped to a plugin without an id. Scripts are served as
 *     {@code application/javascript} ({@code .mjs} is mapped in {@code META-INF/mime.types}), whatever the case of
 *     their extension, while other files keep their type;</li>
 *     <li>paths with traversal sequences (plain, encoded, backslashes), drive letters or control characters are
 *     rejected with a 400 before reaching the configuration service;</li>
 *     <li>the deprecated 4.x query string URL {@code /1/plugin/file?siteId=...} still reads the file with the
 *     {@code type}, {@code name} and {@code filename} arguments, and logs a deprecation warning only once per
 *     plugin.</li>
 * </ul>
 * The service is mocked here: the resolution of the plugin root and the 400 for paths that leave it are covered by
 * {@code ConfigurationServiceInternalImplPluginFileTest} and {@code PluginFileRoutesTest}. The requests go through a
 * standalone MVC setup, so the mapping and the extraction of the file path are the real ones. The annotation based
 * validation of the other parameters is applied by the MVC layer of the running application and is not covered here.
 */
public class PluginControllerTest {

	private static final String SITE_ID = "editorial";
	private static final String PLUGIN_ID = "org.acme.plugin";
	private static final String TYPE = "control";
	private static final String NAME = "my-control";
	private static final String PLUGIN_URL = "/1/plugin/editorial/file/org.acme.plugin/";
	private static final String PLUGIN_PATH = PLUGIN_URL + "control/my-control/";
	private static final String ENTRY = "control/my-control/";

	private ConfigurationService configurationService;
	private MockMvc mvc;
	private WarningAppender warnings;

	@Before
	public void setUp() {
		configurationService = mock(ConfigurationService.class);
		mvc = MockMvcBuilders.standaloneSetup(new PluginController(configurationService))
			.setControllerAdvice(new ExceptionHandlers())
			.build();
		warnings = new WarningAppender();
		warnings.start();
		LoggerContext.getContext(false).getConfiguration().getLoggerConfig(PluginController.class.getName())
			.addAppender(warnings, Level.WARN, null);
	}

	@After
	public void tearDown() {
		LoggerContext.getContext(false).getConfiguration().getLoggerConfig(PluginController.class.getName())
			.removeAppender(warnings.getName());
		warnings.stop();
	}

	private void givenFile(String pluginId, String path, String content) throws Exception {
		when(configurationService.getPluginFile(SITE_ID, pluginId, path))
			.thenReturn(new ByteArrayResource(content.getBytes(StandardCharsets.UTF_8)));
	}

	private void givenLegacyFile(String pluginId, String filename, String content) throws Exception {
		when(configurationService.getPluginFile(SITE_ID, pluginId, TYPE, NAME, filename))
			.thenReturn(new ByteArrayResource(content.getBytes(StandardCharsets.UTF_8)));
	}

	@Test
	public void nestedFileIsResolvedFromThePath() throws Exception {
		givenFile(PLUGIN_ID, ENTRY + "dist/assets/chunk.mjs", "export default 1;");

		mvc.perform(get(PLUGIN_PATH + "dist/assets/chunk.mjs"))
			.andExpect(status().isOk())
			.andExpect(content().string("export default 1;"));

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, ENTRY + "dist/assets/chunk.mjs");
	}

	@Test
	public void fileAtThePluginRootIsResolved() throws Exception {
		givenFile(PLUGIN_ID, "_studio-runtime-1a2b3c.mjs", "export const runtime = 1;");

		mvc.perform(get(PLUGIN_URL + "_studio-runtime-1a2b3c.mjs"))
			.andExpect(status().isOk())
			.andExpect(content().contentType("application/javascript"))
			.andExpect(content().string("export const runtime = 1;"));

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, "_studio-runtime-1a2b3c.mjs");
	}

	@Test
	public void fileInAFolderOutsideTheEntriesIsResolved() throws Exception {
		givenFile(PLUGIN_ID, "shared/chunks/util.mjs", "");

		mvc.perform(get(PLUGIN_URL + "shared/chunks/util.mjs"))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, "shared/chunks/util.mjs");
	}

	@Test
	public void underscoreStandsForAPluginWithoutId() throws Exception {
		givenFile(null, ENTRY + "dist/index.js", "console.log(1);");

		mvc.perform(get("/1/plugin/editorial/file/_/control/my-control/dist/index.js"))
			.andExpect(status().isOk())
			.andExpect(content().string("console.log(1);"));

		verify(configurationService).getPluginFile(SITE_ID, null, ENTRY + "dist/index.js");
	}

	@Test
	public void scriptsAreServedAsApplicationJavascript() throws Exception {
		// Upper-case extensions too: the MIME table only lists lower-case ones
		for (String file : List.of("index.js", "chunk.mjs", "index.JS", "chunk.MJS")) {
			givenFile(PLUGIN_ID, ENTRY + file, "");
			mvc.perform(get(PLUGIN_PATH + file))
				.andExpect(status().isOk())
				.andExpect(content().contentType("application/javascript"));
		}
	}

	@Test
	public void otherFilesKeepTheirContentType() throws Exception {
		givenFile(PLUGIN_ID, ENTRY + "style/main.css", "");
		givenFile(PLUGIN_ID, ENTRY + "craftercms-plugin.json", "{}");
		givenFile(PLUGIN_ID, ENTRY + "img/logo.svg", "");

		mvc.perform(get(PLUGIN_PATH + "style/main.css"))
			.andExpect(content().contentType("text/css"));
		mvc.perform(get(PLUGIN_PATH + "craftercms-plugin.json"))
			.andExpect(content().contentType("application/json"));
		mvc.perform(get(PLUGIN_PATH + "img/logo.svg"))
			.andExpect(content().contentType("image/svg+xml"));
	}

	@Test
	public void missingFileReturnsNotFound() throws Exception {
		when(configurationService.getPluginFile(SITE_ID, PLUGIN_ID, ENTRY + "missing.js"))
			.thenThrow(new ContentNotFoundException("missing.js", SITE_ID, "not found"));

		mvc.perform(get(PLUGIN_PATH + "missing.js"))
			.andExpect(status().isNotFound());
	}

	@Test
	public void pathRejectedByTheServiceReturnsBadRequest() throws Exception {
		when(configurationService.getPluginFile(SITE_ID, null, "index.js"))
			.thenThrow(new InvalidParametersException("not inside the plugin"));

		mvc.perform(get("/1/plugin/editorial/file/_/index.js"))
			.andExpect(status().isBadRequest());
	}

	@Test
	public void traversalIsRejected() throws Exception {
		List<String> paths = List.of(
			"dist/../../../secret.js",
			"../secret.js",
			"../../secret.js",
			"dist/..",
			"%2e%2e/secret.js",
			"dist/%2e%2e/%2e%2e/secret.js",
			"%2e%2e/%2e%2e/secret.js",
			"..%5csecret.js",
			"dist%5c..%5c..%5csecret.js",
			"dist%5Csecret.js",
			"C:/secret.js",
			"dist/%00.js"
		);

		for (String path : List.of("", ENTRY)) {
			for (String traversal : paths) {
				mvc.perform(get(URI.create(PLUGIN_URL + path + traversal)))
					.andExpect(status().isBadRequest());
			}
		}

		verifyNoInteractions(configurationService);
	}

	@Test
	public void absolutePathIsReadInsideThePluginFolder() throws Exception {
		givenFile(PLUGIN_ID, "etc/passwd", "");

		mvc.perform(get(URI.create(PLUGIN_URL + "/etc/passwd")))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, "etc/passwd");
	}

	@Test
	public void traversalInThePluginIdIsRejected() throws Exception {
		mvc.perform(get(URI.create("/1/plugin/editorial/file/%2e%2e/control/my-control/index.js")))
			.andExpect(status().isBadRequest());
		mvc.perform(get(URI.create("/1/plugin/editorial/file/..%5c..%5cother/control/my-control/index.js")))
			.andExpect(status().isBadRequest());

		verifyNoInteractions(configurationService);
	}

	@Test
	public void emptyFilePathIsRejected() throws Exception {
		mvc.perform(get(PLUGIN_URL))
			.andExpect(status().isBadRequest());
		mvc.perform(get("/1/plugin/editorial/file/org.acme.plugin"))
			.andExpect(status().isBadRequest());

		verifyNoInteractions(configurationService);
	}

	@Test
	public void encodedCharactersAreDecodedBeforeReadingTheFile() throws Exception {
		givenFile(PLUGIN_ID, ENTRY + "dist/my file.js", "");

		mvc.perform(get(URI.create(PLUGIN_PATH + "dist/my%20file.js")))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, ENTRY + "dist/my file.js");
	}

	@Test
	public void legacyUrlStillResolvesTheFile() throws Exception {
		givenLegacyFile(PLUGIN_ID, "dist/index.js", "console.log(1);");

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("filename", "dist/index.js")
				.param("pluginId", PLUGIN_ID))
			.andExpect(status().isOk())
			.andExpect(content().contentType("application/javascript"))
			.andExpect(content().string("console.log(1);"));

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "dist/index.js");
	}

	// The filename is optional in the 4.x URL and the lookup finds the folder of the entry, which is not a file that can
	// be served (it has no content type either), so the response is a 404 and not an error
	@Test
	public void legacyUrlWithoutFilenameThatFindsTheFolderIsNotFound() throws Exception {
		givenLegacyFile(PLUGIN_ID, null, "folder");

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("pluginId", PLUGIN_ID))
			.andExpect(status().isNotFound());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, null);
	}

	@Test
	public void legacyUrlWithoutFilenameForAMissingFolderIsNotFound() throws Exception {
		when(configurationService.getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, null))
			.thenThrow(new ContentNotFoundException("/folder", SITE_ID, "not found"));

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("pluginId", PLUGIN_ID))
			.andExpect(status().isNotFound());
	}

	@Test
	public void legacyUrlWithoutPluginIdResolvesTheFile() throws Exception {
		givenLegacyFile(null, "index.js", "console.log(1);");

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("filename", "index.js"))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, null, TYPE, NAME, "index.js");
	}

	@Test
	public void legacyUrlWarnsOncePerPlugin() throws Exception {
		givenLegacyFile(PLUGIN_ID, "index.js", "");
		givenLegacyFile(PLUGIN_ID, "other.js", "");
		givenLegacyFile(null, "index.js", "");

		for (String file : List.of("index.js", "other.js", "index.js")) {
			mvc.perform(get("/1/plugin/file")
					.param("siteId", SITE_ID)
					.param("type", TYPE)
					.param("name", NAME)
					.param("filename", file)
					.param("pluginId", PLUGIN_ID))
				.andExpect(status().isOk());
		}
		assertEquals(1, warnings.messages.size());
		assertTrue(warnings.messages.get(0).contains("deprecated"));
		assertTrue(warnings.messages.get(0).contains("6.0"));
		assertTrue(warnings.messages.get(0).contains(PLUGIN_ID));

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("filename", "index.js"))
			.andExpect(status().isOk());
		assertEquals(2, warnings.messages.size());
	}

	@Test
	public void legacyUrlDoesNotWarnWhenTheFileIsNotFound() throws Exception {
		when(configurationService.getPluginFile(any(), any(), any(), any(), any()))
			.thenThrow(new ContentNotFoundException("missing.js", SITE_ID, "not found"));

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("filename", "missing.js"))
			.andExpect(status().isNotFound());

		assertEquals(0, warnings.messages.size());
	}

	@Test
	public void pathFormDoesNotWarn() throws Exception {
		givenFile(PLUGIN_ID, ENTRY + "index.js", "");

		mvc.perform(get(PLUGIN_PATH + "index.js")).andExpect(status().isOk());

		assertEquals(0, warnings.messages.size());
	}

	/**
	 * Collects the formatted message of the warnings logged by the controller
	 */
	private static class WarningAppender extends AbstractAppender {

		private final List<String> messages = new CopyOnWriteArrayList<>();

		WarningAppender() {
			super("PluginControllerTestWarnings", null, null, true, Property.EMPTY_ARRAY);
		}

		@Override
		public void append(LogEvent event) {
			if (event.getLevel() == Level.WARN) {
				messages.add(event.getMessage().getFormattedMessage());
			}
		}
	}

}
