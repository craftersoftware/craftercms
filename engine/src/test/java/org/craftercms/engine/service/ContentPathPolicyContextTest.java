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
package org.craftercms.engine.service;

import jakarta.validation.ConstraintViolationException;
import org.craftercms.core.exception.ForbiddenPathException;
import org.craftercms.engine.controller.ComponentRenderController;
import org.craftercms.engine.controller.rest.SiteNavigationController;
import org.craftercms.engine.exception.HttpStatusCodeException;
import org.junit.Test;
import org.junit.experimental.runners.Enclosed;
import org.junit.runner.RunWith;
import org.springframework.http.HttpStatus;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.ContextHierarchy;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.junit4.SpringJUnit4ClassRunner;
import org.springframework.test.context.web.WebAppConfiguration;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;

/**
 * Checks that the shipped allowed paths load and are wired into the controllers in delivery and preview.
 */
@RunWith(Enclosed.class)
public class ContentPathPolicyContextTest {

	@RunWith(SpringJUnit4ClassRunner.class)
	@WebAppConfiguration
	@ContextHierarchy({
		@ContextConfiguration(name = "services", locations = "classpath:crafter/engine/services/main-services-context.xml"),
		@ContextConfiguration(name = "rendering", locations = "classpath:crafter/engine/rendering/main-rendering-context.xml")
	})
	@TestPropertySource(properties = {"crafter.engine.extension.base = classpath*:crafter/engine/extension"})
	public static class Delivery {

		@Autowired
		private ApplicationContext context;

		@Test
		public void defaultsLoad() {
			ContentPathPolicy policy = context.getBean("crafter.contentPathPolicy", ContentPathPolicy.class);

			assertEquals(List.of("/site/website"), policy.getGlobalNavigationAllowedPaths());
			assertEquals(List.of("/site/components"), policy.getGlobalComponentRenderAllowedPaths());
			assertSame(policy, ReflectionTestUtils.getField(context.getBean(SiteNavigationController.class),
				"contentPathPolicy"));
			assertFalse(context.containsBean("crafter.componentRenderController"));
		}

		@Test
		public void validatorRunsBeforeThePolicy() throws Exception {
			SiteNavigationController controller = context.getBean(SiteNavigationController.class);

			// Rejected by the parameter validation (400)
			for (String path : List.of("/site/website/../config", "/site/website/a\\b", "/site/website/a\u0000b")) {
				assertThrows(path, ConstraintViolationException.class, () -> controller.getNavTree(path, 1, ""));
				assertThrows(path, ConstraintViolationException.class, () -> controller.getNavBreadcrumb(path, ""));
				assertThrows(path, ConstraintViolationException.class,
					() -> controller.getNavBreadcrumb("/site/website/index.xml", path));
			}
		}

		@Test
		public void policyRejectsWhatTheValidatorAccepts() throws Exception {
			SiteNavigationController controller = context.getBean(SiteNavigationController.class);

			// Valid paths that are not under the allowed paths (403)
			for (String path : List.of("/config/engine/site-config.xml", "/site", "/site/websitex/index.xml", "/")) {
				assertThrows(path, ForbiddenPathException.class, () -> controller.getNavTree(path, 1, ""));
				assertThrows(path, ForbiddenPathException.class, () -> controller.getNavBreadcrumb(path, ""));
				assertThrows(path, ForbiddenPathException.class,
					() -> controller.getNavBreadcrumb("/site/website/index.xml", path));
			}
		}

		@Test
		public void policyRejectsHiddenSegmentsEvenWhenTheValidatorAcceptsThem() {
			SiteNavigationController controller = context.getBean(SiteNavigationController.class);

			assertThrows(ForbiddenPathException.class, () -> controller.getNavTree("/site/website/.crafter/x", 1, ""));
		}

	}

	@RunWith(SpringJUnit4ClassRunner.class)
	@WebAppConfiguration
	@ContextHierarchy({
		@ContextConfiguration(name = "services", locations = {
			"classpath:crafter/engine/services/main-services-context.xml",
			"classpath:crafter/engine/mode/preview/services-context.xml"
		}),
		@ContextConfiguration(name = "rendering", locations = {
			"classpath:crafter/engine/rendering/main-rendering-context.xml",
			"classpath:crafter/engine/mode/preview/rendering-context.xml"
		})
	})
	@TestPropertySource(properties = {
		"crafter.engine.extension.base = classpath*:crafter/engine/extension",
		"crafter.security.preview.token.key = placeholder-preview-key-0123456789abcdef",
		"crafter.security.preview.token.salt = placeholder-preview-salt"
	})
	public static class Preview {

		@Autowired
		private ApplicationContext context;

		@Test
		public void defaultsLoad() {
			ContentPathPolicy policy = context.getBean("crafter.contentPathPolicy", ContentPathPolicy.class);

			assertEquals(List.of("/site/website"), policy.getGlobalNavigationAllowedPaths());
			assertEquals(List.of("/site/components"), policy.getGlobalComponentRenderAllowedPaths());
			assertSame(policy, ReflectionTestUtils.getField(context.getBean(SiteNavigationController.class),
				"contentPathPolicy"));
			assertSame(policy, ReflectionTestUtils.getField(context.getBean(ComponentRenderController.class),
				"contentPathPolicy"));
		}

		@Test
		public void validatorRunsBeforeThePolicyForComponentRender() {
			ComponentRenderController controller = context.getBean(ComponentRenderController.class);

			for (String path : List.of("/site/components/../website/index.xml", "/site/components/a\\b.xml",
				"/site/components/a\u0000b.xml")) {
				assertThrows(path, ConstraintViolationException.class,
					() -> ReflectionTestUtils.invokeMethod(controller, "render", path));
			}
		}

		@Test
		public void policyRejectsWhatTheValidatorAcceptsForComponentRender() {
			ComponentRenderController controller = context.getBean(ComponentRenderController.class);

			for (String path : List.of("/site/website/index.xml", "/config/engine/site-config.xml",
				"/site/componentsx/c.xml", "/site/components/.hidden/c.xml")) {
				HttpStatusCodeException e = assertThrows(path, HttpStatusCodeException.class,
					() -> ReflectionTestUtils.invokeMethod(controller, "render", path));
				assertEquals(HttpStatus.FORBIDDEN, e.getStatus());
			}
		}

		@Test
		public void allowedComponentPathPassesTheValidatorAndThePolicy() {
			ComponentRenderController controller = context.getBean(ComponentRenderController.class);

			ModelAndView modelAndView = ReflectionTestUtils.invokeMethod(controller, "render", "site//components/c.xml");

			assertEquals("/site/components/c.xml", modelAndView.getModel().get(controller.COMPONENT_PATH_MODEL_NAME));
		}

	}

}
