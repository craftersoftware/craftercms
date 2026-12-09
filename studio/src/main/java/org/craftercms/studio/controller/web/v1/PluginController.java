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

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.apache.commons.io.FilenameUtils;
import org.craftercms.commons.validation.ValidationException;
import org.craftercms.commons.validation.annotations.param.ValidExistingContentPath;
import org.craftercms.commons.validation.annotations.param.ValidSiteId;
import org.craftercms.commons.validation.annotations.param.ValidateSecurePathParam;
import org.craftercms.commons.validation.validators.impl.EsapiValidator;
import org.craftercms.commons.validation.validators.impl.NoTagsValidator;
import org.craftercms.commons.validation.validators.impl.SecurePathValidator;
import org.craftercms.studio.api.v1.exception.ContentNotFoundException;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v2.exception.InvalidParametersException;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.utils.StudioUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.util.UriUtils;

import java.beans.ConstructorProperties;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.apache.commons.lang3.StringUtils.isEmpty;
import static org.apache.commons.lang3.Strings.CI;
import static org.craftercms.commons.validation.annotations.param.EsapiValidationType.CONTENT_PATH_READ;
import static org.craftercms.studio.controller.rest.ValidationUtils.validateValue;

/**
 * Controller that provides the UI with plugin related files.
 *
 * <p>Plugin files are served from a path that mirrors the file's location inside the plugin
 * ({@code /1/plugin/{siteId}/file/{pluginId}/{type}/{name}/{file path}}), instead of passing the file as a query
 * parameter. A browser resolves the relative references inside a file (ES module imports such as
 * {@code import './chunk.mjs'}, CSS {@code url(...)} assets, source maps) against the folder of the file's own URL, so
 * only when the URL path is the file path do those references reach sibling files of the same plugin.
 * See <a href="https://github.com/craftersoftware/craftercms/issues/9656">craftersoftware/craftercms#9656</a>.</p>
 *
 * <p>Plugin file URLs are listed in {@code crafter.engine.header.etag.include.urls} (see
 * {@code overlay-config.properties}) so they are served with an ETag and revalidated by the browser. Authentication is
 * enforced by the catch-all rule of the web security chain.</p>
 *
 * @author joseross
 * @since 4.0
 */
@RestController
@RequestMapping(PluginController.BASE_PATH)
public class PluginController {

	public static final String BASE_PATH = "/1/plugin";

	private static final Logger logger = LoggerFactory.getLogger(PluginController.class);

	/**
	 * Value of the {@code pluginId} path segment for plugins that were installed without an id. The path form can't
	 * leave the segment empty because the remaining segments would shift.
	 */
	public static final String NO_PLUGIN_ID = "_";

	/**
	 * Path of the path form endpoint (relative to {@link #BASE_PATH}). The trailing wildcard is the file path, which
	 * can include subfolders.
	 */
	private static final String FILE_PATH_MAPPING = "/{siteId}/file/{pluginId}/{type}/{name}/**";

	/**
	 * Scripts are always served as {@code text/javascript}. Browsers refuse to load ES modules served with any other
	 * JavaScript MIME type or with {@code application/octet-stream}, which is what the generic MIME type lookup returns
	 * for {@code .mjs}.
	 */
	private static final String JAVASCRIPT_MIME_TYPE = "text/javascript";

	private static final AntPathMatcher pathMatcher = new AntPathMatcher();

	/**
	 * The configuration service
	 */
	protected final ConfigurationService configurationService;

	/**
	 * Plugins for which the deprecation of the query string URL was already logged
	 */
	private final Set<String> warnedLegacyPlugins = ConcurrentHashMap.newKeySet();

	@ConstructorProperties({"configurationService"})
	public PluginController(ConfigurationService configurationService) {
		this.configurationService = configurationService;
	}

	/**
	 * Returns a single file for a given plugin.
	 *
	 * <p>The file path is everything after the plugin {@code name}, so
	 * {@code /1/plugin/mysite/file/org.acme.plugin/control/my-control/dist/chunk.mjs} returns {@code dist/chunk.mjs}.
	 * Use {@value #NO_PLUGIN_ID} as {@code pluginId} for plugins without an id.</p>
	 */
	@Valid
	@GetMapping(FILE_PATH_MAPPING)
	public ResponseEntity<Resource> getPluginFile(@ValidSiteId @PathVariable String siteId,
						      @PathVariable String pluginId,
						      @ValidExistingContentPath @ValidateSecurePathParam @PathVariable String type,
						      @ValidExistingContentPath @ValidateSecurePathParam @PathVariable String name,
						      HttpServletRequest request)
		throws ContentNotFoundException, SiteNotFoundException, ValidationException, InvalidParametersException {
		// Neither the file path (a wildcard) nor the plugin id (it can be the placeholder, which is shorter than what a
		// content path allows) can be validated through annotations like the other parameters
		String realPluginId = NO_PLUGIN_ID.equals(pluginId) ? null : pluginId;
		if (realPluginId != null) {
			validatePath("pluginId", realPluginId);
		}
		String filename = getFilePath(request);
		if (isEmpty(filename)) {
			throw new InvalidParametersException("The file path is required");
		}
		validatePath("filename", filename);

		return readPluginFile(siteId, realPluginId, type, name, filename);
	}

