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
package org.craftercms.engine.graphql;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Item;
import org.craftercms.core.service.Tree;
import org.craftercms.engine.controller.rest.SiteGraphQLController;
import org.craftercms.engine.exception.ScriptNotFoundException;
import org.craftercms.engine.graphql.impl.GraphQLFactoryImpl;
import org.craftercms.engine.graphql.impl.fetchers.ContentTypeBasedDataFetcher;
import org.craftercms.engine.graphql.impl.type.GraphQLTypeFactoryImpl;
import org.craftercms.engine.scripting.Script;
import org.craftercms.engine.scripting.ScriptFactory;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.search.opensearch.client.OpenSearchClientWrapper;
import org.craftercms.search.opensearch.exception.OpenSearchException;
import org.dom4j.DocumentHelper;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.opensearch.client.opensearch.core.SearchResponse;
import org.opensearch.client.opensearch.core.search.TotalHitsRelation;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;

import static org.craftercms.engine.graphql.SchemaUtils.FIELD_NAME_COMPONENTS;
import static org.craftercms.engine.graphql.SchemaUtils.FIELD_NAME_CONTENT_ITEMS;
import static org.craftercms.engine.graphql.SchemaUtils.FIELD_NAME_PAGES;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * A single public GraphQL request must not fan out into one OpenSearch search per alias,
 * and caller-supplied pagination must not be forwarded past the configured limits.
 *
 * <p>The shipped defaults exercised here are {@code crafter.engine.graphql.query.limit=10}
 * and the search cluster result window of 10_000 (the same ceiling
 * {@code SearchServiceInternalImpl} documents for {@code index.max_result_window}).</p>
 */
public class UnboundedContentGraphQLQueryTest {

	/**
	 * Shipped {@code crafter.engine.graphql.query.limit}.
	 */
	private static final int CONFIGURED_DEFAULT_LIMIT = 10;

	/**
	 * OpenSearch {@code index.max_result_window} default. One request must not page past it.
	 */
	private static final int MAX_RESULT_WINDOW = 10_000;

	private static final int ATTACK_ALIASES = 300;

	private static final int LARGER_ATTACK_ALIASES = 600;

	private static final int ATTACK_LIMIT = 100_000;

	private static final int ATTACK_OFFSET = 100_000;

	private static final String ROOT_QUERY_TYPE = "craftercms_site";

	private static final String CONTENT_TYPE_NAME = "/component/article";

	private static final String CONTENT_TYPE_FIELD = "component_article";

	private static final String REPO_CONFIG_FOLDER = "/config/studio/content-types";

	private final ObjectMapper objectMapper = new ObjectMapper();

	private RecordingSearchClient searchClient;

	private CountingExecutor jobPool;

	private SiteContext siteContext;

	private SiteGraphQLController controller;

	@Before
	public void setUp() throws Exception {
		searchClient = new RecordingSearchClient();
		jobPool = new CountingExecutor();

		ContentTypeBasedDataFetcher dataFetcher = new ContentTypeBasedDataFetcher(
			CONFIGURED_DEFAULT_LIMIT, "lastModifiedDate_dt", "DESC", searchClient, new String[]{"__typename"});
		GraphQLTypeFactoryImpl typeFactory = new GraphQLTypeFactoryImpl(
			Collections.emptyMap(),
			ROOT_QUERY_TYPE,
			new String[]{"folder-name"},
			"form/content-type",
			"form/title",
			"form/sections/section/fields/field",
			"id",
			"type",
			"title");
		typeFactory.setFieldFactories(Collections.emptyMap());

		GraphQLFactoryImpl factory = new GraphQLFactoryImpl(
			"/scripts/graphql/init.groovy",
			REPO_CONFIG_FOLDER,
			"form-definition.xml",
			ROOT_QUERY_TYPE,
			typeFactory,
			dataFetcher,
			jobPool);
		factory.setDisableVariableRestrictions(false);

		siteContext = new SiteContext();
		siteContext.setSiteName("editorial");
		siteContext.setStoreService(contentStoreWithArticleType());
		siteContext.setScriptFactory(missingSchemaScript());
		siteContext.setGraphQLFactory(factory);

		Field graphQLField = SiteContext.class.getDeclaredField("graphQL");
		graphQLField.setAccessible(true);
		graphQLField.set(siteContext, factory.getInstance(siteContext));

		controller = new SiteGraphQLController();
	}

