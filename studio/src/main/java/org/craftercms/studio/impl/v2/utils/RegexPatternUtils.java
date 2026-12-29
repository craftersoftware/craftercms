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

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

import static java.lang.String.format;

/**
 * Validates caller-supplied regular expressions before they are evaluated by the database (RLIKE).
 * <p>
 * The database uses a backtracking engine, so only a subset of the regex syntax whose matching cost
 * stays polynomial and small in the length of the stored value is accepted:
 * <ul>
 *     <li>at most {@link #MAX_PATTERN_LENGTH} characters</li>
 *     <li>no repetition ({@code *}, {@code +}, <code>{n}</code>, <code>{n,m}</code>) applied to a group</li>
 *     <li>no back-references, lookarounds, atomic or named groups</li>
 *     <li>at most {@link #MAX_REPETITION_DEGREE} unbounded repetitions in sequence, counting the implicit
 *     scan over start positions of an unanchored pattern</li>
 *     <li>at most {@link #MAX_CHOICE_POINTS} optional elements or alternation groups in sequence</li>
 * </ul>
 */
public final class RegexPatternUtils {

	public static final int MAX_PATTERN_LENGTH = 512;
	public static final int MAX_REPETITION_DEGREE = 2;
	public static final int MAX_CHOICE_POINTS = 10;

	private RegexPatternUtils() {
	}

	/**
	 * Throws {@link InvalidParametersException} if the given pattern is not a valid regular expression or
	 * is outside the supported subset. Null values are accepted.
	 *
	 * @param parameterName name of the parameter, used in the error message
	 * @param pattern       the caller-supplied pattern
	 */
	public static void validateDatabaseRegex(String parameterName, String pattern) throws InvalidParametersException {
		if (pattern == null) {
			return;
		}
		if (pattern.length() > MAX_PATTERN_LENGTH) {
			throw new InvalidParametersException(format("Parameter '%s' must not be longer than %d characters.",
					parameterName, MAX_PATTERN_LENGTH));
		}
		try {
			Pattern.compile(pattern);
		} catch (PatternSyntaxException e) {
			throw new InvalidParametersException(format("Parameter '%s' is not a valid regular expression.", parameterName));
		}
		String error = new Analyzer(pattern).analyze();
		if (error != null) {
			throw new InvalidParametersException(format("Parameter '%s' is not supported: %s.", parameterName, error));
		}
	}

	private static final class Frame {
		int current;
		int max;
		int currentChoices;
		int maxChoices;
		boolean alternation;
	}

	private static final class Analyzer {

		private final String pattern;
		private int pos;
		private boolean optional;

		Analyzer(String pattern) {
			this.pattern = pattern;
		}

		/**
		 * @return an error description, or null if the pattern is accepted
		 */
		String analyze() {
			Deque<Frame> frames = new ArrayDeque<>();
			Frame top = new Frame();
			frames.push(top);
			boolean branchStart = true;
			while (pos < pattern.length()) {
				char c = pattern.charAt(pos);
				if (branchStart && frames.size() == 1) {
					boolean anchored = c == '^' || pattern.startsWith("\\A", pos)
							|| pattern.startsWith(".*", pos) || pattern.startsWith(".+", pos);
					if (!anchored) {
						top.current++;
					}
				}
				branchStart = false;
				switch (c) {
					case '\\':
						if (pos + 1 < pattern.length()) {
							char next = pattern.charAt(pos + 1);
							if ((next >= '1' && next <= '9') || next == 'k') {
								return "back-references are not allowed";
							}
							if (next == 'Q') {
								int end = pattern.indexOf("\\E", pos + 2);
								pos = end < 0 ? pattern.length() : end + 2;
							} else {
								pos += 2;
								skipBraceEscapeArgument(next);
							}
						} else {
							pos++;
						}
						countAtom(frames.peek());
						break;
					case '[':
						skipCharacterClass();
						countAtom(frames.peek());
						break;
					case '(':
						if (pattern.startsWith("(?", pos)) {
							int flagsEnd = inlineFlagsEnd(pos + 2);
							if (flagsEnd < 0) {
								return "only non-capturing groups and inline flags are allowed";
							}
							if (pattern.charAt(flagsEnd) == ')') {
								pos = flagsEnd + 1;
								break;
							}
							pos = flagsEnd + 1;
						} else {
							pos++;
						}
						frames.push(new Frame());
						break;
					case ')': {
						Frame group = frames.pop();
						int groupDegree = Math.max(group.max, group.current);
						pos++;
						boolean counted = pos < pattern.length() && pattern.charAt(pos) == '{'
								&& !pattern.startsWith("{0,1}", pos) && !pattern.startsWith("{1}", pos)
								&& !pattern.startsWith("{0}", pos);
						int repetition = quantifier();
						if (repetition > 0 || counted) {
							return "repetition of groups is not allowed";
						}
						int groupChoices = Math.max(group.maxChoices, group.currentChoices);
						if (group.alternation) {
							groupChoices++;
						}
						if (optional) {
							groupChoices++;
						}
						frames.peek().current += groupDegree;
						frames.peek().currentChoices += groupChoices;
						break;
					}
					case '|': {
						Frame frame = frames.peek();
						frame.max = Math.max(frame.max, frame.current);
						frame.current = 0;
						frame.maxChoices = Math.max(frame.maxChoices, frame.currentChoices);
						frame.currentChoices = 0;
						frame.alternation = true;
						pos++;
						branchStart = frames.size() == 1;
						break;
					}
					case '^':
					case '$':
						pos++;
						break;
					default:
						pos++;
						countAtom(frames.peek());
						break;
				}
				if (degree(frames) > MAX_REPETITION_DEGREE) {
					return "too many unbounded repetitions";
				}
			}
			Frame root = frames.peek();
			if (Math.max(root.maxChoices, root.currentChoices) > MAX_CHOICE_POINTS) {
				return "too many optional elements or alternation groups in sequence";
			}
			return null;
		}

