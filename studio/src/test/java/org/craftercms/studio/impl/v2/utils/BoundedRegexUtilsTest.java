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

package org.craftercms.studio.impl.v2.utils;

import org.craftercms.studio.impl.v2.utils.BoundedRegexUtils.RegexBudgetExceededException;
import org.junit.Test;

import java.util.regex.Pattern;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class BoundedRegexUtilsTest {

	private static final String LONG_INPUT = "a".repeat(100_000);

	@Test
	public void testMatchingInputReturnsTrue() {
		assertTrue(BoundedRegexUtils.matches(Pattern.compile("/site/website/.*\\.xml"), "/site/website/index.xml"));
	}

	@Test
	public void testNonMatchingInputReturnsFalse() {
		assertFalse(BoundedRegexUtils.matches(Pattern.compile("/site/website/.*\\.xml"), "/site/components/item.xml"));
	}

	@Test
	public void testShortInputWithinBudgetIsMatched() {
		assertFalse(BoundedRegexUtils.matches(Pattern.compile("(a|b)*c"), "a".repeat(100)));
	}

	@Test
	public void testExceedingReadBudgetThrowsBudgetException() {
		Pattern pattern = Pattern.compile("(.*a){20}");
		String input = "a".repeat(60);
		assertThrows(RegexBudgetExceededException.class, () -> BoundedRegexUtils.matches(pattern, input, 100));
	}

	@Test
	public void testStackOverflowIsReportedAsBudgetException() {
		Pattern pattern = Pattern.compile("(a|b)*c");
		// Confirm the plain engine overflows the stack for this input, so the test exercises that path
		assertThrows(StackOverflowError.class, () -> pattern.matcher(LONG_INPUT).matches());
		assertThrows(RegexBudgetExceededException.class, () -> BoundedRegexUtils.matches(pattern, LONG_INPUT));
	}
}
