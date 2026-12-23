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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.craftercms.core.controller.rest.ExceptionHandlers;
import org.craftercms.engine.search.legacy.SiteAwareOpenSearchService;
import org.craftercms.engine.service.context.SiteContext;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.opensearch.action.search.SearchRequest;
import org.opensearch.action.search.SearchResponse;
import org.opensearch.client.RequestOptions;
import org.opensearch.client.RestHighLevelClient;
import org.opensearch.core.common.bytes.BytesReference;
import org.opensearch.core.xcontent.MediaTypeRegistry;
import org.opensearch.core.xcontent.ToXContent;
import org.opensearch.core.xcontent.XContentHelper;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Caller-supplied site search bodies must not make the search cluster run a script.
 * These tests fail while a script can be hidden from the key denylist inside a wrapper query.
 */
public class SiteSearchControllerScriptQueryTest {

	private static final String REST_BASE_URI = "/api/1";
	private static final String SEARCH_URL = REST_BASE_URI + SiteSearchController.URL_ROOT
		+ SiteSearchController.URL_SEARCH;
	private static final String ELASTICSEARCH_SEARCH_URL = REST_BASE_URI + SiteSearchController.URL_ES_ROOT
		+ SiteSearchController.URL_SEARCH;
	private static final String SITE_NAME = "public-site";
	/**
	 * Painless source a caller would use to spend CPU on every candidate document.
	 */
	private static final String CALLER_SCRIPT =
		"long total = 0; for (long i = 0; i < 1000000L; ++i) { total += i; } return total > 0;";

	private final ObjectMapper objectMapper = new ObjectMapper();
	private final List<SearchRequest> capturedSearches = new ArrayList<>();
	private MockMvc mockMvc;
	private RestHighLevelClient client;

	@Before
	public void setUp() throws Exception {
		capturedSearches.clear();
		client = mock(RestHighLevelClient.class);
		when(client.search(any(SearchRequest.class), any(RequestOptions.class))).thenAnswer(invocation -> {
			capturedSearches.add(invocation.getArgument(0));
			SearchResponse response = mock(SearchResponse.class);
			when(response.toString()).thenReturn("{}");
			return response;
		});

		SiteAwareOpenSearchService searchService =
			new SiteAwareOpenSearchService(client, "%s", false, false);
		// Shipped defaults from crafter.engine.search.filters. Spring splits the property on the comma.
		searchService.setFilterQueries(new String[] {"-disabled:\"true\"", "-expired_dt:[* TO now]"});

		// Shipped default of crafter.engine.search.restricted.key.patterns
		mockMvc = buildMockMvc(searchService, new String[] {"script"});

		SiteContext siteContext = new SiteContext();
		siteContext.setSiteName(SITE_NAME);
		SiteContext.setCurrent(siteContext);
		SecurityContextHolder.getContext().setAuthentication(new AnonymousAuthenticationToken(
			"placeholder", "anonymousUser", AuthorityUtils.createAuthorityList("ROLE_ANONYMOUS")));
	}

	@After
	public void tearDown() {
		SiteContext.clear();
		SecurityContextHolder.clearContext();
	}

	@Test
	public void wrapperQueryDoesNotRunCallerScriptOnSearch() throws Exception {
		postSearch(SEARCH_URL, queryBody(wrapperQuery(scriptQuery())));

		assertNoCallerScriptExecuted();
	}

	@Test
	public void elasticsearchAliasDoesNotRunWrapperScript() throws Exception {
		postSearch(ELASTICSEARCH_SEARCH_URL, queryBody(wrapperQuery(scriptQuery())));

		assertNoCallerScriptExecuted();
	}

	@Test
	public void boolQueryDoesNotRunWrappedScript() throws Exception {
		ObjectNode boolQuery = objectMapper.createObjectNode();
		boolQuery.putObject("bool").putArray("must").add(wrapperQuery(scriptQuery()));

		postSearch(SEARCH_URL, queryBody(boolQuery));

		assertNoCallerScriptExecuted();
	}

	@Test
	public void nestedWrapperDoesNotRunCallerScript() throws Exception {
		postSearch(SEARCH_URL, queryBody(wrapperQuery(wrapperQuery(scriptQuery()))));

		assertNoCallerScriptExecuted();
	}

	@Test
	public void wrapperDoesNotRunScriptScoreQuery() throws Exception {
		ObjectNode scriptScore = objectMapper.createObjectNode();
		ObjectNode score = scriptScore.putObject("script_score");
		score.putObject("query").putObject("match_all");
		score.putObject("script").put("lang", "painless").put("source", CALLER_SCRIPT);

		postSearch(SEARCH_URL, queryBody(wrapperQuery(scriptScore)));

		assertNoCallerScriptExecuted();
	}

	@Test
	public void postFilterWrapperDoesNotRunCallerScript() throws Exception {
		ObjectNode body = objectMapper.createObjectNode();
		body.putObject("query").putObject("match_all");
		body.set("post_filter", wrapperQuery(scriptQuery()));

		postSearch(SEARCH_URL, body);

		assertNoCallerScriptExecuted();
	}

