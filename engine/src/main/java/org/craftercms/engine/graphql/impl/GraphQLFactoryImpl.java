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

import graphql.GraphQL;
import graphql.analysis.MaxQueryDepthInstrumentation;
import graphql.execution.instrumentation.ChainedInstrumentation;
import graphql.schema.*;
import jakarta.servlet.ServletContext;
import org.apache.commons.collections.CollectionUtils;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Item;
import org.craftercms.core.service.Tree;
import org.craftercms.engine.exception.ScriptNotFoundException;
import org.craftercms.engine.graphql.GraphQLFactory;
import org.craftercms.engine.graphql.GraphQLTypeFactory;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.util.GroovyScriptUtils;
import org.craftercms.engine.util.concurrent.SiteAwareThreadPoolExecutor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.util.StopWatch;
import org.springframework.web.context.ServletContextAware;

import java.util.*;
import java.util.concurrent.Executor;

import static graphql.schema.AsyncDataFetcher.async;
import static graphql.schema.FieldCoordinates.coordinates;
import static graphql.schema.GraphQLNonNull.nonNull;
import static org.craftercms.engine.graphql.SchemaUtils.*;

/**
 * Default implementation of {@link GraphQLFactory} that creates a {@link GraphQLSchema} from the content-type
 * definitions found in the site repository
 * @author joseross
 * @since 3.1
 */
public class GraphQLFactoryImpl implements GraphQLFactory, ServletContextAware {

    private static final Logger logger = LoggerFactory.getLogger(GraphQLFactory.class);

    public static final String VARIABLE_SCHEMA = "schema";

    /**
     * The path of the init script for custom fields &amp; fetchers
     */
    protected String schemaScriptPath;

    /**
     * The path to look for content-type definitions
     */
    protected String repoConfigFolder;

    /**
     * The name of the file containing the content-type definition
     */
    protected String contentTypeDefinitionName;

    /**
     * The name for the root Query type
     */
    protected String rootQueryTypeName;

    /**
     * The {@link GraphQLTypeFactory} to use for all content-types
     */
    protected GraphQLTypeFactory typeFactory;

    /**
     * The {@link DataFetcher} to use for queries
     */
    protected DataFetcher<?> dataFetcher;

    /**
     * The {@link Executor} to use for new threads
     */
    protected Executor jobThreadPoolExecutor;

    /**
     * The servlet context
     */
    protected ServletContext servletContext;

    protected boolean disableVariableRestrictions;

	/**
	 * The maximum number of fields resolved by the search data fetcher (each one runs a search) in one operation
	 */
	protected int maxSearchFields = DEFAULT_MAX_SEARCH_FIELDS;

	/**
	 * The maximum depth of an operation
	 */
	protected int maxQueryDepth = DEFAULT_MAX_QUERY_DEPTH;

	public static final int DEFAULT_MAX_SEARCH_FIELDS = 10;

	public static final int DEFAULT_MAX_QUERY_DEPTH = 30;

    public GraphQLFactoryImpl(final String schemaScriptPath, final String repoConfigFolder, final String contentTypeDefinitionName,
                              final String rootQueryTypeName, final GraphQLTypeFactory typeFactory, DataFetcher<?> dataFetcher,
                              final Executor jobThreadPoolExecutor) {
        this.schemaScriptPath = schemaScriptPath;
        this.repoConfigFolder = repoConfigFolder;
        this.contentTypeDefinitionName = contentTypeDefinitionName;
        this.rootQueryTypeName = rootQueryTypeName;
        this.typeFactory = typeFactory;
        this.dataFetcher = dataFetcher;
        this.jobThreadPoolExecutor = jobThreadPoolExecutor;
    }

    @Override
    public void setServletContext(final ServletContext servletContext) {
        this.servletContext = servletContext;
    }

    public void setDisableVariableRestrictions(boolean disableVariableRestrictions) {
        this.disableVariableRestrictions = disableVariableRestrictions;
    }

	public void setMaxSearchFields(int maxSearchFields) {
		this.maxSearchFields = maxSearchFields;
	}

	public void setMaxQueryDepth(int maxQueryDepth) {
		this.maxQueryDepth = maxQueryDepth;
	}

    /**
     * Recursively looks for content-type definitions
     */
    protected void findContentTypes(Tree item, GraphQLObjectType.Builder rootType,
                                    GraphQLCodeRegistry.Builder codeRegistry, DataFetcher<?> dataFetcher,
                                    Map<String, GraphQLObjectType.Builder> siteTypes) {
        logger.debug("Looking for content-type definitions in '{}'", item.getUrl());
        List<Item> children = item.getChildren();
        if (CollectionUtils.isNotEmpty(children)) {
            Optional<Item> formDefinition = children.stream()
                .filter(i -> contentTypeDefinitionName.equals(i.getName()))
                .findFirst();
            if (formDefinition.isPresent()) {
                typeFactory.createType(formDefinition.get(), rootType, codeRegistry, dataFetcher, siteTypes);
            } else {
                children.stream()
                    .filter(i -> i instanceof Tree)
                    .forEach(i -> findContentTypes((Tree) i, rootType, codeRegistry, dataFetcher, siteTypes));
            }
        }
    }

    /**
     * Creates the root Query type and looks for all existing content-type definitions
     * @param siteContext the site context
     * @return the {@link GraphQLSchema} instance
     */
    protected GraphQLSchema buildSchema(SiteContext siteContext) {
		return buildSchema(siteContext, createSearchFetcher(siteContext));
	}

	protected DataFetcher<?> createSearchFetcher(SiteContext siteContext) {
		return async(dataFetcher, new SiteAwareThreadPoolExecutor(siteContext, jobThreadPoolExecutor));
	}

