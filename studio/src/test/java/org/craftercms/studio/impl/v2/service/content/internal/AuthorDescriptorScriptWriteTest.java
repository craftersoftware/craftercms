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
package org.craftercms.studio.impl.v2.service.content.internal;

import java.io.ByteArrayInputStream;
import java.io.InputStream;

import org.craftercms.commons.entitlements.validator.EntitlementValidator;
import org.craftercms.commons.security.permissions.PermissionEvaluator;
import org.craftercms.studio.api.v1.asset.processing.AssetProcessingConfigReader;
import org.craftercms.studio.api.v1.asset.processing.AssetProcessorPipelineResolver;
import org.craftercms.studio.api.v1.script.ScriptExecutor;
import org.craftercms.studio.api.v1.service.GeneralLockService;
import org.craftercms.studio.api.v2.service.dependency.DependencyService;
import org.craftercms.studio.api.v2.content.ContentLifecycle;
import org.craftercms.studio.api.v2.content.LifecycleContent;
import org.craftercms.studio.api.v2.dal.ItemDAO;
import org.craftercms.studio.api.v2.repository.GitContentRepository;
import org.craftercms.studio.api.v2.service.audit.ActivityStreamService;
import org.craftercms.studio.api.v2.service.audit.AuditService;
import org.craftercms.studio.api.v2.service.content.ContentTypeService;
import org.craftercms.studio.api.v2.service.item.ItemService;
import org.craftercms.studio.api.v2.service.publish.PublishService;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.craftercms.studio.impl.v2.content.AssetLifecycleImpl;
import org.craftercms.studio.impl.v2.content.ContentLifecycleImpl;
import org.craftercms.studio.api.v2.dal.RetryingDatabaseOperationFacade;
import org.dom4j.Document;
import org.junit.Test;
import org.springframework.transaction.PlatformTransactionManager;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v2.content.LifecycleContent.LifecycleOperation.NEW;
import static org.craftercms.studio.api.v2.content.LifecycleContent.LifecycleOperation.UPDATE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_SITE_CONTENT_TYPES_CONFIG_BASE_PATH;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONTENT_PROCESSOR_CONTENT_LIFE_CYCLE_SCRIPT_LOCATION;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.PAGE_NAVIGATION_ORDER_INCREMENT;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A page write keeps descriptor script paths that are not part of the content-type form,
 * and a static-asset write keeps a Groovy file byte for byte when no asset pipeline is configured.
 */
public class AuthorDescriptorScriptWriteTest {

	private static final String SITE = "editorial";
	private static final String PAGE_PATH = "/site/website/articles/story/index.xml";
	private static final String ASSET_PATH = "/static-assets/author-script.groovy";
	private static final String SCRIPT_URL = "/static-assets/author-script.groovy";

	@Test
	public void pageWriteKeepsDescriptorScriptPathAndAssetWriteKeepsGroovyBytes() throws Exception {
		String pageXml = """
			<page>
			  <content-type>/page/article</content-type>
			  <display-template>/templates/web/pages/article.ftl</display-template>
			  <internal-name>Story</internal-name>
			  <scripts_o item-list="true">
			    <item>
			      <key>/static-assets/author-script.groovy</key>
			      <value>author-script.groovy</value>
			    </item>
			  </scripts_o>
			  <scripts>
			    <item>
			      <key>/static-assets/author-script.groovy</key>
			      <value>author-script.groovy</value>
			    </item>
			  </scripts>
			</page>
			""";
		byte[] groovyBytes = "templateModel.put(\"outsideScriptRan\", Boolean.TRUE)\n".getBytes(UTF_8);

		GitContentRepository contentRepository = mock(GitContentRepository.class);
		when(contentRepository.contentExists(anyString(), anyString())).thenReturn(false);
		when(contentRepository.contentExists(SITE, PAGE_PATH)).thenReturn(true);

		StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
		when(studioConfiguration.getProperty(eq(PAGE_NAVIGATION_ORDER_INCREMENT), eq(Integer.class), any()))
			.thenReturn(1000);
		when(studioConfiguration.getProperty(anyString())).thenAnswer(invocation -> switch (invocation.getArgument(0, String.class)) {
			case CONTENT_PROCESSOR_CONTENT_LIFE_CYCLE_SCRIPT_LOCATION ->
				"/config/studio/content-types/{content-type}/controller.groovy";
			case CONFIGURATION_SITE_CONTENT_TYPES_CONFIG_BASE_PATH -> "/config/studio/content-types";
			default -> null;
		});

		ContentLifecycle contentLifecycle = new ContentLifecycleImpl(studioConfiguration, mock(ScriptExecutor.class));
		ContentLifecycle assetLifecycle = new AssetLifecycleImpl(
			mock(AssetProcessorPipelineResolver.class),
			mock(AssetProcessingConfigReader.class),
			"/config/studio/asset-processing/asset-processing-config.xml");

		Harness harness = new Harness(studioConfiguration, contentRepository, contentLifecycle, assetLifecycle);

		try (LifecycleContent page = harness.prepare(PAGE_PATH, new ByteArrayInputStream(pageXml.getBytes(UTF_8)), UPDATE)) {
			Document stored = page.get(PAGE_PATH).contentAsDocument();
			assertEquals(SCRIPT_URL, stored.getRootElement().valueOf("scripts_o/item/key"));
			assertEquals(SCRIPT_URL, stored.getRootElement().valueOf("scripts/item/key"));
		}

		try (LifecycleContent asset = harness.prepare(ASSET_PATH, new ByteArrayInputStream(groovyBytes), NEW)) {
			try (InputStream stored = asset.get(ASSET_PATH).content()) {
				assertArrayEquals(groovyBytes, stored.readAllBytes());
			}
		}
	}

	private static final class Harness extends ContentServiceInternalImpl {
		@SuppressWarnings("unchecked")
		Harness(StudioConfiguration studioConfiguration, GitContentRepository contentRepository,
			ContentLifecycle contentLifecycle, ContentLifecycle assetLifecycle) {
			super(mock(PlatformTransactionManager.class),
				studioConfiguration,
				mock(SitesService.class),
				mock(RetryingDatabaseOperationFacade.class),
				mock(PublishService.class),
				mock(PermissionEvaluator.class),
				mock(ItemService.class),
				mock(ItemDAO.class),
				mock(GeneralLockService.class),
				mock(DependencyService.class),
				contentRepository,
				contentLifecycle,
				mock(AuditService.class),
				assetLifecycle,
				null,
				mock(ActivityStreamService.class),
				mock(EntitlementValidator.class),
				null,
				mock(ContentTypeService.class));
		}

		LifecycleContent prepare(String path, InputStream content, LifecycleContent.LifecycleOperation operation)
			throws Exception {
			return runLifecycle(SITE, null, path, () -> content, operation, null);
		}
	}
}
