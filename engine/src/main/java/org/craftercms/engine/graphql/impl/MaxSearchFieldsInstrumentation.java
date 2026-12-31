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

package org.craftercms.engine.graphql.impl;

import java.util.concurrent.atomic.AtomicInteger;

import graphql.ExecutionResult;
import graphql.analysis.QueryTraverser;
import graphql.analysis.QueryVisitorFieldEnvironment;
import graphql.analysis.QueryVisitorStub;
import graphql.execution.AbortExecutionException;
import graphql.execution.ExecutionContext;
import graphql.execution.instrumentation.InstrumentationContext;
import graphql.execution.instrumentation.InstrumentationState;
import graphql.execution.instrumentation.SimpleInstrumentationContext;
import graphql.execution.instrumentation.SimplePerformantInstrumentation;
import graphql.execution.instrumentation.parameters.InstrumentationExecuteOperationParameters;
import graphql.schema.DataFetcher;
import graphql.schema.GraphQLObjectType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import static java.lang.String.format;

/**
 * Rejects an operation before any field is fetched when it selects more fields backed by the search data fetcher
 * than allowed. Every alias, and every field reached through a fragment, counts as a separate search.
 *
 * @since 5.0
 */
public class MaxSearchFieldsInstrumentation extends SimplePerformantInstrumentation {

	private static final Logger logger = LoggerFactory.getLogger(MaxSearchFieldsInstrumentation.class);

	protected final int maxSearchFields;

	protected final DataFetcher<?> searchFetcher;

	public MaxSearchFieldsInstrumentation(final int maxSearchFields, final DataFetcher<?> searchFetcher) {
		this.maxSearchFields = maxSearchFields;
		this.searchFetcher = searchFetcher;
	}

	@Override
	public InstrumentationContext<ExecutionResult> beginExecuteOperation(
		InstrumentationExecuteOperationParameters parameters, InstrumentationState state) {
		ExecutionContext executionContext = parameters.getExecutionContext();
		AtomicInteger searchFields = new AtomicInteger();

		QueryTraverser.newQueryTraverser()
			.schema(executionContext.getGraphQLSchema())
			.document(executionContext.getDocument())
			.operationName(executionContext.getExecutionInput().getOperationName())
			.coercedVariables(executionContext.getCoercedVariables())
			.build()
			.visitPreOrder(new QueryVisitorStub() {
				@Override
				public void visitField(QueryVisitorFieldEnvironment env) {
					if (isSearchField(env)) {
						searchFields.incrementAndGet();
					}
				}
			});

		if (searchFields.get() > maxSearchFields) {
			logger.warn("Rejecting GraphQL operation with {} search fields, the maximum allowed is {}",
				searchFields.get(), maxSearchFields);
			throw new AbortExecutionException(format(
				"The query selects %d content queries, the maximum allowed in one request is %d",
				searchFields.get(), maxSearchFields));
		}

		return SimpleInstrumentationContext.noOp();
	}

	protected boolean isSearchField(QueryVisitorFieldEnvironment env) {
		if (env.isTypeNameIntrospectionField() || !(env.getParentType() instanceof GraphQLObjectType parentType)) {
			return false;
		}
		DataFetcher<?> fetcher = env.getSchema().getCodeRegistry()
			.getDataFetcher(parentType, env.getFieldDefinition());
		return fetcher == searchFetcher;
	}

}
