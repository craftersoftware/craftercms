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
package org.craftercms.engine.search;

import org.apache.commons.lang3.StringUtils;

import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Resolves the additional indices a site search may include on top of the current site's own aliases.
 * An additional index is included only when it is listed for the current site in the per-site allow-list
 * configured in {@code server-config.properties}. The list is empty by default.
 *
 * <p>The allow-list format is {@code <siteId>=<index>[,<index>...];<siteId>=<index>[,<index>...]}.
 * Entries are exact index names; entries with wildcard or multi-index characters are not used.</p>
 *
 * @author jmendeza
 * @since 5.0.0
 */
public final class SiteSearchIndexAllowList {

	private static final Pattern WILDCARD_CHARS = Pattern.compile("[*?]");

	private static final Pattern INVALID_ENTRY_CHARS = Pattern.compile("[*?,]");

	private SiteSearchIndexAllowList() {
	}

	/**
	 * Parses the per-site allow-list configuration.
	 *
	 * @param configuration the configured value, may be null or empty
	 * @return a map of site id to the index names listed for that site
	 */
	public static Map<String, Set<String>> parse(String configuration) {
		Map<String, Set<String>> allowList = new HashMap<>();
		if (StringUtils.isBlank(configuration)) {
			return allowList;
		}
		for (String siteEntry : configuration.split(";")) {
			String[] parts = siteEntry.split("=", 2);
			if (parts.length != 2) {
				continue;
			}
			String siteId = parts[0].trim();
			if (siteId.isEmpty()) {
				continue;
			}
			Set<String> indices = allowList.computeIfAbsent(siteId, key -> new LinkedHashSet<>());
			for (String index : parts[1].split(",")) {
				String name = index.trim();
				// Only exact index names can be listed
				if (!name.isEmpty() && !INVALID_ENTRY_CHARS.matcher(name).find()) {
					indices.add(name);
				}
			}
		}
		return allowList;
	}

	/**
	 * Returns the index names listed for the given site, or an empty set when none are listed.
	 */
	public static Set<String> getAllowedIndices(Map<String, Set<String>> allowList, String siteId) {
		if (allowList == null) {
			return Collections.emptySet();
		}
		return allowList.getOrDefault(siteId, Collections.emptySet());
	}

	/**
	 * Resolves a caller-supplied index name to the index that should be searched.
	 *
	 * <p>The name resolves to one of the site's own aliases when it matches one of them. Otherwise it resolves
	 * to a listed index when the name itself, or the name with the site prefix ({@code <siteId>_<name>}),
	 * is listed for the site. Wildcard and multi-index expressions never resolve.</p>
	 *
	 * @return the index to search, or {@code null} when the requested name is not allowed
	 */
	public static String resolve(String siteId, Collection<String> ownAliases, Set<String> allowedIndices,
								 String requestedIndex) {
		if (requestedIndex == null) {
			return null;
		}
		String name = requestedIndex.trim();
		if (name.isEmpty() || WILDCARD_CHARS.matcher(name).find() || "_all".equals(name) || name.startsWith("-")
			|| name.startsWith("+")) {
			return null;
		}
		if (ownAliases.contains(name)) {
			return name;
		}
		if (allowedIndices.contains(name)) {
			return name;
		}
		String prefixed = String.format("%s_%s", siteId, name);
		if (allowedIndices.contains(prefixed)) {
			return prefixed;
		}
		return null;
	}

	/**
	 * Returns a string representation of caller-supplied values with CR and LF characters removed,
	 * so the value can't split a log line.
	 */
	public static String sanitizeForLog(Object value) {
		String text;
		if (value instanceof Object[] array) {
			text = Arrays.toString(array);
		} else {
			text = String.valueOf(value);
		}
		return text.replace("\r", "").replace("\n", "");
	}

}
