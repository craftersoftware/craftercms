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
package org.craftercms.engine.search;

import org.junit.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class SiteSearchIndexAllowListTest {

	private static final String SITE = "editorial";

	private static final Set<String> OWN = Set.of("editorial");

	@Test
	public void emptyConfigurationListsNothing() {
		assertTrue(SiteSearchIndexAllowList.parse(null).isEmpty());
		assertTrue(SiteSearchIndexAllowList.parse("").isEmpty());
		assertTrue(SiteSearchIndexAllowList.parse("   ").isEmpty());
	}

	@Test
	public void parsesPerSiteEntries() {
		Map<String, Set<String>> allowList =
			SiteSearchIndexAllowList.parse(" editorial = editorial_archive , news ;news=news_archive;");
		assertEquals(Set.of("editorial_archive", "news"), allowList.get("editorial"));
		assertEquals(Set.of("news_archive"), allowList.get("news"));
		assertTrue(SiteSearchIndexAllowList.getAllowedIndices(allowList, "other").isEmpty());
	}

	@Test
	public void entriesWithWildcardOrListCharactersAreNotUsed() {
		Map<String, Set<String>> allowList = SiteSearchIndexAllowList.parse("editorial=editorial_*,ed?torial,ok");
		assertEquals(Set.of("ok"), allowList.get("editorial"));
	}

	@Test
	public void nothingIsAllowedWhenTheSiteHasNoList() {
		Set<String> allowed = SiteSearchIndexAllowList.getAllowedIndices(SiteSearchIndexAllowList.parse(""), SITE);
		assertNull(SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, "private"));
		assertNull(SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, "editorial_private"));
		assertNull(SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, "*"));
	}

	@Test
	public void listedIndicesResolveByFullNameOrSitePrefixedSuffix() {
		Set<String> allowed = Set.of("editorial_private");
		assertEquals("editorial_private", SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, "private"));
		assertEquals("editorial_private", SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, "editorial_private"));
		assertNull(SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, "othernews"));
	}

	@Test
	public void ownAliasResolvesToItself() {
		assertEquals("editorial", SiteSearchIndexAllowList.resolve(SITE, OWN, Set.of(), "editorial"));
		assertEquals("editorial-es",
			SiteSearchIndexAllowList.resolve(SITE, Set.of("editorial", "editorial-es"), Set.of(), "editorial-es"));
	}

	@Test
	public void wildcardAndMultiIndexExpressionsNeverResolve() {
		Set<String> allowed = Set.of("editorial_private", "editorial_*", "*");
		for (String name : List.of("*", "priv*", "p?ivate", "_all", "editorial_*", "-none", "+private", "", "  ")) {
			assertNull(name, SiteSearchIndexAllowList.resolve(SITE, OWN, allowed, name));
		}
	}

	@Test
	public void logValuesHaveLineBreaksRemoved() {
		String sanitized = SiteSearchIndexAllowList.sanitizeForLog(List.of("private\r\nINFO forged", "a\nb"));
		assertFalse(sanitized.contains("\n"));
		assertFalse(sanitized.contains("\r"));
		assertTrue(sanitized.contains("privateINFO forged"));

		String array = SiteSearchIndexAllowList.sanitizeForLog(new String[] {"x\ny"});
		assertEquals("[xy]", array);
		assertFalse(array.contains("\n"));
		assertEquals("null", SiteSearchIndexAllowList.sanitizeForLog(null));
	}

}
