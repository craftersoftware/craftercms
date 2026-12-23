/*
 * Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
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
import org.apache.commons.lang3.ObjectUtils;
import org.apache.commons.lang3.StringUtils;
import org.craftercms.commons.http.RequestContext;
import org.craftercms.engine.search.SiteSearchIndexAllowList;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.util.LocaleUtils;
import org.craftercms.engine.util.SecurityUtils;
import org.craftercms.search.opensearch.impl.AbstractOpenSearchWrapper;
import org.opensearch.action.search.SearchRequest;
import org.opensearch.action.search.SearchType;
import org.opensearch.action.support.IndicesOptions;
import org.opensearch.client.RestHighLevelClient;
import org.opensearch.index.query.BoolQueryBuilder;
import org.opensearch.index.query.QueryBuilder;
import org.opensearch.search.builder.SearchSourceBuilder;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;

import java.beans.ConstructorProperties;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;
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
 * @author joseross
 * @since 3.1
 */
public class SiteAwareOpenSearchService extends AbstractOpenSearchWrapper {

    private static final String DEFAULT_ROLE_FIELD_NAME = "authorizedRoles.item.role";

    private static final String DEFAULT_LOCALES_PARAM_NAME = "locales";

    private static final String DEFAULT_FALLBACK_PARAM_NAME = "localeFallback";

    private static final String DISABLED_FIELD_NAME = "disabled";
    private static final String EXPIRED_FIELD_NAME = "expired_dt";
    private static final String NOW = "now";

    /**
     * Format used to build the index id
     */
    protected String indexIdFormat;

    protected String roleFieldName = DEFAULT_ROLE_FIELD_NAME;

    protected String localesParameterName = DEFAULT_LOCALES_PARAM_NAME;

    protected String fallbackParameterName = DEFAULT_FALLBACK_PARAM_NAME;

    protected final boolean enableTranslation;

    protected final boolean enableDefaultFilters;

    /**
     * Per-site additional indices that site search may include when requested
     */
    protected Map<String, Set<String>> additionalIndices = Map.of();

    @ConstructorProperties({"client", "indexIdFormat", "enableTranslation", "enableDefaultFilters"})
    public SiteAwareOpenSearchService(RestHighLevelClient client, String indexIdFormat, boolean enableTranslation, boolean enableDefaultFilters) {
        super(client);
        this.indexIdFormat = indexIdFormat;
        this.enableTranslation = enableTranslation;
        this.enableDefaultFilters = enableDefaultFilters;
    }

    @SuppressWarnings("unused")
    public void setRoleFieldName(final String roleFieldName) {
        this.roleFieldName = roleFieldName;
    }

    @SuppressWarnings("unused")
    public void setLocalesParameterName(String localesParameterName) {
        this.localesParameterName = localesParameterName;
    }

    @SuppressWarnings("unused")
    public void setFallbackParameterName(String fallbackParameterName) {
        this.fallbackParameterName = fallbackParameterName;
    }

	public void setAdditionalIndices(String additionalIndices) {
		this.additionalIndices = SiteSearchIndexAllowList.parse(additionalIndices);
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
		String siteName = siteContext.getSiteName();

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

		// Maps each accepted requested name to the index it resolved to
		Map<String, String> resolvedIndices = new HashMap<>();

		if (ArrayUtils.isNotEmpty(requestedIndices)) {
			Set<String> ownAliases = new HashSet<>(aliases);
			Set<String> allowedIndices = SiteSearchIndexAllowList.getAllowedIndices(additionalIndices, siteName);
			List<String> ignoredIndices = new LinkedList<>();
			for (String requestedIndex : requestedIndices) {
				String resolved = SiteSearchIndexAllowList.resolve(siteName, ownAliases, allowedIndices, requestedIndex);
				if (resolved == null) {
					ignoredIndices.add(requestedIndex);
					continue;
				}
				resolvedIndices.put(requestedIndex.trim(), resolved);
				if (!aliases.contains(resolved)) {
					aliases.add(resolved);
				}
			}
			if (!ignoredIndices.isEmpty()) {
				logger.debug("Ignoring requested indices {} not listed for site '{}'",
					SiteSearchIndexAllowList.sanitizeForLog(ignoredIndices), siteName);
			}
		}

		if (request.source() != null && isNotEmpty(request.source().indexBoosts())) {
			// Keep only boosting entries for indices that are searched, using the resolved index names
            List<SearchSourceBuilder.IndexBoost> indexBoosts = new ArrayList<>(request.source().indexBoosts());
			request.source().indexBoosts().clear();
			for (SearchSourceBuilder.IndexBoost indexBoost : indexBoosts) {
				String resolved = resolvedIndices.getOrDefault(indexBoost.getIndex(), indexBoost.getIndex());
				if (aliases.contains(resolved)) {
					request.source().indexBoost(resolved, indexBoost.getBoost());
				}
            }
        }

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

    @Override
    protected void updateFilters(final SearchRequest request) {
        super.updateFilters(request);

        QueryBuilder existing = request.source().query();
        BoolQueryBuilder mainQuery = boolQuery();
        mainQuery.must(ObjectUtils.getIfNull(existing, matchAllQuery()));
        request.source().query(mainQuery);

        Authentication auth = null;
        SecurityContext context = SecurityContextHolder.getContext();
        if (context != null) {
            auth = context.getAuthentication();
        }

        // Include all public items
        BoolQueryBuilder securityQuery = boolQuery()
                .should(boolQuery().mustNot(existsQuery(roleFieldName)))
                .should(termsQuery(roleFieldNameWithKeyword(), ANONYMOUS_PSEUDO_ROLES_SEARCH_VALUES));

        if (auth != null && !(auth instanceof AnonymousAuthenticationToken)) {
            logger.debug("Filtering search results for authenticated users");
            securityQuery.should(termsQuery(roleFieldNameWithKeyword(), AUTHENTICATED_PSEUDO_ROLES_SEARCH_VALUES));

            if (isNotEmpty(auth.getAuthorities())) {
                logger.debug("Filtering search results for roles: '{}'", auth.getAuthorities());
                List<String> roles = getAuthorizedRolesMatchValue(auth.getAuthorities());
                securityQuery.should(termsQuery(roleFieldNameWithKeyword(), roles));
            }
        } else {
            logger.debug("Filtering search to show only public items");
        }

        mainQuery.filter(securityQuery)
                .filter(getDefaultFiltersQuery());
    }

    /**
     * Returns the role field name ensuring it ends with ".keyword"
     * @return the role field name ensuring it ends with ".keyword"
     */
    private String roleFieldNameWithKeyword() {
        return SecurityUtils.getRoleFieldNameWithKeyword(roleFieldName);
    }

	/**
	 * Builds the default filters query to be applied to all searches
	 * if {@link #enableDefaultFilters} is set to {@code true}.
	 *
	 * @return the default filters query
	 */
	protected BoolQueryBuilder getDefaultFiltersQuery() {
		BoolQueryBuilder defaultFiltersQuery = boolQuery();
		if (enableDefaultFilters) {
			logger.debug("Adding default filters to search query");
			defaultFiltersQuery
					.mustNot(termQuery(DISABLED_FIELD_NAME, true))
					.mustNot(rangeQuery(EXPIRED_FIELD_NAME).lte(NOW));
		} else {
			logger.debug("Default filters are disabled, not adding them to the search query");
		}
		return defaultFiltersQuery;
	}
}
