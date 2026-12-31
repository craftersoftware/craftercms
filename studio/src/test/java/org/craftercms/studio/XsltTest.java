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
package org.craftercms.studio;

import org.apache.commons.collections4.IterableUtils;
import org.apache.commons.configuration2.HierarchicalConfiguration;
import org.apache.commons.io.output.ByteArrayOutputStream;
import org.craftercms.commons.upgrade.impl.configuration.YamlConfigurationProvider;
import org.craftercms.studio.impl.v2.utils.XsltUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.junit.runners.Parameterized;
import org.xmlunit.builder.DiffBuilder;
import org.xmlunit.diff.Diff;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.TransformerException;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Collections.emptyMap;
import static org.apache.commons.io.IOUtils.toInputStream;

/**
 * @author joseross
 */
@RunWith(Parameterized.class)
public class XsltTest {

	private enum Scenario {
		XSLT,
		CONFIG_LIST_PIPELINE,
		CONFIG_LIST_COMMENTS,
		SHIPPED_CONFIG_LIST,
		SHIPPED_SITE_CONFIG,
		SITE_CONFIG_V10_CHAIN,
		UI_PIPELINE,
		CONTENT_TYPE_FROM_4500,
		IDENTIFIED_TRANSLATIONS,
		CUSTOM_CATALOG,
		NO_TOP_LEVEL_WIDGET,
		SHIPPED_UI,
		TRIMMED_PERMISSIONS,
		PATH_LIMITED_PUBLISH_COMMENTS
	}

	private final Scenario scenario;
	private final Resource template;
	private final Resource content;
	private final Resource expected;
	private final Map<String, Object> params;

	public XsltTest(String name, Scenario scenario, Resource template, Resource content, Resource expected,
					Map<String, Object> params) {
		this.scenario = scenario;
		this.template = template;
		this.content = content;
		this.expected = expected;
		this.params = params;
	}

	@Parameterized.Parameters(name = "{0}")
	public static Collection<Object[]> parameters() {
		List<Object[]> rows = new ArrayList<>();
		addXsltCases(rows, "xsltData", getTestData());
		addXsltCases(rows, "permissions500Test", permissions500TestData());
		addXsltCases(rows, "globalPermissions500Test", globalPermissions500TestData());
		addXsltCases(rows, "globalRoles500Test", globalRoles500TestData());
		addXsltCases(rows, "depResolver5001Test", depResolver5001TestData());
		addXsltCases(rows, "siteConfig5000Test", siteConfig5000TestData());
		addXsltCases(rows, "siteConfig5001Test", siteConfig5001TestData());
		addXsltCases(rows, "globalPermissions50010Test", globalPermissions50010TestData());
		addXsltCases(rows, "ui5000Test", ui5000TestData());
		addXsltCases(rows, "ui5001Test", ui5001TestData());
		addXsltCases(rows, "ui5002Test", ui5002TestData());
		addXsltCases(rows, "ui5003Test", ui5003TestData());
		addXsltCases(rows, "ui5004Test", ui5004TestData());
		addXsltCases(rows, "globalPermissions50023Test", globalPermissions50023TestData());
		addXsltCases(rows, "globalPermissions50025Test", globalPermissions50025TestData());
		addXsltCases(rows, "contentMovePermissionTest", contentMovePermissionTestData());
		addXsltCases(rows, "contentCreatePermissionTest", contentCreatePermissionTestData());
		addXsltCases(rows, "siteConfigTools407Test", siteConfigTools407TestData());
		addXsltCases(rows, "formDefinition5003Test", formDefinition5003TestData());
		addXsltCases(rows, "configList5001Test", configList5001TestData());
		addScenario(rows, "configListUpgradeRemovesLegacySiteConfigToolsEntry", Scenario.CONFIG_LIST_PIPELINE);
		addScenario(rows, "configListUpgradeKeepsComments", Scenario.CONFIG_LIST_COMMENTS);
		addScenario(rows, "shippedConfigListsOmitLegacySiteConfigToolsEntry", Scenario.SHIPPED_CONFIG_LIST);
		addScenario(rows, "shippedSiteConfigOmitsUnusedElements", Scenario.SHIPPED_SITE_CONFIG);
		addScenario(rows, "cleanedVersion10SiteConfigUpgradeChain", Scenario.SITE_CONFIG_V10_CHAIN);
		addScenario(rows, "uiPipelineContinuesFrom4500ThroughContentTypeManagement", Scenario.UI_PIPELINE);
		addScenario(rows, "contentTypeManagementUpgradeFrom4500PreservesCustomConfiguration", Scenario.CONTENT_TYPE_FROM_4500);
		addScenario(rows, "stockTextLocalizationPreservesIdentifiedTranslations", Scenario.IDENTIFIED_TRANSLATIONS);
		addScenario(rows, "existingContentTypeManagementCatalogIsNotReplaced", Scenario.CUSTOM_CATALOG);
		addScenario(rows, "contentTypeManagementAddedWhenSiteUiHasNoTopLevelWidget", Scenario.NO_TOP_LEVEL_WIDGET);
		addScenario(rows, "shippedUiContainsContentTypeManagementCatalog", Scenario.SHIPPED_UI);
		addScenario(rows, "upgradedPermissionNamesAreTrimmed", Scenario.TRIMMED_PERMISSIONS);
		addScenario(rows, "pathLimitedPublishIsMarkedWithAComment", Scenario.PATH_LIMITED_PUBLISH_COMMENTS);
		return rows;
	}

	private static void addXsltCases(List<Object[]> rows, String name, Object[][] data) {
		for (int i = 0; i < data.length; i++) {
			rows.add(new Object[]{name + "[" + i + "]", Scenario.XSLT, data[i][0], data[i][1], data[i][2], data[i][3]});
		}
	}

	private static void addScenario(List<Object[]> rows, String name, Scenario scenario) {
		rows.add(new Object[]{name, scenario, null, null, null, null});
	}

	@Test
	public void execute() throws Exception {
		switch (scenario) {
			case XSLT -> testXsltTemplate(template, content, expected, params);
			case CONFIG_LIST_PIPELINE -> configListUpgradeRemovesLegacySiteConfigToolsEntry();
			case CONFIG_LIST_COMMENTS -> configListUpgradeKeepsComments();
			case SHIPPED_CONFIG_LIST -> shippedConfigListsOmitLegacySiteConfigToolsEntry();
			case SHIPPED_SITE_CONFIG -> shippedSiteConfigOmitsUnusedElements();
			case SITE_CONFIG_V10_CHAIN -> cleanedVersion10SiteConfigUpgradeChain();
			case UI_PIPELINE -> uiPipelineContinuesFrom4500ThroughContentTypeManagement();
			case CONTENT_TYPE_FROM_4500 -> contentTypeManagementUpgradeFrom4500PreservesCustomConfiguration();
			case IDENTIFIED_TRANSLATIONS -> stockTextLocalizationPreservesIdentifiedTranslations();
			case CUSTOM_CATALOG -> existingContentTypeManagementCatalogIsNotReplaced();
			case NO_TOP_LEVEL_WIDGET -> contentTypeManagementAddedWhenSiteUiHasNoTopLevelWidget();
			case SHIPPED_UI -> shippedUiContainsContentTypeManagementCatalog();
			case TRIMMED_PERMISSIONS -> upgradedPermissionNamesAreTrimmed();
			case PATH_LIMITED_PUBLISH_COMMENTS -> pathLimitedPublishIsMarkedWithAComment();
			default -> throw new AssertionError(scenario);
		}
	}



	private static final Logger logger = LoggerFactory.getLogger(XsltTest.class);

	private static final String UI_I18N_TEMPLATE =
		"crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.0.xslt";

