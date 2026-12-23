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

import org.craftercms.studio.api.v2.service.publish.PublishService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@RunWith(MockitoJUnitRunner.class)
public class PublishControllerTest {

	private static final String PUBLISH_BODY =
		"{\"publishingTarget\":\"live\",\"title\":\"title\",\"comment\":\"comment\",\"paths\":[null]}";
	private static final String CALCULATE_BODY = "{\"publishingTarget\":\"live\",\"paths\":[null]}";

	@Mock
	private PublishService publishService;
	@Mock
	private SitesService sitesService;

	private LocalValidatorFactoryBean validator;
	private MockMvc mockMvc;

	@Before
	public void setUp() {
		validator = new LocalValidatorFactoryBean();
		validator.afterPropertiesSet();
		mockMvc = MockMvcBuilders.standaloneSetup(new PublishController(publishService, sitesService))
			.setControllerAdvice(new ExceptionHandlers())
			.setValidator(validator)
			.build();
	}

	@After
	public void tearDown() {
		if (validator != null) {
			validator.destroy();
		}
	}

	@Test
	public void nullPathEntryOnPublishReturns400() throws Exception {
		mockMvc.perform(post("/api/2/publish/editorial/package")
				.contentType(MediaType.APPLICATION_JSON)
				.content(PUBLISH_BODY))
			.andExpect(status().isBadRequest());

		verifyNoInteractions(publishService);
	}

	@Test
	public void nullPathEntryOnCalculateReturns400() throws Exception {
		mockMvc.perform(post("/api/2/publish/editorial/calculate")
				.contentType(MediaType.APPLICATION_JSON)
				.content(CALCULATE_BODY))
			.andExpect(status().isBadRequest());

		verifyNoInteractions(publishService);
	}
}