	@After
	public void tearDown() {
		SiteContext.clear();
	}

	@Test
	public void ordinaryContentItemsQueryIssuesOneBoundedSearch() throws Exception {
		Outcome outcome = post("{ contentItems { total } }", null);

		assertEquals(describe(outcome), 1, outcome.searches.size());
		assertEquals(describe(outcome), 1, outcome.submissions);
		assertPageBounded(outcome);
	}

	@Test
	public void explicitLimitWithinTheDefaultStillSearchesOnce() throws Exception {
		Outcome outcome = post("{ contentItems(limit: " + CONFIGURED_DEFAULT_LIMIT + ", offset: 0) { total } }", null);

		assertEquals(describe(outcome), 1, outcome.searches.size());
		assertPageBounded(outcome);
	}

	@Test
	public void aliasedContentItemsDoNotFanOutOnPost() throws Exception {
		assertAliasFanOutIsBounded(FIELD_NAME_CONTENT_ITEMS);
	}

	@Test
	public void aliasedPagesDoNotFanOut() throws Exception {
		assertAliasFanOutIsBounded(FIELD_NAME_PAGES);
	}

	@Test
	public void aliasedComponentsDoNotFanOut() throws Exception {
		assertAliasFanOutIsBounded(FIELD_NAME_COMPONENTS);
	}

	@Test
	public void aliasedContentTypeQueryDoesNotFanOut() throws Exception {
		assertAliasFanOutIsBounded(CONTENT_TYPE_FIELD);
	}

	@Test
	public void fragmentOfMixedSearchFieldsDoesNotFanOut() throws Exception {
		Outcome baseline = post(mixedFragment(1, null, null), null);
		assertEquals(describe(baseline), 4, baseline.searches.size());
		assertPageBounded(baseline);

		// Stay under graphql-java's default 15_000 token parser ceiling so a parse
		// rejection cannot be mistaken for a query limit. 40 and 80 aliases of each
		// search field are still far more searches than one request may run.
		int attackAliasesPerField = 40;
		int largerAliasesPerField = 80;
		String attack = mixedFragment(attackAliasesPerField, ATTACK_LIMIT, ATTACK_OFFSET);
		Outcome outcome = post(attack, null);

		assertFanOutBounded(outcome, attackAliasesPerField * 4);
		assertPageBounded(outcome);

		Outcome larger = post(mixedFragment(largerAliasesPerField, ATTACK_LIMIT, ATTACK_OFFSET), null);
		assertTrue("doubling a mixed alias attack must not perform more searches",
			larger.searches.size() <= outcome.searches.size());
		assertTrue("doubling a mixed alias attack must not submit more job-pool tasks",
			larger.submissions <= outcome.submissions);
		assertPageBounded(larger);
	}

	@Test
	public void aliasedContentItemsDoNotFanOutOnGet() throws Exception {
		Outcome baseline = get(fragmentQuery(FIELD_NAME_CONTENT_ITEMS, 1, null, null), null);
		assertEquals(describe(baseline), 1, baseline.searches.size());

		Outcome attack = get(fragmentQuery(FIELD_NAME_CONTENT_ITEMS, ATTACK_ALIASES, ATTACK_LIMIT, null), null);
		assertFanOutBounded(attack, ATTACK_ALIASES);
		assertPageBounded(attack);
	}

	@Test
	public void callerLimitAndOffsetVariablesAreNotForwarded() throws Exception {
		String query = "query ($limit: Int, $offset: Int) { contentItems(limit: $limit, offset: $offset) { total } }";
		Map<String, Object> variables = new LinkedHashMap<>();
		variables.put("limit", ATTACK_LIMIT);
		variables.put("offset", ATTACK_OFFSET);

		Outcome posted = post(query, variables);
		assertPageBounded(posted);

		Outcome fetched = get(query, variables);
		assertPageBounded(fetched);
	}

