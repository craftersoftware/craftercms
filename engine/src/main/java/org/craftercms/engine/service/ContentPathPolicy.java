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
package org.craftercms.engine.service;

import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.Strings;
import org.craftercms.core.exception.ForbiddenPathException;
import org.craftercms.engine.util.ConfigUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.beans.ConstructorProperties;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Restricts the content paths that the navigation and component render endpoints accept.
 * <p>
 * Each endpoint has a list of allowed folder prefixes. A path is allowed when, after normalization (leading
 * {@code /} added, repeated {@code /} collapsed), it is equal to one of the prefixes or is under it on a path
 * segment boundary: {@code /site/website} allows {@code /site/website/a/index.xml} but not {@code /site/websitex}.
 * Paths with a segment that starts with {@code .} ({@code .}, {@code ..} and hidden names such as {@code .crafter}),
 * and paths with a {@code \} or an ISO control character (for example {@code \0} or a line break), are never
 * allowed. The path is not trimmed or otherwise cleaned up before it is checked. An empty list allows no paths.
 * <p>
 * The global lists come from the server configuration. A site can replace a list in its site configuration with
 * {@code navigation.allowedPaths} or {@code componentRender.allowedPaths} (comma-separated prefixes).
 *
 * @since 5.0.0
 */
public class ContentPathPolicy {

	private static final Logger logger = LoggerFactory.getLogger(ContentPathPolicy.class);

	public static final String NAVIGATION_ALLOWED_PATHS_CONFIG_KEY = "navigation.allowedPaths";
	public static final String COMPONENT_RENDER_ALLOWED_PATHS_CONFIG_KEY = "componentRender.allowedPaths";

	private static final String PATH_SEPARATOR = "/";
	private static final String LIST_SEPARATOR = ",";

	private final List<String> navigationAllowedPaths;
	private final List<String> componentRenderAllowedPaths;

	@ConstructorProperties({"navigationAllowedPaths", "componentRenderAllowedPaths"})
	public ContentPathPolicy(String navigationAllowedPaths, String componentRenderAllowedPaths) {
		this.navigationAllowedPaths = parseAllowedPaths(navigationAllowedPaths);
		this.componentRenderAllowedPaths = parseAllowedPaths(componentRenderAllowedPaths);
	}

	/**
	 * Returns the global navigation allowed paths (normalized).
	 */
	public List<String> getGlobalNavigationAllowedPaths() {
		return navigationAllowedPaths;
	}

	/**
	 * Returns the global component render allowed paths (normalized).
	 */
	public List<String> getGlobalComponentRenderAllowedPaths() {
		return componentRenderAllowedPaths;
	}

	/**
	 * Returns the navigation allowed paths for the current site: the site list if the site configuration sets one,
	 * otherwise the global list.
	 */
	public List<String> getNavigationAllowedPaths() {
		return getAllowedPaths(NAVIGATION_ALLOWED_PATHS_CONFIG_KEY, navigationAllowedPaths);
	}

	/**
	 * Returns the component render allowed paths for the current site: the site list if the site configuration sets
	 * one, otherwise the global list.
	 */
	public List<String> getComponentRenderAllowedPaths() {
		return getAllowedPaths(COMPONENT_RENDER_ALLOWED_PATHS_CONFIG_KEY, componentRenderAllowedPaths);
	}

	/**
	 * Checks that the path is allowed for the navigation endpoints.
	 *
	 * @param path the requested path
	 * @return the normalized path
	 * @throws ForbiddenPathException if the path is not under a navigation allowed path
	 */
	public String checkNavigationPath(String path) throws ForbiddenPathException {
		return checkPath(path, getNavigationAllowedPaths(), "navigation");
	}

	/**
	 * Checks that the path is allowed for the component render endpoint.
	 *
	 * @param path the requested path
	 * @return the normalized path
	 * @throws ForbiddenPathException if the path is not under a component render allowed path
	 */
	public String checkComponentRenderPath(String path) throws ForbiddenPathException {
		return checkPath(path, getComponentRenderAllowedPaths(), "component render");
	}

	/**
	 * Returns the shortest navigation allowed path that contains the given path, or {@code null} if there is none.
	 *
	 * @param path the path, normalized or not
	 */
	public String getNavigationRoot(String path) {
		return findContainingPath(normalize(path), getNavigationAllowedPaths());
	}

