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
import org.craftercms.studio.api.v2.dal.publish.PublishItem;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage.PackageType;
import org.craftercms.studio.model.rest.Person;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.StringReader;
import java.io.StringWriter;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * Renders notification email templates the way {@link NotificationServiceImpl} does, with a model like the one
 * the service builds.
 */
public final class NotificationTemplateTestUtils {

	public static final String USERNAME = "jdoe";

	private static final Configuration CONFIGURATION = NotificationServiceImpl.createTemplateConfiguration("EST");

	private NotificationTemplateTestUtils() {
	}

	/**
	 * Returns the email templates of a notification config, by key. Each value holds the subject and the body.
	 */
	public static Map<String, String[]> emailTemplates(String xml) throws Exception {
		DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
		factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
		factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
		Document document = factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(UTF_8)));
		Map<String, String[]> templates = new LinkedHashMap<>();
		NodeList nodes = document.getElementsByTagName("emailTemplate");
		for (int i = 0; i < nodes.getLength(); i++) {
			Element template = (Element) nodes.item(i);
			templates.put(template.getAttribute("key"), new String[]{
				template.getElementsByTagName("subject").item(0).getTextContent(),
				template.getElementsByTagName("body").item(0).getTextContent()
			});
		}
		return templates;
	}

	/**
	 * Renders a template, failing on any template error.
	 */
	public static String render(String name, String template, Map<String, Object> model) throws Exception {
		StringWriter out = new StringWriter();
		new Template(name, new StringReader(template), CONFIGURATION).process(model, out);
		return out.toString();
	}

	/**
	 * Builds a model with every value the shipped templates use. The submitter and the reviewer are the same user.
	 */
	public static Map<String, Object> model(PackageType packageType, String firstName, String lastName) {
		Person person = new Person();
		person.setId(1);
		person.setUsername(USERNAME);
		person.setFirstName(firstName);
		person.setLastName(lastName);

		PublishPackage publishPackage = new PublishPackage();
		publishPackage.setPackageType(packageType);
		publishPackage.setTarget("live");
		publishPackage.setSubmitter(person);
		publishPackage.setReviewer(person);

		Map<String, Object> model = new HashMap<>();
		model.put("siteName", "test");
		model.put("liveUrl", "http://localhost:9080");
		model.put("authoringUrl", "http://localhost:8080/studio");
		model.put("publishPackage", publishPackage);
		model.put("submitter", person);
		model.put("reviewer", person);
		model.put("deploymentError", "error");
		model.put("monitorName", "monitor");
		model.put("items", List.of(Map.of("id", "/site/website/index.xml", "internalName", "Home",
			"url", "http://localhost:9080/")));
		return model;
	}

	/**
	 * Adds the files of the given notification to a model
	 */
	public static Map<String, Object> withFiles(Map<String, Object> model, String key) {
		Object files = switch (key) {
			case "deploymentError" -> {
				PublishItem publishItem = new PublishItem();
				publishItem.setPath("/site/website/index.xml");
				publishItem.setAction(PublishItem.Action.UPDATE);
				publishItem.setPackageId(1);
				yield List.of(publishItem);
			}
			case "repositoryMergeConflict" -> List.of("/site/website/index.xml");
			default -> List.of(new NotificationServiceImpl.NotificationContentItem(true, "Home", "/"),
				new NotificationServiceImpl.NotificationContentItem(false, "Header", null));
		};
		model.put("files", files);
		return model;
	}

	/**
	 * The name the templates should show for the user: the username when the first name is missing, empty or only
	 * whitespace, and nothing for a blank or missing last name
	 */
	public static String displayName(String firstName, String lastName) {
		return ((firstName == null || firstName.isBlank() ? USERNAME : firstName) + " " +
			(lastName != null ? lastName : "")).trim();
	}

	/**
	 * Collapses whitespace so the rendered text can be compared
	 */
	public static String normalize(String text) {
		return text.replaceAll("\\s+", " ");
	}

}