	@Test
	public void callerLimitAndOffsetLiteralsAreNotForwarded() throws Exception {
		String query = "{ contentItems(limit: " + ATTACK_LIMIT + ", offset: " + ATTACK_OFFSET + ") { total } }";

		assertPageBounded(post(query, null));
		assertPageBounded(get(query, null));
	}

	private void assertAliasFanOutIsBounded(String fieldName) throws Exception {
		Outcome baseline = post(fragmentQuery(fieldName, 1, null, null), null);
		assertEquals(describe(baseline), 1, baseline.searches.size());
		assertPageBounded(baseline);

		Outcome attack = post(fragmentQuery(fieldName, ATTACK_ALIASES, ATTACK_LIMIT, ATTACK_OFFSET), null);
		assertFanOutBounded(attack, ATTACK_ALIASES);
		assertPageBounded(attack);

		Outcome larger = post(fragmentQuery(fieldName, LARGER_ATTACK_ALIASES, ATTACK_LIMIT, ATTACK_OFFSET), null);
		assertFanOutBounded(larger, LARGER_ATTACK_ALIASES);
		assertTrue("doubling aliases of " + fieldName + " must not perform more searches",
			larger.searches.size() <= attack.searches.size());
		assertTrue("doubling aliases of " + fieldName + " must not submit more job-pool tasks",
			larger.submissions <= attack.submissions);
		assertPageBounded(larger);
	}

	/**
	 * A request that repeats a search field {@code aliases} times must not cost one search,
	 * or one shared-pool task, per repetition.
	 */
	private static void assertFanOutBounded(Outcome outcome, int aliases) {
		assertTrue("one request with " + aliases + " search selections issued " + outcome.searches.size()
				+ " searches: " + describe(outcome),
			outcome.searches.size() * 10 < aliases);
		assertTrue("one request with " + aliases + " search selections submitted " + outcome.submissions
				+ " tasks to the shared job pool: " + describe(outcome),
			outcome.submissions * 10 < aliases);
	}

	private static void assertPageBounded(Outcome outcome) {
		for (SearchRequest request : outcome.searches) {
			int size = request.size() == null ? 0 : request.size();
			int from = request.from() == null ? 0 : request.from();
			long window = (long) from + size;
			assertTrue("search from=" + from + " size=" + size
					+ " exceeds the configured limit of " + CONFIGURED_DEFAULT_LIMIT
					+ " or pages past the result window of " + MAX_RESULT_WINDOW,
				size <= CONFIGURED_DEFAULT_LIMIT && from >= 0 && window <= MAX_RESULT_WINDOW);
		}
	}

	private static String fragmentQuery(String fieldName, int aliases, Integer limit, Integer offset) {
		StringBuilder selections = new StringBuilder();
		for (int i = 0; i < aliases; i++) {
			selections.append("a").append(i).append(": ").append(fieldName);
			appendPagination(selections, limit, offset);
			selections.append(" { total }\n");
		}
		return "{ ...Attack }\nfragment Attack on " + ROOT_QUERY_TYPE + " {\n" + selections + "}";
	}

	private static String mixedFragment(int aliasesPerField, Integer limit, Integer offset) {
		StringBuilder selections = new StringBuilder();
		String[] fields = {FIELD_NAME_CONTENT_ITEMS, FIELD_NAME_PAGES, FIELD_NAME_COMPONENTS, CONTENT_TYPE_FIELD};
		for (String fieldName : fields) {
			for (int i = 0; i < aliasesPerField; i++) {
				selections.append(fieldName.replace("_", "")).append(i).append(": ").append(fieldName);
				appendPagination(selections, limit, offset);
				selections.append(" { total }\n");
			}
		}
		return "{ ...Attack }\nfragment Attack on " + ROOT_QUERY_TYPE + " {\n" + selections + "}";
	}

	private static void appendPagination(StringBuilder selections, Integer limit, Integer offset) {
		if (limit == null && offset == null) {
			return;
		}
		selections.append("(");
		boolean wrote = false;
		if (limit != null) {
			selections.append("limit: ").append(limit);
			wrote = true;
		}
		if (offset != null) {
			if (wrote) {
				selections.append(", ");
			}
			selections.append("offset: ").append(offset);
		}
		selections.append(")");
	}