	private static final String[] CONTENT_TYPE_MANAGEMENT_TEMPLATES = {
		"crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.1.xslt",
		"crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt",
		"crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.3.xslt",
		"crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.4.xslt"
	};

	private static final String UI_4500_FIXTURE =
		"crafter/studio/upgrade/xslt/ui/v5.0/content-type-management/from-4.5.0.0.xml";
	private static final String UI_CUSTOM_CATALOG_FIXTURE =
		"crafter/studio/upgrade/xslt/ui/v5.0/content-type-management/custom-catalog.xml";
	private static final String UI_NO_WIDGET_FIXTURE =
		"crafter/studio/upgrade/xslt/ui/v5.0/content-type-management/no-top-level-widget.xml";
	private static final String PERMISSIONS_5000_TEMPLATE =
		"crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt";
	private static final String PADDED_PERMISSIONS_FIXTURE =
		"crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/padded-permissions/input.xml";
	private static final String UI_I18N_PRESERVE_FIXTURE =
		"crafter/studio/upgrade/xslt/ui/v5.0/i18n-preserve/input.xml";

	/**
	 * Each array must follow this structure:
	 * 0: resource for the XSLT template
	 * 1: resource for the input XML
	 * 2: resource for the expected XML
	 * 3: a map of strings to add as parameters for the XSLT template
	 */
	public static Object[][] getTestData() {
		return new Object[][]{
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config/site-config-v9.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/v9/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/v9/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config/site-config-v10.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/v10/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/v10/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.0.2/site/rte-refactor.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/rte-refactor/form-definition.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/rte-refactor/form-definition-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/config-list/config-list-v14.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/rte-refactor/config-list.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/rte-refactor/config-list-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v13.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/rte-refactor/site-config-tools.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/rte-refactor/site-config-tools-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/resolver-config/resolver-config-v3.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config-v3/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config-v3/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/copy.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/cdata/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/cdata/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.0.3/site/additional-fields.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/additional-fields/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/additional-fields/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.0.36/system/" +
					"global-permission-mappings-config.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/search-plugins/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/search-plugins/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.3.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.3/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.3/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.4/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.4/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/ui/ui-v4.0.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.0.2/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.0.2/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/ui/ui-v4.0.5.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.0.5/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.0.5/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.1.5/system/global-permission-mappings-config.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/4.0.1.5/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/4.0.1.5/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.7.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.7/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.7/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/resolver-config/resolver-config-v4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config-v4/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config-v4/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config/site-config-v4.0.1.1.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.1/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.1/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.0.6/site/site-policy-config.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-policy/4.0.0.6/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-policy/4.0.0.6/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.1.8/system/global-permission-mappings-config.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/4.0.1.8/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/4.0.1.8/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.7.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.8/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.8/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-child-content/site-config-tools.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-child-content/site-config-tools-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-dropTargets/site-config-tools.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-dropTargets/site-config-tools-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.0.7/site/update-content-type-datasources.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/update-content-type-datasources/with-child-content/form-definition.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/update-content-type-datasources/with-child-content/form-definition-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.0.7/site/update-content-type-datasources.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/update-content-type-datasources/with-dropTargets/form-definition.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/update-content-type-datasources/with-dropTargets/form-definition-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-both/site-config-tools.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-both/site-config-tools-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-components/site-config-tools.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.4/with-components/site-config-tools-expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config/site-config-v4.0.1.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.2/oob/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.2/oob/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config/site-config-v4.0.1.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.2/missingFolders/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.2/missingFolders/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config/site-config-v4.0.1.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.2/alreadyConfigured/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.0.1.2/alreadyConfigured/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.9.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.9/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.9/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/4.0.1.11/system/global-menu-config.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-menu/4.0.1.11/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-menu/4.0.1.11/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.10.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.10/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.10/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/permission-mappings-config/" +
					"permission-mappings-config-v4.0.11.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.11/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/permission-mappings-config-v4.0.11/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.1.x/4.1.7/system/global-permission-mappings-config.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/4.1.7/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/4.1.7/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("/crafter/studio/utils/readonly-blob-stores.xslt"),
				new ClassPathResource("crafter/studio/blob-stores/readonly/input.xml"),
				new ClassPathResource("crafter/studio/blob-stores/readonly/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.2.x/config/site-config/site-config-v4.2.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.2.0.0/add/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.2.0.0/add/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.2.x/config/site-config/site-config-v4.2.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.2.0.0/existed/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/4.2.0.0/existed/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("/crafter/studio/upgrade/4.2.x/config/ui/ui-v4.2.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.2/4.2.0.0/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.2/4.2.0.0/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("/crafter/studio/upgrade/4.2.x/config/ui/ui-v4.2.0.1.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.2/4.2.0.1/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.2/4.2.0.1/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.6.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.6/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.6/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.1.x/site-policy-config/site-policy-config-v4.1.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-policy/4.1.2/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-policy/4.1.2/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("/crafter/studio/upgrade/4.2.x/config/ui/ui-v4.2.0.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.2/4.2.0.2/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/ui/v4.2/4.2.0.2/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.2.x/permission-mappings/permission-mappings-config-v4.2.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/4.2/4.2.0.0/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/4.2/4.2.0.0/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.3.x/permission-mappings/permission-mappings-config-v4.3.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/4.3/4.3.0.0/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/4.3/4.3.0.0/expected.xml"),
				emptyMap()
			},
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-permission-mappings-config-v5.0.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0.0.0/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0.0.0/expected.xml"),
				emptyMap()
			},
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/config/config-list/config-list-v5.0.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/config-list/5.0.0.0/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/config-list/5.0.0.0/expected.xml"),
				emptyMap()
			},
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/config/resolver-config/resolver-config-v5.0.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config/5.0/5.0.0.0/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config/5.0/5.0.0.0/expected.xml"),
				emptyMap()
			}
		};
	}

	public static Object[][] permissions500TestData() {
		return new Object[][]{
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0/expected.xml"),
						emptyMap()
				},
				// Customized roles: path-scoped and reviewer publish permissions
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/roles/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/roles/expected.xml"),
						emptyMap()
				},
				// Roles without a '.*' rule
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/roles-without-wildcard-rule/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/roles-without-wildcard-rule/expected.xml"),
						emptyMap()
				},
				// Reviewer role name in mixed case: no publish_cancel from cancel_publish or content_write
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/mixed-case-reviewer/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/mixed-case-reviewer/expected.xml"),
						emptyMap()
				},
				// Reviewer role name in upper case with spaces and no '.*' rule
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/mixed-case-reviewer-without-wildcard-rule/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/mixed-case-reviewer-without-wildcard-rule/expected.xml"),
						emptyMap()
				},
				// Site-wide '/.*' rules, also on the '*' role
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/site-wide-slash-rule/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/site-wide-slash-rule/expected.xml"),
						emptyMap()
				},
				// Permission names with surrounding spaces
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource(PADDED_PERMISSIONS_FIXTURE),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/padded-permissions/expected.xml"),
						emptyMap()
				},
				// Permission names in mixed case, also on the '*' role
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/mixed-case-permission-names/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/mixed-case-permission-names/expected.xml"),
						emptyMap()
				},
				// No '*' role
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/no-wildcard-role/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/no-wildcard-role/expected.xml"),
						emptyMap()
				},
				// Built-in roles with publish keep it as publish_request and publish_review,
				// built-in roles without it only get the permissions of their role
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/known-roles-publish/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/known-roles-publish/expected.xml"),
						emptyMap()
				},
				// Only publish on a site-wide rule counts: publish on a restricted rule gives nothing extra
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/restricted-publish/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/restricted-publish/expected.xml"),
						emptyMap()
				},
				// A custom role copied from the stock 4.x publisher (publish only on path-limited rules) gets neither
				// publish_request nor publish_review, keeps its other permissions and is marked with a comment
				{
						new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/stock-publisher-clone/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/stock-publisher-clone/expected.xml"),
						emptyMap()
				}
		};
	}

	public static Object[][] globalPermissions500TestData() {
		return new Object[][]{
			{
				new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-permission-mappings-config-v5.0.0.1.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.1/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.1/expected.xml"),
				emptyMap()
			},
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-permission-mappings-config-v5.0.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.4/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.4/expected.xml"),
				emptyMap()
			}
		};
	}

	public static Object[][] globalRoles500TestData() {
		return new Object[][]{
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-role-mappings-config-v5.0.0.4.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-role-mappings/5.0/5.0.0.4/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-role-mappings/5.0/5.0.0.4/expected.xml"),
				emptyMap()
			}
		};
	}

	public void permissions500Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public void globalPermissions500Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public void globalRoles500Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public void testXsltData(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] depResolver5001TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/resolver-config/resolver-config-v5.0.0.1.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config/5.0/5.0.0.1/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/resolver-config/5.0/5.0.0.1/expected.xml"),
						emptyMap()
				}
		};
	}

	public void depResolver5001Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] siteConfig5000TestData() {
		return new Object[][]{
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/config/site-config/site-config-v5.0.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.0/add/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.0/add/expected.xml"),
				emptyMap()
			},
			new Object[] {
				new ClassPathResource("crafter/studio/upgrade/5.0.x/config/site-config/site-config-v5.0.0.0.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.0/existed/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.0/existed/expected.xml"),
				emptyMap()
			}
		};
	}

	public void siteConfig5000Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	/**
	 * Removes wem-project, site-urls/staging-url, repository/@rootPrefix, repository/folders,
	 * display-in-widget-patterns and the previewable-mimetypes pattern group.
	 * Headless /site/items patterns and custom sibling elements stay. Anything nested in folders is removed
	 * with that element. A file that is already clean is unchanged. The version element is left alone.
	 */
	public static Object[][] siteConfig5001TestData() {
		Resource template =
			new ClassPathResource("crafter/studio/upgrade/5.0.x/config/site-config/site-config-v5.0.0.1.xslt");
		Resource clean = new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/clean/site-config.xml");
		return new Object[][]{
			new Object[]{
				template,
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/default/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/default/expected.xml"),
				emptyMap()
			},
			new Object[]{
				template,
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/headless/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/headless/expected.xml"),
				emptyMap()
			},
			new Object[]{
				template,
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/custom/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config/5.0.0.1/custom/expected.xml"),
				emptyMap()
			},
			new Object[]{
				template,
				clean,
				clean,
				emptyMap()
			}
		};
	}

	private static final String SITE_CONFIG_PIPELINE = "configurations.studio-site-config.pipeline.versions";

	private static final String SITE_CONFIG_V10_FIXTURE =
		"crafter/studio/upgrade/xslt/site-config/5.0.0.1/external-v10/input.xml";

	private static final String[] SITE_CONFIG_FROM_V10_TEMPLATES = {
		"crafter/studio/upgrade/4.0.x/config/site-config/site-config-v4.0.1.1.xslt",
		"crafter/studio/upgrade/4.0.x/config/site-config/site-config-v4.0.1.2.xslt",
		"crafter/studio/upgrade/4.2.x/config/site-config/site-config-v4.2.0.0.xslt",
		"crafter/studio/upgrade/5.0.x/config/site-config/site-config-v5.0.0.0.xslt",
		"crafter/studio/upgrade/5.0.x/config/site-config/site-config-v5.0.0.1.xslt",
		"crafter/studio/upgrade/5.0.x/config/site-config/site-config-v5.0.0.2.xslt"
	};

	/**
	 * A cleaned version-10 external blueprint does not contain the blocks removed in 5.0.0.1.
	 * Running every site-config template from version 10 must end at 5.0.0.2, keep the ftlh/ftlx
	 * patterns added by 5.0.0.0, drop the legacy staging flag, and must not put the removed blocks back.
	 * The version element itself is updated by the upgrade manager, not these templates.
	 */
	public void cleanedVersion10SiteConfigUpgradeChain() throws Exception {
		HierarchicalConfiguration config = productionUpgradeConfig();
		List<String> fromV10 = Arrays.asList(SITE_CONFIG_FROM_V10_TEMPLATES);

		assertEquals(templatesFrom(config, SITE_CONFIG_PIPELINE, "10"), fromV10,
			"version 10 must run each later site-config template, including 5.0.0.1 and 5.0.0.2");
		assertEquals(finalVersion(config, SITE_CONFIG_PIPELINE, "10"), "5.0.0.2");
		assertEquals(templatesFrom(config, SITE_CONFIG_PIPELINE, "5.0.0.0"),
			fromV10.subList(fromV10.size() - 2, fromV10.size()),
			"5.0.0.0 must run the 5.0.0.1 cleanup, then the 5.0.0.2 staging-flag removal");
		assertEquals(finalVersion(config, SITE_CONFIG_PIPELINE, "5.0.0.0"), "5.0.0.2");
		assertEquals(templatesFrom(config, SITE_CONFIG_PIPELINE, "5.0.0.1"),
			List.of(SITE_CONFIG_FROM_V10_TEMPLATES[SITE_CONFIG_FROM_V10_TEMPLATES.length - 1]),
			"5.0.0.1 must run only the staging-flag removal");
		assertEquals(finalVersion(config, SITE_CONFIG_PIPELINE, "5.0.0.1"), "5.0.0.2");
		assertTrue(templatesFrom(config, SITE_CONFIG_PIPELINE, "5.0.0.2").isEmpty(),
			"sites already at 5.0.0.2 must not run another site-config step");

		String upgraded = applyTemplates(readResource(SITE_CONFIG_V10_FIXTURE), SITE_CONFIG_FROM_V10_TEMPLATES);
		Document document = parseXmlString(upgraded);
		Element siteConfig = document.getDocumentElement();
		Element repository = childElement(siteConfig, "repository");

		assertEquals(text(siteConfig, "version").trim(), "10");
		assertEquals(document.getElementsByTagName("wem-project").getLength(), 0);
		assertEquals(document.getElementsByTagName("staging-url").getLength(), 0);
		assertEquals(document.getElementsByTagName("folders").getLength(), 0);
		assertEquals(document.getElementsByTagName("display-in-widget-patterns").getLength(), 0);
		assertFalse(repository.hasAttribute("rootPrefix"));
		assertTrue(patternGroupsNamed(document, "previewable-mimetypes").isEmpty());
		assertEquals(document.getElementsByTagName("enable-staging-environment").getLength(), 0);
		assertEquals(document.getElementsByTagName("published-repository").getLength(), 0);

		assertEquals(patternTexts(document, "rendering-template"), List.of(
			"/templates/([^<\"]+)\\.ftl",
			"/templates/([^<\"]+)\\.ftlh",
			"/templates/([^<\"]+)\\.ftlx"
		));
		assertEquals(patternTexts(document, "asset"), List.of("/static-assets/([^<\"']+)"));
		assertEquals(patternTexts(document, "config"),
			List.of("/config/(?!studio/content-types/)([^<\"']+)\\.xml"));
		assertEquals(text(siteConfig, "remoteGitBranch").trim(), "production");
		assertEquals(text(siteConfig, "authoring-url").trim(), "");
		assertEquals(text(siteConfig, "live-url").trim(), "");
		Element monitor = childElement(childElement(siteConfig, "contentMonitoring"), "monitor");
		assertEquals(childElement(monitor, "name").getTextContent().trim(), "Content Expiring Tomorrow");
	}

	private static final String CONFIG_LIST_PIPELINE = "configurations.config-list.pipeline.versions";

	private static final String CONFIG_LIST_V5001_TEMPLATE =
		"crafter/studio/upgrade/5.0.x/config/config-list/config-list-v5.0.0.1.xslt";

	private static final String LEGACY_SITE_CONFIG_TOOLS_PATH = "administration/site-config-tools.xml";

	/**
	 * The 5.0.0.1 step removes only the legacy site config tools entry. The fixtures cover a stock
	 * list with the entry, a customized list (custom entries, a comment, a padded path and a similarly
	 * named file that must stay), and a list that no longer has the entry. The version element is
	 * updated by the upgrade manager, not the template.
	 */
	public static Object[][] configList5001TestData() {
		ClassPathResource template = new ClassPathResource(CONFIG_LIST_V5001_TEMPLATE);
		String base = "crafter/studio/upgrade/xslt/config-list/5.0.0.1/";
		return new Object[][]{
			new Object[]{
				template,
				new ClassPathResource(base + "removed/input.xml"),
				new ClassPathResource(base + "removed/expected.xml"),
				emptyMap()
			},
			new Object[]{
				template,
				new ClassPathResource(base + "custom/input.xml"),
				new ClassPathResource(base + "custom/expected.xml"),
				emptyMap()
			},
			new Object[]{
				template,
				new ClassPathResource(base + "absent/input.xml"),
				new ClassPathResource(base + "absent/expected.xml"),
				emptyMap()
			}
		};
	}

	public void configListUpgradeRemovesLegacySiteConfigToolsEntry() throws Exception {
		HierarchicalConfiguration config = productionUpgradeConfig();
		assertEquals(templatesFrom(config, CONFIG_LIST_PIPELINE, "5.0.0.0"), List.of(CONFIG_LIST_V5001_TEMPLATE));
		assertEquals(finalVersion(config, CONFIG_LIST_PIPELINE, "5.0.0.0"), "5.0.0.1");
		assertEquals(templatesFrom(config, CONFIG_LIST_PIPELINE, "5.0-t"),
			List.of("crafter/studio/upgrade/5.0.x/config/config-list/config-list-v5.0.0.0.xslt",
				CONFIG_LIST_V5001_TEMPLATE));
		assertTrue(templatesFrom(config, CONFIG_LIST_PIPELINE, "5.0.0.1").isEmpty(),
			"lists already at 5.0.0.1 must not run another config-list step");
	}

	public void configListUpgradeKeepsComments() throws Exception {
		String upgraded = applyTemplates(
			readResource("crafter/studio/upgrade/xslt/config-list/5.0.0.1/custom/input.xml"),
			CONFIG_LIST_V5001_TEMPLATE);
		assertTrue(upgraded.contains("Added by the project"), "the project comment must be kept");
		assertFalse(upgraded.contains(LEGACY_SITE_CONFIG_TOOLS_PATH + "</path>"));
		assertTrue(upgraded.contains("administration/site-config-tools-extra.xml"));
	}

	/**
	 * The four blueprints and the global sample ship at 5.0.0.1 without the entry, so new sites and
	 * fresh installs do not depend on the 5.0.0.0 to 5.0.0.1 step.
	 */
	public void shippedConfigListsOmitLegacySiteConfigToolsEntry() throws Exception {
		String[] paths = {
			"repo-bootstrap/global/blueprints/1000_website_editorial/config/studio/administration/config-list.xml",
			"repo-bootstrap/global/blueprints/2000_headless_store/config/studio/administration/config-list.xml",
			"repo-bootstrap/global/blueprints/4000_empty/config/studio/administration/config-list.xml",
			"repo-bootstrap/global/blueprints/5000_headless_blog/config/studio/administration/config-list.xml",
			"repo-bootstrap/global/configuration/samples/sample-config-list.xml"
		};
		for (String path : paths) {
			assertEquals(version(path), "5.0.0.1", path);
			NodeList listed = parseXml(path).getElementsByTagName("path");
			for (int i = 0; i < listed.getLength(); i++) {
				assertFalse(LEGACY_SITE_CONFIG_TOOLS_PATH.equals(listed.item(i).getTextContent().trim()),
					path + " still lists " + LEGACY_SITE_CONFIG_TOOLS_PATH);
			}
		}
	}

	public static Object[][] globalPermissions50010TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-permission-mappings-config-v5.0.0.10.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.10/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.10/expected.xml"),
						emptyMap()
				}
		};
	}

	public void globalPermissions50010Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] ui5000TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.0.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.0/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.0/expected.xml"),
						emptyMap()
				}
		};
	}

	public void ui5000Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] ui5001TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.1.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.1/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.1/expected.xml"),
						emptyMap()
				}
		};
	}

	public void ui5001Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public void ui5002Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] ui5002TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_false_middle-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_false_middle-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_last_key-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_last_key-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/multiline_last_key-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/multiline_last_key-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/custom_setup-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/custom_setup-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_true_middle-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_true_middle-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.2.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_only_key-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.2/singleline_only_key-expected.xml"),
						emptyMap()
				}
		};
	}

	public static Object[][] ui5004TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.4.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.4/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.4/expected.xml"),
						emptyMap()
				}
		};
	}

	public void ui5004Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public void ui5003Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] ui5003TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/config/ui/ui-v5.0.0.3.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.3/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/ui/v5.0/5.0.0.3/expected.xml"),
						emptyMap()
				}
		};
	}

	public static Object[][] globalPermissions50023TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-permission-mappings-config-v5.0.0.23.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.23/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.23/expected.xml"),
						emptyMap()
				}
		};
	}

	public void globalPermissions50023Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	public static Object[][] globalPermissions50025TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/system/global-permission-mappings-config-v5.0.0.25.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.25/input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.25/expected.xml"),
						emptyMap()
				}
		};
	}

	public void globalPermissions50025Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	/**
	 * content_move is added beside content_write, including on a custom role. A rule that already has
	 * content_move, and a rule with no content_write, are left alone. The harness runs the template twice.
	 */
	public static Object[][] contentMovePermissionTestData() {
		return new Object[][]{
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0.2/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0.2/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.2.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.28/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.28/expected.xml"),
				emptyMap()
			}
		};
	}

	/**
	 * content_create is removed with no replacement, whether or not the rule grants content_write. A rule that
	 * only had content_create ends up with no permissions. Rules without content_create are left alone.
	 * The stock author regex is widened so the home folder matches. Any other regex is left alone, including
	 * the same pattern on another role and an author regex that is not an exact match.
	 * The harness runs the template twice.
	 */
	public static Object[][] contentCreatePermissionTestData() {
		return new Object[][]{
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.3.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0.3/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0.3/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/5.0.x/permission-mappings/permission-mappings-config-v5.0.0.3.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.29/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/global-permission-mappings/5.0/5.0.0.29/expected.xml"),
				emptyMap()
			}
		};
	}

	/**
	 * Removes the legacy content-types tool (and the controls/datasources it contains) from existing
	 * site-config-tools.xml files. The four blueprints were byte-identical before that tool was removed,
	 * so the editorial fixture covers all of them. The sample fixture keeps the other sample tools.
	 * Custom tool entries outside content-types are preserved, including when that tool is already absent.
	 */
	public static Object[][] siteConfigTools407TestData() {
		return new Object[][]{
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.7.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/blueprint/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/blueprint/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.7.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/sample/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/sample/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.7.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/custom-tools/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/custom-tools/expected.xml"),
				emptyMap()
			},
			new Object[]{
				new ClassPathResource("crafter/studio/upgrade/4.0.x/config/site-config-tools/site-config-tools-v4.0.7.xslt"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/custom-only/input.xml"),
				new ClassPathResource("crafter/studio/upgrade/xslt/site-config-tools/v4.0.7/custom-only/expected.xml"),
				emptyMap()
			}
		};
	}

	public void siteConfigTools407Test(Resource template, Resource content, Resource expected, Map<String, Object> params) throws IOException, TransformerException {
		testXsltTemplate(template, content, expected, params);
	}

	/**
	 * New sites ship without the unused site-config blocks and without the legacy staging flag, so
	 * creation does not need the 5.0.0.0 to 5.0.0.2 steps to remove them. The four blueprints are
	 * already at 5.0.0.2. The sample is not a versioned site file.
	 */
	public void shippedSiteConfigOmitsUnusedElements() throws Exception {
		String[] blueprints = {
			"repo-bootstrap/global/blueprints/1000_website_editorial/config/studio/site-config.xml",
			"repo-bootstrap/global/blueprints/2000_headless_store/config/studio/site-config.xml",
			"repo-bootstrap/global/blueprints/4000_empty/config/studio/site-config.xml",
			"repo-bootstrap/global/blueprints/5000_headless_blog/config/studio/site-config.xml"
		};
		for (String path : blueprints) {
			assertEquals(version(path), "5.0.0.2", path);
			assertUnusedSiteConfigElementsAbsent(path);
		}
		assertUnusedSiteConfigElementsAbsent(
			"repo-bootstrap/global/configuration/samples/sample-site-config.xml");
	}

	private void assertUnusedSiteConfigElementsAbsent(String path) throws Exception {
		Document document = parseXml(path);
		assertEquals(document.getElementsByTagName("wem-project").getLength(), 0, path);
		assertEquals(document.getElementsByTagName("staging-url").getLength(), 0, path);
		assertEquals(document.getElementsByTagName("folders").getLength(), 0, path);
		assertEquals(document.getElementsByTagName("display-in-widget-patterns").getLength(), 0, path);
		assertTrue(patternGroupsNamed(document, "previewable-mimetypes").isEmpty(), path);
		NodeList repositories = document.getElementsByTagName("repository");
		for (int i = 0; i < repositories.getLength(); i++) {
			assertFalse(((Element) repositories.item(i)).hasAttribute("rootPrefix"), path);
		}
		assertEquals(document.getElementsByTagName("enable-staging-environment").getLength(), 0, path);
		assertEquals(document.getElementsByTagName("published-repository").getLength(), 0, path);
	}

	/**
	 * Supported 4.x ui.xml versions join at 5.0-t with no operations. The i18n transform runs once
	 * on the way to 5.0.0.0, then the ContentTypeManagement, TinyMCE, and pages-datasource steps.
	 * A site already at 5.0.0.0 does not run the i18n transform again.
	 */
	public void uiPipelineContinuesFrom4500ThroughContentTypeManagement() throws Exception {
		HierarchicalConfiguration config = productionUpgradeConfig();
		List<String> from4x = Arrays.asList(templatesFrom4500());

		assertEquals(templatesFrom(config, "4.5.0.0"), from4x,
			"4.5.0.0 must reach i18n once, then ContentTypeManagement, TinyMCE, and pages datasource");
		assertEquals(templatesFrom(config, "4.2.0.3"), from4x,
			"4.2.0.3 must use the same 5.0-t entry as 4.5.0.0");
		assertEquals(templatesFrom(config, "4.2.0.2"), from4x,
			"earlier 4.x ui.xml versions must reach the single 5.0-t i18n step");
		assertEquals(finalVersion(config, "4.5.0.0"), "5.0.0.4");
		assertEquals(finalVersion(config, "4.2.0.3"), "5.0.0.4");
		assertEquals(finalVersion(config, "4.2.0.2"), "5.0.0.4");
		assertEquals(templatesFrom(config, "5.0.0.0"), Arrays.asList(CONTENT_TYPE_MANAGEMENT_TEMPLATES),
			"5.0.0.0 must not run the i18n transform again");
		assertEquals(finalVersion(config, "5.0.0.0"), "5.0.0.4");

		assertTrue(templatesFrom(config, "5.0.0.4").isEmpty(),
			"sites already at 5.0.0.4 must not run another ui.xml step");
	}

	/**
	 * Representative 4.5 ui.xml: top-level widgets, a nested content-types tool reference, and custom
	 * configuration. The catalog is inserted once. A leftover stock label is translated. An existing
	 * translation descriptor and a custom label stay. Custom widgets, tools and the version element stay.
	 */
	public void contentTypeManagementUpgradeFrom4500PreservesCustomConfiguration() throws Exception {
		String[] templates = templatesFrom4500();
		String upgraded = applyTemplates(readResource(UI_4500_FIXTURE), templates);
		Document document = parseXmlString(upgraded);
		Element siteUi = document.getDocumentElement();

		assertEquals(text(siteUi, "version"), "4.5.0.0");
		assertEquals(labelById(siteUi, "pathNavigatorTree.pages").getAttribute("defaultMessage"), "Pages");
		assertEquals(labelById(siteUi, "pathNavigatorTree.pages").getTextContent().trim(), "");
		assertEquals(labelById(siteUi, "pathNavigatorTree.components").getAttribute("defaultMessage"), "Components");
		assertEquals(labelText(siteUi, "Site Pages"), "Site Pages");
		assertFalse(labelTexts(siteUi).contains("Pages"));
		assertEquals(catalogIds(topLevelContentTypeManagement(document), "control"),
			shippedContentTypeCatalog("control"));
		assertEquals(catalogIds(topLevelContentTypeManagement(document), "dataSource"),
			shippedContentTypeCatalog("dataSource"));
		assertEquals(childElements(toolWidget(document, "craftercms.components.ContentTypeManagement")).size(), 0);
		assertEquals(text(widget(siteUi, "craftercms.components.CustomSiteWidget"), "keep"), "custom-value");
		assertEquals(text(descendantWidget(siteUi, "acme.components.CustomTool"), "option"), "keep-me");

		List<Element> children = childElements(siteUi);
		assertTrue(indexOf(children, "widget", "craftercms.components.CustomSiteWidget")
			< indexOf(children, "widget", "craftercms.components.ContentTypeManagement"));
		assertTrue(indexOf(children, "widget", "craftercms.components.ContentTypeManagement")
			< indexOf(children, "references", null));

		String tinymce = text(widget(siteUi, "craftercms.components.TinyMCE"), "tinymceOptions");
		assertFalse(tinymce.contains("autoresize_on_init"));
		assertTrue(tinymce.contains("autoresize_bottom_margin"));
		assertTrue(tinymce.contains("blocks | bold"));

		assertIdempotent(upgraded, templates);
	}

	/**
	 * Plain stock text is localized. An element that already has an id keeps that id, its defaultMessage,
	 * and its text. The same rule applies to Preview Audiences name, label, and helpText.
	 */
	public void stockTextLocalizationPreservesIdentifiedTranslations() throws Exception {
		String upgraded = applyTemplates(readResource(UI_I18N_PRESERVE_FIXTURE), UI_I18N_TEMPLATE);
		Document document = parseXmlString(upgraded);
		Element siteUi = document.getDocumentElement();

		assertTranslation(siteUi, "label", "pathNavigatorTree.pages", "Pages", "");
		assertTranslation(siteUi, "label", "acme.pages", "Project pages", "Pages");
		assertTranslation(siteUi, "label", "pathNavigatorTree.components", "Custom components", "Components");
		assertTranslation(siteUi, "label", "pathNavigatorTree.items", "Items", "");
		Element sitePages = unlabeled(siteUi, "label", "Site Pages");
		assertEquals(sitePages.getAttribute("id"), "");
		assertEquals(sitePages.getAttribute("defaultMessage"), "");

		assertTranslation(siteUi, "name", "previewAudiencesPanel.segmentLabel", "Segment", "");
		assertTranslation(siteUi, "name", "acme.segment", "Audience", "Segment");
		assertTranslation(siteUi, "name", "previewAudiencesPanel.nameLabel", "Display name", "Name");
		assertTranslation(siteUi, "label", "previewAudiencesPanel.guyValueLabel", "Guy", "");
		assertTranslation(siteUi, "label", "acme.guy", "Person", "Guy");
		assertTranslation(siteUi, "helpText", "previewAudiencesPanel.segmentHelpText",
			"Setting the segment will change content targeting to the audience selected", "");
		assertTranslation(siteUi, "helpText", "acme.help", "Custom targeting note",
			"Setting the segment will change content targeting to the audience selected.");
		Element nickname = unlabeled(siteUi, "name", "Nickname");
		assertEquals(nickname.getAttribute("id"), "");

		assertIdempotent(upgraded, UI_I18N_TEMPLATE);
	}

	/**
	 * A site that already has its own top-level ContentTypeManagement widget keeps that catalog.
	 * The standard controls are not merged in, and the pages datasource is added beside the custom ones.
	 */
	public void existingContentTypeManagementCatalogIsNotReplaced() throws Exception {
		String upgraded = applyTemplates(readResource(UI_CUSTOM_CATALOG_FIXTURE), CONTENT_TYPE_MANAGEMENT_TEMPLATES);
		Document document = parseXmlString(upgraded);
		Element catalog = topLevelContentTypeManagement(document);

		assertEquals(catalogIds(catalog, "control"), List.of("input", "acme-custom"));
		assertEquals(iconId(catalog, "control", "input"), "acme.icons.CustomInput");
		assertEquals(iconId(catalog, "control", "acme-custom"), "acme.icons.Custom");
		assertEquals(catalogIds(catalog, "dataSource"), List.of("pages", "components"));
		assertEquals(iconId(catalog, "dataSource", "components"), "acme.icons.Components");
		assertEquals(text(widget(document.getDocumentElement(), "craftercms.components.CustomSiteWidget"), "keep"),
			"still-here");
		assertFalse(text(widget(document.getDocumentElement(), "craftercms.components.TinyMCE"), "tinymceOptions")
			.contains("autoresize_on_init"));

		assertIdempotent(upgraded, CONTENT_TYPE_MANAGEMENT_TEMPLATES);
	}

	/**
	 * siteUi with no top-level widget still receives the catalog. Existing elements stay in order,
	 * and a nested tool reference is left as a reference.
	 */
	public void contentTypeManagementAddedWhenSiteUiHasNoTopLevelWidget() throws Exception {
		String upgraded = applyTemplates(readResource(UI_NO_WIDGET_FIXTURE), CONTENT_TYPE_MANAGEMENT_TEMPLATES);
		Document document = parseXmlString(upgraded);
		Element siteUi = document.getDocumentElement();

		assertEquals(text(siteUi, "studioCustom"), "keep-custom");
		assertEquals(text(siteUi, "version"), "4.5.0.0");
		assertEquals(catalogIds(topLevelContentTypeManagement(document), "control"),
			shippedContentTypeCatalog("control"));
		assertEquals(catalogIds(topLevelContentTypeManagement(document), "dataSource"),
			shippedContentTypeCatalog("dataSource"));
		assertEquals(childElements(toolWidget(document, "craftercms.components.ContentTypeManagement")).size(), 0);

		List<Element> children = childElements(siteUi);
		assertTrue(indexOf(children, "studioCustom", null) < indexOf(children, "references", null));
		assertTrue(indexOf(children, "references", null)
			< indexOf(children, "widget", "craftercms.components.ContentTypeManagement"));

		assertIdempotent(upgraded, CONTENT_TYPE_MANAGEMENT_TEMPLATES);
	}

	/**
	 * New sites already ship the catalog at ui.xml 5.0.0.4. The sample has the same catalog and is not
	 * a versioned site file.
	 */
	public void shippedUiContainsContentTypeManagementCatalog() throws Exception {
		List<String> controls = shippedContentTypeCatalog("control");
		List<String> dataSources = shippedContentTypeCatalog("dataSource");
		assertEquals(new HashSet<>(controls).size(), controls.size(), "duplicate shipped controls");
		assertEquals(new HashSet<>(dataSources).size(), dataSources.size(), "duplicate shipped data sources");
		assertTrue(controls.contains("input"));
		assertTrue(controls.contains("rte"));
		assertTrue(dataSources.contains("pages"));
		assertTrue(dataSources.contains("components"));

		String[] blueprints = {
			"repo-bootstrap/global/blueprints/1000_website_editorial/config/studio/ui.xml",
			"repo-bootstrap/global/blueprints/2000_headless_store/config/studio/ui.xml",
			"repo-bootstrap/global/blueprints/4000_empty/config/studio/ui.xml",
			"repo-bootstrap/global/blueprints/5000_headless_blog/config/studio/ui.xml"
		};
		for (String path : blueprints) {
			Document document = parseXml(path);
			assertEquals(version(path), "5.0.0.4", path);
			assertEquals(catalogIds(topLevelContentTypeManagement(document), "control"), controls, path);
			assertEquals(catalogIds(topLevelContentTypeManagement(document), "dataSource"), dataSources, path);
			assertEquals(childElements(toolWidget(document, "craftercms.components.ContentTypeManagement")).size(), 0,
				path);
		}

		Document sample = parseXml("repo-bootstrap/global/configuration/samples/sample-ui.xml");
		assertEquals(catalogIds(topLevelContentTypeManagement(sample), "control"), controls);
		assertEquals(catalogIds(topLevelContentTypeManagement(sample), "dataSource"), dataSources);
		assertEquals(childElements(toolWidget(sample, "craftercms.components.ContentTypeManagement")).size(), 0);
	}

	/**
	 * Studio does not trim permission names, and the fixture comparison ignores whitespace, so this checks that
	 * every permission written by the 5.0.0.0 upgrade has no surrounding spaces.
	 */
	public void upgradedPermissionNamesAreTrimmed() throws Exception {
		Document document = parseXmlString(applyTemplates(readResource(PADDED_PERMISSIONS_FIXTURE),
			PERMISSIONS_5000_TEMPLATE));
		NodeList permissions = document.getElementsByTagName("permission");
		assertTrue(permissions.getLength() > 0);
		for (int i = 0; i < permissions.getLength(); i++) {
			String name = permissions.item(i).getTextContent();
			assertEquals(name, name.trim(), "permission names must be trimmed");
		}
	}

	/**
	 * legacy: baseRepositoryPath in the components datasource is renamed; pages and custom datasources keep it.
	 * migrated: a components datasource that already has baseRepoPath is unchanged.
	 * absent: a components datasource without either property is unchanged.
	 * both: a components datasource with both properties drops the legacy one and keeps baseRepoPath.
	 */
	public static Object[][] formDefinition5003TestData() {
		return new Object[][]{
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/content-type/form-definition-v5.0.0.3.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/legacy-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/legacy-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/content-type/form-definition-v5.0.0.3.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/migrated-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/migrated-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/content-type/form-definition-v5.0.0.3.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/absent-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/absent-expected.xml"),
						emptyMap()
				},
				new Object[] {
						new ClassPathResource("crafter/studio/upgrade/5.0.x/content-type/form-definition-v5.0.0.3.xslt"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/both-input.xml"),
						new ClassPathResource("crafter/studio/upgrade/xslt/form-definition/5.0/5.0.0.3/both-expected.xml"),
						emptyMap()
				},
		};
	}

	/**
	 * The fixture comparison ignores comments, so this checks that a role that had publish only on rules that are not
	 * site-wide, and does not get publish_review, is the only one marked with a comment, that the comment names only
	 * the permissions that were not granted, and that running the upgrade again does not add another one.
	 */
	public void pathLimitedPublishIsMarkedWithAComment() throws Exception {
		String base = "crafter/studio/upgrade/xslt/permission-mappings-config/5.0/5.0.0-customized/";
		String neither = "5.0 upgrade: publish_request and publish_review were not granted because publish was only "
			+ "on path-limited rules. In 5.0 they are site-wide; grant them on the .* rule to allow this role to "
			+ "publish.";
		String reviewOnly = "5.0 upgrade: publish_review was not granted because publish was only on path-limited "
			+ "rules. In 5.0 it is site-wide; grant it on the .* rule to allow this role to approve and publish "
			+ "directly.";
		Map<String, Map<String, String>> expected = Map.of(
			"stock-publisher-clone", Map.of("site-publisher", neither, "site-only-publisher", neither),
			// developer and author still get publish_request by name, but not publish_review
			"restricted-publish", Map.of("restricted-only", neither, "developer", reviewOnly, "author", reviewOnly),
			"roles", Map.of("custom-publisher", neither),
			"no-wildcard-role", Map.of("custom-publisher", neither),
			"known-roles-publish", Map.of());
		for (Map.Entry<String, Map<String, String>> entry : expected.entrySet()) {
			String upgraded = applyTemplates(readResource(base + entry.getKey() + "/input.xml"),
				PERMISSIONS_5000_TEMPLATE);
			assertEquals(commentedRoles(upgraded), entry.getValue(), entry.getKey());
			assertEquals(applyTemplates(upgraded, PERMISSIONS_5000_TEMPLATE).split("<!--", -1).length,
				upgraded.split("<!--", -1).length, entry.getKey() + " must not add the comment twice");
		}
	}

	/** Role name to the text of the comment that opens the role (trimmed), for the roles that have one */
	private Map<String, String> commentedRoles(String xml) throws Exception {
		Map<String, String> roles = new HashMap<>();
		NodeList nodes = parseXmlString(xml).getElementsByTagName("role");
		for (int i = 0; i < nodes.getLength(); i++) {
			Node first = nodes.item(i).getFirstChild();
			if (first != null && first.getNodeType() == Node.COMMENT_NODE) {
				roles.put(((Element) nodes.item(i)).getAttribute("name"), first.getNodeValue().trim());
			}
		}
		return roles;
	}

	private HierarchicalConfiguration productionUpgradeConfig() throws Exception {
		File xslt = new ClassPathResource(CONTENT_TYPE_MANAGEMENT_TEMPLATES[0]).getFile();
		File pipelines = xslt.toPath().getParent().getParent().getParent().getParent()
			.resolve("pipelines.yaml").toFile();
		assertTrue(pipelines.isFile(), pipelines.getAbsolutePath());
		return new YamlConfigurationProvider(new FileSystemResource(pipelines)).getConfiguration();
	}

	private List<String> templatesFrom(HierarchicalConfiguration config, String startVersion) {
		return templatesFrom(config, "configurations.ui.pipeline", startVersion);
	}

	@SuppressWarnings("rawtypes")
	private List<String> templatesFrom(HierarchicalConfiguration config, String pipeline, String startVersion) {
		List<String> templates = new ArrayList<>();
		String next = startVersion;
		for (Object item : config.configurationsAt(pipeline)) {
			HierarchicalConfiguration step = (HierarchicalConfiguration) item;
			if (!next.equals(step.getString("currentVersion"))) {
				continue;
			}
			for (Object operationItem : step.configurationsAt("operations")) {
				HierarchicalConfiguration operation = (HierarchicalConfiguration) operationItem;
				String template = operation.getString("template");
				if (template != null) {
					templates.add(template);
				}
			}
			next = step.getString("nextVersion");
		}
		return templates;
	}

	private String finalVersion(HierarchicalConfiguration config, String startVersion) {
		return finalVersion(config, "configurations.ui.pipeline", startVersion);
	}

	@SuppressWarnings("rawtypes")
	private String finalVersion(HierarchicalConfiguration config, String pipeline, String startVersion) {
		String next = startVersion;
		for (Object item : config.configurationsAt(pipeline)) {
			HierarchicalConfiguration step = (HierarchicalConfiguration) item;
			if (next.equals(step.getString("currentVersion"))) {
				next = step.getString("nextVersion");
			}
		}
		return next;
	}

	private List<Element> patternGroupsNamed(Document document, String name) {
		List<Element> matches = new ArrayList<>();
		NodeList groups = document.getElementsByTagName("pattern-group");
		for (int i = 0; i < groups.getLength(); i++) {
			Element group = (Element) groups.item(i);
			if (name.equals(group.getAttribute("name"))) {
				matches.add(group);
			}
		}
		return matches;
	}

	private List<String> patternTexts(Document document, String groupName) {
		List<Element> groups = patternGroupsNamed(document, groupName);
		assertEquals(groups.size(), 1, groupName);
		List<String> texts = new ArrayList<>();
		for (Element pattern : childElements(groups.get(0), "pattern")) {
			texts.add(pattern.getTextContent().trim());
		}
		return texts;
	}

	private String applyTemplates(String xml, String... templates) throws IOException, TransformerException {
		String current = xml;
		for (String template : templates) {
			try (InputStream templateIs = new ClassPathResource(template).getInputStream();
			     InputStream contentIs = toInputStream(current, UTF_8)) {
				ByteArrayOutputStream output = new ByteArrayOutputStream();
				XsltUtils.executeTemplate(templateIs, emptyMap(), null, contentIs, output);
				current = new String(output.toByteArray(), UTF_8);
			}
		}
		return current;
	}

	private String[] templatesFrom4500() {
		String[] templates = new String[1 + CONTENT_TYPE_MANAGEMENT_TEMPLATES.length];
		templates[0] = UI_I18N_TEMPLATE;
		System.arraycopy(CONTENT_TYPE_MANAGEMENT_TEMPLATES, 0, templates, 1, CONTENT_TYPE_MANAGEMENT_TEMPLATES.length);
		return templates;
	}

	private void assertIdempotent(String xml, String... templates) throws IOException, TransformerException {
		String second = applyTemplates(xml, templates);
		Diff diff = DiffBuilder.compare(xml).withTest(second)
			.ignoreWhitespace()
			.ignoreComments()
			.checkForSimilar()
			.build();
		assertEquals(IterableUtils.size(diff.getDifferences()), 0,
			"running the ui.xml 5.0.0.1 through 5.0.0.4 templates again should not change the document");
	}

	private String readResource(String path) throws IOException {
		try (InputStream input = new ClassPathResource(path).getInputStream()) {
			return new String(input.readAllBytes(), StandardCharsets.UTF_8);
		}
	}

	private Document parseXmlString(String xml) throws Exception {
		DocumentBuilderFactory factory = xmlFactory();
		return factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
	}

	private List<String> shippedContentTypeCatalog(String elementName) throws Exception {
		Document editorial = parseXml(
			"repo-bootstrap/global/blueprints/1000_website_editorial/config/studio/ui.xml");
		return catalogIds(topLevelContentTypeManagement(editorial), elementName);
	}

	private List<String> catalogIds(Element catalog, String elementName) {
		Element container = childElement(childElement(catalog, "configuration"),
			"control".equals(elementName) ? "controls" : "dataSources");
		List<String> ids = new ArrayList<>();
		for (Element element : childElements(container, elementName)) {
			ids.add(element.getAttribute("id"));
		}
		return ids;
	}

	private String iconId(Element catalog, String elementName, String id) {
		Element container = childElement(childElement(catalog, "configuration"),
			"control".equals(elementName) ? "controls" : "dataSources");
		for (Element element : childElements(container, elementName)) {
			if (id.equals(element.getAttribute("id"))) {
				return childElement(element, "icon").getAttribute("id");
			}
		}
		throw new AssertionError("Missing " + elementName + " " + id);
	}

	private Element topLevelContentTypeManagement(Document document) {
		List<Element> matches = new ArrayList<>();
		for (Element widget : childElements(document.getDocumentElement(), "widget")) {
			if ("craftercms.components.ContentTypeManagement".equals(widget.getAttribute("id"))) {
				matches.add(widget);
			}
		}
		assertEquals(matches.size(), 1, "top-level ContentTypeManagement widgets");
		return matches.get(0);
	}

	private Element toolWidget(Document document, String id) {
		Element references = childElement(document.getDocumentElement(), "references");
		for (Element reference : childElements(references, "reference")) {
			if (!"craftercms.siteTools".equals(reference.getAttribute("id"))) {
				continue;
			}
			for (Element tool : childElements(childElement(reference, "tools"), "tool")) {
				for (Element widget : childElements(tool, "widget")) {
					if (id.equals(widget.getAttribute("id"))) {
						return widget;
					}
				}
			}
		}
		throw new AssertionError("Missing tool widget " + id);
	}

	private Element descendantWidget(Element parent, String id) {
		NodeList widgets = parent.getElementsByTagName("widget");
		Element found = null;
		for (int i = 0; i < widgets.getLength(); i++) {
			Element widget = (Element) widgets.item(i);
			if (!id.equals(widget.getAttribute("id"))) {
				continue;
			}
			if (found != null) {
				throw new AssertionError("Multiple widgets " + id);
			}
			found = widget;
		}
		if (found == null) {
			throw new AssertionError("Missing widget " + id);
		}
		return found;
	}

	private void assertTranslation(Element parent, String tag, String id, String defaultMessage, String text) {
		List<Element> matches = elementsById(parent, tag, id);
		assertEquals(matches.size(), 1, tag + " " + id);
		assertEquals(matches.get(0).getAttribute("defaultMessage"), defaultMessage, id);
		assertEquals(matches.get(0).getTextContent().trim(), text, id);
	}

	private Element unlabeled(Element parent, String tag, String text) {
		NodeList nodes = parent.getElementsByTagName(tag);
		Element found = null;
		for (int i = 0; i < nodes.getLength(); i++) {
			Element element = (Element) nodes.item(i);
			if (!text.equals(element.getTextContent().trim()) || element.hasAttribute("id")) {
				continue;
			}
			if (found != null) {
				throw new AssertionError("Multiple unlabeled " + tag + " elements with text " + text);
			}
			found = element;
		}
		if (found == null) {
			throw new AssertionError("Missing unlabeled " + tag + " " + text);
		}
		return found;
	}

	private List<Element> elementsById(Element parent, String tag, String id) {
		List<Element> matches = new ArrayList<>();
		NodeList nodes = parent.getElementsByTagName(tag);
		for (int i = 0; i < nodes.getLength(); i++) {
			Element element = (Element) nodes.item(i);
			if (id.equals(element.getAttribute("id"))) {
				matches.add(element);
			}
		}
		return matches;
	}

	private Element labelById(Element parent, String id) {
		NodeList labels = parent.getElementsByTagName("label");
		for (int i = 0; i < labels.getLength(); i++) {
			Element label = (Element) labels.item(i);
			if (id.equals(label.getAttribute("id"))) {
				return label;
			}
		}
		throw new AssertionError("Missing label " + id);
	}

	private String labelText(Element parent, String text) {
		List<String> texts = labelTexts(parent);
		assertTrue(texts.contains(text), text);
		return text;
	}

	private List<String> labelTexts(Element parent) {
		List<String> texts = new ArrayList<>();
		NodeList labels = parent.getElementsByTagName("label");
		for (int i = 0; i < labels.getLength(); i++) {
			String text = labels.item(i).getTextContent().trim();
			if (!text.isEmpty()) {
				texts.add(text);
			}
		}
		return texts;
	}

	private Element widget(Element parent, String id) {
		for (Element widget : childElements(parent, "widget")) {
			if (id.equals(widget.getAttribute("id"))) {
				return widget;
			}
		}
		throw new AssertionError("Missing widget " + id);
	}

	private int indexOf(List<Element> elements, String name, String id) {
		for (int i = 0; i < elements.size(); i++) {
			Element element = elements.get(i);
			if (name.equals(element.getNodeName()) && (id == null || id.equals(element.getAttribute("id")))) {
				return i;
			}
		}
		throw new AssertionError("Missing " + name + " " + id);
	}

	private String text(Element parent, String childName) {
		NodeList nodes = parent.getElementsByTagName(childName);
		assertEquals(nodes.getLength(), 1, parent.getNodeName() + "/" + childName);
		return nodes.item(0).getTextContent();
	}

	private Element childElement(Element parent, String name) {
		List<Element> children = name == null ? childElements(parent) : childElements(parent, name);
		assertEquals(children.size(), 1, parent.getNodeName() + "/" + name);
		return children.get(0);
	}

	private List<Element> childElements(Element parent) {
		return childElements(parent, null);
	}

	private List<Element> childElements(Element parent, String name) {
		List<Element> result = new ArrayList<>();
		NodeList children = parent.getChildNodes();
		for (int i = 0; i < children.getLength(); i++) {
			Node child = children.item(i);
			if (child instanceof Element && (name == null || name.equals(child.getNodeName()))) {
				result.add((Element) child);
			}
		}
		return result;
	}

	private DocumentBuilderFactory xmlFactory() throws Exception {
		DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
		factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
		factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
		return factory;
	}

	private String version(String path) throws Exception {
		Document document = parseXml(path);
		return document.getElementsByTagName("version").item(0).getTextContent().trim();
	}

	private Document parseXml(String path) throws Exception {
		DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
		factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
		factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
		try (InputStream input = new ClassPathResource(path).getInputStream()) {
			return factory.newDocumentBuilder().parse(input);
		}
	}

	private void testXsltTemplate(Resource template, Resource content, Resource expected, Map<String, Object> params)
		throws IOException, TransformerException {
		try (InputStream templateIs = template.getInputStream();
		     InputStream contentIs = content.getInputStream();
		     InputStream expectedIs = expected.getInputStream()) {
			ByteArrayOutputStream output = new ByteArrayOutputStream();
			XsltUtils.executeTemplate(templateIs, params, null, contentIs, output);
			String result = new String(output.toByteArray());

			// Compare the result
			Diff diff = DiffBuilder
				.compare(expectedIs)
				.withTest(result)
				.ignoreWhitespace()
				.ignoreComments()
				.checkForSimilar()
				.build();

			if (diff.hasDifferences()) {
				logger.debug(result);
			}

			// there should not be any differences
			assertEquals(IterableUtils.size(diff.getDifferences()), 0,
				"The result XML should be equal to the expected XML");

			// test that the XSLT is idempotent
			output = new ByteArrayOutputStream();
			try (InputStream template2 = template.getInputStream()) {
				XsltUtils.executeTemplate(template2, params, null, toInputStream(result, UTF_8), output);

				// Compare the result
				diff = DiffBuilder
					.compare(result)
					.withTest(output.toByteArray())
					.ignoreWhitespace()
					.ignoreComments()
					.checkForSimilar()
					.build();

				if (diff.hasDifferences()) {
					logger.debug(new String(output.toByteArray()));
				}
				// there should not be any differences
				assertEquals(IterableUtils.size(diff.getDifferences()), 0,
					"The result XML should not change the second time");

			}
		}
	}


	private static void assertEquals(Object actual, Object expected) {
		org.junit.Assert.assertEquals(expected, actual);
	}

	private static void assertEquals(Object actual, Object expected, String message) {
		org.junit.Assert.assertEquals(message, expected, actual);
	}

	private static void assertTrue(boolean condition) {
		org.junit.Assert.assertTrue(condition);
	}

	private static void assertTrue(boolean condition, String message) {
		org.junit.Assert.assertTrue(message, condition);
	}

	private static void assertFalse(boolean condition) {
		org.junit.Assert.assertFalse(condition);
	}

	private static void assertFalse(boolean condition, String message) {
		org.junit.Assert.assertFalse(message, condition);
	}

}
