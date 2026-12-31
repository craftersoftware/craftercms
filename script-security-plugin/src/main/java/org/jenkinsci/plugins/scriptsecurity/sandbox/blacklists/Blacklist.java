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
package org.jenkinsci.plugins.scriptsecurity.sandbox.blacklists;

import org.jenkinsci.plugins.scriptsecurity.sandbox.whitelists.StaticWhitelist;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.Reader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Extension of {@link StaticWhitelist} that works as a blacklist by negating all operations.
 * <p>
 * Besides the regular signatures, a definition can contain {@code class <name>} lines. Every constructor, method
 * and field declared by that type or by any of its subtypes is rejected, so new overloads or sibling methods of a
 * listed type do not need to be listed one by one.
 *
 * @author joseross
 */
public class Blacklist extends StaticWhitelist {

	private static final String CLASS_PREFIX = "class ";

	private final Set<String> blacklistedClasses;

	private final ClassValue<Boolean> blacklistedTypeCache = new ClassValue<>() {
		@Override
		protected Boolean computeValue(Class<?> type) {
			return computeBlacklistedType(type);
		}
	};

    public Blacklist(Reader definition) throws IOException {
		this(readLines(definition));
	}

	private Blacklist(List<String> lines) throws IOException {
		super(signatureLines(lines));
		this.blacklistedClasses = Collections.unmodifiableSet(classNames(lines));
    }

    @Override
    public boolean permitsMethod(Method method, Object receiver, Object[] args) {
		if (isBlacklistedType(method.getDeclaringClass()) || (receiver != null && isBlacklistedType(receiver.getClass()))) {
			return false;
		}
        return !super.permitsMethod(method, receiver, args);
    }

    @Override
    public boolean permitsConstructor(Constructor<?> constructor, Object[] args) {
		if (isBlacklistedType(constructor.getDeclaringClass())) {
			return false;
		}
        return !super.permitsConstructor(constructor, args);
    }

    @Override
    public boolean permitsStaticMethod(Method method, Object[] args) {
		if (isBlacklistedType(method.getDeclaringClass())) {
			return false;
		}
        return !super.permitsStaticMethod(method, args);
    }

    @Override
    public boolean permitsFieldGet(Field field, Object receiver) {
		if (isBlacklistedType(field.getDeclaringClass())) {
			return false;
		}
        return !super.permitsFieldGet(field, receiver);
    }

    @Override
    public boolean permitsFieldSet(Field field, Object receiver, Object value) {
		if (isBlacklistedType(field.getDeclaringClass())) {
			return false;
		}
		// super.permitsFieldSet delegates to permitsFieldGet, which is already negated here
        return super.permitsFieldSet(field, receiver, value);
    }

    @Override
    public boolean permitsStaticFieldGet(Field field) {
		if (isBlacklistedType(field.getDeclaringClass())) {
			return false;
		}
        return !super.permitsStaticFieldGet(field);
    }

    @Override
    public boolean permitsStaticFieldSet(Field field, Object value) {
		if (isBlacklistedType(field.getDeclaringClass())) {
			return false;
		}
		// super.permitsStaticFieldSet delegates to permitsStaticFieldGet, which is already negated here
        return super.permitsStaticFieldSet(field, value);
    }

	/**
	 * Indicates if the given type, one of its superclasses or one of its interfaces is listed with a
	 * {@code class} line.
	 */
	protected boolean isBlacklistedType(Class<?> type) {
		if (type == null || blacklistedClasses.isEmpty()) {
			return false;
		}
		return blacklistedTypeCache.get(type);
	}

	private boolean computeBlacklistedType(Class<?> type) {
		Deque<Class<?>> pending = new ArrayDeque<>();
		Set<Class<?>> visited = new HashSet<>();
		pending.push(type);
		while (!pending.isEmpty()) {
			Class<?> current = pending.pop();
			if (!visited.add(current)) {
				continue;
			}
			if (blacklistedClasses.contains(current.getName())) {
				return true;
			}
			if (current.getSuperclass() != null) {
				pending.push(current.getSuperclass());
			}
			for (Class<?> iface : current.getInterfaces()) {
				pending.push(iface);
			}
		}
		return false;
	}

	private static List<String> readLines(Reader definition) throws IOException {
		List<String> lines = new ArrayList<>();
		BufferedReader br = new BufferedReader(definition);
		String line;
		while ((line = br.readLine()) != null) {
			line = line.trim();
			if (!line.isEmpty() && !line.startsWith("#")) {
				lines.add(line);
			}
		}
		return lines;
	}

	private static List<String> signatureLines(List<String> lines) {
		List<String> signatures = new ArrayList<>();
		for (String line : lines) {
			if (!line.startsWith(CLASS_PREFIX)) {
				signatures.add(line);
			}
		}
		return signatures;
	}

	private static Set<String> classNames(List<String> lines) throws IOException {
		Set<String> names = new HashSet<>();
		for (String line : lines) {
			if (line.startsWith(CLASS_PREFIX)) {
				String name = line.substring(CLASS_PREFIX.length()).trim();
				if (name.isEmpty() || name.contains(" ")) {
					throw new IOException(line);
				}
				names.add(name);
			}
		}
		return names;
	}

}
