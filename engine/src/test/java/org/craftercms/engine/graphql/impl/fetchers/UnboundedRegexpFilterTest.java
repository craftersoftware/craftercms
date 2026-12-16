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

import graphql.ExecutionInput;
import graphql.GraphQL;
import graphql.schema.GraphQLCodeRegistry;
import graphql.schema.GraphQLFieldDefinition;
import graphql.schema.GraphQLObjectType;
import graphql.schema.GraphQLSchema;
import org.apache.lucene.index.Term;
import org.apache.lucene.search.MultiTermQuery;
import org.apache.lucene.search.RegexpQuery;
import org.apache.lucene.util.automaton.Operations;
import org.apache.lucene.util.automaton.RegExp;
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

import java.util.List;
import java.util.Map;
import java.util.function.Function;

import static graphql.schema.FieldCoordinates.coordinates;
import static graphql.schema.GraphQLNonNull.nonNull;
import static org.craftercms.engine.graphql.SchemaUtils.CONTENT_ITEM_FIELDS;
import static org.craftercms.engine.graphql.SchemaUtils.CONTENT_ITEM_INTERFACE_TYPE;
import static org.craftercms.engine.graphql.SchemaUtils.FIELD_NAME_COMPONENTS;
import static org.craftercms.engine.graphql.SchemaUtils.FIELD_NAME_CONTENT_ITEMS;
import static org.craftercms.engine.graphql.SchemaUtils.FIELD_NAME_PAGES;
import static org.craftercms.engine.graphql.SchemaUtils.PAGE_FIELDS;
import static org.craftercms.engine.graphql.SchemaUtils.PAGE_INTERFACE_TYPE;
import static org.craftercms.engine.graphql.SchemaUtils.TYPE_ARGUMENTS;
import static org.craftercms.engine.graphql.SchemaUtils.createQueryWrapperType;
import static org.craftercms.engine.graphql.SchemaUtils.setTypeFromFieldName;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atMost;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;

/**
 * A caller-supplied GraphQL regexp filter must not be forwarded to search in a form that makes the
 * regexp compiler shipped with the search node spend a long time building an automaton.
 */
@RunWith(MockitoJUnitRunner.class)
public class UnboundedRegexpFilterTest {

    /**
     * Nested bounded repeats. OpenSearch 3.10 compiles this with Lucene {@link RegexpQuery} before the
     * determinize work limit is applied, and that build takes seconds for this pattern.
     */
    private static final String EXPENSIVE_PATTERN = "(((a){1,40}){1,40}){1,40}";

    /**
     * Compilation of every regexp clause on a content query has to finish well under the time the
     * pattern above takes when the clause carries no tighter limit than the search server's default.
     */
    private static final long COMPILE_BUDGET_MS = 1000;

    /**
     * OpenSearch 3.10 {@code index.max_regex_length} default. Longer values are rejected before compilation.
     */
    private static final int DEFAULT_MAX_REGEX_LENGTH = 1000;

    /**
     * OpenSearch 3.10 refuses {@code max_determinized_states} above this before compilation.
     */
    private static final int MAX_DETERMINIZE_WORK_LIMIT = 1_000_000;

    private static final String ROOT = "Query";

    @Mock
    private OpenSearchClientWrapper searchClient;

    private GraphQL graphQL;

    @Before
    public void setUp() throws Exception {
        ContentTypeBasedDataFetcher dataFetcher = new ContentTypeBasedDataFetcher(
                10, "lastModifiedDate_dt", "DESC", searchClient);
        lenient().when(searchClient.search(anySearchRequest(), eq(Map.class))).thenReturn(emptySearchResponse());
        graphQL = GraphQL.newGraphQL(schema(dataFetcher)).build();
    }

