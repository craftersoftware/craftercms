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

import org.opensearch.client.opensearch._types.query_dsl.Query;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Builds the search clause for a caller-supplied GraphQL {@code regex} filter, rejecting patterns that would make
 * the search node spend a large amount of CPU and memory compiling them into an automaton.
 * <p>
 * The search node builds the whole automaton for a pattern before any query timeout applies, and its
 * {@code max_determinized_states} limit is only checked while determinizing, so nested or large bounded repeats
 * (e.g. {@code ((a{1,40}){1,40}){1,40}}) are expensive even when they are eventually rejected. Patterns are
 * therefore checked here, before any request is sent, by estimating the size of the automaton they expand to.
 * <p>
 * The estimate counts every alternation branch, because the automaton keeps all of them, and multiplies the size of
 * a group by the upper bound of each repeat applied to it. Counting only the widest branch under-estimates patterns
 * such as {@code (a{1,50}|b{1,50}|c{1,50}){1,50}}, which are expensive to compile.
 * <p>
 * The guard parses the same regexp syntax as the search node, with the flags in {@link #REGEX_FLAGS}, and rejects
 * what it rejects:
 * <ul>
 *     <li>A <code>&#123;</code> after an atom must start a valid <code>{n}</code>, <code>{n,}</code> or
 *     <code>{n,m}</code> repeat, any other use is rejected (for example <code>a&#123;</code> and
 *     <code>a&#123;b</code>). Escape the brace with a backslash or quote it with double quotes to match it after an
 *     atom. At the start of an expression (the start of the pattern, of a group or of an alternative, for example
 *     <code>&#123;</code>, <code>a|&#123;</code> and <code>(&#123;)</code>) it is a literal character, as in the
 *     search node.</li>
 *     <li>Unbalanced parentheses, unterminated character classes, intervals or quoted strings, a trailing backslash
 *     and a trailing {@code |} are rejected.</li>
 * </ul>
 * The guard is stricter than the search node in two ways: a leading {@code *}, {@code +} or {@code ?} with nothing to
 * repeat is rejected, where the search node would match it as a literal character, and groups nested deeper than
 * {@link #MAX_NESTING_DEPTH} are rejected.
 * Complement ({@code ~}) and intersection ({@code &}) are not regexp operators in a filter, they match the
 * literal characters.
 *
 * @since 5.0.0
 */
public class RegexpFilterGuard {

	/**
	 * Default maximum length of a regex filter value.
	 */
	public static final int DEFAULT_MAX_LENGTH = 1000;

	/**
	 * Default maximum estimated number of automaton states a regex filter can expand to, counting every repetition.
	 */
	public static final long DEFAULT_MAX_EXPANDED_SIZE = 5000;

	/**
	 * Default work limit sent with every regex filter so determinization is cut short by the search node.
	 */
	public static final int DEFAULT_MAX_DETERMINIZED_STATES = 10000;

	/**
	 * Regexp syntax enabled for regex filters. Complement ({@code ~}) and intersection ({@code &}) are left out
	 * because they force determinization while the automaton is built, so those characters are literals.
	 */
	public static final String REGEX_FLAGS = "INTERVAL|EMPTY|ANYSTRING";

	/**
	 * The highest {@code max_determinized_states} the search node accepts (OpenSearch 3.9 and later reject a larger
	 * value). Larger configured values are lowered to it.
	 */
	public static final int OPENSEARCH_MAX_DETERMINIZED_STATES = 1_000_000;

	/**
	 * The default of the {@code index.max_regex_length} index setting of the search node, which rejects longer regex
	 * values. It can be changed per index, so a larger configured length is kept but needs the index setting to be
	 * raised too.
	 */
	public static final int OPENSEARCH_DEFAULT_MAX_REGEX_LENGTH = 1000;

	/**
	 * Maximum nesting depth of groups, the estimate is recursive.
	 */
	public static final int MAX_NESTING_DEPTH = 100;

	private static final Logger logger = LoggerFactory.getLogger(RegexpFilterGuard.class);

	protected static final String INVALID_MESSAGE = "Invalid regex filter";

	protected final int maxLength;

	protected final long maxExpandedSize;

	protected final int maxDeterminizedStates;

	public RegexpFilterGuard() {
		this(DEFAULT_MAX_LENGTH, DEFAULT_MAX_EXPANDED_SIZE, DEFAULT_MAX_DETERMINIZED_STATES);
	}

	/**
	 * Creates a guard. A limit below one is a configuration error and is rejected. A
	 * {@code maxDeterminizedStates} above {@link #OPENSEARCH_MAX_DETERMINIZED_STATES} is lowered to it, with a
	 * warning, because the search node rejects larger values. A {@code maxLength} above
	 * {@link #OPENSEARCH_DEFAULT_MAX_REGEX_LENGTH} is kept, with a warning, because the search node limit is the
	 * {@code index.max_regex_length} index setting, which can be raised for the index.
	 *
	 * @param maxLength             the maximum length of a regex filter value
	 * @param maxExpandedSize       the maximum estimated number of automaton states
	 * @param maxDeterminizedStates the work limit sent to the search node with every regex filter
	 * @throws IllegalArgumentException if a limit is below one
	 */
	public RegexpFilterGuard(final int maxLength, final long maxExpandedSize, final int maxDeterminizedStates) {
		if (maxLength < 1 || maxExpandedSize < 1 || maxDeterminizedStates < 1) {
			throw new IllegalArgumentException("The regex filter limits must be greater than zero");
		}
		if (maxLength > OPENSEARCH_DEFAULT_MAX_REGEX_LENGTH) {
			logger.warn("The regex filter maximum length {} is above the default of the index.max_regex_length " +
				"setting of the search node ({}), longer regex filters are rejected by the search node unless " +
				"the index setting is raised too", maxLength, OPENSEARCH_DEFAULT_MAX_REGEX_LENGTH);
		}
		if (maxDeterminizedStates > OPENSEARCH_MAX_DETERMINIZED_STATES) {
			logger.warn("The regex filter maximum determinized states {} is above the limit of the search node, " +
				"using {} instead", maxDeterminizedStates, OPENSEARCH_MAX_DETERMINIZED_STATES);
			this.maxDeterminizedStates = OPENSEARCH_MAX_DETERMINIZED_STATES;
		} else {
			this.maxDeterminizedStates = maxDeterminizedStates;
		}
		this.maxLength = maxLength;
		this.maxExpandedSize = maxExpandedSize;
	}

	public int getMaxLength() {
		return maxLength;
	}

	public long getMaxExpandedSize() {
		return maxExpandedSize;
	}

	public int getMaxDeterminizedStates() {
		return maxDeterminizedStates;
	}

	/**
	 * Returns a regexp query on the given field for a caller-supplied pattern.
	 *
	 * @throws RegexpFilterException if the pattern is too long, too complex or invalid
	 */
	public Query regexpQuery(String field, String pattern) {
		validate(pattern);
		return Query.of(q -> q
			.regexp(r -> r
				.field(field)
				.value(pattern)
				.flags(REGEX_FLAGS)
				.maxDeterminizedStates(maxDeterminizedStates)
			)
		);
	}

	/**
	 * Checks that a caller-supplied pattern is short and expands to a small automaton.
	 *
	 * @throws RegexpFilterException if the pattern is too long, too complex or invalid
	 */
	public void validate(String pattern) {
		if (pattern == null) {
			throw new RegexpFilterException("Regex filter value is required");
		}
		if (pattern.length() > maxLength) {
			throw new RegexpFilterException("Regex filter is longer than " + maxLength + " characters");
		}
		Estimator estimator = new Estimator(pattern, maxExpandedSize);
		long size = estimator.union();
		if (estimator.pos < pattern.length()) {
			throw invalid();
		}
		if (size > maxExpandedSize) {
			throw tooComplex();
		}
	}

	/**
	 * The error never includes the caller's pattern.
	 */
	private static RegexpFilterException invalid() {
		return new RegexpFilterException(INVALID_MESSAGE);
	}

	private static RegexpFilterException tooComplex() {
		return new RegexpFilterException("Regex filter is too complex, reduce its repetitions or length");
	}

	/**
	 * Recursive descent over the Lucene regexp syntax enabled by {@link #REGEX_FLAGS}, returning an upper bound of
	 * the number of states the pattern expands to. Sizes are capped above the maximum as soon as they exceed it so
	 * nested repetitions cannot overflow.
	 */
	private static final class Estimator {

		private final String pattern;
		private final long cap;
		private int pos;
		private int depth;

		Estimator(String pattern, long maxExpandedSize) {
			this.pattern = pattern;
			this.cap = maxExpandedSize == Long.MAX_VALUE ? Long.MAX_VALUE : maxExpandedSize + 1;
		}

		long union() {
			long size = concat();
			while (match('|')) {
				if (!more()) {
					// Nothing after the last alternative
					throw invalid();
				}
				size = add(size, concat());
			}
			return size;
		}

		long concat() {
			long size = 0;
			// Like the search node, the first element of an expression is always read as an atom, so a `)` or `|`
			// that starts it is a literal character
			boolean first = true;
			while (more() && (first || (peek() != '|' && peek() != ')'))) {
				size = add(size, repeat());
				first = false;
			}
			return size;
		}

		long repeat() {
			long size = Math.max(1, atom());
			while (more()) {
				char c = peek();
				if (c == '?' || c == '*') {
					pos++;
				} else if (c == '+') {
					pos++;
					size = multiply(size, 2);
				} else if (c == '{') {
					pos++;
					long min = number();
					long max = min;
					if (match(',')) {
						max = more() && Character.isDigit(peek()) ? number() : min + 1;
					}
					if (!match('}') || max < min) {
						throw invalid();
					}
					size = multiply(size, Math.max(1, max));
				} else {
					break;
				}
			}
			return size;
		}

		long atom() {
			if (!more()) {
				throw invalid();
			}
			char c = pattern.charAt(pos++);
			switch (c) {
				case '(':
					if (match(')')) {
						// The empty string
						return 1;
					}
					if (++depth > MAX_NESTING_DEPTH) {
						throw tooComplex();
					}
					long inner = union();
					if (!match(')')) {
						throw invalid();
					}
					depth--;
					return inner;
				case '[':
					skipUntil(']');
					return 1;
				case '"':
					int start = pos;
					skipUntil('"');
					return Math.max(1, pos - start - 1);
				case '<':
					int intervalStart = pos;
					skipUntil('>');
					return Math.max(1, pos - intervalStart);
				case '\\':
					if (!more()) {
						throw invalid();
					}
					pos++;
					return 1;
				case ')':
					// Only reachable at the start of an expression
					return 1;
				case '?':
				case '*':
				case '+':
					// Nothing to repeat, the search node would take them as literals but they are not useful here
					throw invalid();
				case '{':
					// At the start of an expression the search node takes it as a literal character, a brace after
					// an atom is handled by repeat()
					return 1;
				default:
					return 1;
			}
		}

		private long number() {
			int start = pos;
			while (more() && Character.isDigit(peek())) {
				pos++;
			}
			if (start == pos) {
				throw invalid();
			}
			// Longer values cannot be valid bounds and would overflow
			if (pos - start > 6) {
				throw tooComplex();
			}
			return Long.parseLong(pattern.substring(start, pos));
		}

		private void skipUntil(char end) {
			while (more()) {
				char c = pattern.charAt(pos++);
				if (c == '\\' && end != '"') {
					if (!more()) {
						break;
					}
					pos++;
				} else if (c == end) {
					return;
				}
			}
			throw invalid();
		}

		private boolean more() {
			return pos < pattern.length();
		}

		private char peek() {
			return pattern.charAt(pos);
		}

		private boolean match(char c) {
			if (more() && peek() == c) {
				pos++;
				return true;
			}
			return false;
		}

		private long add(long a, long b) {
			try {
				return Math.min(Math.addExact(a, b), cap);
			} catch (ArithmeticException e) {
				return cap;
			}
		}

		private long multiply(long a, long b) {
			try {
				return Math.min(Math.multiplyExact(a, b), cap);
			} catch (ArithmeticException e) {
				return cap;
			}
		}

	}

}
