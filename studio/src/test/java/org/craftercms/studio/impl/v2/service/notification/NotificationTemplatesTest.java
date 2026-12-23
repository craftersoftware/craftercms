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

package org.craftercms.studio.impl.v2.service.notification;

import org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageType;
import org.junit.Test;
import org.springframework.core.io.ClassPathResource;

import java.io.InputStream;
import java.util.Map;
import java.util.Set;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.displayName;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.emailTemplates;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.model;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.normalize;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.render;
import static org.craftercms.studio.impl.v2.service.notification.NotificationTemplateTestUtils.withFiles;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Renders every email template of the shipped notification configs, for every package type, with a full name,
 * a missing or empty last name and a missing, empty or whitespace-only first name.
 */
public class NotificationTemplatesTest {

	private static final String[] CONFIG_FILES = {
		"repo-bootstrap/global/blueprints/1000_website_editorial/config/studio/workflow/notification-config.xml",
		"repo-bootstrap/global/blueprints/2000_headless_store/config/studio/workflow/notification-config.xml",
		"repo-bootstrap/global/blueprints/4000_empty/config/studio/workflow/notification-config.xml",
		"repo-bootstrap/global/blueprints/5000_headless_blog/config/studio/workflow/notification-config.xml",
		"repo-bootstrap/global/configuration/samples/sample-notification-config.xml"
	};

	/**
	 * Templates that show the name of the submitter or the reviewer
	 */
	private static final Set<String> WORKFLOW_TEMPLATES = Set.of("submittedForReview", "contentApproved",
		"contentRejected");

	private static final String[][] NAMES = {
		{"John", "Doe"},
		{"John", null},
		{"John", ""},
		{null, "Doe"},
		{"", "Doe"},
		{"  ", "Doe"}
	};

	@Test
	public void shippedTemplatesRenderWithFullAndMissingNames() throws Exception {
		for (String file : CONFIG_FILES) {
			Map<String, String[]> templates = emailTemplates(read(file));
			assertTrue(file + " must have the workflow templates", templates.keySet().containsAll(WORKFLOW_TEMPLATES));
			for (Map.Entry<String, String[]> template : templates.entrySet()) {
				String key = template.getKey();
				for (PackageType packageType : PackageType.values()) {
					for (String[] name : NAMES) {
						String description = file + " " + key + " " + packageType + " " + name[0] + " " + name[1];
						Map<String, Object> model = withFiles(model(packageType, name[0], name[1]), key);
						String subject;
						String body;
						try {
							subject = render(key, template.getValue()[0], model);
							body = normalize(render(key, template.getValue()[1], model));
						} catch (Exception e) {
							fail(description + ": " + e.getMessage());
							return;
						}
						assertFalse(description + " subject", subject.isBlank());
						if (WORKFLOW_TEMPLATES.contains(key)) {
							String displayName = displayName(name[0], name[1]);
							assertTrue(description + " must show '" + displayName + "': " + body,
								body.contains(" " + displayName + " has ") ||
									body.contains(" by " + displayName + " :") ||
									body.contains(" by " + displayName + ":"));
						}
					}
				}
			}
		}
	}

	private static String read(String path) throws Exception {
		try (InputStream input = new ClassPathResource(path).getInputStream()) {
			return new String(input.readAllBytes(), UTF_8);
		}
	}

}
