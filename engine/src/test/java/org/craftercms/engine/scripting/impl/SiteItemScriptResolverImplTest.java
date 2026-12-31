/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

package org.craftercms.engine.scripting.impl;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import jakarta.servlet.http.HttpServletRequest;

import org.craftercms.commons.http.RequestContext;
import org.craftercms.core.exception.CrafterException;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Context;
import org.craftercms.engine.model.SiteItem;
import org.craftercms.engine.scripting.SiteItemScriptResolver;
import org.craftercms.engine.service.context.SiteContext;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.mockito.Mockito.*;

/**
 * @author Alfonso Vásquez
 */
public class SiteItemScriptResolverImplTest {

    private ContentStoreService storeService;
    private SiteItemScriptResolver scriptResolver;

    @Before
    public void setUp() throws Exception {
        storeService = createContentStoreService();
        scriptResolver = createScriptResolver(storeService);

        setCurrentRequest(createRequest());
        setCurrentSiteContext(createSiteContext());
    }

    @After
    public void tearDown() throws Exception {
        removeCurrentRequest();
        removeCurrentSiteContext();
    }

    @Test
    public void testGetScriptUrlsExisting() throws Exception {

        SiteItem siteItem = mock(SiteItem.class);
        when(siteItem.queryValue("content-type")).thenReturn("/page/mypage1");
        when(siteItem.queryValues("scripts/item/key")).thenReturn(Arrays.asList(
            "/scripts/pages/script1.groovy"));

        List<String> scriptUrls = scriptResolver.getScriptUrls(siteItem);
        assertNotNull(scriptUrls);
        assertEquals(2, scriptUrls.size());
        assertEquals("/scripts/pages/mypage1.groovy", scriptUrls.get(0));
        assertEquals("/scripts/pages/script1.groovy", scriptUrls.get(1));
    }

    @Test
    public void testGetScriptUrlNotFound() throws Exception {
        SiteItem siteItem = mock(SiteItem.class);
        when(siteItem.queryValue("content-type")).thenReturn("/page/mypage2");
        when(siteItem.queryValues("scripts/item/key")).thenReturn(Arrays.asList(
            "/scripts/pages/script1.groovy"));

        List<String> scriptUrls = scriptResolver.getScriptUrls(siteItem);
        assertNotNull(scriptUrls);
        assertEquals(1, scriptUrls.size());
        assertEquals("/scripts/pages/script1.groovy", scriptUrls.get(0));
    }

    @Test
    public void testGetScriptUrlError() throws Exception {
        SiteItem siteItem = mock(SiteItem.class);
        when(siteItem.queryValue("content-type")).thenReturn("/page/mypage3");
        when(siteItem.queryValues("scripts/item/key")).thenReturn(Arrays.asList(
            "/scripts/pages/script1.groovy"));

        List<String> scriptUrls = scriptResolver.getScriptUrls(siteItem);
        assertNotNull(scriptUrls);
        assertEquals(1, scriptUrls.size());
        assertEquals("/scripts/pages/script1.groovy", scriptUrls.get(0));
    }


	@Test
	public void testDescriptorScriptsUnderDefaultAllowedPath() {
		for (String url : Arrays.asList("/scripts/pages/a.groovy", "/scripts/components/b.groovy",
			"/scripts/controllers/c.groovy", "/scripts/rest/d.get.groovy", "/scripts/filters/e.groovy",
			"/scripts/jobs/hourly/f.groovy", "scripts/pages/g.groovy")) {
			List<String> result = resolveAdditional(null, url);
			assertEquals(url, 1, result.size());
			assertEquals(url.startsWith("/") ? url : "/" + url, result.get(0));
		}
	}

	@Test
	public void testDescriptorScriptsOutsideDefaultAllowedPathAreIgnored() {
		for (String url : Arrays.asList("/static-assets/app/x.groovy", "/site/website/index.groovy",
			"/templates/x.groovy", "/scripts_o/x.groovy", "/scripts-other/x.groovy", "/scriptsx/x.groovy",
			"/other/scripts/pages/x.groovy")) {
			assertEquals(url, 0, resolveAdditional(null, url).size());
		}
	}

	@Test
	public void testPrefixCollisionsWithNarrowAllowedPaths() {
		String allowed = "/scripts/pages,/scripts/components,/scripts/controllers";
		for (String url : Arrays.asList("/scripts/pages-other/x.groovy", "/scripts/pagesx/x.groovy",
			"/scripts/components_old/x.groovy", "/scripts/controllers-v2/x.groovy", "/scripts/rest/x.get.groovy",
			"/scripts_o/pages/x.groovy", "/scripts/x.groovy")) {
			assertEquals(url, 0, resolveAdditional(allowed, url).size());
		}
		assertEquals(Arrays.asList("/scripts/pages/x.groovy"),
			resolveAdditional(allowed, "/scripts/pages/x.groovy"));
	}

