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

import org.craftercms.commons.security.exception.ActionDeniedException;
import org.craftercms.commons.security.permissions.PermissionEvaluator;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.SiteDAO;
import org.craftercms.studio.api.v2.exception.InvalidSiteStateException;
import org.craftercms.studio.api.v2.service.content.ContentService;
import org.craftercms.studio.api.v2.service.content.ContentTypeService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.impl.v2.service.content.ContentServiceImpl;
import org.craftercms.studio.impl.v2.service.content.ContentTypeServiceImpl;
import org.craftercms.studio.impl.v2.service.site.internal.SitesServiceInternalImpl;
import org.craftercms.studio.model.rest.content.order.ReorderItemRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.invocation.Invocation;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.craftercms.studio.permissions.StudioPermissionsConstants.PATH_RESOURCE_ID;
import static org.craftercms.studio.permissions.StudioPermissionsConstants.PERMISSION_CONTENT_READ;
import static org.craftercms.studio.permissions.StudioPermissionsConstants.SITE_ID_RESOURCE_ID;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/**
 * Real Spring proxy: for an existing site, the site, site monitor, reorder and content type
 * service methods require content read permission and a READY site.
 */
public class ExistingSiteServiceApisAspectChainTest {

	private static final String SITE = "existing-site";

	private enum Operation {
		GET_SITE_DETAILS("getSiteDetails"),
		MONITOR_SITE("monitorSite"),
		REORDER_ITEM("reorderItem"),
		GET_ALL_CONTENT_TYPES("getAllContentTypes"),
		GET_CONTENT_TYPE("getContentType", "/page/home"),
		GET_ALLOWED_CONTENT_TYPES("getAllowedContentTypes", "/site/website"),
		GET_CONTENT_TYPE_FORM_CONTROLLER("getContentTypeFormController", "/page/home");

		private final String method;
		private final Object[] arguments;

		Operation(String method, Object... arguments) {
			this.method = method;
			this.arguments = arguments;
		}
	}

	private AnnotationConfigApplicationContext context;
	private SitesService sitesService;
	private ContentService contentService;
	private ContentTypeService contentTypeService;
	private SitesService sitesServiceInternal;
	private ContentService contentServiceInternal;
	private ContentTypeService contentTypeServiceInternal;
	private PermissionEvaluator<String, Object> permissionEvaluator;
	private Site site;
	private ReorderItemRequest reorderRequest;

	@BeforeEach
	@SuppressWarnings("unchecked")
	public void setUp() {
		sitesServiceInternal = mock(SitesService.class);
		contentServiceInternal = mock(ContentService.class);
		contentTypeServiceInternal = mock(ContentTypeService.class);
		permissionEvaluator = mock(PermissionEvaluator.class);

		ReorderItemRequest.AddBefore request = new ReorderItemRequest.AddBefore();
		request.setReferencePath("/site/website/a/index.xml");
		reorderRequest = request;

		site = new Site();
		site.setState(Site.State.READY);
		SiteDAO siteDao = mock(SiteDAO.class);
		when(siteDao.exists(SITE)).thenReturn(true);
		when(siteDao.getSite(SITE)).thenReturn(site);
		SitesServiceInternalImpl sitesServiceForChecks =
			mock(SitesServiceInternalImpl.class, withSettings().defaultAnswer(CALLS_REAL_METHODS));
		ReflectionTestUtils.setField(sitesServiceForChecks, "siteDao", siteDao);

		context = new AnnotationConfigApplicationContext();
		context.register(UnknownSiteServiceApisAspectChainTest.ChainConfiguration.class);
		// Register as a singleton so that Spring does not autowire the internal service's own dependencies.
		context.addBeanFactoryPostProcessor(
			beanFactory -> beanFactory.registerSingleton("sitesServiceForChecks", sitesServiceForChecks));
		context.registerBean("sitesServiceInternal", SitesService.class, () -> sitesServiceInternal);
		context.registerBean("contentServiceInternal", ContentService.class, () -> contentServiceInternal);
		context.registerBean("contentTypeServiceInternal", ContentTypeService.class, () -> contentTypeServiceInternal);
		context.registerBean(PermissionEvaluator.class, () -> permissionEvaluator);
		context.refresh();

		sitesService = (SitesService) context.getBean("sitesServiceFacade");
		contentService = context.getBean(ContentServiceImpl.class);
		contentTypeService = context.getBean(ContentTypeServiceImpl.class);
	}