	/**
	 * Returns the root to hand to the breadcrumb builder when a request has no root: the parent folder of the
	 * shortest navigation allowed path that contains the given path, or {@code null} if there is none. The builder
	 * starts at the first folder below the root, so the allowed path itself (for example the home page under
	 * {@code /site/website}) is included. When the allowed path is {@code /}, the root is {@code /}.
	 *
	 * @param path the path, normalized or not
	 */
	public String getBreadcrumbRoot(String path) {
		String containing = getNavigationRoot(path);
		if (containing == null) {
			return null;
		}
		String parent = StringUtils.substringBeforeLast(containing, PATH_SEPARATOR);
		return parent.isEmpty() ? PATH_SEPARATOR : parent;
	}

	/**
	 * Adds a leading {@code /} and collapses repeated {@code /}. Returns {@code null} for a blank path. Other
	 * characters, including control characters, are left as they are so that {@link #isUnder} can reject them.
	 */
	public static String normalize(String path) {
		if (StringUtils.isBlank(path)) {
			return null;
		}
		String normalized = path.replaceAll("/{2,}", PATH_SEPARATOR);
		if (!normalized.startsWith(PATH_SEPARATOR)) {
			normalized = PATH_SEPARATOR + normalized;
		}
		return normalized;
	}

	/**
	 * Returns true if the normalized path is equal to the normalized prefix or under it on a segment boundary.
	 * A path with a hidden segment (see {@link #hasHiddenSegment}), a {@code \} or an ISO control character is never
	 * under a prefix.
	 */
	public static boolean isUnder(String path, String prefix) {
		if (path == null || prefix == null || hasIllegalCharacter(path) || hasHiddenSegment(path)) {
			return false;
		}
		if (PATH_SEPARATOR.equals(prefix) || path.equals(prefix)) {
			return true;
		}
		return path.startsWith(prefix + PATH_SEPARATOR);
	}

	/**
	 * Returns true if the path has a {@code \} or an ISO control character (such as {@code \0}, a tab or a line
	 * break).
	 */
	public static boolean hasIllegalCharacter(String path) {
		return path != null && path.chars().anyMatch(c -> c == '\\' || Character.isISOControl(c));
	}

	/**
	 * Returns true if any segment of the path starts with {@code .}: {@code .}, {@code ..} and hidden names such as
	 * {@code .crafter}. A {@code .} inside a name ({@code a.b}) is fine.
	 */
	public static boolean hasHiddenSegment(String path) {
		if (path == null) {
			return false;
		}
		for (String segment : StringUtils.split(path, PATH_SEPARATOR)) {
			if (segment.startsWith(".")) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Parses a comma-separated list of prefixes, normalizing each one and removing its trailing {@code /}.
	 */
	public static List<String> parseAllowedPaths(String... values) {
		List<String> paths = new ArrayList<>();
		if (values != null) {
			for (String value : values) {
				for (String token : StringUtils.split(StringUtils.defaultString(value), LIST_SEPARATOR)) {
					String prefix = normalize(token.strip());
					if (prefix != null) {
						if (prefix.length() > 1 && prefix.endsWith(PATH_SEPARATOR)) {
							prefix = Strings.CS.removeEnd(prefix, PATH_SEPARATOR);
						}
						if (!paths.contains(prefix)) {
							paths.add(prefix);
						}
					}
				}
			}
		}
		return Collections.unmodifiableList(paths);
	}

	protected String checkPath(String path, List<String> allowedPaths, String endpoint) throws ForbiddenPathException {
		String normalized = normalize(path);
		if (findContainingPath(normalized, allowedPaths) == null) {
			String printable = toPrintable(path);
			logger.warn("Rejected {} request for path '{}': not under the allowed paths {}", endpoint, printable,
				allowedPaths);
			throw new ForbiddenPathException("Access denied to path " + printable);
		}
		return normalized;
	}

	/**
	 * Replaces control characters so that a rejected path can be logged and reported on a single line.
	 */
	protected static String toPrintable(String path) {
		return path == null ? null : path.replaceAll("\\p{Cntrl}", "?");
	}

	protected String findContainingPath(String normalizedPath, List<String> allowedPaths) {
		String containing = null;
		for (String prefix : allowedPaths) {
			if (isUnder(normalizedPath, prefix) && (containing == null || prefix.length() < containing.length())) {
				containing = prefix;
			}
		}
		return containing;
	}

	protected List<String> getAllowedPaths(String configKey, List<String> globalPaths) {
		HierarchicalConfiguration<?> siteConfig = getSiteConfig();
		if (siteConfig != null && siteConfig.containsKey(configKey)) {
			return parseAllowedPaths(siteConfig.getStringArray(configKey));
		}
		return globalPaths;
	}

	protected HierarchicalConfiguration<?> getSiteConfig() {
		return ConfigUtils.getCurrentConfig();
	}

}
