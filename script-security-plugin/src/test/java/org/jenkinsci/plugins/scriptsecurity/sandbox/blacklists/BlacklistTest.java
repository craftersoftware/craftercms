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

import groovy.lang.Binding;
import groovy.lang.GroovyShell;
import org.codehaus.groovy.control.CompilerConfiguration;
import org.jenkinsci.plugins.scriptsecurity.sandbox.groovy.SandboxInterceptor;
import org.junit.Test;
import org.kohsuke.groovy.sandbox.SandboxTransformer;

import java.io.IOException;
import java.io.StringReader;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class BlacklistTest {

	public static class Listed {
		public String value = "initial";
		public static String staticValue = "initial";

		public String greet() {
			return "hello";
		}
	}

	public static class ListedChild extends Listed {
	}

	public interface ListedContract {
		default String describe() {
			return "contract";
		}
	}

	public static class ListedImplementation implements ListedContract {
	}

	public static class Allowed {
		public String value = "initial";
		public static String staticValue = "initial";

		public String greet() {
			return "hello";
		}
	}

	private static final String LISTED = Listed.class.getName();

	private Blacklist blacklist(String definition) throws IOException {
		return new Blacklist(new StringReader(definition));
	}

	@Test
	public void testClassEntryRejectsMembersOfListedType() throws Exception {
		Blacklist blacklist = blacklist("class " + LISTED);
		Listed listed = new Listed();

		assertFalse(blacklist.permitsMethod(Listed.class.getMethod("greet"), listed, new Object[0]));
		assertFalse(blacklist.permitsConstructor(Listed.class.getConstructor(), new Object[0]));
		assertFalse(blacklist.permitsFieldGet(Listed.class.getField("value"), listed));
		assertFalse(blacklist.permitsStaticFieldGet(Listed.class.getField("staticValue")));
	}

	@Test
	public void testClassEntryRejectsSubclassMembers() throws Exception {
		Blacklist blacklist = blacklist("class " + LISTED);
		ListedChild child = new ListedChild();

		// method declared by the listed superclass
		assertFalse(blacklist.permitsMethod(Listed.class.getMethod("greet"), child, new Object[0]));
		// constructor declared by the subclass
		assertFalse(blacklist.permitsConstructor(ListedChild.class.getConstructor(), new Object[0]));
		// field declared by the listed superclass, accessed through the subclass
		assertFalse(blacklist.permitsFieldGet(Listed.class.getField("value"), child));
		assertFalse(blacklist.permitsFieldSet(Listed.class.getField("value"), child, "changed"));
	}

	@Test
	public void testClassEntryRejectsImplementationMembers() throws Exception {
		Blacklist blacklist = blacklist("class " + ListedContract.class.getName());
		ListedImplementation implementation = new ListedImplementation();

		assertFalse(blacklist.permitsMethod(ListedContract.class.getMethod("describe"), implementation, new Object[0]));
		assertFalse(blacklist.permitsConstructor(ListedImplementation.class.getConstructor(), new Object[0]));
	}

	@Test
	public void testMembersOfOtherTypesAreAllowed() throws Exception {
		Blacklist blacklist = blacklist("class " + LISTED + "\nmethod java.lang.String contains java.lang.CharSequence");
		Allowed allowed = new Allowed();

		assertTrue(blacklist.permitsMethod(Allowed.class.getMethod("greet"), allowed, new Object[0]));
		assertTrue(blacklist.permitsConstructor(Allowed.class.getConstructor(), new Object[0]));
		assertTrue(blacklist.permitsFieldGet(Allowed.class.getField("value"), allowed));
		assertTrue(blacklist.permitsFieldSet(Allowed.class.getField("value"), allowed, "changed"));
		assertTrue(blacklist.permitsStaticFieldGet(Allowed.class.getField("staticValue")));
		assertTrue(blacklist.permitsStaticFieldSet(Allowed.class.getField("staticValue"), "changed"));

		// regular signature entries are still rejected, other signatures are still allowed
		assertFalse(blacklist.permitsMethod(String.class.getMethod("contains", CharSequence.class), "abc", new Object[]{"a"}));
		assertTrue(blacklist.permitsMethod(String.class.getMethod("startsWith", String.class), "abc", new Object[]{"a"}));
	}

	@Test
	public void testFieldSetUsesSameRulesAsFieldGet() throws Exception {
		Allowed allowed = new Allowed();
		Field value = Allowed.class.getField("value");
		Field staticValue = Allowed.class.getField("staticValue");

		Blacklist empty = blacklist("");
		assertTrue(empty.permitsFieldSet(value, allowed, "changed"));
		assertTrue(empty.permitsStaticFieldSet(staticValue, "changed"));

		Blacklist listedFields = blacklist("field " + Allowed.class.getName() + " value\nstaticField "
			+ Allowed.class.getName() + " staticValue");
		assertFalse(listedFields.permitsFieldGet(value, allowed));
		assertFalse(listedFields.permitsFieldSet(value, allowed, "changed"));
		assertFalse(listedFields.permitsStaticFieldGet(staticValue));
		assertFalse(listedFields.permitsStaticFieldSet(staticValue, "changed"));
	}

	@Test
	public void testClassEntryRejectsFieldSets() throws Exception {
		Blacklist blacklist = blacklist("class " + LISTED);
		Listed listed = new Listed();

		assertFalse(blacklist.permitsFieldSet(Listed.class.getField("value"), listed, "changed"));
		assertFalse(blacklist.permitsStaticFieldSet(Listed.class.getField("staticValue"), "changed"));
	}

	@Test
	public void testClassForNameIsRejected() throws Exception {
		Blacklist blacklist = blacklist("staticMethod java.lang.Class forName java.lang.String\n"
			+ "staticMethod java.lang.Class forName java.lang.String boolean java.lang.ClassLoader\n"
			+ "staticMethod java.lang.Class forName java.lang.Module java.lang.String");

		Method forName = Class.class.getMethod("forName", String.class);
		Method forNameWithLoader = Class.class.getMethod("forName", String.class, boolean.class, ClassLoader.class);
		Method forNameWithModule = Class.class.getMethod("forName", Module.class, String.class);

		assertFalse(blacklist.permitsStaticMethod(forName, new Object[]{"java.lang.String"}));
		assertFalse(blacklist.permitsStaticMethod(forNameWithLoader,
			new Object[]{"java.lang.String", true, getClass().getClassLoader()}));
		assertFalse(blacklist.permitsStaticMethod(forNameWithModule, new Object[]{String.class.getModule(), "java.lang.String"}));
		assertTrue(blacklist.permitsStaticMethod(Class.class.getMethod("forPrimitiveName", String.class), new Object[]{"int"}));
	}

	@Test
	public void testRepeatedLookupsReturnSameResult() throws Exception {
		Blacklist blacklist = blacklist("class " + LISTED);
		Method greet = Listed.class.getMethod("greet");
		Method allowedGreet = Allowed.class.getMethod("greet");

		for (int i = 0; i < 3; i++) {
			assertFalse(blacklist.permitsMethod(greet, new ListedChild(), new Object[0]));
			assertTrue(blacklist.permitsMethod(allowedGreet, new Allowed(), new Object[0]));
		}
	}

	@Test
	public void testScriptsCannotSetFieldsOfListedTypes() throws Exception {
		String definition = "class " + LISTED;
		Listed listed = new Listed();
		Allowed allowed = new Allowed();

		Binding binding = new Binding();
		binding.setVariable("listed", listed);
		binding.setVariable("allowed", allowed);

		assertEquals("changed", evaluate(binding, "allowed.value = 'changed'", definition));
		assertEquals("changed", allowed.value);

		try {
			evaluate(binding, "listed.value = 'changed'", definition);
			fail("Setting a field of a listed type should be rejected");
		} catch (UnsupportedOperationException expected) {
			// expected
		}
		assertEquals("initial", listed.value);

		try {
			evaluate(binding, LISTED + ".staticValue = 'changed'", definition);
			fail("Setting a static field of a listed type should be rejected");
		} catch (UnsupportedOperationException expected) {
			// expected
		}
		assertEquals("initial", Listed.staticValue);
	}

	private Object evaluate(Binding binding, String script, String blacklist) throws IOException {
		CompilerConfiguration config = new CompilerConfiguration();
		config.addCompilationCustomizers(new SandboxTransformer());
		GroovyShell shell = new GroovyShell(binding, config);

		SandboxInterceptor interceptor = new SandboxInterceptor(new Blacklist(new StringReader(blacklist)));
		interceptor.register();
		try {
			return shell.evaluate(script);
		} finally {
			interceptor.unregister();
		}
	}
}