	@Test
	public void testScriptsOFieldIsFilteredLikeScriptsField() {
		SiteItemScriptResolverImpl resolver = createResolver(null, "scripts/item/key | scripts_o/item/key");
		SiteItem item = mock(SiteItem.class);
		when(item.queryValue("content-type")).thenReturn("/page/mypage1");
		when(item.queryValues("scripts/item/key | scripts_o/item/key")).thenReturn(Arrays.asList(
			"/scripts_o/x.groovy", "/scripts/components/from-scripts-o.groovy", "/static-assets/x.groovy"));

		assertEquals(Arrays.asList("/scripts/pages/mypage1.groovy", "/scripts/components/from-scripts-o.groovy"),
			resolver.getScriptUrls(item));
	}

	@Test
	public void testTraversalSegmentsAreIgnored() {
		for (String url : Arrays.asList("/scripts/../static-assets/x.groovy", "/scripts/pages/../../static-assets/x.groovy",
			"/scripts/pages/..", "/scripts/..", "../scripts/pages/x.groovy", "/scripts/pages/./x.groovy",
			"/scripts/./pages/x.groovy", "/scripts/pages/.hidden/x.groovy", "/scripts/pages/x.groovy/..")) {
			assertEquals(url, 0, resolveAdditional(null, url).size());
		}
	}

	@Test
	public void testDoubleSlashesAreCollapsed() {
		assertEquals(Arrays.asList("/scripts/pages/x.groovy"), resolveAdditional(null, "/scripts//pages//x.groovy"));
		assertEquals(Arrays.asList("/scripts/components/x.groovy"), resolveAdditional(null, "scripts///components/x.groovy"));
		assertEquals(0, resolveAdditional(null, "//static-assets//x.groovy").size());
		assertEquals(0, resolveAdditional(null, "/scripts//..//static-assets/x.groovy").size());
		// A collapsed path that lands on the bare allowed folder is still ignored
		assertEquals(0, resolveAdditional(null, "/scripts//").size());
	}

	@Test
	public void testBackslashAndControlCharactersAreIgnored() {
		for (String url : Arrays.asList("/scripts/pages\\..\\static-assets\\x.groovy", "\\scripts\\pages\\x.groovy",
			"/scripts/pages/x\\.groovy", "/scripts/pages/x.groovy\u0000", "/scripts/pages/x\u0000.groovy",
			"/scripts/pages/x\n.groovy", "/scripts/pages/\tx.groovy", "/scripts/pages/x.groovy\r\n/static-assets/y.groovy",
			"/scripts/pages/x.groovy\u007f")) {
			assertEquals(escape(url), 0, resolveAdditional(null, url).size());
		}
	}

	@Test
	public void testLeadingAndTrailingWhitespaceIsStripped() {
		assertEquals(Arrays.asList("/scripts/pages/x.groovy"), resolveAdditional(null, "  /scripts/pages/x.groovy  "));
		assertEquals(Arrays.asList("/scripts/pages/x.groovy"), resolveAdditional(null, "\tscripts/pages/x.groovy\n"));
		assertEquals(0, resolveAdditional(null, "  /static-assets/x.groovy ").size());
		assertEquals(0, resolveAdditional(null, "   ").size());
		assertEquals(0, resolveAdditional(null, "").size());
		assertEquals(0, resolveAdditional(null, (String) null).size());
	}

	@Test
	public void testCustomAllowedPaths() {
		String allowed = "/scripts/custom, /site/controllers/";
		assertEquals(Arrays.asList("/scripts/custom/x.groovy"), resolveAdditional(allowed, "/scripts/custom/x.groovy"));
		assertEquals(Arrays.asList("/site/controllers/y.groovy"), resolveAdditional(allowed, "/site/controllers/y.groovy"));
		assertEquals(0, resolveAdditional(allowed, "/scripts/pages/x.groovy").size());
		assertEquals(0, resolveAdditional(allowed, "/scripts/customx/x.groovy").size());
		assertEquals(0, resolveAdditional(allowed, "/site/controllers/../website/x.groovy").size());

		// With /scripts as the custom value, other /scripts subfolders are allowed but sibling folders are not
		assertEquals(Arrays.asList("/scripts/rest/x.get.groovy"), resolveAdditional("/scripts/", "/scripts/rest/x.get.groovy"));
		assertEquals(0, resolveAdditional("/scripts/", "/scripts_o/x.groovy").size());
	}

