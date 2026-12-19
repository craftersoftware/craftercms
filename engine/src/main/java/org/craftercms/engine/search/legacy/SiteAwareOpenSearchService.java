/*
 * Copyright (C) 2007-2023 Crafter Software Corporation. All Rights Reserved.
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

package org.craftercms.engine.search.legacy;

import org.apache.commons.lang3.ArrayUtils;
import org.apache.commons.lang3.StringUtils;
import org.craftercms.commons.http.RequestContext;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.util.LocaleUtils;
import org.craftercms.search.opensearch.impl.AbstractOpenSearchWrapper;
import org.opensearch.action.search.SearchRequest;
import org.opensearch.action.search.SearchType;
import org.opensearch.action.support.IndicesOptions;
import org.opensearch.client.RestHighLevelClient;
import org.opensearch.index.query.BoolQueryBuilder;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;

import java.beans.ConstructorProperties;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.stream.Stream;

import static java.util.Collections.emptyList;
import static org.apache.commons.collections4.CollectionUtils.isNotEmpty;
import static org.apache.commons.collections4.list.SetUniqueList.setUniqueList;
import static org.craftercms.commons.locale.LocaleUtils.appendLocale;
import static org.craftercms.commons.locale.LocaleUtils.getCompatibleLocales;
import static org.craftercms.engine.util.LocaleUtils.*;
import static org.craftercms.engine.util.SecurityUtils.*;
import static org.opensearch.index.query.QueryBuilders.*;

/**
 * Implementation of {@link org.craftercms.search.opensearch.OpenSearchWrapper}
 * that sets the index based on the current site context for all search requests.
 *
 * @author joseross
 * @since 3.1
 */
public class SiteAwareOpenSearchService extends AbstractOpenSearchWrapper {

	private static final String DEFAULT_ROLE_FIELD_NAME = "authorizedRoles.item.role";

	private static final String DEFAULT_LOCALES_PARAM_NAME = "locales";

	private static final String DEFAULT_FALLBACK_PARAM_NAME = "localeFallback";


	/**
	 * Format used to build the index id
	 */
	protected String indexIdFormat;

	protected String roleFieldName = DEFAULT_ROLE_FIELD_NAME;

	protected String localesParameterName = DEFAULT_LOCALES_PARAM_NAME;

	protected String fallbackParameterName = DEFAULT_FALLBACK_PARAM_NAME;

	protected final boolean enableTranslation;

	@ConstructorProperties({"client", "indexIdFormat", "enableTranslation"})
	public SiteAwareOpenSearchService(RestHighLevelClient client, String indexIdFormat, boolean enableTranslation) {
		super(client);
		this.indexIdFormat = indexIdFormat;
		this.enableTranslation = enableTranslation;
	}

	public void setRoleFieldName(final String roleFieldName) {
		this.roleFieldName = roleFieldName;
	}

	public void setLocalesParameterName(String localesParameterName) {
		this.localesParameterName = localesParameterName;
	}

	public void setFallbackParameterName(String fallbackParameterName) {
		this.fallbackParameterName = fallbackParameterName;
	}

	protected List<Locale> getLocales() {
		if (!(enableTranslation && isTranslationEnabled())) {
			return emptyList();
		}
		var locales = setUniqueList(new LinkedList<Locale>());
		var requestContext = RequestContext.getCurrent();
		String useFallback = null;
		if (requestContext != null) {
			var httpRequest = requestContext.getRequest();
			var requestedLocales = httpRequest.getParameter(localesParameterName);
			useFallback = httpRequest.getParameter(fallbackParameterName);
			if (StringUtils.isNotEmpty(requestedLocales)) {
				// split the locales and add all compatible versions to the list
				Stream.of(requestedLocales.split(","))
					.map(LocaleUtils::parseLocale)
					.map(LocaleUtils::getCompatibleLocales)
					.forEach(locales::addAll);
			}
		}
		// if no locales are requested then use the current
		if (locales.isEmpty()) {
			locales.addAll(getCompatibleLocales(getCurrentLocale()));
		}
		// if fallback is requested then include the default locale too
		if (StringUtils.isNotEmpty(useFallback) && Boolean.parseBoolean(useFallback)) {
			locales.addAll(getCompatibleLocales(getDefaultLocale()));
		}
		return locales;
	}

