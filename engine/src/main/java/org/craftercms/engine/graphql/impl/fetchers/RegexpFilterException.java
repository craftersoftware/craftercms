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

import graphql.ErrorClassification;
import graphql.ErrorType;
import graphql.GraphQLError;
import graphql.GraphQLException;
import graphql.language.SourceLocation;

import java.util.List;

/**
 * Thrown when a caller-supplied GraphQL {@code regex} filter is rejected, and the search is not sent. GraphQL reports
 * it in the {@code errors} of the response, as it does for any failure of a data fetcher: graphql-java wraps it, so
 * clients see an error of type {@link ErrorType#DataFetchingException}, with the message prefixed by the path of the
 * field. The message never includes the rejected pattern.
 *
 * @since 5.0.0
 */
public class RegexpFilterException extends GraphQLException implements GraphQLError {

	public RegexpFilterException(final String message) {
		super(message);
	}

	@Override
	public List<SourceLocation> getLocations() {
		return List.of();
	}

	@Override
	public ErrorClassification getErrorType() {
		return ErrorType.DataFetchingException;
	}

}
