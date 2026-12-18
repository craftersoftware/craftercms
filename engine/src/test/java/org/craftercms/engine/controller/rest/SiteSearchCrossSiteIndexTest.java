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
package org.craftercms.engine.controller.rest;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.hc.core5.http.HttpHost;
import org.codelibs.opensearch.runner.OpenSearchRunner;
import org.craftercms.core.controller.rest.ExceptionHandlers;
import org.craftercms.engine.search.SiteAwareOpenSearchClient;
import org.craftercms.engine.search.legacy.SiteAwareOpenSearchService;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.search.opensearch.spring.OpenSearchClientFactory;
import org.junit.After;
import org.junit.AfterClass;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Test;
import org.opensearch.action.admin.indices.refresh.RefreshRequest;
import org.opensearch.action.index.IndexRequest;
import org.opensearch.action.search.SearchRequest;
import org.opensearch.action.search.SearchResponse;
import org.opensearch.client.RequestOptions;
import org.opensearch.client.RestClient;
import org.opensearch.client.RestHighLevelClient;
import org.opensearch.client.indices.CreateIndexRequest;
import org.opensearch.client.opensearch.OpenSearchClient;
import org.opensearch.client.opensearch.core.search.Hit;
import org.opensearch.common.settings.Settings;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Map;

import static org.codelibs.opensearch.runner.OpenSearchRunner.newConfigs;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.opensearch.index.query.QueryBuilders.matchAllQuery;
import static org.opensearch.search.builder.SearchSourceBuilder.searchSource;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * A caller of the public site search API must not read published documents from another
 * site, including a site whose index name starts with the current site id.
 */
public class SiteSearchCrossSiteIndexTest {

	private static final int HTTP_PORT = 9241;

	private static final String CURRENT_SITE = "editorial";

	private static final String FOREIGN_SITE_INDEX = "editorial_private";

	private static final String UNRELATED_INDEX = "othernews";

	private static final String OWN_PUBLIC = "own-public-body-editorial";

	private static final String FOREIGN_PUBLIC = "foreign-public-body-editorial-private";

	private static final String FOREIGN_RESTRICTED = "foreign-restricted-body-editorial-private";

	private static final String UNRELATED_PUBLIC = "unrelated-public-body-othernews";

	private static final String MATCH_ALL = "{\"query\":{\"match_all\":{}},\"size\":20}";

	private static final String[] SHIPPED_FILTERS = {"-disabled:\"true\"", "-expired_dt:[* TO now]"};

	private static final String SEARCH_URL = "/api/1" + SiteSearchController.URL_ROOT + SiteSearchController.URL_SEARCH;

	private static final String ELASTICSEARCH_URL = "/api/1" + SiteSearchController.URL_ES_ROOT
		+ SiteSearchController.URL_SEARCH;

	private static OpenSearchRunner runner;

	private static RestHighLevelClient highLevelClient;

	private static OpenSearchClient openSearchClient;

	private static SiteAwareOpenSearchClient siteAwareClient;

	private static MockMvc mockMvc;

	private static SiteContext siteContext;

