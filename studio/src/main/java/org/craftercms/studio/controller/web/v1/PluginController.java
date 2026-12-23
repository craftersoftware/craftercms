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
import org.craftercms.commons.validation.ValidationException;
import org.craftercms.commons.validation.annotations.param.ValidExistingContentPath;
import org.craftercms.commons.validation.annotations.param.ValidSiteId;
import org.craftercms.commons.validation.annotations.param.ValidateSecurePathParam;
import org.craftercms.commons.validation.validators.impl.EsapiValidator;
import org.craftercms.commons.validation.validators.impl.NoTagsValidator;
import org.craftercms.commons.validation.validators.impl.SecurePathValidator;
import org.craftercms.commons.validation.validators.impl.StringValidator;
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
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Collections.emptyList;
import static org.apache.commons.lang3.StringUtils.isEmpty;
import static org.craftercms.commons.validation.annotations.param.EsapiValidationType.CONTENT_PATH_READ;
import static org.craftercms.studio.controller.rest.ValidationUtils.validateValue;

/**
 * Controller that provides the UI with plugin related files.
 *
 * <p>Plugin files are served from a path that mirrors the file's location inside the plugin
 * ({@code /1/plugin/{siteId}/file/{pluginId}/{file path}}), instead of passing the file as a query parameter. A
 * browser resolves the relative references inside a file (ES module imports such as {@code import './chunk.mjs'}, CSS
 * {@code url(...)} assets, source maps) against the folder of the file's own URL, so only when the URL path is the file
 * path do those references reach sibling files of the same plugin.</p>
 *
 * <p>The file path is relative to the root folder of the plugin, not to a {@code type}/{@code name} folder (for example
 * {@code control/my-control/index.js}): entries import by relative path chunks that are shared between them or loaded
 * lazily, and those live outside of the entry folders (#9656). A plugin has a root folder only when the plugin folder
 * pattern ({@code studio.configuration.plugin.base.pattern}) ends in {@code /${type}/${name}}, as the default does; with
 * another pattern only paths that start with the {@code type} and the {@code name} can be read, also for plugins with
 * an id.</p>
 *
 * <p>Plugin file URLs are listed in {@code crafter.engine.header.etag.include.urls} (see
 * {@code overlay-config.properties}) so they are served with an ETag and revalidated by the browser. Authentication is
 * enforced by the catch-all rule of the web security chain.</p>
 *
 * <p>See <a href="https://github.com/craftersoftware/craftercms/issues/9656">craftersoftware/craftercms#9656</a>.</p>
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
	 * Value of the {@code pluginId} path segment for plugins installed without an id (the segment can't be left empty,
	 * the others would shift). They have no root of their own: their {@code type}/{@code name} folders are in the
	 * plugin folder pattern of the site, so the path must include the {@code type}, the {@code name} and the file.
	 */
	public static final String NO_PLUGIN_ID = "_";

	/**
	 * Path of the path form endpoint (relative to {@link #BASE_PATH}). The trailing wildcard is the file path, relative
	 * to the root of the plugin, which can include subfolders. {@code siteId} goes first, like in the other Studio
	 * routes ({@code /api/2/plugin/{siteId}/script/**}).
	 */
	private static final String FILE_PATH_MAPPING = "/{siteId}/file/{pluginId}/**";

	/**
	 * Matches a path segment that starts with a drive letter ({@code C:}). {@link SecurePathValidator} only rejects
	 * that at the beginning of the path.
	 */
	private static final String DRIVE_SEGMENT_REGEX = "(^|/)[A-Za-z]:";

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
	 * <p>The file path is everything after the {@code pluginId}, relative to the root folder of the plugin, so
	 * {@code /1/plugin/mysite/file/org.acme.plugin/control/my-control/dist/chunk.mjs} returns
	 * {@code control/my-control/dist/chunk.mjs} and {@code /1/plugin/mysite/file/org.acme.plugin/shared-1a2b.mjs}
	 * returns a file at the root of the plugin. Use {@value #NO_PLUGIN_ID} as {@code pluginId} for plugins without an
	 * id, in which case the path must start with the {@code type} and the {@code name} of the plugin.</p>
	 */
	@Valid
	@GetMapping(FILE_PATH_MAPPING)
	public ResponseEntity<Resource> getPluginFile(@ValidSiteId @PathVariable String siteId,
						      @PathVariable String pluginId,
						      HttpServletRequest request)
		throws ContentNotFoundException, SiteNotFoundException, ValidationException, InvalidParametersException {
		// Neither the file path (a wildcard) nor the plugin id (it can be the placeholder, which is shorter than what a
		// content path allows) can be validated through annotations like the other parameters
		// '_' is a plugin without id, which the service reads with the plugin folder pattern of the site
		String realPluginId = NO_PLUGIN_ID.equals(pluginId) ? null : pluginId;
		if (realPluginId != null) {
			validatePath("pluginId", realPluginId);
		}
		String path = getFilePath(request);
		if (isEmpty(path)) {
			throw new InvalidParametersException("The file path is required");
		}
		validatePath("path", path);

		// The plugin id is not checked against the installed plugins, so a short id like 'org' reaches the files of the
		// 'org.*' plugins. That is accepted: same site, same permission check and files that are already readable.
		// The service makes sure that the path doesn't leave the root folder of the plugin.
		Resource resource = configurationService.getPluginFile(siteId, realPluginId, path);

		return createResponse(resource, path);
	}

	/**
	 * Returns a single file for a given plugin, using the query string URL that was available in 4.x.
	 *
	 * @deprecated Use {@link #getPluginFile(String, String, HttpServletRequest)}, which allows plugin files to
	 * reference each other with relative URLs. The query string URL is kept for the plugins and bookmarks that still
	 * use the 4.x URL and will be removed in 6.0.
	 */
	@Deprecated(since = "5.0.0", forRemoval = true)
	@Valid
	@GetMapping("/file")
	public ResponseEntity<Resource> getPluginFileLegacy(@ValidSiteId @RequestParam String siteId,
							    @ValidExistingContentPath @ValidateSecurePathParam @RequestParam String type,
							    @ValidExistingContentPath @ValidateSecurePathParam @RequestParam String name,
							    @ValidExistingContentPath @ValidateSecurePathParam @RequestParam(required = false) String filename,
							    @ValidExistingContentPath @ValidateSecurePathParam String pluginId)
		throws ContentNotFoundException, SiteNotFoundException, InvalidParametersException {
		Resource resource = configurationService.getPluginFile(siteId, pluginId, type, name, filename);
		// The filename is optional in the 4.x URL, and without it the lookup finds the folder of the entry. A folder
		// has no content to send and no content type to resolve, so it is reported as not found, the same as a
		// folder that doesn't exist.
		if (isEmpty(filename)) {
			throw new ContentNotFoundException(
				String.join("/", type, name), siteId, "A filename is required to read a plugin file");
		}
		// Only plugins that exist are logged, so requests with arbitrary values can't grow the set of warned plugins
		if (warnedLegacyPlugins.add(String.join("/", String.valueOf(pluginId), type, name))) {
			logger.warn("The plugin file URL '/1/plugin/file?siteId=...&type=...&name=...&filename=...' is deprecated " +
				"and will be removed in 6.0, it was used for plugin '{}' (type '{}', name '{}'). Use " +
				"'/1/plugin/{siteId}/file/{pluginId}/{type}/{name}/{filename}' instead ('{}' for plugins without an id)",
				isEmpty(pluginId) ? NO_PLUGIN_ID : pluginId, type, name, NO_PLUGIN_ID);
		}
		return createResponse(resource, filename);
	}

	/**
	 * The content type is looked up from the lower-cased file name: the MIME table only lists lower-case extensions, so
	 * {@code index.JS} would otherwise be sent as {@code application/octet-stream}, which browsers refuse to run as a
	 * module script. Only the lookup is lower-cased; the file is read with the name as requested.
	 */
	private ResponseEntity<Resource> createResponse(Resource resource, String filename) {
		return ResponseEntity
			.ok()
			.header(HttpHeaders.CONTENT_TYPE, StudioUtils.getMimeType(filename.toLowerCase(Locale.ROOT)))
			.body(resource);
	}

	/**
	 * Gets the part of the requested path that matched the trailing wildcard of the path form URL, decoded. The result
	 * is validated only after decoding.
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
		validateValue(new StringValidator(emptyList(), List.of(DRIVE_SEGMENT_REGEX), false), value, key);
		validateValue(new EsapiValidator(CONTENT_PATH_READ), value, key);
	}

}