    @Test(timeout = 60000)
    public void contentItemsStringFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  contentItems {
                    items {
                      internal__name(filter: { regex: "%s" })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void pagesStringFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  pages {
                    items {
                      internal__name(filter: { regex: "%s" })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void componentsStringFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  components {
                    items {
                      internal__name(filter: { regex: "%s" })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void contentTypeTextFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  page_article {
                    items {
                      description_t(filter: { regex: "%s" })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void nestedStringFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  page_article {
                    items {
                      section {
                        title_s(filter: { regex: "%s" })
                      }
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void regexVariableDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                query ($pattern: String) {
                  contentItems {
                    items {
                      internal__name(filter: { regex: $pattern })
                    }
                  }
                }
                """, Map.of("pattern", EXPENSIVE_PATTERN));
    }

    @Test(timeout = 60000)
    public void filterVariableDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                query ($filter: StringFilters) {
                  contentItems {
                    items {
                      internal__name(filter: $filter)
                    }
                  }
                }
                """, Map.of("filter", Map.of("regex", EXPENSIVE_PATTERN)));
    }

    @Test(timeout = 60000)
    public void andFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  contentItems {
                    items {
                      internal__name(filter: { and: [{ regex: "%s" }] })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void orFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  contentItems {
                    items {
                      internal__name(filter: { or: [{ regex: "%s" }] })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    @Test(timeout = 60000)
    public void notFilterDoesNotForceExpensiveRegexpCompilation() throws Exception {
        assertQueryStaysWithinCompileBudget("""
                {
                  contentItems {
                    items {
                      internal__name(filter: { not: [{ regex: "%s" }] })
                    }
                  }
                }
                """.formatted(EXPENSIVE_PATTERN), Map.of());
    }

    private void assertQueryStaysWithinCompileBudget(String query, Map<String, Object> variables) throws Exception {
        graphQL.execute(ExecutionInput.newExecutionInput()
                .query(query)
                .variables(variables)
                .context(null)
                .build());

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Function<SearchRequest.Builder, ObjectBuilder<SearchRequest>>> captor =
                ArgumentCaptor.forClass(Function.class);
        verify(searchClient, atMost(1)).search(captor.capture(), eq(Map.class));
        if (captor.getAllValues().isEmpty()) {
            // Rejected before a search was issued.
            return;
        }

        SearchRequest request = SearchRequest.of(captor.getValue());
        if (request.query() != null) {
            assertRegexpClausesStayWithinBudget(request.query());
        }
    }

    private static void assertRegexpClausesStayWithinBudget(Query query) {
        if (query.isRegexp()) {
            assertRegexpClauseStaysWithinBudget(query);
            return;
        }
        if (!query.isBool()) {
            return;
        }
        var bool = query.bool();
        bool.filter().forEach(UnboundedRegexpFilterTest::assertRegexpClausesStayWithinBudget);
        bool.must().forEach(UnboundedRegexpFilterTest::assertRegexpClausesStayWithinBudget);
        bool.should().forEach(UnboundedRegexpFilterTest::assertRegexpClausesStayWithinBudget);
        bool.mustNot().forEach(UnboundedRegexpFilterTest::assertRegexpClausesStayWithinBudget);
    }

    private static void assertRegexpClauseStaysWithinBudget(Query query) {
        var regexp = query.regexp();
        String value = regexp.value();
        Integer configuredLimit = regexp.maxDeterminizedStates();
        int workLimit = configuredLimit == null ? Operations.DEFAULT_DETERMINIZE_WORK_LIMIT : configuredLimit;
        if (value.length() > DEFAULT_MAX_REGEX_LENGTH || workLimit < 0 || workLimit > MAX_DETERMINIZE_WORK_LIMIT) {
            return;
        }

        int syntaxFlags = resolveSyntaxFlags(regexp.flags());
        int matchFlags = Boolean.TRUE.equals(regexp.caseInsensitive()) ? RegExp.ASCII_CASE_INSENSITIVE : 0;
        long startedAt = System.nanoTime();
        try {
            new RegexpQuery(
                    new Term(regexp.field(), value),
                    syntaxFlags,
                    matchFlags,
                    RegexpQuery.DEFAULT_PROVIDER,
                    workLimit,
                    MultiTermQuery.CONSTANT_SCORE_REWRITE);
        } catch (RuntimeException ex) {
            // A rejection still counts the work already spent building the automaton.
        }
        long elapsedMs = (System.nanoTime() - startedAt) / 1_000_000L;
        assertTrue("Regexp filter on '" + regexp.field() + "' forced automaton compilation to run for "
                + elapsedMs + " ms", elapsedMs < COMPILE_BUDGET_MS);
    }

    /**
     * Mirrors OpenSearch 3.10 {@code RegexpFlag.resolveValue} plus the flag mask applied in
     * {@code RegexpQueryBuilder.doToQuery} when the client omits flags.
     */
    private static int resolveSyntaxFlags(String flags) {
        int syntaxFlags;
        if (flags == null || flags.isEmpty()) {
            syntaxFlags = RegExp.ALL;
        } else {
            syntaxFlags = RegExp.NONE;
            for (String part : flags.split("\\|")) {
                switch (part.trim().toUpperCase()) {
                    case "ALL" -> syntaxFlags = RegExp.ALL;
                    case "NONE", "" -> {
                    }
                    case "INTERSECTION" -> syntaxFlags |= RegExp.INTERSECTION;
                    case "COMPLEMENT" -> syntaxFlags |= RegExp.DEPRECATED_COMPLEMENT;
                    case "EMPTY" -> syntaxFlags |= RegExp.EMPTY;
                    case "ANYSTRING" -> syntaxFlags |= RegExp.ANYSTRING;
                    case "INTERVAL" -> syntaxFlags |= RegExp.INTERVAL;
                    default -> syntaxFlags = RegExp.ALL;
                }
            }
        }
        return syntaxFlags & (RegExp.ALL | RegExp.DEPRECATED_COMPLEMENT);
    }

    private static GraphQLSchema schema(ContentTypeBasedDataFetcher dataFetcher) {
        GraphQLFieldDefinition.Builder description = GraphQLFieldDefinition.newFieldDefinition().name("description_t");
        setTypeFromFieldName("description_t", description);
        GraphQLFieldDefinition.Builder title = GraphQLFieldDefinition.newFieldDefinition().name("title_s");
        setTypeFromFieldName("title_s", title);
        GraphQLObjectType section = GraphQLObjectType.newObject()
                .name("Section")
                .field(title)
                .build();
        GraphQLObjectType article = GraphQLObjectType.newObject()
                .name("page_article")
                .withInterface(CONTENT_ITEM_INTERFACE_TYPE)
                .withInterface(PAGE_INTERFACE_TYPE)
                .fields(CONTENT_ITEM_FIELDS)
                .fields(PAGE_FIELDS)
                .field(description)
                .field(GraphQLFieldDefinition.newFieldDefinition().name("section").type(section))
                .build();

        GraphQLObjectType root = GraphQLObjectType.newObject()
                .name(ROOT)
                .field(GraphQLFieldDefinition.newFieldDefinition()
                        .name(FIELD_NAME_CONTENT_ITEMS)
                        .type(nonNull(createQueryWrapperType(FIELD_NAME_CONTENT_ITEMS, CONTENT_ITEM_INTERFACE_TYPE,
                                "All content items")))
                        .arguments(TYPE_ARGUMENTS))
                .field(GraphQLFieldDefinition.newFieldDefinition()
                        .name(FIELD_NAME_PAGES)
                        .type(nonNull(createQueryWrapperType(FIELD_NAME_PAGES, PAGE_INTERFACE_TYPE, "All pages")))
                        .arguments(TYPE_ARGUMENTS))
                .field(GraphQLFieldDefinition.newFieldDefinition()
                        .name(FIELD_NAME_COMPONENTS)
                        .type(nonNull(createQueryWrapperType(FIELD_NAME_COMPONENTS, CONTENT_ITEM_INTERFACE_TYPE,
                                "All components")))
                        .arguments(TYPE_ARGUMENTS))
                .field(GraphQLFieldDefinition.newFieldDefinition()
                        .name("page_article")
                        .type(nonNull(createQueryWrapperType("page_article", article, "Article pages")))
                        .arguments(TYPE_ARGUMENTS))
                .build();

        GraphQLCodeRegistry codeRegistry = GraphQLCodeRegistry.newCodeRegistry()
                .typeResolver(CONTENT_ITEM_INTERFACE_TYPE, env -> article)
                .typeResolver(PAGE_INTERFACE_TYPE, env -> article)
                .dataFetcher(coordinates(ROOT, FIELD_NAME_CONTENT_ITEMS), dataFetcher)
                .dataFetcher(coordinates(ROOT, FIELD_NAME_PAGES), dataFetcher)
                .dataFetcher(coordinates(ROOT, FIELD_NAME_COMPONENTS), dataFetcher)
                .dataFetcher(coordinates(ROOT, "page_article"), dataFetcher)
                .build();

        return GraphQLSchema.newSchema()
                .query(root)
                .additionalType(article)
                .codeRegistry(codeRegistry)
                .build();
    }

    private static Function<SearchRequest.Builder, ObjectBuilder<SearchRequest>> anySearchRequest() {
        return any();
    }

    private static SearchResponse<Map> emptySearchResponse() {
        return SearchResponse.searchResponseOf(response -> response
                .took(1)
                .timedOut(false)
                .shards(shards -> shards.total(1).successful(1).failed(0))
                .hits(hits -> hits
                        .total(total -> total.value(0).relation(TotalHitsRelation.Eq))
                        .hits(List.of())));
    }

}
