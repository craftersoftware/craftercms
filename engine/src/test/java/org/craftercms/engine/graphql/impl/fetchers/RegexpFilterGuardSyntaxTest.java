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

import org.apache.lucene.util.automaton.RegExp;
import org.junit.Test;

import java.util.Set;

import static org.junit.Assert.assertEquals;

/**
 * Compares the patterns the {@link RegexpFilterGuard} accepts with the ones the Lucene regexp parser used by the
 * search node accepts, with the same flags.
 */
public class RegexpFilterGuardSyntaxTest {

	private static final String[] PATTERNS = {
			// A brace is a literal at the start of an expression and must start a repeat after an atom
			"{", "{a", "a|{", "(a|{)", "({)", "{1}", "{1,2}", "a{", "a{b", "a{1", "a{1,", "a{}", "a{,3}", "a{2,1}",
			"a{1}{", "a*{", "a+{", "a{1}{2}", "a{1,}", "a{1,2}", "x{{", "a{{1}", "(a{)", "(a{1}", "a\\{", "\"{\"",
			"[{]", "}", "a}", "}a",
			// Other syntax
			"(", "a(", "(a", "a)", ")", "a\\", "[a", "a]", "]", "\"abc", "\"abc\"", "<1-3>", "<1-3", "a|", "|a",
			"(a|)", "(|a)", "()", "a||b", "", "|", "||", "(|)", "a|)", "()a", "(())", "a()b", "a**", "a*+", "a?", "(a)*", ".*", "@", "#", "a~b", "a&b", "[^a]", "[a-z]+"
	};

	/**
	 * Patterns the guard rejects on purpose although the search node takes them as literals
	 */
	private static final Set<String> STRICTER = Set.of("*", "*a", "+a", "?a", "(*a)", "a|*b");

	private final RegexpFilterGuard guard = new RegexpFilterGuard();

	@Test
	public void guardAcceptsWhatTheSearchNodeAccepts() throws Exception {
		StringBuilder differences = new StringBuilder();
		for (String pattern : PATTERNS) {
			boolean search = searchNodeAccepts(pattern);
			boolean guarded = guardAccepts(pattern);
			if (search != guarded) {
				differences.append(String.format("%n%s: search node %s, guard %s", pattern,
						search ? "accepts" : "rejects", guarded ? "accepts" : "rejects"));
			}
		}
		assertEquals("Differences:" + differences, "", differences.toString().replace("Differences:", ""));
	}

	@Test
	public void guardIsStricterOnlyForLeadingRepeatOperators() throws Exception {
		for (String pattern : STRICTER) {
			assertEquals(pattern, true, searchNodeAccepts(pattern));
			assertEquals(pattern, false, guardAccepts(pattern));
		}
	}

	private boolean guardAccepts(String pattern) {
		try {
			guard.validate(pattern);
			return true;
		} catch (RegexpFilterException e) {
			return false;
		}
	}

	private static boolean searchNodeAccepts(String pattern) throws Exception {
		int flags = 0;
		for (String name : RegexpFilterGuard.REGEX_FLAGS.split("\\|")) {
			flags |= RegExp.class.getField(name).getInt(null);
		}
		try {
			new RegExp(pattern, flags);
			return true;
		} catch (IllegalArgumentException e) {
			return false;
		}
	}

}
