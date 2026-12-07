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

import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.craftercms.commons.config.ConfigUtils;
import org.craftercms.core.exception.ForbiddenPathException;
import org.craftercms.engine.service.context.SiteContext;
import org.junit.After;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.spy;

public class ContentPathPolicyTest {

	private final ContentPathPolicy policy = new ContentPathPolicy("/site/website", "/site/components");

	@After
	public void tearDown() {
		SiteContext.clear();
	}

	@Test
	public void allowsPrefixAndPathsUnderIt() throws Exception {
		assertEquals("/site/website", policy.checkNavigationPath("/site/website"));
		assertEquals("/site/website/", policy.checkNavigationPath("/site/website/"));
		assertEquals("/site/website/a/index.xml", policy.checkNavigationPath("/site/website/a/index.xml"));
		assertEquals("/site/components/c.xml", policy.checkComponentRenderPath("/site/components/c.xml"));
	}

	@Test
	public void matchesOnSegmentBoundaries() {
		assertForbiddenNavigation("/site/websitex");
		assertForbiddenNavigation("/site/websitex/index.xml");
		assertForbiddenNavigation("/site/web");
		assertForbiddenNavigation("/site");
		assertForbiddenNavigation("/");
		assertForbiddenNavigation("/config/engine/site-config.xml");
		assertForbiddenNavigation("/site/components/c.xml");
		assertForbiddenComponent("/site/componentsx/c.xml");
		assertForbiddenComponent("/site/website/index.xml");
	}

	@Test
	public void normalizesLeadingAndRepeatedSlashes() throws Exception {
		assertEquals("/site/website/a/index.xml", policy.checkNavigationPath("site/website/a/index.xml"));
		assertEquals("/site/website/a/index.xml", policy.checkNavigationPath("//site//website///a/index.xml"));
		assertEquals("/site/components/c.xml", policy.checkComponentRenderPath("site//components/c.xml"));
		assertForbiddenNavigation("//site//websitex");
	}

	@Test
	public void deniesDotSegments() {
		assertForbiddenNavigation("/site/website/../../config");
		assertForbiddenNavigation("/site/website/..");
		assertForbiddenNavigation("/site/website/./a");
		assertForbiddenComponent("/site/components/../website/index.xml");
		assertForbidden(() -> new ContentPathPolicy("/", "/").checkNavigationPath("/site/../config"));
		assertNull(policy.getNavigationRoot("/site/website/../index.xml"));
	}

	@Test
	public void deniesHiddenSegments() {
		assertForbiddenNavigation("/site/website/.crafter/x");
		assertForbiddenNavigation("/site/website/.keep");
		assertForbiddenNavigation("/site/website/a/.hidden/index.xml");
		assertForbiddenNavigation("/site/website/..c/index.xml");
		assertForbiddenNavigation("/site/website/...");
		assertForbiddenNavigation("/.site/website/index.xml");
		assertForbiddenComponent("/site/components/.x.xml");
		assertForbidden(() -> new ContentPathPolicy("/", "/").checkNavigationPath("/.git/config"));
		assertNull(policy.getNavigationRoot("/site/website/.crafter/x"));
		assertNull(policy.getBreadcrumbRoot("/site/website/.crafter/x"));
	}

	@Test
	public void dotsInsideSegmentNamesAreAllowed() throws Exception {
		assertEquals("/site/website/a.b/c..d/index.xml", policy.checkNavigationPath("/site/website/a.b/c..d/index.xml"));
		assertEquals("/site/website/page.", policy.checkNavigationPath("/site/website/page."));
	}

	@Test
	public void deniesBackslashes() {
		assertForbiddenNavigation("/site/website/..\\x");
		assertForbiddenNavigation("/site/website/a\\b/index.xml");
		assertForbiddenNavigation("\\site\\website\\index.xml");
		assertForbiddenNavigation("/site/website\\");
		assertForbiddenComponent("/site/components/a\\b.xml");
	}

	@Test
	public void deniesControlCharacters() {
		assertForbiddenNavigation("/site/website/a\0b/index.xml");
		assertForbiddenNavigation("/site/website/index.xml\0");
		assertForbiddenNavigation("\0/site/website/index.xml");
		assertForbiddenNavigation("/site/website/a\tb");
		assertForbiddenNavigation("/site/website/a\nb");
		assertForbiddenNavigation("/site/website/a\rb");
		assertForbiddenNavigation("/site/website/a\u007fb");
		assertForbiddenNavigation("/site/website/a\u0085b");
		assertForbiddenComponent("/site/components/a\0.xml");
	}