	@Test
	public void testEmptyAllowedPathsIgnoresAllDescriptorScripts() {
		for (String allowed : Arrays.asList("", "   ", ",", " , ")) {
			SiteItem item = mock(SiteItem.class);
			when(item.queryValue("content-type")).thenReturn("/page/mypage1");
			when(item.queryValues("scripts/item/key")).thenReturn(Arrays.asList(
				"/scripts/pages/x.groovy", "/scripts/components/y.groovy"));

			// Content-type scripts are not affected by the allowed paths
			assertEquals(escape(allowed), Arrays.asList("/scripts/pages/mypage1.groovy"),
				createResolver(allowed, "scripts/item/key").getScriptUrls(item));
		}
	}

	@Test
	public void testBareAllowedFolderPathIsIgnored() {
		for (String url : Arrays.asList("/scripts", "/scripts/", " /scripts/ ", "scripts")) {
			assertEquals(url, 0, resolveAdditional(null, url).size());
		}

		String allowed = "/scripts/pages,/scripts/components,/scripts/controllers";
		for (String url : Arrays.asList("/scripts/pages", "/scripts/pages/", "/scripts/components", "/scripts/components/",
			"/scripts/controllers/")) {
			assertEquals(url, 0, resolveAdditional(allowed, url).size());
		}
	}

	@Test
	public void testContentTypeScriptIsKeptWhenDescriptorScriptsAreIgnored() {
		SiteItem item = mock(SiteItem.class);
		when(item.queryValue("content-type")).thenReturn("/page/mypage1");
		when(item.queryValues("scripts/item/key")).thenReturn(Arrays.asList("/static-assets/x.groovy"));

		List<String> result = scriptResolver.getScriptUrls(item);
		assertEquals(Arrays.asList("/scripts/pages/mypage1.groovy"), result);
		assertFalse(result.contains("/static-assets/x.groovy"));
	}

	/**
	 * Resolves an item with no content-type script (mypage2) and the given descriptor script URLs. A {@code null}
	 * allowedPaths uses the default allowed paths.
	 */
	private List<String> resolveAdditional(String allowedPaths, String... additionalUrls) {
		SiteItem item = mock(SiteItem.class);
		when(item.queryValue("content-type")).thenReturn("/page/mypage2");
		when(item.queryValues("scripts/item/key")).thenReturn(new ArrayList<>(Arrays.asList(additionalUrls)));

		List<String> result = createResolver(allowedPaths, "scripts/item/key").getScriptUrls(item);
		return result == null ? new ArrayList<>() : result;
	}

	private SiteItemScriptResolverImpl createResolver(String allowedPaths, String scriptsXPathQuery) {
		if (allowedPaths == null) {
			return new SiteItemScriptResolverImpl(storeService, "content-type", "^/page/(.+)$",
				"/scripts/pages/%s.groovy", scriptsXPathQuery);
		}
		return new SiteItemScriptResolverImpl(storeService, "content-type", "^/page/(.+)$",
			"/scripts/pages/%s.groovy", scriptsXPathQuery, allowedPaths);
	}

	private static String escape(String value) {
		return value == null ? "null" : value.replace("\\", "\\\\").replaceAll("\\p{Cntrl}", "?");
	}

    private ContentStoreService createContentStoreService() {
        ContentStoreService storeService = mock(ContentStoreService.class);
        when(storeService.exists(any(Context.class), eq("/scripts/pages/mypage1.groovy"))).thenReturn(true);
        when(storeService.exists(any(Context.class), eq("/scripts/pages/mypage2.groovy"))).thenReturn(false);
        when(storeService.exists(any(Context.class), eq("/scripts/pages/mypage3.groovy"))).thenThrow(new CrafterException());

        return storeService;
    }

    private SiteItemScriptResolver createScriptResolver(ContentStoreService storeService) {
        SiteItemScriptResolverImpl scriptResolver = new SiteItemScriptResolverImpl(storeService, "content-type",
                "^/page/(.+)$", "/scripts/pages/%s.groovy", "scripts/item/key");

        return scriptResolver;
    }

    private SiteContext createSiteContext()  {
        SiteContext siteContext = spy(new SiteContext());
        when(siteContext.getSiteName()).thenReturn("test");
        when(siteContext.getContext()).thenReturn(mock(Context.class));

        return siteContext;
    }

    private void setCurrentSiteContext(SiteContext siteContext)  {
        SiteContext.setCurrent(siteContext);
    }

    private void removeCurrentSiteContext() {
        SiteContext.clear();
    }

    private MockHttpServletRequest createRequest()  {
        MockHttpServletRequest request = new MockHttpServletRequest();

        return request;
    }

    private void setCurrentRequest(HttpServletRequest request) {
        RequestContext.setCurrent(new RequestContext(request, null, null));
    }

    private void removeCurrentRequest() {
        RequestContext.clear();
    }

}
