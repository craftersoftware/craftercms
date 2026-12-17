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
package org.craftercms.engine.graphql.impl.fetchers;

import graphql.ErrorType;
import graphql.ExecutionInput;
import graphql.ExecutionResult;
import graphql.GraphQL;
import graphql.GraphQLError;
import graphql.schema.GraphQLSchema;
import graphql.schema.idl.RuntimeWiring;
import graphql.schema.idl.SchemaGenerator;
import graphql.schema.idl.SchemaParser;
import org.craftercms.commons.http.RequestContext;
import org.craftercms.search.opensearch.client.OpenSearchClientWrapper;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.opensearch.client.opensearch._types.query_dsl.Query;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.opensearch.client.opensearch.core.SearchResponse;
import org.opensearch.client.opensearch.core.search.TotalHitsRelation;
import org.opensearch.client.util.ObjectBuilder;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import static graphql.schema.AsyncDataFetcher.async;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Tests that the {@code regex} filters of {@link ContentTypeBasedDataFetcher} are checked by the
 * {@link RegexpFilterGuard}, use its configurable limits and are reported as GraphQL errors.
 */
@RunWith(MockitoJUnitRunner.class)
public class ContentTypeBasedDataFetcherRegexpTest {

	private static final String SCHEMA = """
			type Query {
				contentItems(offset: Int, limit: Int): ItemsResult
			}
			type ItemsResult {
				total: Int
				items: [Item]
			}
			type Item {
				title_s(filter: StringFilter): String
			}
			input StringFilter {
				equals: String
				regex: String
			}
			""";

	@Mock
	private OpenSearchClientWrapper searchClient;

	private ContentTypeBasedDataFetcher dataFetcher;

	@Before
	public void setUp() throws Exception {
		dataFetcher = new ContentTypeBasedDataFetcher(10, "lastModifiedDate_dt", "DESC", searchClient);
		when(searchClient.search(anySearchRequest(), eq(Map.class))).thenReturn(emptySearchResponse());
	}

	@Test
	public void inlineFilterIsSentWithFlagsAndLimits() throws Exception {
		ExecutionResult result = execute("{ contentItems { items { title_s(filter: { regex: \"(red|green|blue){1,100}\" }) } } }");

		assertTrue(result.getErrors().toString(), result.getErrors().isEmpty());
		Query regexp = findRegexp(capturedSearchRequest().query());
		assertEquals("title_s", regexp.regexp().field());
		assertEquals("(red|green|blue){1,100}", regexp.regexp().value());
		assertEquals(RegexpFilterGuard.REGEX_FLAGS, regexp.regexp().flags());
		assertEquals(Integer.valueOf(RegexpFilterGuard.DEFAULT_MAX_DETERMINIZED_STATES),
				regexp.regexp().maxDeterminizedStates());
	}

	@Test
	public void variableFilterIsSentWithFlagsAndLimits() throws Exception {
		ExecutionResult result = execute(
				"query($f: StringFilter) { contentItems { items { title_s(filter: $f) } } }",
				Map.of("f", Map.of("regex", ".{1000}x")));

		assertTrue(result.getErrors().toString(), result.getErrors().isEmpty());
		Query regexp = findRegexp(capturedSearchRequest().query());
		assertEquals(".{1000}x", regexp.regexp().value());
		assertEquals(RegexpFilterGuard.REGEX_FLAGS, regexp.regexp().flags());
	}

	@Test
	public void limitsComeFromTheSetters() throws Exception {
		dataFetcher.setMaxRegexLength(50);
		dataFetcher.setMaxRegexExpandedSize(10);
		dataFetcher.setMaxRegexDeterminizedStates(123);

		ExecutionResult accepted = execute("{ contentItems { items { title_s(filter: { regex: \"a{1,10}\" }) } } }");
		assertTrue(accepted.getErrors().toString(), accepted.getErrors().isEmpty());
		assertEquals(Integer.valueOf(123),
				findRegexp(capturedSearchRequest().query()).regexp().maxDeterminizedStates());

		ExecutionResult rejected = execute("{ contentItems { items { title_s(filter: { regex: \"a{1,11}\" }) } } }");
		assertEquals(1, rejected.getErrors().size());
	}

	@Test
	public void rejectedFilterIsAGraphQLErrorAndNoSearchIsSent() throws Exception {
		String secret = "secret-pattern";
		ExecutionResult inline = execute("{ contentItems { items { title_s(filter: { regex: \"(" + secret + "\" }) } } }");
		ExecutionResult variable = execute(
				"query($f: StringFilter) { contentItems { items { title_s(filter: $f) } } }",
				Map.of("f", Map.of("regex", "(((a){1,40}){1,40}){1,40}" + secret)));

		for (ExecutionResult result : List.of(inline, variable)) {
			assertEquals(result.getErrors().toString(), 1, result.getErrors().size());
			GraphQLError error = result.getErrors().get(0);
			assertNotNull(error.getMessage());
			assertFalse(error.getMessage(), error.getMessage().contains(secret));
			assertEquals(ErrorType.DataFetchingException, error.getErrorType());
		}
		assertTrue(inline.getErrors().get(0).getMessage().endsWith("Invalid regex filter"));
		assertTrue(variable.getErrors().get(0).getMessage().endsWith("Regex filter is too complex, reduce its repetitions or length"));
		verify(searchClient, never()).search(anySearchRequest(), eq(Map.class));
	}

	private ExecutionResult execute(String query) throws Exception {
		return execute(query, Map.of());
	}

	private ExecutionResult execute(String query, Map<String, Object> variables) throws Exception {
		// Same wrapping as the search fetcher of the schema factory, errors are raised from an async task
		RuntimeWiring wiring = RuntimeWiring.newRuntimeWiring()
				.type("Query", t -> t.dataFetcher("contentItems", async(dataFetcher, Runnable::run)))
				.build();
		GraphQLSchema schema = new SchemaGenerator().makeExecutableSchema(new SchemaParser().parse(SCHEMA), wiring);
		return GraphQL.newGraphQL(schema).build().execute(ExecutionInput.newExecutionInput()
				.query(query)
				.variables(variables)
				.context(mock(RequestContext.class))
				.build());
	}

	private static Query findRegexp(Query query) {
		if (query.isRegexp()) {
			return query;
		}
		if (query.isBool()) {
			List<Query> children = new ArrayList<>();
			children.addAll(query.bool().filter());
			children.addAll(query.bool().must());
			children.addAll(query.bool().should());
			children.addAll(query.bool().mustNot());
			for (Query child : children) {
				Query found = findRegexp(child);
				if (found != null) {
					return found;
				}
			}
		}
		return null;
	}

	private static Function<SearchRequest.Builder, ObjectBuilder<SearchRequest>> anySearchRequest() {
		return any();
	}

	@SuppressWarnings("unchecked")
	private SearchRequest capturedSearchRequest() throws Exception {
		ArgumentCaptor<Function<SearchRequest.Builder, ObjectBuilder<SearchRequest>>> captor =
				ArgumentCaptor.forClass(Function.class);
		verify(searchClient).search(captor.capture(), eq(Map.class));
		return SearchRequest.of(captor.getValue());
	}

	private static SearchResponse<Map> emptySearchResponse() {
		return SearchResponse.searchResponseOf(r -> r
				.took(1)
				.timedOut(false)
				.shards(s -> s
						.total(1)
						.successful(1)
						.failed(0)
				)
				.hits(h -> h
						.total(t -> t
								.value(0)
								.relation(TotalHitsRelation.Eq)
						)
						.hits(List.of())
				)
		);
	}

}
