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

import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v1.to.ContentMonitorConfigTO;
import org.craftercms.studio.api.v1.to.SiteConfigTO;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.SiteDAO;
import org.craftercms.studio.api.v2.service.notification.NotificationService;
import org.craftercms.studio.api.v2.service.search.SearchService;
import org.craftercms.studio.impl.v1.service.configuration.ServicesConfigImpl;
import org.craftercms.studio.model.search.SearchParams;
import org.craftercms.studio.model.search.SearchResult;
import org.craftercms.studio.model.search.SearchResultItem;
import org.dom4j.Document;
import org.dom4j.DocumentException;
import org.dom4j.DocumentHelper;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import static org.craftercms.studio.api.v2.dal.Site.State.READY;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.mockito.Mockito.when;

/**
 * A path pattern from site content-monitoring configuration is applied with
 * {@link String#matches(String)} on the shared monitor job. A nested quantifier
 * must not keep that job from finishing, and a later site in the same run must
 * still be notified.
 */
@RunWith(MockitoJUnitRunner.class)
public class ContentMonitorImplCatastrophicPathPatternTest {

	/**
	 * Length of the repeated character in the content path. On the Java runtime
	 * this product builds with, {@code String.matches} against the nested pattern
	 * below takes several times {@link #COMPLETION_BOUND_MILLIS}. A matcher that
	 * finishes, or a pattern the monitor refuses, returns immediately.
	 */
	private static final int BACKTRACKING_RUN = 27;

	/**
	 * The shared job has to return, and the other site has to be notified, inside
	 * this bound. The unbounded match of {@link #BACKTRACKING_RUN} exceeds it.
	 */
	private static final long COMPLETION_BOUND_MILLIS = 2_000L;

	private static final String ATTACKER_SITE = "attacker-site";
	private static final String OTHER_SITE = "other-site";
	private static final String NESTED_PATTERN = "/site/website/((a+)+)+\\.xml";
	private static final String BENIGN_PATTERN = "/site/.*";
	private static final String OTHER_ITEM_PATH = "/site/website/index.xml";
	private static final String OTHER_EMAIL = "editor@example.com";

	@Mock
	private ServicesConfig servicesConfig;

	@Mock
	private SiteDAO siteDao;

	private RecordingSearch searchService;
	private RecordingNotifications notificationService;
	private ContentMonitorImpl contentMonitor;
	private String attackerItemPath;

	@Before
	public void setUp() throws Exception {
		attackerItemPath = "/site/website/" + "a".repeat(BACKTRACKING_RUN) + "b.xml";
		searchService = new RecordingSearch();
		notificationService = new RecordingNotifications();
		contentMonitor = new ContentMonitorImpl(searchService, servicesConfig, siteDao, notificationService);

		when(servicesConfig.getMonitorConfig(ATTACKER_SITE)).thenReturn(loadMonitor(ATTACKER_SITE, NESTED_PATTERN));
		when(servicesConfig.getMonitorConfig(OTHER_SITE)).thenReturn(loadMonitor(OTHER_SITE, BENIGN_PATTERN));

		Site attacker = new Site();
		attacker.setSiteId(ATTACKER_SITE);
		Site other = new Site();
		other.setSiteId(OTHER_SITE);
		when(siteDao.getSitesByState(READY)).thenReturn(List.of(attacker, other));
	}

	@Test
	public void monitorSiteReturnsWhenPathPatternBacktracks() throws Exception {
		long elapsed = elapsedMillis(() -> {
			try {
				contentMonitor.monitorSite(ATTACKER_SITE);
			} catch (ServiceLayerException | RuntimeException ex) {
				// Refusing the pattern is fine. Staying in the match is not.
			}
		});
		assertTrue("monitorSite must return within " + COMPLETION_BOUND_MILLIS +
				" ms when the configured path pattern backtracks (elapsed " + elapsed + " ms)",
			elapsed < COMPLETION_BOUND_MILLIS);
	}