	@AfterEach
	public void closeContext() {
		if (context != null) {
			context.close();
		}
	}

	@ParameterizedTest
	@EnumSource(Operation.class)
	public void permittedUserReachesInternalServiceForReadySite(Operation operation) throws Exception {
		allowPermission(true);

		call(operation);

		List<Object> expected = new ArrayList<>();
		expected.add(SITE);
		if (operation == Operation.REORDER_ITEM) {
			expected.add(reorderRequest);
		} else {
			expected.addAll(Arrays.asList(operation.arguments));
		}
		List<Invocation> invocations = internalInvocations();
		assertEquals(1, invocations.size());
		assertEquals(operation.method, invocations.get(0).getMethod().getName());
		assertEquals(expected, Arrays.asList(invocations.get(0).getArguments()));
		verify(permissionEvaluator).isAllowed(expectedResource(operation), PERMISSION_CONTENT_READ);
	}

	@ParameterizedTest
	@EnumSource(Operation.class)
	public void userWithoutPermissionIsDenied(Operation operation) throws Exception {
		allowPermission(false);

		assertThrows(ActionDeniedException.class, () -> call(operation));

		verify(permissionEvaluator).isAllowed(expectedResource(operation), PERMISSION_CONTENT_READ);
		verifyNoInteractions(sitesServiceInternal, contentServiceInternal, contentTypeServiceInternal);
	}

	@ParameterizedTest
	@EnumSource(Operation.class)
	public void permittedUserIsRejectedWhenSiteIsNotReady(Operation operation) throws Exception {
		allowPermission(true);
		site.setState(Site.State.LOCKED);

		InvalidSiteStateException exception =
			assertThrows(InvalidSiteStateException.class, () -> call(operation));

		assertEquals(SITE, exception.getSiteId());
		verifyNoInteractions(sitesServiceInternal, contentServiceInternal, contentTypeServiceInternal);
	}

	private void allowPermission(boolean allowed) throws Exception {
		when(permissionEvaluator.isAllowed(any(), eq(PERMISSION_CONTENT_READ))).thenReturn(allowed);
	}

	private Map<String, Object> expectedResource(Operation operation) {
		Map<String, Object> resource = new HashMap<>();
		resource.put(SITE_ID_RESOURCE_ID, SITE);
		if (operation == Operation.GET_ALLOWED_CONTENT_TYPES) {
			resource.put(PATH_RESOURCE_ID, "/site/website");
		}
		return resource;
	}

	private List<Invocation> internalInvocations() {
		List<Invocation> invocations = new ArrayList<>();
		invocations.addAll(mockingDetails(sitesServiceInternal).getInvocations());
		invocations.addAll(mockingDetails(contentServiceInternal).getInvocations());
		invocations.addAll(mockingDetails(contentTypeServiceInternal).getInvocations());
		return invocations;
	}

	private Object call(Operation operation) throws Exception {
		switch (operation) {
			case GET_SITE_DETAILS:
				return sitesService.getSiteDetails(SITE);
			case MONITOR_SITE:
				return sitesService.monitorSite(SITE);
			case REORDER_ITEM:
				return contentService.reorderItem(SITE, reorderRequest);
			case GET_ALL_CONTENT_TYPES:
				return contentTypeService.getAllContentTypes(SITE);
			case GET_CONTENT_TYPE:
				return contentTypeService.getContentType(SITE, "/page/home");
			case GET_ALLOWED_CONTENT_TYPES:
				return contentTypeService.getAllowedContentTypes(SITE, "/site/website");
			case GET_CONTENT_TYPE_FORM_CONTROLLER:
				return contentTypeService.getContentTypeFormController(SITE, "/page/home");
			default:
				throw new IllegalArgumentException(operation.name());
		}
	}
}