	@BeforeClass
	public static void startSearchAndIndexDocuments() throws Exception {
		runner = new OpenSearchRunner();
		runner.onBuild((number, settingsBuilder) -> {
			settingsBuilder.put("http.port", HTTP_PORT);
			settingsBuilder.put("transport.port", HTTP_PORT + 100);
			settingsBuilder.put("network.host", "127.0.0.1");
		}).build(newConfigs().clusterName("crafter-site-search-index").numOfNode(1));
		runner.ensureYellow();

		highLevelClient = new RestHighLevelClient(RestClient.builder(new HttpHost("127.0.0.1", HTTP_PORT)));
		createIndex(CURRENT_SITE);
		createIndex(FOREIGN_SITE_INDEX);
		createIndex(UNRELATED_INDEX);
		index(CURRENT_SITE, "own-public", Map.of("body", OWN_PUBLIC));
		index(FOREIGN_SITE_INDEX, "foreign-public", Map.of("body", FOREIGN_PUBLIC));
		index(FOREIGN_SITE_INDEX, "foreign-restricted", Map.of(
			"body", FOREIGN_RESTRICTED,
			"authorizedRoles", Map.of("item", java.util.List.of(Map.of("role", "admin")))
		));
		index(UNRELATED_INDEX, "unrelated-public", Map.of("body", UNRELATED_PUBLIC));
		highLevelClient.indices().refresh(
			new RefreshRequest(CURRENT_SITE, FOREIGN_SITE_INDEX, UNRELATED_INDEX), RequestOptions.DEFAULT);

		SearchResponse wildcard = highLevelClient.search(
			new SearchRequest(CURRENT_SITE + "_*").source(searchSource().query(matchAllQuery()).size(20)),
			RequestOptions.DEFAULT);
		String wildcardBody = wildcard.toString();
		assertTrue("OpenSearch did not expand the prefixed wildcard to the other site's public document",
			wildcardBody.contains(FOREIGN_PUBLIC));
		assertFalse("OpenSearch expanded the prefixed wildcard onto an unrelated index",
			wildcardBody.contains(UNRELATED_PUBLIC));

		// Same index id format and filters the engine ships.
		SiteAwareOpenSearchService searchService = new SiteAwareOpenSearchService(highLevelClient, "%s", false);
		searchService.setFilterQueries(SHIPPED_FILTERS);
		SiteSearchController controller = new SiteSearchController(searchService, new ObjectMapper(),
			new String[] {"script"});
		mockMvc = MockMvcBuilders.standaloneSetup(controller)
			.addPlaceholderValue("crafter.core.rest.base.uri", "/api/1")
			.setControllerAdvice(new ExceptionHandlers())
			.build();

		openSearchClient = OpenSearchClientFactory.createClient(
			new String[] {"http://127.0.0.1:" + HTTP_PORT}, null, null, -1, -1, -1, false, -1, -1);
		siteAwareClient = new SiteAwareOpenSearchClient(openSearchClient, "%s", false);
		siteAwareClient.setFilterQueries(SHIPPED_FILTERS);

		siteContext = new SiteContext();
		siteContext.setSiteName(CURRENT_SITE);
	}

	@AfterClass
	public static void stopSearch() throws Exception {
		if (siteContext != null) {
			SiteContext.clear();
			siteContext.destroy();
		}
		if (openSearchClient != null) {
			openSearchClient._transport().close();
		}
		if (highLevelClient != null) {
			highLevelClient.close();
		}
		if (runner != null) {
			runner.close();
			runner.clean();
		}
	}

	@Before
	public void bindAnonymousCaller() {
		SiteContext.setCurrent(siteContext);
		SecurityContextHolder.getContext().setAuthentication(new AnonymousAuthenticationToken(
			"anonymousKey", "anonymousUser", AuthorityUtils.createAuthorityList("ROLE_ANONYMOUS")));
	}

	@After
	public void clearCaller() {
		SecurityContextHolder.clearContext();
		SiteContext.clear();
	}

	@Test
	public void searchWithoutCallerIndexStaysOnTheCurrentSite() throws Exception {
		String body = search(SEARCH_URL);
		assertTrue(body.contains(OWN_PUBLIC));
		assertFalse(body.contains(FOREIGN_PUBLIC));
		assertFalse(body.contains(FOREIGN_RESTRICTED));
		assertFalse(body.contains(UNRELATED_PUBLIC));
	}

