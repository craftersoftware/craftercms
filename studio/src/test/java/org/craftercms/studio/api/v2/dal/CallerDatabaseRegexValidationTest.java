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

package org.craftercms.studio.api.v2.dal;

import org.craftercms.studio.api.v2.exception.InvalidParametersException;
import org.craftercms.studio.api.v2.service.audit.internal.AuditServiceInternal;
import org.craftercms.studio.api.v2.service.item.internal.ItemServiceInternal;
import org.craftercms.studio.api.v2.service.publish.internal.PublishServiceInternal;
import org.craftercms.studio.controller.rest.v2.AuditController;
import org.craftercms.studio.controller.rest.v2.PublishController;
import org.craftercms.studio.controller.rest.v2.WorkflowController;
import org.craftercms.studio.impl.v2.service.audit.AuditServiceImpl;
import org.craftercms.studio.impl.v2.service.publish.PublishServiceImpl;
import org.craftercms.studio.impl.v2.service.workflow.WorkflowServiceImpl;
import org.craftercms.studio.model.rest.workflow.ItemStatesUpdate;
import org.craftercms.studio.model.rest.workflow.UpdateItemStatesByQueryRequestBody;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

public class CallerDatabaseRegexValidationTest {

	private static final String SITE_ID = "editorial";
	private static final String NESTED_PATTERN = "^(a+)+$";
	private static final String VALID_PATH = "/site/website/index\\.xml";

	private ItemServiceInternal itemServiceInternal;
	private PublishServiceInternal publishServiceInternal;
	private AuditServiceInternal auditServiceInternal;

	private WorkflowServiceImpl workflowService;
	private WorkflowController workflowController;
	private PublishServiceImpl publishService;
	private PublishController publishController;
	private AuditServiceImpl auditService;
	private AuditController auditController;

	@Before
	public void setUp() {
		itemServiceInternal = mock(ItemServiceInternal.class);
		publishServiceInternal = mock(PublishServiceInternal.class);
		auditServiceInternal = mock(AuditServiceInternal.class);

		workflowService = new WorkflowServiceImpl();
		ReflectionTestUtils.setField(workflowService, "itemServiceInternal", itemServiceInternal);
		workflowController = new WorkflowController(workflowService);

		publishService = new PublishServiceImpl();
		ReflectionTestUtils.setField(publishService, "publishServiceInternal", publishServiceInternal);
		publishController = new PublishController(publishService, null);

		auditService = new AuditServiceImpl();
		ReflectionTestUtils.setField(auditService, "auditServiceInternal", auditServiceInternal);
		auditController = new AuditController();
		auditController.setAuditService(auditService);
	}

	@Test
	public void nestedPathPatternIsRejectedOnWorkflowItemStates() {
		assertThrows(InvalidParametersException.class,
			() -> workflowController.getItemStates(SITE_ID, NESTED_PATTERN, null, 0, 10));
		assertThrows(InvalidParametersException.class,
			() -> workflowService.getItemStatesTotal(SITE_ID, NESTED_PATTERN, null));
		assertThrows(InvalidParametersException.class,
			() -> workflowService.getItemStates(SITE_ID, NESTED_PATTERN, null, 0, 10));
		verifyNoInteractions(itemServiceInternal);
	}

	@Test
	public void nestedPathPatternIsRejectedOnWorkflowUpdateByQuery() {
		UpdateItemStatesByQueryRequestBody body = new UpdateItemStatesByQueryRequestBody();
		UpdateItemStatesByQueryRequestBody.Query query = new UpdateItemStatesByQueryRequestBody.Query();
		query.setSiteId(SITE_ID);
		query.setPath(NESTED_PATTERN);
		body.setQuery(query);
		ItemStatesUpdate update = new ItemStatesUpdate();
		update.setModified(Boolean.TRUE);
		body.setUpdate(update);

		assertThrows(InvalidParametersException.class, () -> workflowController.updateItemStatesByQuery(body));
		verifyNoInteractions(itemServiceInternal);
	}

	@Test
	public void nestedPathPatternIsRejectedOnPublishPackages() {
		assertThrows(InvalidParametersException.class,
			() -> publishController.getPublishingPackages(SITE_ID, null, NESTED_PATTERN, null, 0, 10));
		assertThrows(InvalidParametersException.class,
			() -> publishService.getPublishingPackagesTotal(SITE_ID, null, NESTED_PATTERN, null));
		assertThrows(InvalidParametersException.class,
			() -> publishService.getPublishingPackages(SITE_ID, null, NESTED_PATTERN, null, 0, 10));
		verifyNoInteractions(publishServiceInternal);
	}

	@Test
	public void nestedTargetPatternIsRejectedOnAuditLog() {
		assertThrows(InvalidParametersException.class,
			() -> auditController.getAuditLog(SITE_ID, 0, 10, "", null, false, null, null,
				NESTED_PATTERN, null, null, "date", "DESC"));
		assertThrows(InvalidParametersException.class,
			() -> auditService.getAuditLogTotal(SITE_ID, "", null, false, null, null, NESTED_PATTERN, null, null));
		verifyNoInteractions(auditServiceInternal);
	}

	@Test
	public void validPatternsReachInternalServices() throws Exception {
		when(itemServiceInternal.getItemStatesTotal(eq(SITE_ID), eq(VALID_PATH), isNull(), isNull())).thenReturn(0);
		when(publishServiceInternal.getPublishingPackagesTotal(eq(SITE_ID), isNull(), eq(VALID_PATH), isNull())).thenReturn(0);
		when(auditServiceInternal.getAuditLogTotal(eq(SITE_ID), eq(""), isNull(), eq(false), isNull(), isNull(),
			eq(VALID_PATH), isNull(), isNull())).thenReturn(0);

		workflowController.getItemStates(SITE_ID, VALID_PATH, null, 0, 10);
		publishController.getPublishingPackages(SITE_ID, null, VALID_PATH, null, 0, 10);
		auditController.getAuditLog(SITE_ID, 0, 10, "", null, false, null, null,
			VALID_PATH, null, null, "date", "DESC");

		verify(itemServiceInternal).getItemStatesTotal(SITE_ID, VALID_PATH, null, null);
		verify(publishServiceInternal).getPublishingPackagesTotal(SITE_ID, null, VALID_PATH, null);
		verify(auditServiceInternal).getAuditLogTotal(SITE_ID, "", null, false, null, null, VALID_PATH, null, null);
	}
}
