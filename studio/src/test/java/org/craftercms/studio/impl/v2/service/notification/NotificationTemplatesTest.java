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

import freemarker.template.Configuration;
import freemarker.template.Template;
import org.craftercms.studio.api.v1.to.ContentItemTO;
import org.craftercms.studio.api.v2.dal.PublishRequest;
import org.junit.Test;
import org.springframework.core.io.ClassPathResource;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.InputStream;
import java.io.StringReader;
import java.io.StringWriter;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.craftercms.studio.api.v1.constant.SecurityConstants.KEY_FIRSTNAME;
import static org.craftercms.studio.api.v1.constant.SecurityConstants.KEY_LASTNAME;
import static org.craftercms.studio.api.v1.constant.SecurityConstants.KEY_USERNAME;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Renders every email template of the shipped notification configs with a full name, a missing or empty last name
 * and a missing or empty first name.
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
     * Templates that show the name of the submitter or the approver
     */
    private static final Set<String> NAME_TEMPLATES = Set.of("submittedForReview", "contentApproved");

    private static final String USERNAME = "jdoe";

    private static final String[][] NAMES = {
            {"John", "Doe"},
            {"John", null},
            {"John", ""},
            {null, "Doe"},
            {"", "Doe"}
    };

    private static final Configuration CONFIGURATION = NotificationServiceImpl.createTemplateConfiguration("EST");

    @Test
    public void shippedTemplatesRenderWithFullAndMissingNames() throws Exception {
        for (String file : CONFIG_FILES) {
            NodeList templates = parse(file).getElementsByTagName("emailTemplate");
            assertTrue(file + " must have email templates", templates.getLength() > 0);
            for (int i = 0; i < templates.getLength(); i++) {
                Element template = (Element) templates.item(i);
                String key = template.getAttribute("key");
                String subjectTemplate = template.getElementsByTagName("subject").item(0).getTextContent();
                String bodyTemplate = template.getElementsByTagName("body").item(0).getTextContent();
                for (String[] name : NAMES) {
                    String description = file + " " + key + " " + name[0] + " " + name[1];
                    Map<String, Object> model = model(key, name[0], name[1]);
                    String body;
                    try {
                        render(key, subjectTemplate, model);
                        body = render(key, bodyTemplate, model).replaceAll("\\s+", " ");
                    } catch (Exception e) {
                        fail(description + ": " + e.getMessage());
                        return;
                    }
                    if (NAME_TEMPLATES.contains(key)) {
                        // A blank or missing first name shows the username, a blank or missing last name nothing
                        String displayName = ((name[0] == null || name[0].isEmpty() ? USERNAME : name[0]) + " " +
                                (name[1] != null ? name[1] : "")).trim();
                        assertTrue(description + " must show '" + displayName + "': " + body,
                                body.contains(" " + displayName + " ") || body.contains(" " + displayName + ":"));
                    }
                }
            }
        }
    }

    /**
     * Builds a model like the one the service builds, with every value the shipped templates use. The submitter,
     * the approver and the user that rejects are the same user.
     */
    private static Map<String, Object> model(String key, String firstName, String lastName) {
        Map<String, Object> user = new HashMap<>();
        user.put(KEY_USERNAME, USERNAME);
        user.put(KEY_FIRSTNAME, firstName);
        user.put(KEY_LASTNAME, lastName);

        Map<String, Object> model = new HashMap<>();
        model.put("siteName", "test");
        model.put("liveUrl", "http://localhost:9080");
        model.put("authoringUrl", "http://localhost:8080/studio");
        model.put("submitter", user);
        model.put("submitterUser", USERNAME);
        model.put("approver", user);
        model.put("userThatRejects", user);
        model.put("isDeleted", false);
        model.put("deploymentError", "error");
        model.put("monitorName", "monitor");
        model.put("items", List.of(Map.of("id", "/site/website/index.xml", "internalName", "Home",
                "url", "http://localhost:9080/")));
        switch (key) {
            case "deploymentError" -> {
                PublishRequest publishRequest = new PublishRequest();
                publishRequest.setPath("/site/website/index.xml");
                publishRequest.setAction(PublishRequest.Action.UPDATE);
                publishRequest.setPackageId("1");
                model.put("files", List.of(publishRequest));
            }
            case "repositoryMergeConflict" -> model.put("files", List.of("/site/website/index.xml"));
            default -> {
                Set<ContentItemTO> files = new LinkedHashSet<>();
                files.add(contentItem(true, "Home", "/"));
                files.add(contentItem(false, "Header", null));
                model.put("files", files);
            }
        }
        return model;
    }

    private static ContentItemTO contentItem(boolean page, String name, String browserUri) {
        ContentItemTO item = new ContentItemTO();
        item.setPage(page);
        item.setName(name);
        item.setInternalName(name);
        item.setBrowserUri(browserUri);
        return item;
    }

    private static String render(String name, String template, Map<String, Object> model) throws Exception {
        StringWriter out = new StringWriter();
        new Template(name, new StringReader(template), CONFIGURATION).process(model, out);
        return out.toString();
    }

    private static Document parse(String path) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        try (InputStream input = new ClassPathResource(path).getInputStream()) {
            return factory.newDocumentBuilder().parse(input);
        }
    }

}
