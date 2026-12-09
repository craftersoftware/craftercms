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
 *     <li>the path form {@code /1/plugin/{siteId}/file/{pluginId|_}/{type}/{name}/{file path}} resolves nested files
 *     (so the relative imports and CSS assets of a file resolve against its own folder), maps {@code _} to a plugin
 *     without an id and serves scripts as {@code text/javascript} while keeping the type of other files;</li>
 *     <li>file paths with traversal sequences (plain, encoded, backslashes) are rejected with a 400 before reaching
 *     the configuration service;</li>
 *     <li>the deprecated 4.x query string URL {@code /1/plugin/file?siteId=...} still resolves the same file and logs
 *     a deprecation warning only once per plugin.</li>
 * </ul>
 * The requests go through a standalone MVC setup, so the mapping and the extraction of the file path are the real
 * ones. The annotation based validation of the other parameters is applied by the MVC layer of the running application
 * and is not covered here.
 */
public class PluginControllerTest {

	private static final String SITE_ID = "editorial";
	private static final String PLUGIN_ID = "org.acme.plugin";
	private static final String TYPE = "control";
	private static final String NAME = "my-control";
	private static final String PLUGIN_PATH = "/1/plugin/editorial/file/org.acme.plugin/control/my-control/";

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

	private void givenFile(String pluginId, String filename, String content) throws Exception {
		when(configurationService.getPluginFile(SITE_ID, pluginId, TYPE, NAME, filename))
			.thenReturn(new ByteArrayResource(content.getBytes(StandardCharsets.UTF_8)));
	}

	@Test
	public void nestedFileIsResolvedFromThePath() throws Exception {
		givenFile(PLUGIN_ID, "dist/assets/chunk.mjs", "export default 1;");

		mvc.perform(get(PLUGIN_PATH + "dist/assets/chunk.mjs"))
			.andExpect(status().isOk())
			.andExpect(content().string("export default 1;"));

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "dist/assets/chunk.mjs");
	}

	@Test
	public void fileAtThePluginRootIsResolved() throws Exception {
		givenFile(PLUGIN_ID, "index.js", "console.log(1);");

		mvc.perform(get(PLUGIN_PATH + "index.js"))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "index.js");
	}

	@Test
	public void underscoreStandsForAPluginWithoutId() throws Exception {
		givenFile(null, "dist/index.js", "console.log(1);");

		mvc.perform(get("/1/plugin/editorial/file/_/control/my-control/dist/index.js"))
			.andExpect(status().isOk())
			.andExpect(content().string("console.log(1);"));

		verify(configurationService).getPluginFile(SITE_ID, null, TYPE, NAME, "dist/index.js");
	}

	@Test
	public void scriptsAreServedAsTextJavascript() throws Exception {
		givenFile(PLUGIN_ID, "index.js", "");
		givenFile(PLUGIN_ID, "chunk.mjs", "");
		givenFile(PLUGIN_ID, "UPPER.JS", "");

		for (String file : List.of("index.js", "chunk.mjs", "UPPER.JS")) {
			mvc.perform(get(PLUGIN_PATH + file))
				.andExpect(status().isOk())
				.andExpect(content().contentType("text/javascript"));
		}
	}

	@Test
	public void otherFilesKeepTheirContentType() throws Exception {
		givenFile(PLUGIN_ID, "style/main.css", "");
		givenFile(PLUGIN_ID, "craftercms-plugin.json", "{}");
		givenFile(PLUGIN_ID, "img/logo.svg", "");

		mvc.perform(get(PLUGIN_PATH + "style/main.css"))
			.andExpect(content().contentType("text/css"));
		mvc.perform(get(PLUGIN_PATH + "craftercms-plugin.json"))
			.andExpect(content().contentType("application/json"));
		mvc.perform(get(PLUGIN_PATH + "img/logo.svg"))
			.andExpect(content().contentType("image/svg+xml"));
	}

	@Test
	public void missingFileReturnsNotFound() throws Exception {
		when(configurationService.getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "missing.js"))
			.thenThrow(new ContentNotFoundException("missing.js", SITE_ID, "not found"));

		mvc.perform(get(PLUGIN_PATH + "missing.js"))
			.andExpect(status().isNotFound());
	}

	@Test
	public void traversalIsRejected() throws Exception {
		List<String> paths = List.of(
			"dist/../../../secret.js",
			"../secret.js",
			"dist/..",
			"%2e%2e/secret.js",
			"dist/%2e%2e/%2e%2e/secret.js",
			"..%5csecret.js",
			"dist%5c..%5c..%5csecret.js",
			"dist%5Csecret.js",
			"C:/secret.js",
			"dist/%00.js"
		);

		for (String path : paths) {
			mvc.perform(get(URI.create(PLUGIN_PATH + path)))
				.andExpect(status().isBadRequest());
		}

		verifyNoInteractions(configurationService);
	}

	@Test
	public void absolutePathIsReadInsideThePluginFolder() throws Exception {
		givenFile(PLUGIN_ID, "etc/passwd", "");

		mvc.perform(get(URI.create(PLUGIN_PATH + "/etc/passwd")))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "etc/passwd");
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
		mvc.perform(get(PLUGIN_PATH))
			.andExpect(status().isBadRequest());

		verifyNoInteractions(configurationService);
	}

	@Test
	public void encodedCharactersAreDecodedBeforeReadingTheFile() throws Exception {
		givenFile(PLUGIN_ID, "dist/my file.js", "");

		mvc.perform(get(URI.create(PLUGIN_PATH + "dist/my%20file.js")))
			.andExpect(status().isOk());

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "dist/my file.js");
	}

	@Test
	public void legacyUrlStillResolvesTheFile() throws Exception {
		givenFile(PLUGIN_ID, "dist/index.js", "console.log(1);");

		mvc.perform(get("/1/plugin/file")
				.param("siteId", SITE_ID)
				.param("type", TYPE)
				.param("name", NAME)
				.param("filename", "dist/index.js")
				.param("pluginId", PLUGIN_ID))
			.andExpect(status().isOk())
			.andExpect(content().contentType("text/javascript"))
			.andExpect(content().string("console.log(1);"));

		verify(configurationService).getPluginFile(SITE_ID, PLUGIN_ID, TYPE, NAME, "dist/index.js");
	}

	@Test
	public void legacyUrlWithoutPluginIdResolvesTheFile() throws Exception {
		givenFile(null, "index.js", "console.log(1);");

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
		givenFile(PLUGIN_ID, "index.js", "");
		givenFile(PLUGIN_ID, "other.js", "");
		givenFile(null, "index.js", "");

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
		givenFile(PLUGIN_ID, "index.js", "");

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
