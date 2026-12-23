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

import graphql.ErrorType;
import org.junit.Test;
import org.opensearch.client.opensearch._types.query_dsl.Query;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class RegexpFilterGuardTest {

	private final RegexpFilterGuard guard = new RegexpFilterGuard();

	@Test
	public void acceptsCommonPatterns() {
		for (String pattern : new String[] { ".*foo.*", "/site/website/.*", "[a-z]+[0-9]{2,4}", "(red|green|blue)",
				"\"literal\"", "a\\.b", "prefix-.{0,10}", ".{1,1000}" }) {
			guard.validate(pattern);
		}
	}

	@Test
	public void acceptsRepeatedAlternationsAndLongBoundedRepeats() {
		for (String pattern : new String[] { "(red|green|blue){1,100}", ".{1000}x", "x.{1000}", "(red|green|blue){100}",
				"(png|jpe?g|gif|webp){1,200}", ".{1,2000}" }) {
			guard.validate(pattern);
		}
	}

	@Test
	public void rejectsPatternsThatExpandToLargeAutomata() {
		for (String pattern : new String[] { "(((a){1,40}){1,40}){1,40}", "a{1,40}{1,40}{1,40}",
				"((.{1,40}){1,40}){1,40}", "(a|aa|aaa){1,999}", "\"aaaa\"{1,2000}", "(((a+)+)+){1,1000}",
				"(()){1,999999}{1,999999}", "a{1,99999999999}", ".{1,10000}", "(a{1,50}|b{1,50}|c{1,50}){1,50}",
				"a".repeat(RegexpFilterGuard.DEFAULT_MAX_LENGTH + 1) }) {
			assertThrows(pattern, RegexpFilterException.class, () -> guard.validate(pattern));
		}
	}

	@Test
	public void alternationBranchesAreAllCounted() {
		// The widest branch alone is 50 and 50 * 50 fits, but the automaton keeps every branch
		String pattern = "(a{1,50}|b{1,50}|c{1,50}|d{1,50}|e{1,50}|f{1,50}){1,50}";
		assertThrows(RegexpFilterException.class, () -> guard.validate(pattern));
	}

	@Test
	public void rejectsInvalidPatterns() {
		for (String pattern : new String[] { "(a", "a)", "[a-z", "a{2,1}", "a{x}", "*a", "a\\" }) {
			assertThrows(pattern, RegexpFilterException.class, () -> guard.validate(pattern));
		}
	}

	@Test
	public void rejectsStrayBracesAndLeadingRepeatOperators() {
		for (String pattern : new String[] { "a{", "a{b", "a{1", "a{}", "a{1}{", "a*{", "*", "*a", "+a", "?a", "(*a)",
				"a|*b" }) {
			assertThrows(pattern, RegexpFilterException.class, () -> guard.validate(pattern));
		}
	}

	@Test
	public void bracesAtTheStartOfAnExpressionAreLiterals() {
		for (String pattern : new String[] { "{", "{a", "{1}", "{1,2}", "a|{", "({)", "(a|{)", "a|{b" }) {
			guard.validate(pattern);
		}
	}

	@Test
	public void trailingAlternationIsRejected() {
		assertThrows(RegexpFilterException.class, () -> guard.validate("a|"));
		assertThrows(RegexpFilterException.class, () -> guard.validate("(a|)"));
	}

	@Test
	public void deeplyNestedGroupsAreRejected() {
		RegexpFilterGuard lenient = new RegexpFilterGuard(1000, 5000, 10000);
		int max = RegexpFilterGuard.MAX_NESTING_DEPTH;
		lenient.validate("(".repeat(max) + "a" + ")".repeat(max));
		String tooDeep = "(".repeat(max + 1) + "a" + ")".repeat(max + 1);
		assertThrows(RegexpFilterException.class, () -> lenient.validate(tooDeep));
		// Deep nesting is checked before the whole pattern is parsed, so it cannot overflow the stack
		String huge = "(".repeat(100_000) + "a" + ")".repeat(100_000);
		assertThrows(RegexpFilterException.class, () -> new RegexpFilterGuard(1_000_000, 5000, 10000).validate(huge));
	}

	@Test
	public void bracesAndRepeatOperatorsCanBeEscapedOrQuoted() {
		for (String pattern : new String[] { "a\\{", "\\*a", "\"{\"", "\"*a\"", "[{*]" }) {
			guard.validate(pattern);
		}
	}

	@Test
	public void errorsDoNotEchoThePattern() {
		String secret = "secret-value-";
		for (String pattern : new String[] { secret + "(", secret + "{", "*" + secret, secret + "a{2,1}",
				secret + "[a", "(" + secret + "){1,99999999999}", secret.repeat(100), "(" + secret + "){1,1000}{1,1000}" }) {
			RegexpFilterException e = assertThrows(pattern, RegexpFilterException.class,
					() -> guard.validate(pattern));
			assertFalse(e.getMessage(), e.getMessage().contains("secret"));
			assertFalse(e.getMessage(), e.getMessage().contains(pattern));
		}
	}

	@Test
	public void invalidPatternsUseAStaticMessage() {
		RegexpFilterException e = assertThrows(RegexpFilterException.class, () -> guard.validate("(abc"));
		assertEquals("Invalid regex filter", e.getMessage());
	}

	@Test
	public void rejectionsAreGraphQLErrors() {
		RegexpFilterException e = assertThrows(RegexpFilterException.class, () -> guard.validate("(abc"));
		// graphql-java reports data fetcher exceptions as DataFetchingException, so the exception says the same
		assertEquals(ErrorType.DataFetchingException, e.getErrorType());
		assertEquals("Invalid regex filter", e.toSpecification().get("message"));
		assertTrue(e.getLocations().isEmpty());
	}

	@Test
	public void nullValueIsRejected() {
		assertThrows(RegexpFilterException.class, () -> guard.validate(null));
	}

	@Test
	public void queryCarriesLimits() {
		Query query = guard.regexpQuery("title_s", ".*foo.*");
		assertEquals("title_s", query.regexp().field());
		assertEquals(".*foo.*", query.regexp().value());
		assertEquals(RegexpFilterGuard.REGEX_FLAGS, query.regexp().flags());
		assertEquals(Integer.valueOf(RegexpFilterGuard.DEFAULT_MAX_DETERMINIZED_STATES),
				query.regexp().maxDeterminizedStates());
	}

	@Test
	public void limitsAreConfigurable() {
		RegexpFilterGuard strict = new RegexpFilterGuard(20, 50, 77);
		strict.validate("a{1,50}");
		assertThrows(RegexpFilterException.class, () -> strict.validate("a{1,51}"));
		assertThrows(RegexpFilterException.class, () -> strict.validate("a".repeat(21)));
		assertEquals(Integer.valueOf(77), strict.regexpQuery("title_s", "a").regexp().maxDeterminizedStates());

		RegexpFilterGuard lenient = new RegexpFilterGuard(5000, 20000, 10000);
		lenient.validate(".{1,10000}");
		lenient.validate("a".repeat(5000));
		assertThrows(RegexpFilterException.class, () -> lenient.validate("a".repeat(5001)));
		assertThrows(RegexpFilterException.class, () -> lenient.validate(".{1,30000}"));
	}

	@Test
	public void determinizedStatesAreLoweredToTheSearchNodeLimit() {
		assertEquals(1_000_000, RegexpFilterGuard.OPENSEARCH_MAX_DETERMINIZED_STATES);
		RegexpFilterGuard atLimit = new RegexpFilterGuard(1000, 5000, 1_000_000);
		assertEquals(1_000_000, atLimit.getMaxDeterminizedStates());

		RegexpFilterGuard above = new RegexpFilterGuard(1000, 5000, 1_000_001);
		assertEquals(1_000_000, above.getMaxDeterminizedStates());
		assertEquals(Integer.valueOf(1_000_000), above.regexpQuery("title_s", "a").regexp().maxDeterminizedStates());
		assertEquals(1_000_000, new RegexpFilterGuard(1000, 5000, Integer.MAX_VALUE).getMaxDeterminizedStates());
	}

	@Test
	public void maxLengthAboveTheSearchNodeDefaultIsKept() {
		// index.max_regex_length can be raised per index, so the guard cannot know the real limit
		assertEquals(1000, RegexpFilterGuard.OPENSEARCH_DEFAULT_MAX_REGEX_LENGTH);
		assertEquals(1000, new RegexpFilterGuard(1000, 5000, 10000).getMaxLength());
		assertEquals(4000, new RegexpFilterGuard(4000, 5000, 10000).getMaxLength());
	}

	@Test
	public void limitsMustBePositive() {
		assertThrows(IllegalArgumentException.class, () -> new RegexpFilterGuard(0, 1, 1));
		assertThrows(IllegalArgumentException.class, () -> new RegexpFilterGuard(1, 0, 1));
		assertThrows(IllegalArgumentException.class, () -> new RegexpFilterGuard(1, 1, -1));
	}

	@Test
	public void defaultsAreSensible() {
		assertEquals(1000, guard.getMaxLength());
		assertEquals(5000, guard.getMaxExpandedSize());
		assertEquals(10000, guard.getMaxDeterminizedStates());
		assertTrue(guard.getMaxExpandedSize() > guard.getMaxLength());
	}

}
