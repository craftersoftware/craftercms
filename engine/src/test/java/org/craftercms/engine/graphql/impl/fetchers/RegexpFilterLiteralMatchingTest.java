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
package org.craftercms.engine.graphql.impl.fetchers;

import org.apache.lucene.util.automaton.Automaton;
import org.apache.lucene.util.automaton.CharacterRunAutomaton;
import org.apache.lucene.util.automaton.Operations;
import org.apache.lucene.util.automaton.RegExp;
import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Checks what the {@link RegexpFilterGuard#REGEX_FLAGS} mean for the search node, by compiling patterns with the same
 * Lucene regexp engine it uses and matching them against values.
 */
@SuppressWarnings("deprecation")
public class RegexpFilterLiteralMatchingTest {

	/**
	 * Every operator the restricted flags leave out, complement has to be enabled explicitly in Lucene 10
	 */
	private static final int UNRESTRICTED = RegExp.ALL | RegExp.DEPRECATED_COMPLEMENT;

	@Test
	public void flagsOnlyEnableTheSyntaxFiltersNeed() throws Exception {
		assertEquals(RegExp.INTERVAL | RegExp.EMPTY | RegExp.ANYSTRING, flags(RegexpFilterGuard.REGEX_FLAGS));
		assertEquals(0, flags(RegexpFilterGuard.REGEX_FLAGS) & RegExp.DEPRECATED_COMPLEMENT);
		assertEquals(0, flags(RegexpFilterGuard.REGEX_FLAGS) & RegExp.INTERSECTION);
	}

	@Test
	public void tildeMatchesTheLiteralCharacter() throws Exception {
		assertTrue(matches("~draft", "~draft"));
		assertTrue(matches("a~b", "a~b"));
		assertTrue(matches("/site/website/~.*", "/site/website/~user/index.xml"));
		assertFalse(matches("~draft", "draft"));
		assertFalse(matches("a~b", "ab"));
		// Where it would be the complement operator, the group is not negated: only the literal text matches
		assertTrue(matches("~(draft)", "~draft"));
		assertFalse(matches("~(draft)", "published"));
		assertFalse(matches("~(draft)", "draft"));
	}

	@Test
	public void ampersandMatchesTheLiteralCharacter() throws Exception {
		assertTrue(matches("a&b", "a&b"));
		assertTrue(matches("Tom&Jerry", "Tom&Jerry"));
		assertTrue(matches(".*&.*", "R&D"));
		assertFalse(matches("a&a", "a"));
		assertFalse(matches(".*a.*&.*b.*", "ab"));
		assertFalse(matches("a&b", "a"));
	}

	@Test
	public void theSameCharactersAreOperatorsWhenTheFlagsAreNotRestricted() {
		// Complement: matches anything except draft
		assertTrue(matches("~(draft)", "published", UNRESTRICTED));
		assertFalse(matches("~(draft)", "draft", UNRESTRICTED));
		// Intersection: strings that match both sides
		assertTrue(matches("a&a", "a", RegExp.ALL));
		assertTrue(matches(".*a.*&.*b.*", "ab", RegExp.ALL));
		assertFalse(matches("a&a", "a&a", RegExp.ALL));
	}

	@Test
	public void supportedSyntaxStillMatches() throws Exception {
		assertTrue(matches("(red|green|blue){1,100}", "redgreenblue"));
		assertTrue(matches(".{1000}x", "y".repeat(1000) + "x"));
		assertFalse(matches(".{1000}x", "y".repeat(999) + "x"));
		assertTrue(matches("[a-z]+[0-9]{2,4}", "abc123"));
		assertTrue(matches("<1-10>", "7"));
		assertTrue(matches("@", "anything"));
		assertTrue(matches("a{1}", "a"));
	}

	private static void assertEquals(int expected, int actual) {
		org.junit.Assert.assertEquals(expected, actual);
	}

	private static boolean matches(String pattern, String value) throws Exception {
		return matches(pattern, value, flags(RegexpFilterGuard.REGEX_FLAGS));
	}

	private static boolean matches(String pattern, String value, int flags) {
		Automaton automaton = Operations.determinize(new RegExp(pattern, flags).toAutomaton(),
				RegexpFilterGuard.DEFAULT_MAX_DETERMINIZED_STATES);
		return new CharacterRunAutomaton(automaton).run(value);
	}

	/**
	 * Converts the flag names sent to the search node into the Lucene flag bits
	 */
	private static int flags(String names) throws Exception {
		int flags = 0;
		for (String name : names.split("\\|")) {
			flags |= RegExp.class.getField(name.trim()).getInt(null);
		}
		return flags;
	}

}