	private Outcome post(String query, Map<String, Object> variables) throws Exception {
		return execute(true, query, variables);
	}

	private Outcome get(String query, Map<String, Object> variables) throws Exception {
		return execute(false, query, variables);
	}

	private Outcome execute(boolean post, String query, Map<String, Object> variables) throws Exception {
		searchClient.searches.clear();
		jobPool.submissions.set(0);
		SiteContext.setCurrent(siteContext);
		try {
			Map<String, Object> result;
			if (post) {
				QueryRequest request = new QueryRequest();
				request.setQuery(query);
				request.setVariables(variables);
				result = controller.query(request);
			} else {
				String variablesStr = variables == null ? null : objectMapper.writeValueAsString(variables);
				result = controller.query(query, null, variablesStr);
			}
			return new Outcome(List.copyOf(searchClient.searches), jobPool.submissions.get(), result);
		} finally {
			SiteContext.clear();
		}
	}

	private static String describe(Outcome outcome) {
		Object errors = outcome.result == null ? null : outcome.result.get("errors");
		return "searches=" + outcome.searches.size() + " submissions=" + outcome.submissions + " errors=" + errors;
	}

	private ContentStoreService contentStoreWithArticleType() throws Exception {
		Item form = new Item();
		form.setName("form-definition.xml");
		form.setUrl(REPO_CONFIG_FOLDER + "/component/article/form-definition.xml");
		form.setDescriptorDom(DocumentHelper.parseText(
			"<form><content-type>" + CONTENT_TYPE_NAME + "</content-type><title>Article</title></form>"));

		Tree tree = new Tree();
		tree.setUrl(REPO_CONFIG_FOLDER);
		tree.addChild(form);

		InvocationHandler handler = (proxy, method, args) -> {
			if ("findTree".equals(method.getName()) && !method.isDefault()) {
				return tree;
			}
			if (method.isDefault()) {
				return InvocationHandler.invokeDefault(proxy, method, args);
			}
			return null;
		};
		return (ContentStoreService) Proxy.newProxyInstance(
			ContentStoreService.class.getClassLoader(),
			new Class<?>[]{ContentStoreService.class},
			handler);
	}

	private static ScriptFactory missingSchemaScript() {
		return new ScriptFactory() {
			@Override
			public String getScriptFileExtension() {
				return ".groovy";
			}

			@Override
			public Script getScript(String url) {
				throw new ScriptNotFoundException("No custom GraphQL schema", null);
			}
		};
	}

	private static final class CountingExecutor implements Executor {
		private final AtomicInteger submissions = new AtomicInteger();

		@Override
		public void execute(Runnable command) {
			submissions.incrementAndGet();
			command.run();
		}
	}

	/**
	 * Records every search that reaches {@link OpenSearchClientWrapper}. Default methods on that
	 * interface all delegate to {@link #search(SearchRequest, Class, Map)}.
	 */
	private static final class RecordingSearchClient implements OpenSearchClientWrapper {
		private final List<SearchRequest> searches = new ArrayList<>();

		@Override
		public <T> SearchResponse<T> search(SearchRequest request, Class<T> documentClass,
						    Map<String, Object> parameters) throws OpenSearchException {
			searches.add(request);
			return emptyResponse();
		}

		@SuppressWarnings("unchecked")
		private static <T> SearchResponse<T> emptyResponse() {
			return (SearchResponse<T>) SearchResponse.searchResponseOf(r -> r
				.took(1)
				.timedOut(false)
				.shards(s -> s.total(1).successful(1).failed(0))
				.hits(h -> h
					.total(t -> t.value(0).relation(TotalHitsRelation.Eq))
					.hits(List.of())));
		}
	}

	private static final class Outcome {
		private final List<SearchRequest> searches;
		private final int submissions;
		private final Map<String, Object> result;

		private Outcome(List<SearchRequest> searches, int submissions, Map<String, Object> result) {
			this.searches = searches;
			this.submissions = submissions;
			this.result = result;
		}
	}

}
