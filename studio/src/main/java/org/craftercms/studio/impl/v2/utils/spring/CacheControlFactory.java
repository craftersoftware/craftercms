/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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
package org.craftercms.studio.impl.v2.utils.spring;

import org.springframework.beans.factory.config.AbstractFactoryBean;
import org.springframework.http.CacheControl;
import org.springframework.lang.NonNull;

import java.beans.ConstructorProperties;

import static java.util.concurrent.TimeUnit.SECONDS;

/**
 * Utility class to configure a {@link CacheControl} instance
 *
 * @author joseross
 * @since 4.0.0
 */
public class CacheControlFactory extends AbstractFactoryBean<CacheControl> {

	/**
	 * Indicates if the browser should cache responses
	 */
	boolean enabled;

	/**
	 * The max age in seconds that the browser should cache responses
	 */
	long maxAge;

	/**
	 * Indicates if cached responses never change, so the browser can reuse them until {@code maxAge} expires without
	 * revalidating ({@code immutable} instead of {@code must-revalidate}). Only safe for URLs whose content can never
	 * change, such as build files with a content hash in their name: a new build gets new URLs instead of new content
	 * at an old URL (T1, craftersoftware/craftercms#9658).
	 */
	boolean immutable;

	@ConstructorProperties({"enabled", "maxAge"})
	public CacheControlFactory(boolean enabled, long maxAge) {
		this.enabled = enabled;
		this.maxAge = maxAge;
	}

	public void setImmutable(boolean immutable) {
		this.immutable = immutable;
	}

	@Override
	public Class<?> getObjectType() {
		return CacheControl.class;
	}

	@Override
	@NonNull
	protected CacheControl createInstance() throws Exception {
		if (enabled && immutable) {
			return CacheControl.maxAge(maxAge, SECONDS).immutable();
		} else if (enabled) {
			return CacheControl.maxAge(maxAge, SECONDS).mustRevalidate();
		} else {
			return CacheControl.noStore();
		}
	}

}