	@Test
	public void doesNotTrimThePathBeforeChecking() throws Exception {
		assertForbiddenNavigation("/site/website/index.xml\n");
		assertForbiddenNavigation("\t/site/website/index.xml");
		assertForbiddenNavigation(" /site/website/index.xml");
		// A space is not a control character: it stays part of the name instead of being trimmed
		assertEquals("/site/website/index.xml ", policy.checkNavigationPath("/site/website/index.xml "));
		assertForbiddenNavigation("/site/website/..\0");
		assertEquals("/ /site/website/index.xml", ContentPathPolicy.normalize(" /site/website/index.xml"));
		assertEquals("/site/website/index.xml\n", ContentPathPolicy.normalize("/site/website/index.xml\n"));
		assertEquals("/a\0b", ContentPathPolicy.normalize("a\0b"));
	}

	@Test
	public void rejectedPathIsPrintableInTheException() {
		try {
			policy.checkNavigationPath("/site/website/a\0b\nc");
			fail("Expected ForbiddenPathException");
		} catch (ForbiddenPathException e) {
			assertEquals("Access denied to path /site/website/a?b?c", e.getMessage());
		}
	}

	@Test
	public void parsesAndNormalizesPrefixes() throws Exception {
		ContentPathPolicy custom = new ContentPathPolicy(" site/website/ , //site//items ,, ", "/");

		assertEquals(List.of("/site/website", "/site/items"), custom.getGlobalNavigationAllowedPaths());
		assertEquals("/site/items/i.xml", custom.checkNavigationPath("/site/items/i.xml"));
		assertEquals("/anything/at/all", custom.checkComponentRenderPath("/anything/at/all"));
	}

	@Test
	public void whitespaceOnlyListDeniesAll() {
		ContentPathPolicy blank = new ContentPathPolicy("   ", "\t , \n");

		assertTrue(blank.getGlobalNavigationAllowedPaths().isEmpty());
		assertTrue(blank.getGlobalComponentRenderAllowedPaths().isEmpty());
		assertForbidden(() -> blank.checkNavigationPath("/site/website/index.xml"));
		assertForbidden(() -> blank.checkNavigationPath("/"));
		assertForbidden(() -> blank.checkComponentRenderPath("/site/components/c.xml"));
	}

	@Test
	public void emptyListDeniesAll() {
		ContentPathPolicy empty = new ContentPathPolicy("", " , ");

		assertTrue(empty.getGlobalNavigationAllowedPaths().isEmpty());
		assertForbidden(() -> empty.checkNavigationPath("/site/website/index.xml"));
		assertForbidden(() -> empty.checkComponentRenderPath("/site/components/c.xml"));
	}

	@Test
	public void blankPathIsForbidden() {
		assertForbiddenNavigation("");
		assertForbiddenNavigation("   ");
		assertForbiddenNavigation(null);
	}

	@Test
	public void navigationRootIsTheOutermostAllowedPathContainingTheUrl() {
		ContentPathPolicy custom = new ContentPathPolicy("/site/website/blog,/site/website,/site/items", "");

		assertEquals("/site/website", custom.getNavigationRoot("/site/website/blog/post/index.xml"));
		assertEquals("/site/items", custom.getNavigationRoot("//site/items/i.xml"));
		assertNull(custom.getNavigationRoot("/site/other/index.xml"));
	}

	@Test
	public void breadcrumbRootIsTheParentOfTheOutermostAllowedPathContainingTheUrl() {
		ContentPathPolicy custom = new ContentPathPolicy("/site/website/blog,/site/website,/site/items,/docs", "");

		assertEquals("/site", custom.getBreadcrumbRoot("/site/website/blog/post/index.xml"));
		assertEquals("/site", custom.getBreadcrumbRoot("/site/website"));
		assertEquals("/site", custom.getBreadcrumbRoot("//site/items/i.xml"));
		assertEquals("/", custom.getBreadcrumbRoot("/docs/index.xml"));
		assertNull(custom.getBreadcrumbRoot("/site/other/index.xml"));
	}

	@Test
	public void breadcrumbRootIsTheRootFolderWhenEverythingIsAllowed() {
		ContentPathPolicy everything = new ContentPathPolicy("/", "");

		assertEquals("/", everything.getBreadcrumbRoot("/site/website/index.xml"));
	}

	@Test
	public void siteConfigReplacesGlobalList() throws Exception {
		setSiteConfig("<site><navigation><allowedPaths>/site/items, /site/taxonomy</allowedPaths></navigation>"
			+ "<componentRender><allowedPaths>/site/system/page-components</allowedPaths></componentRender></site>", ',');

		assertEquals(List.of("/site/items", "/site/taxonomy"), policy.getNavigationAllowedPaths());
		assertEquals("/site/items/i.xml", policy.checkNavigationPath("/site/items/i.xml"));
		assertForbiddenNavigation("/site/website/index.xml");
		assertEquals("/site/system/page-components/c.xml",
			policy.checkComponentRenderPath("/site/system/page-components/c.xml"));
		assertForbiddenComponent("/site/components/c.xml");
	}

