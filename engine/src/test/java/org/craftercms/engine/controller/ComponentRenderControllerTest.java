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
import org.craftercms.engine.service.ContentPathPolicy;
import org.junit.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.servlet.ModelAndView;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

public class ComponentRenderControllerTest {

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
	public void pathIsNotCheckedWithoutPolicy() throws Exception {
		ComponentRenderController controller = new ComponentRenderController(VIEW_NAME);

		ModelAndView modelAndView = controller.render("/site/website/index.xml");

		assertEquals("/site/website/index.xml", modelAndView.getModel().get(controller.COMPONENT_PATH_MODEL_NAME));
	}

	private ComponentRenderController createController() {
		ComponentRenderController controller = new ComponentRenderController(VIEW_NAME);
		controller.setContentPathPolicy(new ContentPathPolicy("/site/website", "/site/components"));
		return controller;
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