	@Test
	public void rescoreWrapperDoesNotRunCallerScript() throws Exception {
		ObjectNode scriptScore = objectMapper.createObjectNode();
		ObjectNode score = scriptScore.putObject("script_score");
		score.putObject("query").putObject("match_all");
		score.putObject("script").put("lang", "painless").put("source", CALLER_SCRIPT);

		ObjectNode body = objectMapper.createObjectNode();
		body.putObject("query").putObject("match_all");
		ObjectNode rescoreQuery = body.putObject("rescore").putObject("query");
		rescoreQuery.put("score_mode", "total");
		rescoreQuery.set("rescore_query", wrapperQuery(scriptScore));

		postSearch(SEARCH_URL, body);

		assertNoCallerScriptExecuted();
	}

	@Test
	public void aggregationFilterWrapperDoesNotRunCallerScript() throws Exception {
		ObjectNode body = objectMapper.createObjectNode();
		body.putObject("query").putObject("match_all");
		body.putObject("aggs").putObject("byScript").putObject("filter").setAll(wrapperQuery(scriptQuery()));

		postSearch(SEARCH_URL, body);

		assertNoCallerScriptExecuted();
	}

	@Test
	public void directScriptKeyIsNotExecuted() throws Exception {
		postSearch(SEARCH_URL, queryBody(scriptQuery()));

		assertTrue(capturedSearches.isEmpty());
		assertNoCallerScriptExecuted();
	}

	@Test
	public void scriptedMetricAggregationIsRejected() throws Exception {
		ObjectNode body = matchAllBody();
		ObjectNode metric = body.putObject("aggs").putObject("profit").putObject("scripted_metric");
		metric.put("init_script", "state.transactions = []");
		metric.put("map_script", "state.transactions.add(doc.price.value)");
		metric.put("combine_script", "return state.transactions");
		metric.put("reduce_script", "return states");

		assertRejected(SEARCH_URL, body);
	}

	@Test
	public void bucketScriptAggregationIsRejected() throws Exception {
		ObjectNode body = matchAllBody();
		body.putObject("aggs").putObject("salesDollars").putObject("bucket_script")
			.putObject("buckets_path").put("sales", "tShirtSales");

		assertRejected(SEARCH_URL, body);
	}

	@Test
	public void bucketSelectorAggregationIsRejected() throws Exception {
		ObjectNode body = matchAllBody();
		body.putObject("aggs").putObject("salesBucketFilter").putObject("bucket_selector")
			.putObject("buckets_path").put("totalSales", "totalSales");

		assertRejected(SEARCH_URL, body);
	}

	@Test
	public void runtimeMappingsAreRejected() throws Exception {
		ObjectNode body = matchAllBody();
		body.putObject("runtime_mappings").putObject("day_of_week").put("type", "keyword");

		assertRejected(SEARCH_URL, body);
	}

	@Test
	public void termsSetMinimumShouldMatchScriptIsRejected() throws Exception {
		ObjectNode termsSet = objectMapper.createObjectNode();
		ObjectNode field = termsSet.putObject("terms_set").putObject("programming_languages");
		field.putArray("terms").add("java").add("c++");
		field.putObject("minimum_should_match_script").put("source", "params.num_terms");

		assertRejected(SEARCH_URL, queryBody(termsSet));
	}

	@Test
	public void plainMatchQueryIsAccepted() throws Exception {
		ObjectNode match = objectMapper.createObjectNode();
		match.putObject("match").put("title", "crafter");

		MvcResult result = postSearch(SEARCH_URL, queryBody(match));

		assertEquals(200, result.getResponse().getStatus());
		assertEquals(1, capturedSearches.size());
	}

	@Test
	public void alwaysRejectedKeysAreRejectedWhenPatternsAreOverridden() throws Exception {
		// Operator replaced the default 'script' pattern with an unrelated pattern
		mockMvc = buildMockMvc(new SiteAwareOpenSearchService(client, "%s", false, false), new String[] {"custom_key"});

		assertRejected(SEARCH_URL, queryBody(wrapperQuery(scriptQuery())));
		assertRejected(SEARCH_URL, queryBody(scriptQuery()));

		ObjectNode termsSet = objectMapper.createObjectNode();
		termsSet.putObject("terms_set").putObject("programming_languages")
			.putObject("minimum_should_match_script").put("source", "params.num_terms");
		assertRejected(SEARCH_URL, queryBody(termsSet));

		ObjectNode runtime = matchAllBody();
		runtime.putObject("runtime_mappings").putObject("day_of_week").put("type", "keyword");
		assertRejected(SEARCH_URL, runtime);
	}

	@Test
	public void alwaysRejectedKeysAreRejectedWhenPatternsAreEmpty() throws Exception {
		mockMvc = buildMockMvc(new SiteAwareOpenSearchService(client, "%s", false, false), new String[0]);

		assertRejected(SEARCH_URL, queryBody(wrapperQuery(scriptQuery())));
		assertRejected(SEARCH_URL, queryBody(scriptQuery()));
	}