	@Test
	public void siteConfigListIsReadWithoutListDelimiter() throws Exception {
		setSiteConfig("<site><navigation><allowedPaths>/site/website,/site/items</allowedPaths></navigation></site>",
			ConfigUtils.NO_LIST_DELIMITER);

		assertEquals(List.of("/site/website", "/site/items"), policy.getNavigationAllowedPaths());
	}

	@Test
	public void siteConfigWithoutTheKeyUsesGlobalList() throws Exception {
		setSiteConfig("<site><navigation><additionalFields>a</additionalFields></navigation></site>", ',');

		assertEquals(List.of("/site/website"), policy.getNavigationAllowedPaths());
		assertEquals(List.of("/site/components"), policy.getComponentRenderAllowedPaths());
	}

	@Test
	public void emptySiteConfigListDeniesAll() throws Exception {
		setSiteConfig("<site><navigation><allowedPaths/></navigation></site>", ',');

		assertTrue(policy.getNavigationAllowedPaths().isEmpty());
		assertForbiddenNavigation("/site/website/index.xml");
	}

	@Test
	public void whitespaceOnlySiteConfigListDeniesAll() throws Exception {
		setSiteConfig("<site><navigation><allowedPaths>   </allowedPaths></navigation>"
			+ "<componentRender><allowedPaths> , </allowedPaths></componentRender></site>", ',');

		assertTrue(policy.getNavigationAllowedPaths().isEmpty());
		assertTrue(policy.getComponentRenderAllowedPaths().isEmpty());
		assertForbiddenNavigation("/site/website/index.xml");
		assertForbiddenComponent("/site/components/c.xml");
	}

	@Test
	public void isUnder() {
		assertTrue(ContentPathPolicy.isUnder("/site/website", "/site/website"));
		assertTrue(ContentPathPolicy.isUnder("/site/website/a", "/site/website"));
		assertTrue(ContentPathPolicy.isUnder("/x", "/"));
		assertFalse(ContentPathPolicy.isUnder("/site/websitex", "/site/website"));
		assertFalse(ContentPathPolicy.isUnder(null, "/site/website"));
		assertFalse(ContentPathPolicy.isUnder("/site/website/..", "/site/website"));
		assertFalse(ContentPathPolicy.isUnder("/site/./x", "/"));
		assertFalse(ContentPathPolicy.isUnder("/site/website/.hidden", "/site/website"));
		assertFalse(ContentPathPolicy.isUnder("/site/website/a\\b", "/site/website"));
		assertFalse(ContentPathPolicy.isUnder("/site/website/a\0b", "/"));
		assertTrue(ContentPathPolicy.isUnder("/site/website/a.b", "/site/website"));
	}

	@Test
	public void hasHiddenSegmentAndHasIllegalCharacter() {
		assertTrue(ContentPathPolicy.hasHiddenSegment("/a/./b"));
		assertTrue(ContentPathPolicy.hasHiddenSegment("/a/../b"));
		assertTrue(ContentPathPolicy.hasHiddenSegment("/a/.b"));
		assertFalse(ContentPathPolicy.hasHiddenSegment("/a/b.c/d."));
		assertFalse(ContentPathPolicy.hasHiddenSegment(null));
		assertTrue(ContentPathPolicy.hasIllegalCharacter("/a\\b"));
		assertTrue(ContentPathPolicy.hasIllegalCharacter("/a\0"));
		assertFalse(ContentPathPolicy.hasIllegalCharacter("/a/b c/é.xml"));
		assertFalse(ContentPathPolicy.hasIllegalCharacter(null));
	}

	private void setSiteConfig(String xml, char listDelimiter) throws Exception {
		HierarchicalConfiguration<?> config = ConfigUtils.readXmlConfiguration(
			new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)), listDelimiter, null, null);
		SiteContext siteContext = spy(new SiteContext());
		doReturn("test").when(siteContext).getSiteName();
		doReturn(config).when(siteContext).getConfig();
		SiteContext.setCurrent(siteContext);
	}

	private void assertForbiddenNavigation(String path) {
		assertForbidden(() -> policy.checkNavigationPath(path));
	}

	private void assertForbiddenComponent(String path) {
		assertForbidden(() -> policy.checkComponentRenderPath(path));
	}

	private void assertForbidden(Check check) {
		try {
			check.run();
			fail("Expected ForbiddenPathException");
		} catch (ForbiddenPathException e) {
			// expected
		}
	}

	private interface Check {
		void run() throws ForbiddenPathException;
	}

}