	/**
	 * Returns a single file for a given plugin, using the query string URL that was available in 4.x.
	 *
	 * @deprecated Use {@link #getPluginFile(String, String, String, String, HttpServletRequest)}, which allows plugin
	 * files to reference each other with relative URLs. This is kept for the plugins and bookmarks that still use the
	 * 4.x URL and will be removed in 6.0.
	 */
	@Deprecated(since = "5.0.0", forRemoval = true)
	@Valid
	@GetMapping("/file")
	public ResponseEntity<Resource> getPluginFileLegacy(@ValidSiteId @RequestParam String siteId,
							    @ValidExistingContentPath @ValidateSecurePathParam @RequestParam String type,
							    @ValidExistingContentPath @ValidateSecurePathParam @RequestParam String name,
							    @ValidExistingContentPath @ValidateSecurePathParam @RequestParam(required = false) String filename,
							    @ValidExistingContentPath @ValidateSecurePathParam String pluginId)
		throws ContentNotFoundException, SiteNotFoundException {
		ResponseEntity<Resource> response = readPluginFile(siteId, pluginId, type, name, filename);
		// Only plugins that exist are logged, so requests with arbitrary values can't grow the set of warned plugins
		if (warnedLegacyPlugins.add(String.join("/", String.valueOf(pluginId), type, name))) {
			logger.warn("The plugin file URL '/1/plugin/file?siteId=...&type=...&name=...&filename=...' is deprecated " +
				"and will be removed in 6.0, it was used for plugin '{}' (type '{}', name '{}'). Use " +
				"'/1/plugin/{siteId}/file/{pluginId}/{type}/{name}/{filename}' instead ('{}' for plugins without an id)",
				isEmpty(pluginId) ? NO_PLUGIN_ID : pluginId, type, name, NO_PLUGIN_ID);
		}
		return response;
	}

	/**
	 * Reads the plugin file shared by both URL forms
	 *
	 * @param pluginId the id of the plugin, null or empty for plugins installed without one
	 */
	private ResponseEntity<Resource> readPluginFile(String siteId, String pluginId, String type, String name,
							String filename)
		throws ContentNotFoundException, SiteNotFoundException {
		Resource resource = configurationService.getPluginFile(siteId, pluginId, type, name, filename);

		return ResponseEntity
			.ok()
			.header(HttpHeaders.CONTENT_TYPE, getContentType(filename))
			.body(resource);
	}

	private String getContentType(String filename) {
		if (CI.equalsAny(FilenameUtils.getExtension(filename), "js", "mjs")) {
			return JAVASCRIPT_MIME_TYPE;
		}
		return StudioUtils.getMimeType(filename);
	}

	/**
	 * Gets the part of the requested path that matched the trailing wildcard of the path form URL, decoded.
	 *
	 * <p>The request attribute holds the path as it was sent, so a traversal sequence sent encoded (like
	 * {@code %2e%2e}) is only visible to the validations after decoding it.</p>
	 */
	private String getFilePath(HttpServletRequest request) throws InvalidParametersException {
		String path = (String) request.getAttribute(HandlerMapping.PATH_WITHIN_HANDLER_MAPPING_ATTRIBUTE);
		try {
			return UriUtils.decode(pathMatcher.extractPathWithinPattern(BASE_PATH + FILE_PATH_MAPPING, path), UTF_8);
		} catch (IllegalArgumentException e) {
			throw new InvalidParametersException("The file path is not valid", e);
		}
	}

	/**
	 * Applies to a path the same validations that {@link ValidExistingContentPath} applies to the other parameters
	 */
	private void validatePath(String key, String value) throws ValidationException {
		validateValue(new NoTagsValidator(), value, key);
		validateValue(new SecurePathValidator(), value, key);
		validateValue(new EsapiValidator(CONTENT_PATH_READ), value, key);
	}

}