		/**
		 * Records the unbounded repetition and, for {@code ?} and <code>{0,1}</code>, the choice point of the
		 * quantifier that follows an atom.
		 */
		private void countAtom(Frame frame) {
			frame.current += quantifier();
			if (optional) {
				frame.currentChoices++;
			}
		}

		private int degree(Deque<Frame> frames) {
			int sum = 0;
			for (Frame frame : frames) {
				sum += frame.current;
			}
			return sum;
		}

		/**
		 * Consumes an optional quantifier.
		 *
		 * @return 1 if the quantifier can repeat the preceding element more than once, 0 otherwise
		 */
		private int quantifier() {
			optional = false;
			if (pos >= pattern.length()) {
				return 0;
			}
			char c = pattern.charAt(pos);
			int repetition;
			switch (c) {
				case '*':
				case '+':
					pos++;
					repetition = 1;
					break;
				case '?':
					pos++;
					repetition = 0;
					optional = true;
					break;
				case '{': {
					int end = pattern.indexOf('}', pos);
					if (end < 0) {
						return 0;
					}
					String bounds = pattern.substring(pos + 1, end);
					pos = end + 1;
					int comma = bounds.indexOf(',');
					if (comma < 0) {
						repetition = 0;
					} else if (bounds.replace(" ", "").equals("0,1")) {
						repetition = 0;
						optional = true;
					} else {
						String upper = bounds.substring(comma + 1).trim();
						repetition = upper.isEmpty() || !upper.matches("[01]") ? 1 : 0;
					}
					break;
				}
				default:
					return 0;
			}
			if (pos < pattern.length() && (pattern.charAt(pos) == '?' || pattern.charAt(pos) == '+')) {
				pos++;
			}
			return repetition;
		}

		/**
		 * @return the index of the ':' or ')' that ends an inline flag group starting at {@code start},
		 * or -1 if the group is not a plain non-capturing group or flag group
		 */
		private int inlineFlagsEnd(int start) {
			int i = start;
			while (i < pattern.length()) {
				char c = pattern.charAt(i);
				if (c == ':' || c == ')') {
					return i;
				}
				if (!Character.isLetter(c) && c != '-') {
					return -1;
				}
				i++;
			}
			return -1;
		}

		/**
		 * Skips the <code>{...}</code> argument of a <code>\p</code>, <code>\P</code>, <code>\N</code> or
		 * <code>\x</code> escape, or the <code>{g}</code> of <code>\b{g}</code>, so it is not read as a quantifier.
		 * A brace after a plain <code>\b</code> is a quantifier and is left for {@link #quantifier()}.
		 */
		private void skipBraceEscapeArgument(char escaped) {
			if (escaped == 'b') {
				if (pattern.startsWith("{g}", pos)) {
					pos += 3;
				}
				return;
			}
			if ("pPxN".indexOf(escaped) < 0 || pos >= pattern.length() || pattern.charAt(pos) != '{') {
				return;
			}
			int end = pattern.indexOf('}', pos + 1);
			pos = end < 0 ? pattern.length() : end + 1;
		}

		private void skipCharacterClass() {
			int depth = 0;
			while (pos < pattern.length()) {
				char c = pattern.charAt(pos);
				if (c == '\\') {
					pos += 2;
					continue;
				}
				if (c == '[') {
					depth++;
					pos++;
					if (pos < pattern.length() && pattern.charAt(pos) == '^') {
						pos++;
					}
					if (pos < pattern.length() && pattern.charAt(pos) == ']') {
						pos++;
					}
					continue;
				}
				pos++;
				if (c == ']' && --depth == 0) {
					return;
				}
			}
		}
	}
}
