/*
 * Copyright (C) 2007-2024 Crafter Software Corporation. All Rights Reserved.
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

package org.craftercms.engine.controller.rest;

import org.craftercms.commons.validation.annotations.param.ValidExistingContentPath;
import org.craftercms.core.controller.rest.CrafterRestController;
import org.craftercms.core.controller.rest.RestControllerBase;
import org.craftercms.core.exception.ForbiddenPathException;
import org.craftercms.engine.navigation.NavBreadcrumbBuilder;
import org.craftercms.engine.navigation.NavItem;
import org.craftercms.engine.navigation.NavTreeBuilder;
import org.craftercms.engine.service.ContentPathPolicy;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.beans.ConstructorProperties;
import java.util.List;
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

/**
 * REST controller to access site navigation services.
 * <p>
 * The {@code url} and {@code root} parameters must be under the navigation allowed paths of the
 * {@link ContentPathPolicy}; other paths get a 403. {@code currentPageUrl} is only compared with the item URLs, so it
 * is not checked.
 *
 * @author joseross
 */
@Validated
@CrafterRestController
@RequestMapping(RestControllerBase.REST_BASE_URI + SiteNavigationController.URL_ROOT)
public class SiteNavigationController extends RestControllerBase {

	public static final String URL_ROOT = "/site/navigation";
	public static final String URL_TREE = "/tree";
	public static final String URL_BREADCRUMB = "/breadcrumb";

	protected final NavTreeBuilder navTreeBuilder;
	protected final NavBreadcrumbBuilder navBreadcrumbBuilder;
	protected final ContentPathPolicy contentPathPolicy;

	@ConstructorProperties({"navTreeBuilder", "navBreadcrumbBuilder", "contentPathPolicy"})
	public SiteNavigationController(final NavTreeBuilder navTreeBuilder, final NavBreadcrumbBuilder navBreadcrumbBuilder,
					final ContentPathPolicy contentPathPolicy) {
		this.navTreeBuilder = navTreeBuilder;
		this.navBreadcrumbBuilder = navBreadcrumbBuilder;
		this.contentPathPolicy = contentPathPolicy;
	}

	@GetMapping(value = URL_TREE, produces = APPLICATION_JSON_VALUE)
	public NavItem getNavTree(@ValidExistingContentPath @RequestParam String url,
				  @RequestParam(required = false, defaultValue = "1") int depth,
				  @ValidExistingContentPath @RequestParam(required = false, defaultValue = "") String currentPageUrl)
		throws ForbiddenPathException {
		String navUrl = contentPathPolicy.checkNavigationPath(url);
		return navTreeBuilder.getNavTree(navUrl, depth, currentPageUrl);
	}

	@GetMapping(value = URL_BREADCRUMB, produces = APPLICATION_JSON_VALUE)
	public List<NavItem> getNavBreadcrumb(@ValidExistingContentPath
					      @RequestParam String url,
					      @ValidExistingContentPath
					      @RequestParam(required = false, defaultValue = "") String root)
		throws ForbiddenPathException {
		String navUrl = contentPathPolicy.checkNavigationPath(url);
		String navRoot;
		if (root.isEmpty()) {
			// Start the breadcrumb at the allowed path that contains the URL, keeping that folder in the breadcrumb
			navRoot = contentPathPolicy.getBreadcrumbRoot(navUrl);
		} else {
			navRoot = contentPathPolicy.checkNavigationPath(root);
		}
		return navBreadcrumbBuilder.getBreadcrumb(navUrl, navRoot);
	}

}