	@Test
	public void wildcardIndexDoesNotReturnAnotherSitesPublicDocuments() throws Exception {
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "*"));
	}

	@Test
	public void legacyElasticsearchPathDoesNotReturnAnotherSitesPublicDocuments() throws Exception {
		assertNoCrossSiteDocuments(search(ELASTICSEARCH_URL, "index", "*"));
	}

	@Test
	public void callerSuffixDoesNotSelectAnotherSitesIndex() throws Exception {
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "private"));
	}

	@Test
	public void partialWildcardSuffixDoesNotSelectAnotherSitesIndex() throws Exception {
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "priv*"));
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "p?ivate"));
	}

	@Test
	public void commaSeparatedIndexValuesDoNotSelectAnotherSitesIndex() throws Exception {
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "private,*"));
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "*,no-such"));
	}

	@Test
	public void callerIndicesOptionsDoNotExposeAnotherSitesDocuments() throws Exception {
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "*", "expand_wildcards", "open"));
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "*", "expand_wildcards", "all"));
		assertNoCrossSiteDocuments(search(SEARCH_URL, "index", "*", "expand_wildcards", "none"));
		assertNoCrossSiteDocuments(search(SEARCH_URL,
			"index", "private",
			"expand_wildcards", "none",
			"ignore_unavailable", "true",
			"allow_no_indices", "true"));
	}

	@Test
	public void searchClientWildcardIndexDoesNotReturnAnotherSitesPublicDocuments() throws Exception {
		String body = clientSearch(Map.of("index", "*"));
		assertNoCrossSiteDocuments(body);
		assertNoCrossSiteDocuments(clientSearch(Map.of("index", "private")));
		assertNoCrossSiteDocuments(clientSearch(Map.of("index", "priv*")));
		assertNoCrossSiteDocuments(clientSearch(Map.of(
			"index", "*",
			"ignore_unavailable", "true")));
	}

	private static void assertNoCrossSiteDocuments(String body) {
		assertFalse("response exposed a public document from " + FOREIGN_SITE_INDEX + ": " + snippet(body),
			body.contains(FOREIGN_PUBLIC));
		assertFalse("response exposed a role-restricted document from " + FOREIGN_SITE_INDEX + ": " + snippet(body),
			body.contains(FOREIGN_RESTRICTED));
		assertFalse("response exposed a document from " + UNRELATED_INDEX + ": " + snippet(body),
			body.contains(UNRELATED_PUBLIC));
	}

	private static String search(String url, String... parameters) throws Exception {
		MockHttpServletRequestBuilder request = post(url)
			.contentType(MediaType.APPLICATION_JSON)
			.content(MATCH_ALL);
		for (int i = 0; i < parameters.length; i += 2) {
			request.param(parameters[i], parameters[i + 1]);
		}
		MvcResult result = mockMvc.perform(request).andReturn();
		return result.getResponse().getContentAsString();
	}

	private static String clientSearch(Map<String, Object> parameters) throws Exception {
		org.opensearch.client.opensearch.core.SearchRequest request =
			org.opensearch.client.opensearch.core.SearchRequest.of(builder -> builder
				.query(query -> query.matchAll(match -> match))
				.size(20));
		org.opensearch.client.opensearch.core.SearchResponse<Map> response =
			siteAwareClient.search(request, Map.class, parameters);
		StringBuilder body = new StringBuilder();
		for (Hit<Map> hit : response.hits().hits()) {
			body.append(hit.index()).append(' ').append(hit.source()).append('\n');
		}
		return body.toString();
	}

	private static void createIndex(String name) throws Exception {
		CreateIndexRequest request = new CreateIndexRequest(name);
		request.settings(Settings.builder()
			.put("index.number_of_shards", 1)
			.put("index.number_of_replicas", 0));
		highLevelClient.indices().create(request, RequestOptions.DEFAULT);
	}

	private static void index(String index, String id, Map<String, ?> source) throws Exception {
		IndexRequest request = new IndexRequest(index);
		request.id(id);
		request.source(source);
		highLevelClient.index(request, RequestOptions.DEFAULT);
	}

	private static String snippet(String body) {
		if (body == null) {
			return "";
		}
		return body.length() <= 1500 ? body : body.substring(0, 1500);
	}

}
