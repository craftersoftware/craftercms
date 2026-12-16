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

/**
 * Builds the search clause for a caller-supplied GraphQL {@code regex} filter, rejecting patterns that would make
 * the search node spend a large amount of CPU and memory compiling them into an automaton.
 * <p>
 * The search node builds the whole automaton for a pattern before any query timeout applies, and its
 * {@code max_determinized_states} limit is only checked while determinizing, so nested or large bounded repeats
 * (e.g. {@code ((a{1,40}){1,40}){1,40}}) are expensive even when they are eventually rejected. Patterns are
 * therefore checked here, before any request is sent, by estimating the size of the automaton they expand to.
 *
 * @since 4.5
 */
public final class RegexpFilterGuard {

    /**
     * Maximum length of a regex filter value.
     */
    public static final int MAX_REGEX_LENGTH = 1000;

    /**
     * Maximum estimated number of automaton states a regex filter can expand to, counting every repetition.
     */
    public static final long MAX_EXPANDED_SIZE = 1000;

    /**
     * Work limit sent with every regex filter so determinization is cut short by the search node.
     */
    public static final int MAX_DETERMINIZED_STATES = 10000;

    /**
     * Regexp syntax enabled for regex filters. Complement ({@code ~}) and intersection ({@code &}) are left out
     * because they force determinization while the automaton is built, so those characters are literals.
     */
    public static final String REGEX_FLAGS = "INTERVAL|EMPTY|ANYSTRING";

    private RegexpFilterGuard() {
    }

    /**
     * Returns a regexp query on the given field for a caller-supplied pattern.
     *
     * @throws IllegalArgumentException if the pattern is too long, too complex or invalid
     */
    public static Query regexpQuery(String field, String pattern) {
        validate(pattern);
        return Query.of(q -> q
            .regexp(r -> r
                .field(field)
                .value(pattern)
                .flags(REGEX_FLAGS)
                .maxDeterminizedStates(MAX_DETERMINIZED_STATES)
            )
        );
    }

    /**
     * Checks that a caller-supplied pattern is short and expands to a small automaton.
     *
     * @throws IllegalArgumentException if the pattern is too long, too complex or invalid
     */
    public static void validate(String pattern) {
        if (pattern == null) {
            throw new IllegalArgumentException("Regex filter value is required");
        }
        if (pattern.length() > MAX_REGEX_LENGTH) {
            throw new IllegalArgumentException("Regex filter is longer than " + MAX_REGEX_LENGTH + " characters");
        }
        Estimator estimator = new Estimator(pattern);
        long size = estimator.union();
        if (estimator.pos < pattern.length()) {
            throw invalid(pattern);
        }
        if (size > MAX_EXPANDED_SIZE) {
            throw tooComplex();
        }
    }

    private static IllegalArgumentException invalid(String pattern) {
        return new IllegalArgumentException("Invalid regex filter: " + pattern);
    }

    private static IllegalArgumentException tooComplex() {
        return new IllegalArgumentException("Regex filter is too complex, reduce its repetitions or length");
    }

    /**
     * Recursive descent over the Lucene regexp syntax enabled by {@link #REGEX_FLAGS}, returning an upper bound of
     * the number of states the pattern expands to. Sizes are capped above {@link #MAX_EXPANDED_SIZE} as soon as
     * they exceed it so nested repetitions cannot overflow.
     */
    private static final class Estimator {

        private final String pattern;
        private int pos;

        Estimator(String pattern) {
            this.pattern = pattern;
        }

        long union() {
            long size = concat();
            while (match('|')) {
                size = add(size, concat());
            }
            return size;
        }

        long concat() {
            long size = 0;
            while (more() && peek() != '|' && peek() != ')') {
                size = add(size, repeat());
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
                        throw invalid(pattern);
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
                throw invalid(pattern);
            }
            char c = pattern.charAt(pos++);
            switch (c) {
                case '(':
                    long inner = union();
                    if (!match(')')) {
                        throw invalid(pattern);
                    }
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
                        throw invalid(pattern);
                    }
                    pos++;
                    return 1;
                case ')':
                case '?':
                case '*':
                case '+':
                case '{':
                    throw invalid(pattern);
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
                throw invalid(pattern);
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
            throw invalid(pattern);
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

        private static long add(long a, long b) {
            return Math.min(a + b, MAX_EXPANDED_SIZE + 1);
        }

        private static long multiply(long a, long b) {
            return Math.min(a * b, MAX_EXPANDED_SIZE + 1);
        }

    }

}
