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

import org.craftercms.engine.controller.ComponentRenderController;
import org.craftercms.engine.controller.rest.SiteNavigationController;
import org.junit.Test;
import org.junit.experimental.runners.Enclosed;
import org.junit.runner.RunWith;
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
	@TestPropertySource(properties = {"crafter.engine.extension.base = classpath*:crafter/engine/extension"})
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

	}

}