	/**
	 * Creates the root Query type and looks for all existing content-type definitions
	 *
	 * @param siteContext the site context
	 * @param asyncFetcher the data fetcher for the fields that search content
	 * @return the {@link GraphQLSchema} instance
	 */
	protected GraphQLSchema buildSchema(SiteContext siteContext, DataFetcher<?> asyncFetcher) {
        logger.debug("Building GraphQL Schema for site '{}'", siteContext.getSiteName());

        GraphQLCodeRegistry.Builder codeRegistry = GraphQLCodeRegistry.newCodeRegistry();

        GraphQLObjectType.Builder rootType = GraphQLObjectType.newObject()
            .name(rootQueryTypeName)
            .description("Provides access to all site content");

        // Add the type resolver for the interfaces
        codeRegistry.typeResolver(CONTENT_ITEM_INTERFACE_TYPE, CONTENT_TYPE_BASED_TYPE_RESOLVER);
        codeRegistry.typeResolver(PAGE_INTERFACE_TYPE, CONTENT_TYPE_BASED_TYPE_RESOLVER);

        // Add the all items field to the root type
        rootType.field(GraphQLFieldDefinition.newFieldDefinition()
             .name(FIELD_NAME_CONTENT_ITEMS)
             .description("All content items")
             .type(nonNull(createQueryWrapperType(FIELD_NAME_CONTENT_ITEMS, CONTENT_ITEM_INTERFACE_TYPE,
                                                  "Query for all content items")))
             .arguments(TYPE_ARGUMENTS)
        );

        // Add the all pages field to the root type
        rootType.field(GraphQLFieldDefinition.newFieldDefinition()
            .name(FIELD_NAME_PAGES)
            .description("All pages")
            .type(nonNull(createQueryWrapperType(FIELD_NAME_PAGES, PAGE_INTERFACE_TYPE,
                                                 "Query for all pages")))
            .arguments(TYPE_ARGUMENTS)
        );

        // Add the all components field to the root type
        rootType.field(GraphQLFieldDefinition.newFieldDefinition()
            .name(FIELD_NAME_COMPONENTS)
            .description("All components")
            .type(nonNull(createQueryWrapperType(FIELD_NAME_COMPONENTS, CONTENT_ITEM_INTERFACE_TYPE,
                                                 "Query for all components")))
            .arguments(TYPE_ARGUMENTS)
        );

        // Add the data fetcher for the new fields
        codeRegistry.dataFetcher(coordinates(rootQueryTypeName, FIELD_NAME_CONTENT_ITEMS), asyncFetcher);
        codeRegistry.dataFetcher(coordinates(rootQueryTypeName, FIELD_NAME_PAGES), asyncFetcher);
        codeRegistry.dataFetcher(coordinates(rootQueryTypeName, FIELD_NAME_COMPONENTS), asyncFetcher);

        Map<String, GraphQLObjectType.Builder> siteTypes = new HashMap<>();
        ContentStoreService storeService = siteContext.getStoreService();
        Tree tree = storeService.findTree(siteContext.getContext(), repoConfigFolder);
        if (Objects.nonNull(tree)) {
            findContentTypes(tree, rootType, codeRegistry, asyncFetcher, siteTypes);
        }

        SchemaCustomizer customizer = new SchemaCustomizer();
        runInitScript(siteContext, rootType, codeRegistry, customizer, siteTypes);

        // Build the content-type related types, needs to be done after the init script to support custom fields
        Set<GraphQLNamedType> additionalTypes = new HashSet<>();
        siteTypes.forEach((name, type) -> additionalTypes.add(type.build()));

        return GraphQLSchema.newSchema()
            .additionalTypes(customizer.getAdditionalTypes())
            .additionalTypes(additionalTypes)
            .codeRegistry(codeRegistry.build())
            .query(rootType)
            .build();
    }

    protected void runInitScript(SiteContext siteContext, GraphQLObjectType.Builder rootType,
                                 GraphQLCodeRegistry.Builder codeRegistry, SchemaCustomizer customizer,
                                 Map<String, GraphQLObjectType.Builder> siteTypes) {
        Map<String, Object> variables = new HashMap<>();
        GroovyScriptUtils.addJobScriptVariables(variables, disableVariableRestrictions? servletContext : null);
        variables.put(VARIABLE_SCHEMA, customizer);

        try {
            siteContext.getScriptFactory().getScript(schemaScriptPath).execute(variables);
        } catch (ScriptNotFoundException e) {
            logger.info("No custom GraphQL schema found for site '{}'", siteContext.getSiteName());
        }

        logger.info("Updating GraphQL schema with custom fields, fetchers & resolvers");
        
        customizer.apply(rootQueryTypeName, rootType, codeRegistry, siteTypes);
    }

    /**
     * {@inheritDoc}
     */
    public GraphQL getInstance(SiteContext siteContext) {
        StopWatch watch = new StopWatch("GraphQL Schema");
        watch.start("Schema Build");

		DataFetcher<?> searchFetcher = createSearchFetcher(siteContext);
		GraphQLSchema schema = buildSchema(siteContext, searchFetcher);

        watch.stop();
        if (logger.isTraceEnabled()) {
            logger.trace(watch.prettyPrint());
        }

		return GraphQL.newGraphQL(schema)
			.instrumentation(new ChainedInstrumentation(
				new MaxQueryDepthInstrumentation(maxQueryDepth),
				new MaxSearchFieldsInstrumentation(maxSearchFields, searchFetcher)))
			.build();
    }

}
