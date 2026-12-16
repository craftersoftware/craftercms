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
package org.craftercms.studio.impl.v2.security;

import java.io.File;
import java.util.List;
import java.util.Set;

import com.google.common.cache.CacheBuilder;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v2.dal.Group;
import org.craftercms.studio.api.v2.service.config.ConfigurationService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.dom4j.Document;
import org.dom4j.io.SAXReader;
import org.junit.Before;
import org.junit.Test;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_ENVIRONMENT_ACTIVE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_CONFIG_BASE_PATH;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_PERMISSION_MAPPINGS_FILE_NAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_ROLE_MAPPINGS_FILE_NAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_GLOBAL_SYSTEM_SITE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_SITE_PERMISSION_MAPPINGS_FILE_NAME;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_SITE_ROLE_MAPPINGS_FILE_NAME;
import static org.craftercms.studio.permissions.StudioPermissionsConstants.PERMISSION_CONTENT_WRITE;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * The editorial blueprint author role can write pages, components, and static assets,
 * and cannot write the scripts tree.
 */
public class EditorialAuthorScriptPermissionTest {

	private static final String SITE = "editorial";
	private static final File BLUEPRINT = new File(
		"src/main/webapp/repo-bootstrap/global/blueprints/1000_website_editorial/config/studio");

	private SitePermissionMappingsImpl mappings;

	@Before
	public void setUp() throws Exception {
		SAXReader reader = new SAXReader();
		Document roles = reader.read(new File(BLUEPRINT, "role-mappings-config.xml"));
		Document permissions = reader.read(new File(BLUEPRINT, "permission-mappings-config.xml"));
		Document emptyRoles = reader.read(new org.xml.sax.InputSource(new java.io.StringReader("<role-mappings/>")));
		Document emptyPermissions = reader.read(new org.xml.sax.InputSource(new java.io.StringReader("<permissions/>")));

		ConfigurationService configurationService = mock(ConfigurationService.class);
		when(configurationService.getGlobalConfigurationAsDocument(anyString()))
			.thenReturn(emptyRoles, emptyPermissions);
		when(configurationService.getConfigurationAsDocument(eq(SITE), eq("studio"),
			eq("role-mappings-config.xml"), eq("default"))).thenReturn(roles);
		when(configurationService.getConfigurationAsDocument(eq(SITE), eq("studio"),
			eq("permission-mappings-config.xml"), eq("default"))).thenReturn(permissions);

		StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
		when(studioConfiguration.getProperty(anyString())).thenAnswer(invocation -> switch (invocation.getArgument(0, String.class)) {
			case CONFIGURATION_GLOBAL_SYSTEM_SITE -> "global-site";
			case CONFIGURATION_GLOBAL_CONFIG_BASE_PATH -> "/configuration";
			case CONFIGURATION_GLOBAL_ROLE_MAPPINGS_FILE_NAME -> "role-mappings-config.xml";
			case CONFIGURATION_GLOBAL_PERMISSION_MAPPINGS_FILE_NAME -> "permission-mappings-config.xml";
			case CONFIGURATION_SITE_ROLE_MAPPINGS_FILE_NAME -> "role-mappings-config.xml";
			case CONFIGURATION_SITE_PERMISSION_MAPPINGS_FILE_NAME -> "permission-mappings-config.xml";
			case CONFIGURATION_ENVIRONMENT_ACTIVE -> "default";
			default -> null;
		});

		PermissionMappingsProviderImpl provider = new PermissionMappingsProviderImpl(
			CacheBuilder.newBuilder().build(), studioConfiguration, configurationService);
		mappings = (SitePermissionMappingsImpl) provider.getPermissionMappings(SITE);
	}

	@Test
	public void authorCanWritePagesComponentsAndStaticAssetsButNotScripts() throws ServiceLayerException {
		Group author = new Group();
		author.setGroupName("site_author");
		List<Group> groups = List.of(author);

		assertTrue(permissions("/static-assets/author-script.groovy", groups).contains(PERMISSION_CONTENT_WRITE));
		assertTrue(permissions("/site/website/articles/story/index.xml", groups).contains(PERMISSION_CONTENT_WRITE));
		assertTrue(permissions("/site/components/articles-widget/widget.xml", groups).contains(PERMISSION_CONTENT_WRITE));
		assertFalse(permissions("/scripts/pages/article.groovy", groups).contains(PERMISSION_CONTENT_WRITE));
		assertFalse(permissions("/scripts/components/articles-widget.groovy", groups).contains(PERMISSION_CONTENT_WRITE));
		assertFalse(permissions("/config/studio/permission-mappings-config.xml", groups).contains(PERMISSION_CONTENT_WRITE));
	}

	private Set<String> permissions(String path, List<Group> groups) {
		return mappings.getUserPermissions("author", groups, path, false);
	}
}
