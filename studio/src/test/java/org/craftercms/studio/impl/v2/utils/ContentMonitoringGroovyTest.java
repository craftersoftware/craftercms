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

package org.craftercms.studio.impl.v2.utils;

import groovy.lang.GroovyClassLoader;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.service.notification.NotificationService;
import org.craftercms.studio.api.v2.service.search.internal.SearchServiceInternal;
import org.craftercms.studio.model.search.SearchParams;
import org.craftercms.studio.model.search.SearchResult;
import org.craftercms.studio.model.search.SearchResultItem;
import org.junit.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

public class ContentMonitoringGroovyTest {

	private static final Logger logger = LoggerFactory.getLogger(ContentMonitoringGroovyTest.class);

	@Test
	@SuppressWarnings("unchecked")
	public void skipsBacktrackingAndInvalidPatternsAndRunsSubsequentPaths() throws Exception {
		File script = new File("src/main/webapp/default-site/scripts/api/impl/content/ContentMonitoring.groovy");
		try (GroovyClassLoader loader = new GroovyClassLoader(getClass().getClassLoader())) {
			Class<?> clazz = loader.parseClass(script);
			Method method = clazz.getMethod("doContentMonitoringForSite", Object.class, Object.class, Object.class);

			SearchServiceInternal searchService = mock(SearchServiceInternal.class);
			NotificationService notificationService = mock(NotificationService.class);
			ServicesConfig servicesConfig = mock(ServicesConfig.class);
			ConfigurationService configurationService = mock(ConfigurationService.class);

			SearchResultItem item = new SearchResultItem();
			item.setPath("/site/website/" + "a".repeat(40) + "!/index.xml");
			item.setName("index.xml");
			SearchResult searchResult = new SearchResult();
			searchResult.setTotal(1);
			searchResult.setItems(List.of(item));

			when(searchService.search(eq("editorial"), any(SearchParams.class))).thenReturn(searchResult);
			when(servicesConfig.getAuthoringUrl("editorial")).thenReturn("http://localhost:8080");
			when(configurationService.legacyGetConfiguration("editorial", "site-config.xml")).thenReturn(Map.of(
				"contentMonitoring", Map.of(
					"monitor", List.of(Map.of(
						"name", "Expiry",
						"query", "*:*",
						"paths", Map.of(
							"path", List.of(
								Map.of("name", "backtracking", "pattern", "^/site/website/(a+)+$", "emails", "a@example.com", "emailTemplate", "t"),
								Map.of("name", "invalid", "pattern", "[unclosed", "emails", "a@example.com", "emailTemplate", "t"),
								Map.of("name", "valid", "pattern", "/site/website/.*", "emails", "a@example.com", "emailTemplate", "t")
							)
						)
					))
				)
			));

			Map<String, Object> context = Map.of(
				"searchServiceInternal", searchService,
				"cstudioNotificationService", notificationService,
				"cstudioServicesConfig", servicesConfig,
				"configurationService", configurationService
			);

			Map<String, Object> result = (Map<String, Object>) method.invoke(null, context, "editorial", logger);
			List<Map<String, Object>> monitors = (List<Map<String, Object>>) result.get("monitors");
			assertEquals(1, monitors.size());
			assertEquals("valid", monitors.get(0).get("name"));
		}
	}
}