	/**
	 * {@inheritDoc}
	 */
	@Override
	protected void updateIndex(final SearchRequest request) {
		SiteContext siteContext = SiteContext.getCurrent();
		if (siteContext == null) {
			throw new IllegalStateException("Current site context not found");
		}

		// Generate the default alias for the current site
		String aliasName = String.format(indexIdFormat, siteContext.getSiteName());
		String[] requestedIndices = request.indices();
		if (ArrayUtils.isNotEmpty(requestedIndices)) {
			// Requested names can't be scoped to the site: "{site}_{name}" can be another site's index
			logger.debug("Ignoring requested indices {} for site '{}'", requestedIndices, siteContext.getSiteName());
		}

		// list of aliases to query
		var aliases = new LinkedList<String>();
		var locales = getLocales();

		if (!locales.isEmpty()) {
			locales.stream()
				.map(locale -> appendLocale(aliasName, locale))
				.forEach(aliases::add);
		}

		// the original alias will always be included for backward compatibility
		aliases.add(aliasName);

		logger.debug("Executing query for aliases: {}", aliases);

		// Override the indices field in the request
		request.indices(aliases.toArray(new String[0]));

		// Never expand wildcards, regardless of the options sent by the caller
		IndicesOptions defaultOptions = SearchRequest.DEFAULT_INDICES_OPTIONS;
		request.indicesOptions(IndicesOptions.fromOptions(aliases.size() > 1,
			defaultOptions.allowNoIndices(), false, false, defaultOptions.allowAliasesToMultipleIndices(),
			defaultOptions.forbidClosedIndices(), false, defaultOptions.ignoreThrottled()));

		if (aliases.size() > 1) {
			// Boost the results based on the index
			var boost = 1f;
			var iterator = aliases.listIterator(aliases.size());
			while (iterator.hasPrevious()) {
				request.source().indexBoost(iterator.previous(), boost);
				// TODO: Make this value configurable per site
				boost += 0.05;
			}

			// Fix scores across multiple indices
			request.searchType(SearchType.DFS_QUERY_THEN_FETCH);
		}
	}

	protected String addPrefix(SiteContext siteContext, String name) {
		return String.format("%s_%s", siteContext.getSiteName(), name);
	}

	@Override
	protected void updateFilters(final SearchRequest request) {
		super.updateFilters(request);

		BoolQueryBuilder mainQuery = (BoolQueryBuilder) request.source().query();

		Authentication auth = null;
		SecurityContext context = SecurityContextHolder.getContext();
		if (context != null) {
			auth = context.getAuthentication();
		}

		// Include all public items
		BoolQueryBuilder securityQuery = boolQuery()
			.should(boolQuery().mustNot(existsQuery(roleFieldName)))
			.should(matchQuery(roleFieldName, ANONYMOUS_PSEUDO_ROLE_SEARCH_VALUE));

		if (auth != null && !(auth instanceof AnonymousAuthenticationToken)) {
			logger.debug("Filtering search results for authenticated users");
			securityQuery.should(matchQuery(roleFieldName, AUTHENTICATED_PSEUDO_ROLE_SEARCH_VALUE));
			if (isNotEmpty(auth.getAuthorities())) {
				logger.debug("Filtering search results for roles: {}", auth.getAuthorities());
				securityQuery.should(matchQuery(roleFieldName, getAuthorizedRolesMatchValue(auth.getAuthorities())));
			}
		} else {
			logger.debug("Filtering search to show only public items");
		}

		mainQuery.filter(boolQuery().must(securityQuery));
	}

}