	@Test
	public void sharedJobNotifiesLaterSiteWhenEarlierPatternBacktracks() throws Exception {
		long elapsed = elapsedMillis(() -> {
			try {
				contentMonitor.monitorAndNotify();
			} catch (RuntimeException ex) {
				// An isolated failure of the attacker site is fine if the job returns.
			}
		});
		assertTrue("The shared content monitor job must return within " + COMPLETION_BOUND_MILLIS +
				" ms (elapsed " + elapsed + " ms)", elapsed < COMPLETION_BOUND_MILLIS);
		assertTrue("A later site in the same monitor run must still be notified",
			notificationService.notifiedSites.contains(OTHER_SITE));
	}

	@Test
	public void benignPathPatternStillNotifies() throws Exception {
		Site only = new Site();
		only.setSiteId(OTHER_SITE);
		when(siteDao.getSitesByState(READY)).thenReturn(List.of(only));

		contentMonitor.monitorAndNotify();

		assertTrue(notificationService.notifiedSites.contains(OTHER_SITE));
	}

	private static long elapsedMillis(Runnable action) {
		long start = System.nanoTime();
		action.run();
		return (System.nanoTime() - start) / 1_000_000L;
	}

	private static ContentMonitorConfigTO loadMonitor(String siteId, String pattern) throws DocumentException {
		String xml = """
			<site-config>
				<contentMonitoring>
					<monitor>
						<name>Content Expiring Tomorrow</name>
						<query>expired_dt:[now+1d/d TO now+2d/d]</query>
						<paths>
							<path>
								<name>All Site</name>
								<pattern>%s</pattern>
								<emailTemplate>contentExpiringSoon</emailTemplate>
								<emails>%s</emails>
								<locale>en</locale>
							</path>
						</paths>
					</monitor>
				</contentMonitoring>
			</site-config>
			""".formatted(pattern, OTHER_EMAIL);
		Document document = DocumentHelper.parseText(xml);
		SiteConfigTO siteConfig = new SiteConfigTO();
		new MonitorConfigLoader().loadMonitoringConfigs(siteId, document.getRootElement(), siteConfig);
		ContentMonitorConfigTO loaded = siteConfig.getContentMonitorConfig();
		if (loaded == null || loaded.getMonitors() == null || loaded.getMonitors().isEmpty()) {
			fail("contentMonitoring XML was not loaded for " + siteId);
		}
		return loaded;
	}

	/**
	 * Calls the production loader. The method is protected on {@link ServicesConfigImpl}.
	 */
	public static class MonitorConfigLoader extends ServicesConfigImpl {
		@Override
		public void loadMonitoringConfigs(String site, org.dom4j.Node configNode, SiteConfigTO siteConfig) {
			super.loadMonitoringConfigs(site, configNode, siteConfig);
		}
	}

	private final class RecordingSearch implements SearchService {
		@Override
		public SearchResult search(String siteId, SearchParams params, int maxExpansions) {
			SearchResultItem item = new SearchResultItem();
			item.setPath(ATTACKER_SITE.equals(siteId) ? attackerItemPath : OTHER_ITEM_PATH);
			SearchResult result = new SearchResult();
			result.setItems(List.of(item));
			return result;
		}
	}

	private static final class RecordingNotifications implements NotificationService {
		private final List<String> notifiedSites = new ArrayList<>();

		@Override
		public void notifyPublishError(org.craftercms.studio.api.v2.dal.publish.PublishPackage publishPackage,
						Throwable throwable,
						Collection<org.craftercms.studio.api.v2.dal.publish.PublishItem> failedItems) {
		}

		@Override
		@SuppressWarnings("unchecked")
		public void notify(String site, Collection<String> toUsers, String key,
				   org.apache.commons.lang3.tuple.Pair<String, Object>... params) {
			if (toUsers != null && !toUsers.isEmpty()) {
				notifiedSites.add(site);
			}
		}

		@Override
		public void notifyPackageApproval(org.craftercms.studio.api.v2.dal.publish.PublishPackage publishPackage,
						   Collection<String> itemsSubmitted) {
		}

		@Override
		public void notifyPackageRejection(org.craftercms.studio.api.v2.dal.publish.PublishPackage publishPackage,
						    Collection<String> itemsSubmitted) {
		}

		@Override
		public void notifyPackageSubmission(org.craftercms.studio.api.v2.dal.publish.PublishPackage publishPackage,
						     Collection<String> itemsSubmitted) {
		}

		@Override
		public void notifyRepositoryMergeConflict(String site, List<String> filesUnableToMerge) {
		}
	}
}
