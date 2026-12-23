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

package org.craftercms.studio.impl.v2.content;

import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v1.to.ContentMonitorConfigTO;
import org.craftercms.studio.api.v1.to.ContentMonitorConfigTO.ContentMonitorTO;
import org.craftercms.studio.api.v1.to.ContentMonitorConfigTO.MonitorPathTO;
import org.craftercms.studio.api.v2.dal.SiteDAO;
import org.craftercms.studio.api.v2.service.notification.NotificationService;
import org.craftercms.studio.api.v2.service.search.SearchService;
import org.craftercms.studio.impl.v2.utils.BoundedRegexUtils;
import org.craftercms.studio.impl.v2.utils.BoundedRegexUtils.RegexBudgetExceededException;
import org.craftercms.studio.model.search.SearchParams;
import org.craftercms.studio.model.search.SearchResult;
import org.craftercms.studio.model.search.SearchResultItem;
import org.craftercms.studio.model.site.SiteMonitor;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import java.util.Collection;
import java.util.List;
import java.util.regex.Pattern;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

@RunWith(MockitoJUnitRunner.class)
public class ContentMonitorImplTest {

	private static final String SITE_ID = "test-site";

	@Mock
	private SearchService searchService;
	@Mock
	private ServicesConfig servicesConfig;
	@Mock
	private SiteDAO siteDao;
	@Mock
	private NotificationService notificationService;

	private ContentMonitorImpl contentMonitor;

	@Before
	public void setUp() throws Exception {
		contentMonitor = new ContentMonitorImpl(searchService, servicesConfig, siteDao, notificationService);

		SearchResultItem page = new SearchResultItem();
		page.setPath("/site/website/index.xml");
		SearchResultItem component = new SearchResultItem();
		component.setPath("/site/components/" + "a".repeat(100_000) + ".xml");
		SearchResultItem letters = new SearchResultItem();
		letters.setPath("a".repeat(40));
		SearchResult result = new SearchResult();
		result.setItems(List.of(page, component, letters));
		when(searchService.search(eq(SITE_ID), any(SearchParams.class))).thenReturn(result);
	}

	private void configurePaths(MonitorPathTO... paths) throws Exception {
		ContentMonitorTO monitor = new ContentMonitorTO("monitor", "*:*", List.of(paths));
		when(servicesConfig.getMonitorConfig(SITE_ID)).thenReturn(new ContentMonitorConfigTO(List.of(monitor)));
	}

	private static MonitorPathTO path(String name, String pattern) {
		return new MonitorPathTO(name, pattern, "template", "user@example.com", "en");
	}

	private static List<String> reportedPaths(Collection<SiteMonitor> monitors) {
		return monitors.stream()
				.flatMap(m -> m.getPaths().stream())
				.map(SiteMonitor.SiteMonitorPath::name)
				.toList();
	}

	private static List<String> reportedItems(Collection<SiteMonitor> monitors, String pathName) {
		return monitors.stream()
				.flatMap(m -> m.getPaths().stream())
				.filter(p -> p.name().equals(pathName))
				.flatMap(p -> p.items().stream())
				.map(SiteMonitor.SiteMonitorItem::getId)
				.toList();
	}

	@Test
	public void testMatchingPatternReportsItems() throws Exception {
		configurePaths(path("pages", "/site/website/.*"));

		Collection<SiteMonitor> monitors = contentMonitor.monitorSite(SITE_ID);

		assertEquals(List.of("pages"), reportedPaths(monitors));
		assertEquals(List.of("/site/website/index.xml"), reportedItems(monitors, "pages"));
	}

	@Test
	public void testInvalidPatternIsSkippedAndOtherPathsAreReported() throws Exception {
		configurePaths(
				path("invalid", "/site/website/["),
				path("pages", "/site/website/.*"));

		Collection<SiteMonitor> monitors = contentMonitor.monitorSite(SITE_ID);

		assertEquals(List.of("pages"), reportedPaths(monitors));
		assertEquals(List.of("/site/website/index.xml"), reportedItems(monitors, "pages"));
	}

	@Test
	public void testPatternExceedingBudgetIsSkippedAndOtherPathsAreReported() throws Exception {
		// The all-'a' item makes (.*a){20} read past the default budget
		assertThrows(RegexBudgetExceededException.class,
				() -> BoundedRegexUtils.matches(Pattern.compile("(.*a){20}"), "a".repeat(40)));
		configurePaths(
				path("budget", "(.*a){20}"),
				path("pages", "/site/website/.*"));

		Collection<SiteMonitor> monitors = contentMonitor.monitorSite(SITE_ID);

		assertEquals(List.of("pages"), reportedPaths(monitors));
	}

	@Test
	public void testPatternOverflowingStackIsSkippedAndOtherPathsAreReported() throws Exception {
		// Confirm the plain engine overflows the stack on the long component path
		assertThrows(StackOverflowError.class, () -> Pattern.compile("/site/components/(a|b)*c")
				.matcher("/site/components/" + "a".repeat(100_000) + ".xml").matches());
		configurePaths(
				path("overflow", "/site/components/(a|b)*c"),
				path("pages", "/site/website/.*"));

		Collection<SiteMonitor> monitors = contentMonitor.monitorSite(SITE_ID);

		assertEquals(List.of("pages"), reportedPaths(monitors));
		assertEquals(List.of("/site/website/index.xml"), reportedItems(monitors, "pages"));
	}

	@Test
	public void testEmptyPatternReportsAllItems() throws Exception {
		configurePaths(path("all", ""));

		Collection<SiteMonitor> monitors = contentMonitor.monitorSite(SITE_ID);

		assertEquals(3, reportedItems(monitors, "all").size());
		assertTrue(reportedItems(monitors, "all").contains("/site/website/index.xml"));
	}
}
