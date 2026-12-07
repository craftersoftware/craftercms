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
import org.craftercms.commons.converters.Converter;
import org.craftercms.core.controller.rest.ExceptionHandlers;
import org.craftercms.engine.navigation.NavBreadcrumbBuilder;
import org.craftercms.engine.navigation.NavItem;
import org.craftercms.engine.navigation.NavTreeBuilder;
import org.craftercms.engine.service.ContentPathPolicy;
import org.craftercms.core.service.Item;
import org.craftercms.engine.model.SiteItem;
import org.craftercms.engine.navigation.impl.NavBreadcrumbBuilderImpl;
import org.craftercms.engine.service.SiteItemService;
import org.craftercms.engine.service.context.SiteContext;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class SiteNavigationControllerTest {

	private static final String REST_BASE_URI = "/api/1";
	private static final String TREE_URL = REST_BASE_URI + SiteNavigationController.URL_ROOT
		+ SiteNavigationController.URL_TREE;
	private static final String BREADCRUMB_URL = REST_BASE_URI + SiteNavigationController.URL_ROOT
		+ SiteNavigationController.URL_BREADCRUMB;

	private NavTreeBuilder navTreeBuilder;
	private NavBreadcrumbBuilder navBreadcrumbBuilder;
	private MockMvc mockMvc;

	@Before
	public void setUp() {
		navTreeBuilder = mock(NavTreeBuilder.class);
		navBreadcrumbBuilder = mock(NavBreadcrumbBuilder.class);
		when(navTreeBuilder.getNavTree(anyString(), anyInt(), anyString())).thenReturn(new NavItem());
		when(navBreadcrumbBuilder.getBreadcrumb(anyString(), anyString())).thenReturn(List.of());

		ContentPathPolicy policy = new ContentPathPolicy("/site/website,/site/items", "/site/components");
		SiteNavigationController controller = new SiteNavigationController(navTreeBuilder, navBreadcrumbBuilder,
			policy);
		mockMvc = MockMvcBuilders.standaloneSetup(controller)
			.addPlaceholderValue("crafter.core.rest.base.uri", REST_BASE_URI)
			.setControllerAdvice(new ExceptionHandlers())
			.build();
	}

	@After
	public void tearDown() {
		SiteContext.clear();
	}

	@Test
	public void treeWithAllowedUrlCallsBuilderWithNormalizedUrl() throws Exception {
		mockMvc.perform(get(TREE_URL).param("url", "site//website/a").param("depth", "2"))
			.andExpect(status().isOk());

		verify(navTreeBuilder).getNavTree("/site/website/a", 2, "");
	}

	@Test
	public void treeWithUrlOutsideAllowedPathsIsForbidden() throws Exception {
		mockMvc.perform(get(TREE_URL).param("url", "/site/websitex")).andExpect(status().isForbidden());
		mockMvc.perform(get(TREE_URL).param("url", "/config/engine")).andExpect(status().isForbidden());
		mockMvc.perform(get(TREE_URL).param("url", "/")).andExpect(status().isForbidden());

		verify(navTreeBuilder, never()).getNavTree(anyString(), anyInt(), anyString());
	}

	@Test
	public void treeDoesNotCheckCurrentPageUrl() throws Exception {
		mockMvc.perform(get(TREE_URL).param("url", "/site/website")
				.param("currentPageUrl", "/config/engine/site-config.xml"))
			.andExpect(status().isOk());

		verify(navTreeBuilder).getNavTree("/site/website", 1, "/config/engine/site-config.xml");
	}

	@Test
	public void breadcrumbWithAllowedUrlAndRootCallsBuilderWithNormalizedPaths() throws Exception {
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "//site/website/a/index.xml").param("root", "site/website"))
			.andExpect(status().isOk());

		verify(navBreadcrumbBuilder).getBreadcrumb("/site/website/a/index.xml", "/site/website");
	}

	@Test
	public void breadcrumbWithEmptyRootStartsAtTheParentOfTheAllowedPathContainingTheUrl() throws Exception {
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "/site/items/a/i.xml")).andExpect(status().isOk());

		verify(navBreadcrumbBuilder).getBreadcrumb("/site/items/a/i.xml", "/site");
	}

	@Test
	public void breadcrumbWithEmptyRootIncludesTheHomePage() throws Exception {
		MockMvc realBuilderMockMvc = createMockMvcWithRealBreadcrumbBuilder();

		for (String url : List.of("/site/website/index.xml", "/site/website", "/site/website/")) {
			JsonNode breadcrumb = getBreadcrumb(realBuilderMockMvc, url);

			assertEquals(url, 1, breadcrumb.size());
			assertEquals(url, "Home", breadcrumb.get(0).get("label").asText());
			assertEquals(url, "/site/website", breadcrumb.get(0).get("url").asText());
		}
	}

	@Test
	public void breadcrumbWithEmptyRootIncludesTheHomePageAndTheAncestorsOfDeeperPages() throws Exception {
		JsonNode breadcrumb = getBreadcrumb(createMockMvcWithRealBreadcrumbBuilder(),
			"/site/website/about/team/index.xml");

		assertEquals(3, breadcrumb.size());
		assertEquals("Home", breadcrumb.get(0).get("label").asText());
		assertEquals("About", breadcrumb.get(1).get("label").asText());
		assertEquals("Team", breadcrumb.get(2).get("label").asText());
	}

	@Test
	public void breadcrumbWithUrlOutsideAllowedPathsIsForbidden() throws Exception {
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "/scripts/rest/a.get.groovy"))
			.andExpect(status().isForbidden());

		verify(navBreadcrumbBuilder, never()).getBreadcrumb(anyString(), any());
	}

	@Test
	public void treeWithDuplicateUrlParametersChecksTheJoinedValue() throws Exception {
		// Spring joins duplicate values with a comma, so the first value decides which allowed path the result is under
		mockMvc.perform(get(TREE_URL).param("url", "/config/engine").param("url", "/site/website/a"))
			.andExpect(status().isForbidden());
		mockMvc.perform(get(TREE_URL).param("url", "/site/other").param("url", "/site/website/a"))
			.andExpect(status().isForbidden());
		verify(navTreeBuilder, never()).getNavTree(anyString(), anyInt(), anyString());

		mockMvc.perform(get(TREE_URL).param("url", "/site/website/a").param("url", "/config/engine"))
			.andExpect(status().isOk());
		verify(navTreeBuilder).getNavTree("/site/website/a,/config/engine", 1, "");
	}

	@Test
	public void breadcrumbWithDuplicateUrlOrRootParametersChecksTheJoinedValue() throws Exception {
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "/config/engine").param("url", "/site/website/a"))
			.andExpect(status().isForbidden());
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "/site/website/a/index.xml")
				.param("root", "/site").param("root", "/site/website"))
			.andExpect(status().isForbidden());
		// The joined root is "/site/website,/config": a different segment, so it is not under /site/website
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "/site/website/a/index.xml")
				.param("root", "/site/website").param("root", "/config"))
			.andExpect(status().isForbidden());
		verify(navBreadcrumbBuilder, never()).getBreadcrumb(anyString(), any());
	}

	@Test
	public void pathsWithBackslashesControlCharactersOrHiddenSegmentsAreForbidden() throws Exception {
		for (String path : List.of("/site/website/..\\x", "/site/website/a\u0000b", "/site/website/a\nb",
			"/site/website/.crafter/x", "/site/website/../../config", "/site/website/./a")) {
			mockMvc.perform(get(TREE_URL).param("url", path)).andExpect(status().isForbidden());
			mockMvc.perform(get(BREADCRUMB_URL).param("url", path)).andExpect(status().isForbidden());
			mockMvc.perform(get(BREADCRUMB_URL).param("url", "/site/website/index.xml").param("root", path))
				.andExpect(status().isForbidden());
		}

		verify(navTreeBuilder, never()).getNavTree(anyString(), anyInt(), anyString());
		verify(navBreadcrumbBuilder, never()).getBreadcrumb(anyString(), any());
	}

	@Test
	public void breadcrumbWithRootOutsideAllowedPathsIsForbidden() throws Exception {
		mockMvc.perform(get(BREADCRUMB_URL).param("url", "/site/website/a/index.xml").param("root", "/site"))
			.andExpect(status().isForbidden());

		verify(navBreadcrumbBuilder, never()).getBreadcrumb(anyString(), any());
	}

	/**
	 * Builds the controller with the real {@link NavBreadcrumbBuilderImpl} on top of a stubbed {@link SiteItemService}
	 * that has the home page, an about page and a team page.
	 */
	private MockMvc createMockMvcWithRealBreadcrumbBuilder() {
		SiteContext siteContext = spy(new SiteContext());
		when(siteContext.getSiteName()).thenReturn("test");
		SiteContext.setCurrent(siteContext);

		SiteItem home = siteItem("/site/website", "Home");
		SiteItem about = siteItem("/site/website/about", "About");
		SiteItem team = siteItem("/site/website/about/team", "Team");
		SiteItemService siteItemService = mock(SiteItemService.class);
		when(siteItemService.getSiteItem("/site/website", null)).thenReturn(home);
		when(siteItemService.getSiteItem("/site/website/about", null)).thenReturn(about);
		when(siteItemService.getSiteItem("/site/website/about/team", null)).thenReturn(team);

		NavBreadcrumbBuilderImpl builder = new NavBreadcrumbBuilderImpl(siteItemService);
		Converter<SiteItem, NavItem> converter = mock(Converter.class);
		when(converter.convert(any(SiteItem.class))).thenAnswer(invocation -> {
			SiteItem item = invocation.getArgument(0);
			NavItem navItem = new NavItem();
			navItem.setUrl(item.getStoreUrl());
			navItem.setLabel((String) item.get("navLabel"));
			return navItem;
		});
		builder.setDefaultItemConverter(converter);

		ContentPathPolicy policy = new ContentPathPolicy("/site/website,/site/items", "/site/components");
		return MockMvcBuilders.standaloneSetup(new SiteNavigationController(navTreeBuilder, builder, policy))
			.addPlaceholderValue("crafter.core.rest.base.uri", REST_BASE_URI)
			.setControllerAdvice(new ExceptionHandlers())
			.build();
	}

	private static JsonNode getBreadcrumb(MockMvc mockMvc, String url) throws Exception {
		String json = mockMvc.perform(get(BREADCRUMB_URL).param("url", url))
			.andExpect(status().isOk())
			.andReturn().getResponse().getContentAsString();
		return new ObjectMapper().readTree(json);
	}

	private static SiteItem siteItem(String storeUrl, String label) {
		SiteItem siteItem = mock(SiteItem.class);
		when(siteItem.getStoreUrl()).thenReturn(storeUrl);
		when(siteItem.get("navLabel")).thenReturn(label);
		when(siteItem.getItem()).thenReturn(mock(Item.class));
		return siteItem;
	}

}
