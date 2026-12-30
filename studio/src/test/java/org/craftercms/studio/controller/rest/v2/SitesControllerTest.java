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

package org.craftercms.studio.controller.rest.v2;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.craftercms.studio.api.v1.exception.BlueprintNotFoundException;
import org.craftercms.studio.api.v2.service.marketplace.MarketplaceService;
import org.craftercms.studio.api.v2.service.policy.PolicyService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.model.rest.sites.CreateSiteRequest;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@RunWith(MockitoJUnitRunner.class)
public class SitesControllerTest {

	@Mock
	private SitesService sitesService;
	@Mock
	private MarketplaceService marketplaceService;
	@Mock
	private PolicyService policyService;

	private MockMvc mockMvc;

	@Before
	public void setUp() {
		mockMvc = MockMvcBuilders.standaloneSetup(new SitesController(sitesService, marketplaceService, policyService))
			.setControllerAdvice(new ExceptionHandlers())
			.build();
	}

	@Test
	public void createSiteWithUnknownBlueprintReturns400() throws Exception {
		doThrow(new BlueprintNotFoundException("unknown-blueprint"))
			.when(sitesService).createSite(any(CreateSiteRequest.class));

		String content = mockMvc.perform(post("/api/2/sites")
				.contentType(MediaType.APPLICATION_JSON)
				.accept(MediaType.APPLICATION_JSON)
				.content("{\"sourceType\":\"blueprint\",\"siteId\":\"editorial\",\"name\":\"Editorial\","
					+ "\"blueprintId\":\"unknown-blueprint\"}"))
			.andExpect(status().isBadRequest())
			.andReturn().getResponse().getContentAsString();
		JsonNode response = new ObjectMapper().readTree(content).path("response");
		assertEquals(5005, response.path("code").asInt());
		assertEquals("Blueprint not found", response.path("message").asText());

		verify(sitesService).createSite(any(CreateSiteRequest.BlueprintSource.class));
	}
}