	@Test
	public void overriddenPatternsStillRejectMatchingKeys() throws Exception {
		mockMvc = buildMockMvc(new SiteAwareOpenSearchService(client, "%s", false, false), new String[] {"custom_key"});

		ObjectNode body = matchAllBody();
		body.putObject("custom_key").put("value", 1);

		assertRejected(SEARCH_URL, body);
	}

	private void assertRejected(String url, JsonNode body) throws Exception {
		MvcResult result = postSearch(url, body);

		assertEquals("expected HTTP 400 for " + body, 400, result.getResponse().getStatus());
		assertTrue("search cluster received a rejected request: " + body, capturedSearches.isEmpty());
	}

	private ObjectNode matchAllBody() {
		ObjectNode body = objectMapper.createObjectNode();
		body.putObject("query").putObject("match_all");
		return body;
	}

	private MockMvc buildMockMvc(SiteAwareOpenSearchService searchService, String[] restrictedKeyPatterns) {
		SiteSearchController controller = new SiteSearchController(searchService, objectMapper, restrictedKeyPatterns);
		return MockMvcBuilders.standaloneSetup(controller)
			.addPlaceholderValue("crafter.core.rest.base.uri", REST_BASE_URI)
			.setControllerAdvice(new ExceptionHandlers())
			.build();
	}

	private MvcResult postSearch(String url, JsonNode body) throws Exception {
		return mockMvc.perform(post(url)
			.contentType(MediaType.APPLICATION_JSON)
			.content(objectMapper.writeValueAsBytes(body)))
			.andReturn();
	}

	private ObjectNode queryBody(ObjectNode query) {
		ObjectNode body = objectMapper.createObjectNode();
		body.set("query", query);
		return body;
	}

	private ObjectNode scriptQuery() {
		ObjectNode query = objectMapper.createObjectNode();
		query.putObject("script").putObject("script").put("lang", "painless").put("source", CALLER_SCRIPT);
		return query;
	}

	private ObjectNode wrapperQuery(JsonNode innerQuery) throws Exception {
		String encoded = Base64.getEncoder().encodeToString(
			objectMapper.writeValueAsBytes(innerQuery));
		ObjectNode wrapper = objectMapper.createObjectNode();
		wrapper.putObject("wrapper").put("query", encoded);
		return wrapper;
	}

	private void assertNoCallerScriptExecuted() throws Exception {
		for (SearchRequest request : capturedSearches) {
			String body = searchBody(request);
			assertFalse("search cluster was asked to run a caller script on " + Arrays.toString(request.indices())
					+ ": " + body,
				executesCallerScript(objectMapper.readTree(body)));
		}
	}

	/**
	 * Serializes the request the way the OpenSearch high-level client writes the _search body.
	 */
	private static String searchBody(SearchRequest request) throws Exception {
		BytesReference bytes = XContentHelper.toXContent(request.source(), MediaTypeRegistry.JSON,
			ToXContent.EMPTY_PARAMS, false);
		return bytes.utf8ToString();
	}

	/**
	 * Decodes wrapper queries the way OpenSearch rewrites them, then looks for a script clause.
	 */
	private boolean executesCallerScript(JsonNode node) throws Exception {
		if (node == null || node.isNull()) {
			return false;
		}
		if (node.isArray()) {
			for (JsonNode element : node) {
				if (executesCallerScript(element)) {
					return true;
				}
			}
			return false;
		}
		if (!node.isObject()) {
			return false;
		}
		JsonNode wrapper = node.get("wrapper");
		if (wrapper != null && wrapper.has("query")) {
			byte[] decoded = decodeWrapperQuery(wrapper.get("query"));
			if (decoded == null || executesCallerScript(objectMapper.readTree(decoded))) {
				return true;
			}
		}
		if (node.has("script_score") || node.has("script_fields")) {
			return true;
		}
		JsonNode script = node.get("script");
		if (script != null && isScriptClause(script)) {
			return true;
		}
		for (JsonNode child : node) {
			if (executesCallerScript(child)) {
				return true;
			}
		}
		return false;
	}

	private static boolean isScriptClause(JsonNode script) {
		if (script.isTextual() && !script.asText().isEmpty()) {
			return true;
		}
		if (!script.isObject()) {
			return false;
		}
		if (script.has("source") || script.has("id")) {
			return true;
		}
		JsonNode nested = script.get("script");
		return nested != null && nested.isObject() && (nested.has("source") || nested.has("id"));
	}

	private static byte[] decodeWrapperQuery(JsonNode queryField) {
		if (queryField == null || !queryField.isTextual()) {
			return null;
		}
		String encoded = queryField.asText();
		try {
			return Base64.getDecoder().decode(encoded);
		} catch (IllegalArgumentException ignored) {
			try {
				return Base64.getMimeDecoder().decode(encoded);
			} catch (IllegalArgumentException ignoredAgain) {
				return encoded.getBytes(StandardCharsets.UTF_8);
			}
		}
	}
}
