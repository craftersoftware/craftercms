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

import java.util.regex.Pattern;

/**
 * Regex matching with a bound on the work a single match may do, for patterns that come from
 * user-editable configuration. {@link java.util.regex} backtracks without limit, so a nested
 * quantifier such as {@code (a+)+} can take exponential time on a crafted input.
 */
public final class BoundedRegexUtils {

	/**
	 * Default number of input character reads allowed per match. Ordinary path patterns read
	 * each character a handful of times; catastrophic backtracking needs many millions.
	 */
	public static final long DEFAULT_MAX_CHAR_READS = 1_000_000L;

	private BoundedRegexUtils() {
	}

	/**
	 * Same as {@link #matches(Pattern, CharSequence, long)} using {@link #DEFAULT_MAX_CHAR_READS}
	 */
	public static boolean matches(Pattern pattern, CharSequence input) {
		return matches(pattern, input, DEFAULT_MAX_CHAR_READS);
	}

	/**
	 * Whether the whole input matches the pattern, like {@link java.util.regex.Matcher#matches()}.
	 *
	 * @throws RegexBudgetExceededException if the match reads more than {@code maxCharReads} characters,
	 *                                     or if matching overflows the stack
	 */
	public static boolean matches(Pattern pattern, CharSequence input, long maxCharReads) {
		try {
			return pattern.matcher(new BudgetCharSequence(input, new long[]{maxCharReads}, pattern)).matches();
		} catch (StackOverflowError e) {
			// Some patterns recurse once per input character, so a long input can exhaust the stack
			// before the read budget is reached. Report it like an exceeded budget.
			throw new RegexBudgetExceededException(pattern);
		}
	}


	/**
	 * Same as {@link #find(Pattern, CharSequence, long)} using {@link #DEFAULT_MAX_CHAR_READS}
	 */
	public static boolean find(Pattern pattern, CharSequence input) {
		return find(pattern, input, DEFAULT_MAX_CHAR_READS);
	}

	/**
	 * Whether any subsequence of the input matches the pattern, like {@link java.util.regex.Matcher#find()}.
	 *
	 * @throws RegexBudgetExceededException if matching reads more than {@code maxCharReads} characters,
	 *                                     or if matching overflows the stack
	 */
	public static boolean find(Pattern pattern, CharSequence input, long maxCharReads) {
		try {
			return pattern.matcher(new BudgetCharSequence(input, new long[]{maxCharReads}, pattern)).find();
		} catch (StackOverflowError e) {
			throw new RegexBudgetExceededException(pattern);
		}
	}

	/**
	 * Thrown when a match exceeds its budget
	 */
	public static class RegexBudgetExceededException extends RuntimeException {
		public RegexBudgetExceededException(Pattern pattern) {
			super("Regex '" + pattern.pattern() + "' exceeded its matching budget");
		}
	}

	/**
	 * Shares one remaining-reads counter across every view the regex engine takes of the input
	 */
	private record BudgetCharSequence(CharSequence delegate, long[] remaining, Pattern pattern)
			implements CharSequence {

		@Override
		public char charAt(int index) {
			if (--remaining[0] < 0) {
				throw new RegexBudgetExceededException(pattern);
			}
			return delegate.charAt(index);
		}

		@Override
		public int length() {
			return delegate.length();
		}

		@Override
		public CharSequence subSequence(int start, int end) {
			return new BudgetCharSequence(delegate.subSequence(start, end), remaining, pattern);
		}

		@Override
		public String toString() {
			return delegate.toString();
		}
	}
}
