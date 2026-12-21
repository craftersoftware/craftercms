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

import org.craftercms.engine.search.legacy.SiteAwareOpenSearchService;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.search.opensearch.impl.client.AbstractOpenSearchClientWrapper;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.opensearch.action.search.SearchRequest;
import org.opensearch.search.builder.SearchSourceBuilder;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Checks which indices the site-aware search wrappers query for caller-supplied index names,
 * with and without a per-site allow-list.
 */
public class SiteAwareSearchIndexScopeTest {

	private static final String SITE = "editorial";

	private SiteContext siteContext;

	@Before
	public void setUpSite() {
		siteContext = new SiteContext();
		siteContext.setSiteName(SITE);
		SiteContext.setCurrent(siteContext);
	}

	@After
	public void clearSite() {
		SiteContext.clear();
		siteContext.destroy();
	}

	private static class TestClient extends SiteAwareOpenSearchClient {

		TestClient() {
			super(null, "%s", false, false);
		}

		List<String> indicesFor(Map<String, Object> parameters) {
			org.opensearch.client.opensearch.core.SearchRequest request =
				org.opensearch.client.opensearch.core.SearchRequest.of(b -> b.query(q -> q.matchAll(m -> m)));
			AbstractOpenSearchClientWrapper.RequestUpdates updates = new AbstractOpenSearchClientWrapper.RequestUpdates();
			updateIndex(request, parameters, updates);
			return updates.getIndex();
		}

		AbstractOpenSearchClientWrapper.RequestUpdates updatesFor(org.opensearch.client.opensearch.core.SearchRequest request,
																  Map<String, Object> parameters) {
			AbstractOpenSearchClientWrapper.RequestUpdates updates = new AbstractOpenSearchClientWrapper.RequestUpdates();
			updateIndex(request, parameters, updates);
			return updates;
		}
	}

	private static class TestService extends SiteAwareOpenSearchService {

		TestService() {
			super(null, "%s", false, false);
		}

		SearchRequest apply(String... indices) {
			SearchRequest request = new SearchRequest();
			request.source(new SearchSourceBuilder());
			if (indices.length > 0) {
				request.indices(indices);
			}
			return apply(request);
		}

		SearchRequest apply(SearchRequest request) {
			updateIndex(request);
			return request;
		}
	}

	@Test
	public void clientSearchesOnlyOwnAliasWhenNoListIsConfigured() {
		TestClient client = new TestClient();
		assertEquals(List.of(SITE), client.indicesFor(Map.of()));
		for (String index : List.of("*", "private", "priv*", "private,*", "editorial_private", "_all")) {
			assertEquals(index, List.of(SITE), client.indicesFor(Map.of("index", index)));
		}
	}

	@Test
	public void clientIncludesListedIndicesOnly() {
		TestClient client = new TestClient();
		client.setAdditionalIndices("editorial=editorial_private;other=othernews");
		assertEquals(List.of(SITE, "editorial_private"), client.indicesFor(Map.of("index", "private")));
		assertEquals(List.of(SITE, "editorial_private"), client.indicesFor(Map.of("index", "editorial_private")));
		// Listed for another site only
		assertEquals(List.of(SITE), client.indicesFor(Map.of("index", "othernews")));
		assertEquals(List.of(SITE), client.indicesFor(Map.of("index", "*")));
		assertEquals(List.of(SITE), client.indicesFor(Map.of("index", "priv*")));
		// Own alias stays a single index
		assertEquals(List.of(SITE), client.indicesFor(Map.of("index", SITE)));
	}

	@Test
	public void clientBoostUsesResolvedListedIndex() {
		TestClient client = new TestClient();
		client.setAdditionalIndices("editorial=editorial_private");
		org.opensearch.client.opensearch.core.SearchRequest request =
			org.opensearch.client.opensearch.core.SearchRequest.of(b -> b
				.query(q -> q.matchAll(m -> m))
				.indicesBoost(Map.of("private", 2.0)));
		var updates = client.updatesFor(request, Map.of("index", "private"));
		assertEquals(List.of(SITE, "editorial_private"), updates.getIndex());
		assertTrue(updates.getIndicesBoost().toString(),
			updates.getIndicesBoost().stream().anyMatch(b -> b.containsKey("editorial_private")));
	}

	@Test
	public void serviceSearchesOnlyOwnAliasWhenNoListIsConfigured() {
		TestService service = new TestService();
		assertEquals(List.of(SITE), Arrays.asList(service.apply().indices()));
		for (String index : List.of("*", "private", "priv*", "editorial_private", "_all")) {
			assertEquals(index, List.of(SITE), Arrays.asList(service.apply(index).indices()));
		}
		assertEquals(List.of(SITE), Arrays.asList(service.apply("private", "*").indices()));
	}

	@Test
	public void serviceIncludesListedIndicesOnly() {
		TestService service = new TestService();
		service.setAdditionalIndices("editorial=editorial_private");
		assertEquals(List.of(SITE, "editorial_private"), Arrays.asList(service.apply("private").indices()));
		assertEquals(List.of(SITE, "editorial_private"), Arrays.asList(service.apply("editorial_private").indices()));
		assertEquals(List.of(SITE), Arrays.asList(service.apply("*").indices()));
		assertEquals(List.of(SITE), Arrays.asList(service.apply("othernews").indices()));
		assertEquals(List.of(SITE), Arrays.asList(service.apply(SITE).indices()));
	}

	@Test
	public void serviceNeverExpandsWildcards() {
		TestService service = new TestService();
		service.setAdditionalIndices("editorial=editorial_private");
		for (SearchRequest request : List.of(service.apply("*"), service.apply("private"), service.apply())) {
			assertFalse(request.indicesOptions().expandWildcardsOpen());
			assertFalse(request.indicesOptions().expandWildcardsClosed());
		}
	}

	@Test
	public void serviceBoostUsesResolvedListedIndex() {
		TestService service = new TestService();
		service.setAdditionalIndices("editorial=editorial_private");
		SearchRequest request = new SearchRequest();
		request.source(new SearchSourceBuilder().indexBoost("private", 2.0f));
		request.indices("private");
		service.apply(request);
		assertEquals(List.of(SITE, "editorial_private"), Arrays.asList(request.indices()));
		assertTrue(request.source().indexBoosts().toString(), request.source().indexBoosts().stream()
			.anyMatch(b -> b.getIndex().equals("editorial_private")));
	}

}
