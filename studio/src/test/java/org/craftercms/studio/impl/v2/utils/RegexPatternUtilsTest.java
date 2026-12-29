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

import org.craftercms.studio.api.v2.exception.InvalidParametersException;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.junit.runners.Parameterized;
import org.junit.runners.Parameterized.Parameters;

import java.util.Arrays;
import java.util.Collection;

import static org.craftercms.studio.impl.v2.utils.RegexPatternUtils.MAX_PATTERN_LENGTH;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

@RunWith(Parameterized.class)
public class RegexPatternUtilsTest {

	private static final String PARAMETER = "path";

	private final String pattern;
	private final boolean accepted;
	private final String expectedMessagePart;

	public RegexPatternUtilsTest(String pattern, boolean accepted, String expectedMessagePart) {
		this.pattern = pattern;
		this.accepted = accepted;
		this.expectedMessagePart = expectedMessagePart;
	}

	@Parameters(name = "{index}: {0}")
	public static Collection<Object[]> patterns() {
		return Arrays.asList(new Object[][]{
				// Valid patterns
				{null, true, null},
				{"", true, null},
				{".*", true, null},
				{"/site/website/.*", true, null},
				{"^/site/website/.*\\.xml$", true, null},
				{"/site/(website|components)/.*\\.(xml|ftl)", true, null},
				{"(?i)/site/website/index\\.xml", true, null},
				{"(?:foo|bar)baz", true, null},
				{"colou?r", true, null},
				{"https?://example", true, null},
				{"a{2}b{3,}", true, null},
				{"[a-z]+/[0-9]*", false, "too many unbounded repetitions"},
				{"[a-z]/[0-9]*", true, null},
				{"\\Qa?a?a?a?a?a?a?a?a?a?a?a?\\E", true, null},
				{"a|b|c|d|e|f|g|h|i|j|k|l|m|n", true, null},
				{"a.*b.*c", false, "too many unbounded repetitions"},
				{"^a*b*$", true, null},
				{"\\Aa*b*", true, null},
				{"\\Aa*b*c*", false, "too many unbounded repetitions"},
				{"^a*b*c*$", false, "too many unbounded repetitions"},
				{"(a|b)?(c|d)?", true, null},
				{"a?".repeat(RegexPatternUtils.MAX_CHOICE_POINTS) + "a".repeat(RegexPatternUtils.MAX_CHOICE_POINTS), true, null},
				{"(a|b)".repeat(RegexPatternUtils.MAX_CHOICE_POINTS), true, null},
				{"a".repeat(MAX_PATTERN_LENGTH), true, null},

				// Nested quantifiers and repeated groups
				{"(a+)+$", false, "repetition of groups is not allowed"},
				{"(a+)+\\.xml$", false, "repetition of groups is not allowed"},
				{"(a*)*", false, "repetition of groups is not allowed"},
				{"(ab?)*", false, "repetition of groups is not allowed"},
				{"(a|aa)+", false, "repetition of groups is not allowed"},
				{"(a+){2,}", false, "repetition of groups is not allowed"},
				{"(?:a+)+", false, "repetition of groups is not allowed"},

				// Sequential alternation groups and optional chains
				{"(a|aa)".repeat(RegexPatternUtils.MAX_CHOICE_POINTS + 1), false, "too many optional elements or alternation groups"},
				{"(a|aa)".repeat(20) + "b", false, "too many optional elements or alternation groups"},
				{"(?:a|aa)".repeat(15) + "b", false, "too many optional elements or alternation groups"},
				{"a?".repeat(RegexPatternUtils.MAX_CHOICE_POINTS + 1) + "a".repeat(RegexPatternUtils.MAX_CHOICE_POINTS + 1), false,
						"too many optional elements or alternation groups"},
				{"a?".repeat(25) + "a".repeat(25), false, "too many optional elements or alternation groups"},
				{"a??".repeat(12) + "a".repeat(12), false, "too many optional elements or alternation groups"},
				{"a{0,1}".repeat(12) + "a".repeat(12), false, "too many optional elements or alternation groups"},
				{"(a|b)?".repeat(6), false, "too many optional elements or alternation groups"},
				{"x(a|aa)".repeat(11), false, "too many optional elements or alternation groups"},

				// Brace-form escapes followed by a quantifier
				{"\\p{L}+".repeat(3), false, "too many unbounded repetitions"},
				{"\\p{L}*".repeat(3), false, "too many unbounded repetitions"},
				{"\\P{L}+".repeat(3), false, "too many unbounded repetitions"},
				{"\\p{L}{2,}".repeat(3), false, "too many unbounded repetitions"},
				{"\\p{L}+?".repeat(3), false, "too many unbounded repetitions"},
				{"\\N{LATIN SMALL LETTER A}+".repeat(3), false, "too many unbounded repetitions"},
				{"\\x{61}+".repeat(3), false, "too many unbounded repetitions"},
				{"\\b{g}+".repeat(3), false, "too many unbounded repetitions"},
				{"\\b{2,}".repeat(3), false, "too many unbounded repetitions"},
				{"\\b{0,1}".repeat(12) + "b".repeat(12), false, "too many optional elements or alternation groups"},
				{"\\p{L}?".repeat(12) + "\\p{L}".repeat(12), false, "too many optional elements or alternation groups"},
				{"\\p{L}??".repeat(12) + "\\p{L}".repeat(12), false, "too many optional elements or alternation groups"},
				{"^\\p{L}+\\p{L}*$", true, null},
				{"\\p{L}?\\p{L}", true, null},

				// Unbounded repetitions in sequence
				{".*.*.*", false, "too many unbounded repetitions"},
				{"a.*b.*c.*", false, "too many unbounded repetitions"},

				// Unsupported constructs
				{"(a)\\1", false, "back-references are not allowed"},
				{"(?=a)b", false, "only non-capturing groups and inline flags are allowed"},
				{"(?<name>a)", false, "only non-capturing groups and inline flags are allowed"},
				{"(?>a)", false, "only non-capturing groups and inline flags are allowed"},

				// Length bound
				{"a".repeat(MAX_PATTERN_LENGTH + 1), false, "must not be longer than " + MAX_PATTERN_LENGTH},

				// Invalid syntax
				{"[", false, "is not a valid regular expression"},
				{"(a", false, "is not a valid regular expression"},
				{"a)", false, "is not a valid regular expression"},
				{"*a", false, "is not a valid regular expression"},
				{"\\", false, "is not a valid regular expression"},
		});
	}

	@Test
	public void validateDatabaseRegexAcceptsOrRejectsPattern() {
		if (accepted) {
			try {
				RegexPatternUtils.validateDatabaseRegex(PARAMETER, pattern);
			} catch (InvalidParametersException e) {
				throw new AssertionError("Pattern '" + pattern + "' should be accepted: " + e.getMessage(), e);
			}
			return;
		}
		InvalidParametersException error = assertThrows("Pattern '" + pattern + "' should be rejected",
				InvalidParametersException.class, () -> RegexPatternUtils.validateDatabaseRegex(PARAMETER, pattern));
		assertTrue(error.getMessage(), error.getMessage().contains("Parameter '" + PARAMETER + "'"));
		assertTrue(error.getMessage(), error.getMessage().contains(expectedMessagePart));
		assertEquals(-1, error.getMessage().indexOf("is not valid regular expression"));
	}
}
