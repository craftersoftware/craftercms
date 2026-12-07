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
package org.craftercms.engine.controller;

import org.craftercms.engine.exception.HttpStatusCodeException;
import org.craftercms.engine.http.impl.DefaultExceptionHandler;
import org.craftercms.engine.http.impl.HttpStatusCodeAwareExceptionHandler;
import org.craftercms.engine.servlet.filter.ExceptionHandlingFilter;
import org.craftercms.engine.service.ContentPathPolicy;
import org.junit.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.View;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class ComponentRenderControllerTest {

	private static final String URL = ComponentRenderController.URL_ROOT;
	private static final String VIEW_NAME = "/templates/web/render-component.ftl";

	@Test
	public void allowedPathRendersTheNormalizedPath() throws Exception {
		ComponentRenderController controller = createController();

		ModelAndView modelAndView = controller.render("site//components/header.xml");

		assertEquals(VIEW_NAME, modelAndView.getViewName());
		assertEquals("/site/components/header.xml",
			modelAndView.getModel().get(controller.COMPONENT_PATH_MODEL_NAME));
	}

	@Test
	public void pathOutsideAllowedPathsIsForbidden() throws Exception {
		ComponentRenderController controller = createController();

		assertForbidden(controller, "/site/website/index.xml");
		assertForbidden(controller, "/site/componentsx/header.xml");
		assertForbidden(controller, "/config/engine/site-config.xml");
	}

	@Test
	public void allowedPathIsRenderedOverHttp() throws Exception {
		MockMvc mockMvc = createMockMvc();

		mockMvc.perform(get(URL).param("path", "site//components/header.xml"))
			.andExpect(status().isOk())
			.andExpect(content().string("/site/components/header.xml"));
		mockMvc.perform(post(URL).param("path", "/site/components/header.xml"))
			.andExpect(status().isOk())
			.andExpect(content().string("/site/components/header.xml"));
	}

	@Test
	public void pathOutsideAllowedPathsReturnsHttp403() throws Exception {
		MockMvc mockMvc = createMockMvc();

		for (String path : List.of("/site/website/index.xml", "/site/componentsx/header.xml",
			"/config/engine/site-config.xml", "/", "/site/components/../website/index.xml",
			"/site/components/.hidden/c.xml", "/site/components/a\\b.xml", "/site/components/a\u0000b.xml")) {
			mockMvc.perform(get(URL).param("path", path)).andExpect(status().isForbidden());
			mockMvc.perform(post(URL).param("path", path)).andExpect(status().isForbidden());
		}
	}

	@Test
	public void duplicatePathParametersAreJoinedAndCheckedAsOnePath() throws Exception {
		MockMvc mockMvc = createMockMvc();

		// Spring joins the values with a comma, so the first value decides which allowed path the result is under
		mockMvc.perform(get(URL).param("path", "/config/engine/site-config.xml").param("path", "/site/components/a.xml"))
			.andExpect(status().isForbidden());
		mockMvc.perform(get(URL).param("path", "/site/website/index.xml").param("path", "/site/components/a.xml"))
			.andExpect(status().isForbidden());
		mockMvc.perform(get(URL).param("path", "/site/components/a.xml").param("path", "/config/engine/site-config.xml"))
			.andExpect(status().isOk())
			.andExpect(content().string("/site/components/a.xml,/config/engine/site-config.xml"));
	}

	private MockMvc createMockMvc() {
		ComponentRenderController controller = createController();
		View view = (model, request, response) ->
			response.getWriter().write((String) model.get(controller.COMPONENT_PATH_MODEL_NAME));
		return MockMvcBuilders.standaloneSetup(controller)
			.setViewResolvers((viewName, locale) -> view)
			.addFilters(new ExceptionHandlingFilter(List.of(new HttpStatusCodeAwareExceptionHandler(),
				new DefaultExceptionHandler())))
			.build();
	}

	private ComponentRenderController createController() {
		return new ComponentRenderController(VIEW_NAME, new ContentPathPolicy("/site/website", "/site/components"));
	}

	private void assertForbidden(ComponentRenderController controller, String path) throws Exception {
		try {
			controller.render(path);
			fail("Expected a 403 for " + path);
		} catch (HttpStatusCodeException e) {
			assertEquals(HttpStatus.FORBIDDEN, e.getStatus());
		}
	}

}
