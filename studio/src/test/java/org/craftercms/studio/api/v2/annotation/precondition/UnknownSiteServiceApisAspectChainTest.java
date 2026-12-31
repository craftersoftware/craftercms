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

package org.craftercms.studio.api.v2.annotation.precondition;

import org.craftercms.commons.security.permissions.DefaultPermission;
import org.craftercms.commons.security.permissions.PermissionEvaluator;
import org.craftercms.commons.security.permissions.annotations.HasPermissionAnnotationHandler;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v2.service.content.ContentService;
import org.craftercms.studio.api.v2.service.content.ContentTypeService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.impl.v2.service.content.ContentServiceImpl;
import org.craftercms.studio.impl.v2.service.content.ContentTypeServiceImpl;
import org.craftercms.studio.impl.v2.service.site.SitesServiceImpl;
import org.craftercms.studio.model.rest.content.order.ReorderItemRequest;
import org.craftercms.studio.permissions.CompositePermission;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.EnableAspectJAutoProxy;

import java.util.Map;

import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/**
 * Real Spring proxy: for a nonexistent site, the site, site monitor, reorder and content type
 * service methods throw {@link SiteNotFoundException} before the permission check runs.
 */
public class UnknownSiteServiceApisAspectChainTest {

	private static final String UNKNOWN_SITE = "no-such-site";

	private AnnotationConfigApplicationContext context;
	private SitesService sitesService;
	private ContentService contentService;
	private ContentTypeService contentTypeService;
	private SitesService sitesServiceInternal;
	private ContentService contentServiceInternal;
	private ContentTypeService contentTypeServiceInternal;
	private PermissionEvaluator<String, Object> permissionEvaluator;

	@Before
	@SuppressWarnings("unchecked")
	public void setUp() throws Exception {
		sitesServiceInternal = mock(SitesService.class);
		contentServiceInternal = mock(ContentService.class);
		contentTypeServiceInternal = mock(ContentTypeService.class);
		permissionEvaluator = mock(PermissionEvaluator.class);
		when(permissionEvaluator.isAllowed(any(), any())).thenThrow(new AssertionError("permission check ran"));
		when(permissionEvaluator.isAllowed(any(), any(), any())).thenThrow(new AssertionError("permission check ran"));

		SitesService sitesServiceForChecks = mock(SitesService.class, withSettings().defaultAnswer(CALLS_REAL_METHODS));
		when(sitesServiceForChecks.exists(UNKNOWN_SITE)).thenReturn(false);
		doThrow(new SiteNotFoundException(UNKNOWN_SITE)).when(sitesServiceForChecks).checkSiteState(anyString(), anyString());

		context = new AnnotationConfigApplicationContext();
		context.register(ChainConfiguration.class);
		context.registerBean("sitesServiceForChecks", SitesService.class, () -> sitesServiceForChecks);
		context.registerBean("sitesServiceInternal", SitesService.class, () -> sitesServiceInternal);
		context.registerBean("contentServiceInternal", ContentService.class, () -> contentServiceInternal);
		context.registerBean("contentTypeServiceInternal", ContentTypeService.class, () -> contentTypeServiceInternal);
		context.registerBean(PermissionEvaluator.class, () -> permissionEvaluator);
		context.refresh();

		sitesService = (SitesService) context.getBean("sitesServiceFacade");
		contentService = context.getBean(ContentServiceImpl.class);
		contentTypeService = context.getBean(ContentTypeServiceImpl.class);
	}

	@After
	public void closeContext() {
		if (context != null) {
			context.close();
		}
	}

	private void assertPermissionCheckDidNotRun() {
		verify(permissionEvaluator, never()).isAllowed(any(), any());
		verify(permissionEvaluator, never()).isAllowed(any(), any(), any());
	}

	@Test
	public void unknownSiteIsRejectedBeforeGetSiteDetails() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			sitesService.getSiteDetails(UNKNOWN_SITE));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(sitesServiceInternal, never()).getSiteDetails(anyString());
		assertPermissionCheckDidNotRun();
	}

	@Test
	public void unknownSiteIsRejectedBeforeMonitorSite() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			sitesService.monitorSite(UNKNOWN_SITE));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(sitesServiceInternal, never()).monitorSite(anyString());
		assertPermissionCheckDidNotRun();
	}

	@Test
	public void unknownSiteIsRejectedBeforeReorderItem() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			contentService.reorderItem(UNKNOWN_SITE, null));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(contentServiceInternal, never()).reorderItem(anyString(), any());
		assertPermissionCheckDidNotRun();
	}

	@Test
	public void unknownSiteIsRejectedBeforeGetAllContentTypes() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			contentTypeService.getAllContentTypes(UNKNOWN_SITE));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(contentTypeServiceInternal, never()).getAllContentTypes(anyString());
		assertPermissionCheckDidNotRun();
	}

	@Test
	public void unknownSiteIsRejectedBeforeGetContentType() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			contentTypeService.getContentType(UNKNOWN_SITE, "/page/home"));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(contentTypeServiceInternal, never()).getContentType(anyString(), anyString());
		assertPermissionCheckDidNotRun();
	}

	@Test
	public void unknownSiteIsRejectedBeforeGetAllowedContentTypes() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			contentTypeService.getAllowedContentTypes(UNKNOWN_SITE, "/site/website"));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(contentTypeServiceInternal, never()).getAllowedContentTypes(anyString(), anyString());
		assertPermissionCheckDidNotRun();
	}

	@Test
	public void unknownSiteIsRejectedBeforeGetContentTypeFormController() throws Exception {
		SiteNotFoundException exception = assertThrows(SiteNotFoundException.class, () ->
			contentTypeService.getContentTypeFormController(UNKNOWN_SITE, "/page/home"));

		assertTrue(exception.getMessage().contains(UNKNOWN_SITE));
		verify(contentTypeServiceInternal, never()).getContentTypeFormController(anyString(), anyString());
		assertPermissionCheckDidNotRun();
	}

	@Configuration
	@EnableAspectJAutoProxy(proxyTargetClass = true)
	static class ChainConfiguration {

		@Bean("sitesServiceFacade")
		SitesServiceImpl sitesServiceFacade(SitesService sitesServiceInternal) {
			return new SitesServiceImpl(sitesServiceInternal);
		}

		@Bean
		ContentServiceImpl contentService(ContentService contentServiceInternal) {
			ContentServiceImpl service = new ContentServiceImpl();
			service.setContentServiceInternal(contentServiceInternal);
			return service;
		}

		@Bean
		ContentTypeServiceImpl contentTypeService(ContentTypeService contentTypeServiceInternal) {
			return new ContentTypeServiceImpl(contentTypeServiceInternal);
		}

		@Bean
		RequireSiteExistsAnnotationHandler requireSiteExistsAnnotationHandler(@Qualifier("sitesServiceForChecks") SitesService sitesService) {
			return new RequireSiteExistsAnnotationHandler(sitesService);
		}

		@Bean
		RequireSiteStateAnnotationHandler requireSiteStateAnnotationHandler(@Qualifier("sitesServiceForChecks") SitesService sitesService) {
			return new RequireSiteStateAnnotationHandler(sitesService);
		}

		@Bean
		HasPermissionAnnotationHandler hasPermissionAnnotationHandler(PermissionEvaluator<String, Object> permissionEvaluator) {
			return new HasPermissionAnnotationHandler(Map.of(
				DefaultPermission.class, permissionEvaluator,
				CompositePermission.class, permissionEvaluator), "");
		}
	}
}
