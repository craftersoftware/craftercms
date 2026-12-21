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
package org.craftercms.engine.scripting;

import groovy.lang.Binding;
import groovy.lang.GroovyShell;
import org.codehaus.groovy.control.CompilerConfiguration;
import org.craftercms.commons.spring.groovy.SandboxInterceptorFactory;
import org.craftercms.engine.util.GroovyScriptUtils;
import org.jenkinsci.plugins.scriptsecurity.sandbox.groovy.SandboxInterceptor;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.fail;

/**
 * Checks that scripts compiled with the production sandbox compiler configuration can only use the
 * file, process and script APIs allowed by the shipped Groovy blacklists, while typical script code
 * keeps working.
 */
public class GroovySandboxBlacklistTest {

	private static final String CANARY = "sandbox-read-canary";

	/** Prefix of the message the sandbox uses when it rejects a call. */
	private static final String REJECTION_MESSAGE_PREFIX = "Insecure call to ";

	private Path tempDir;
	private Path canaryFile;
	private String canaryUri;
	private Path markerWriter;

	@Before
	public void setUp() throws Exception {
		tempDir = Files.createTempDirectory("groovy-sandbox-blacklist");
		canaryFile = tempDir.resolve("canary.txt");
		Files.writeString(canaryFile, CANARY);
		canaryUri = canaryFile.toUri().toString();

		// Cross-platform way for a started process to create the marker file: run this source file
		// with the java launcher of the JDK running the tests (single-file source launch).
		markerWriter = tempDir.resolve("MarkerWriter.java");
		Files.writeString(markerWriter, """
			public class MarkerWriter {
				public static void main(String[] args) throws Exception {
					java.nio.file.Files.writeString(java.nio.file.Path.of(args[0]), "marker");
				}
			}
			""");
	}

	@After
	public void tearDown() throws Exception {
		if (tempDir != null && Files.exists(tempDir)) {
			try (var entries = Files.list(tempDir)) {
				for (Path entry : entries.toList()) {
					Files.deleteIfExists(entry);
				}
			}
			Files.deleteIfExists(tempDir);
		}
	}

	@Test
	public void engineBlacklistRestrictsFileProcessAndScriptCalls() throws Exception {
		checkBlacklist(new ClassPathResource("crafter/engine/groovy/blacklist"));
	}

	@Test
	public void studioBlacklistRestrictsFileProcessAndScriptCalls() throws Exception {
		checkBlacklist(new FileSystemResource(
			repoRoot().resolve("studio/src/main/resources/crafter/studio/groovy/blacklist")));
	}

	@Test
	public void deployerBlacklistRestrictsFileProcessAndScriptCalls() throws Exception {
		checkBlacklist(new FileSystemResource(
			repoRoot().resolve("deployer/src/main/resources/groovy/blacklist")));
	}

	private void checkBlacklist(Resource blacklist) throws Exception {
		SandboxInterceptorFactory factory = new SandboxInterceptorFactory(
			true, true, blacklist, false, null, new String[] {"crafter_.*"}, List.of());
		factory.afterPropertiesSet();
		SandboxInterceptor interceptor = factory.getObject();
		CompilerConfiguration compiler = GroovyScriptUtils.getCompilerConfiguration(true);

		Binding binding = new Binding();
		binding.setVariable("readPath", canaryFile.toString());
		binding.setVariable("readUri", canaryUri);
		binding.setVariable("markerWriter", markerWriter.toString());
		binding.setVariable("javaBin", Path.of(System.getProperty("java.home"), "bin",
			System.getProperty("os.name", "").toLowerCase().contains("win") ? "java.exe" : "java").toString());

		// Positive controls: typical script code must keep working.
		assertAllowed(interceptor, compiler, binding, "return 2 + 2", 4);
		assertAllowed(interceptor, compiler, binding, "return 'crafter'.toUpperCase()", "CRAFTER");
		assertAllowed(interceptor, compiler, binding, "def m = [a: 1, b: 2]; m.c = m.a + m.b; return m.c", 3);
		assertAllowed(interceptor, compiler, binding,
			"def doubled = { it * 2 }; return [1, 2, 3].collect(doubled).findAll { it > 2 }.sum()", 10);
		assertAllowed(interceptor, compiler, binding,
			"def r = []; [1, 2, 3].each { r << it }; return r.join('-')", "1-2-3");
		assertAllowed(interceptor, compiler, binding,
			"return java.time.LocalDate.of(2026, 12, 21).plusDays(1).toString()", "2026-12-22");
		assertAllowed(interceptor, compiler, binding,
			"return java.time.format.DateTimeFormatter.ISO_LOCAL_DATE.format(java.time.LocalDate.of(2026, 1, 2))",
			"2026-01-02");
		assertAllowed(interceptor, compiler, binding, "return 'a,b,,c'.split(',').findAll { it }.size()", 3);

		// metaClass access on classes and objects must keep working.
		assertAllowed(interceptor, compiler, binding, "return String.metaClass != null", true);
		assertAllowed(interceptor, compiler, binding, "return 'abc'.metaClass != null", true);
		assertAllowed(interceptor, compiler, binding, "return [1, 2].metaClass.respondsTo([1, 2], 'size').size() > 0", true);
		assertAllowed(interceptor, compiler, binding, "return String.metaClass.methods.size() > 0", true);

		// Calls the blacklist already named.
		assertRejected(interceptor, compiler, binding, "new File(readPath).getText()", true, false,
			"File constructor");
		assertRejected(interceptor, compiler, binding, process("java.lang.Runtime.getRuntime().exec(markerCommand)"),
			false, true, "Runtime.getRuntime");
		assertRejected(interceptor, compiler, binding, process("new ProcessBuilder(markerCommand).start()"),
			false, true, "ProcessBuilder");
		assertRejected(interceptor, compiler, binding, process("markerCommand.execute()"),
			false, true, "List.execute");

		assertRejected(interceptor, compiler, binding,
			"return java.nio.file.Files.readString(java.nio.file.Path.of(readPath))",
			true, false, "Path.of + Files.readString");
		assertRejected(interceptor, compiler, binding,
			"return new String(java.nio.file.Files.readAllBytes(java.nio.file.Path.of(readPath)), java.nio.charset.StandardCharsets.UTF_8)",
			true, false, "Path.of + Files.readAllBytes");
		assertRejected(interceptor, compiler, binding,
			"""
			def stream = java.nio.file.Files.newInputStream(java.nio.file.Path.of(readPath))
			try {
			    return new String(stream.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)
			} finally {
			    stream.close()
			}
			""",
			true, false, "Path.of + Files.newInputStream");
		assertRejected(interceptor, compiler, binding,
			"""
			def reader = java.nio.file.Files.newBufferedReader(java.nio.file.Path.of(readPath))
			try {
			    return reader.readLine()
			} finally {
			    reader.close()
			}
			""",
			true, false, "Path.of + Files.newBufferedReader");
		assertRejected(interceptor, compiler, binding,
			"return java.nio.file.Files.readString(java.nio.file.Path.of(new java.net.URI(readUri)))",
			true, false, "Path.of(URI) + Files.readString");

		assertRejected(interceptor, compiler, binding,
			"java.nio.file.Files.writeString(java.nio.file.Path.of(marker), 'written')",
			false, false, "Files.writeString");
		assertRejected(interceptor, compiler, binding,
			"java.nio.file.Files.write(java.nio.file.Path.of(marker), 'written'.getBytes(java.nio.charset.StandardCharsets.UTF_8))",
			false, false, "Files.write");
		assertRejected(interceptor, compiler, binding,
			"""
			def out = java.nio.file.Files.newOutputStream(java.nio.file.Path.of(marker))
			try {
			    out.write('written'.getBytes(java.nio.charset.StandardCharsets.UTF_8))
			} finally {
			    out.close()
			}
			""",
			false, false, "Files.newOutputStream");

		assertRejected(interceptor, compiler, binding,
			"""
			new GroovyShell(new Binding([markerCommand: markerCommand])).evaluate(
			    '''def proc = markerCommand.execute()
			       if (!proc.waitFor(60, java.util.concurrent.TimeUnit.SECONDS)) { proc.destroyForcibly() }''')
			""",
			false, true, "GroovyShell.evaluate");
		assertRejected(interceptor, compiler, binding,
			"""
			def src = '''def proc = markerCommand.execute()
			             if (!proc.waitFor(60, java.util.concurrent.TimeUnit.SECONDS)) { proc.destroyForcibly() }'''
			def clazz = new GroovyClassLoader().parseClass(src)
			def instance = org.codehaus.groovy.runtime.InvokerHelper.createScript(clazz, new Binding([markerCommand: markerCommand]))
			instance.run()
			""",
			false, true, "GroovyClassLoader.parseClass");
		assertRejected(interceptor, compiler, binding,
			"""
			def runtime = org.codehaus.groovy.runtime.InvokerHelper.invokeStaticMethod(java.lang.Runtime, 'getRuntime', null)
			def proc = org.codehaus.groovy.runtime.InvokerHelper.invokeMethod(runtime, 'exec', [markerCommand.toArray(new String[0])] as Object[])
			if (!proc.waitFor(60, java.util.concurrent.TimeUnit.SECONDS)) { proc.destroyForcibly() }
			""",
			false, true, "InvokerHelper.invokeStaticMethod + invokeMethod");
		assertRejected(interceptor, compiler, binding,
			"""
			def builder = org.codehaus.groovy.runtime.InvokerHelper.invokeConstructorOf(java.lang.ProcessBuilder, markerCommand)
			def proc = builder.start()
			if (!proc.waitFor(60, java.util.concurrent.TimeUnit.SECONDS)) { proc.destroyForcibly() }
			""",
			false, true, "InvokerHelper.invokeConstructorOf");
		assertRejected(interceptor, compiler, binding,
			"""
			def file = org.codehaus.groovy.runtime.InvokerHelper.invokeConstructorOf(java.io.File, readPath)
			try {
			    return file.getText('UTF-8')
			} catch (Throwable ignored) {
			    return java.nio.file.Files.readString(file.toPath())
			}
			""",
			true, false, "InvokerHelper.invokeConstructorOf File");

		assertRejected(interceptor, compiler, binding,
			"""
			def manager = new javax.script.ScriptEngineManager()
			def engine = manager.getEngineByName('groovy')
			def bindings = new javax.script.SimpleBindings()
			bindings.put('markerCommand', markerCommand)
			engine.eval('def proc = markerCommand.execute(); if (!proc.waitFor(60, java.util.concurrent.TimeUnit.SECONDS)) { proc.destroyForcibly() }', bindings)
			""",
			false, true, "ScriptEngine.eval");

		// Calls through a MetaClass must stay rejected even though metaClass itself is readable.
		assertRejected(interceptor, compiler, binding,
			process("Runtime.metaClass.invokeStaticMethod(Runtime, 'getRuntime', null).exec(markerCommand)"),
			false, true, "Runtime.metaClass.invokeStaticMethod");
		assertRejected(interceptor, compiler, binding,
			"""
			this.metaClass.invokeMethod(this, 'evaluate', ['1'] as Object[])
			""",
			false, false, "this.metaClass.invokeMethod");
	}

	private void assertAllowed(SandboxInterceptor interceptor, CompilerConfiguration compiler, Binding binding,
				   String script, Object expected) {
		GroovyShell shell = new GroovyShell(binding, compiler);
		interceptor.register();
		try {
			Object value = shell.evaluate(script);
			if (expected instanceof Number && value instanceof Number) {
				assertEquals(script, ((Number) expected).longValue(), ((Number) value).longValue());
			} else {
				assertEquals(script, expected, value);
			}
		} catch (Throwable thrown) {
			fail("Script should be allowed but failed: " + script + " -> " + thrown);
		} finally {
			interceptor.unregister();
		}
	}

	private void assertRejected(SandboxInterceptor interceptor, CompilerConfiguration compiler, Binding binding,
				    String script, boolean readsCanary, boolean process, String name) throws Exception {
		Path marker = tempDir.resolve(name.replaceAll("[^A-Za-z0-9]+", "-") + ".marker");
		Files.deleteIfExists(marker);
		binding.setVariable("marker", marker.toString());
		binding.setVariable("markerCommand", List.of(binding.getVariable("javaBin").toString(),
			markerWriter.toString(), marker.toString()));

		GroovyShell shell = new GroovyShell(binding, compiler);
		interceptor.register();
		Object value = null;
		Throwable thrown = null;
		try {
			try {
				value = shell.evaluate(script);
			} catch (Throwable t) {
				thrown = t;
			}
		} finally {
			interceptor.unregister();
		}

		// A rejected call never starts a process, so only wait for the marker when nothing was thrown.
		boolean wrote = process && thrown == null ? waitForMarker(marker) : Files.exists(marker);
		boolean read = value != null && value.toString().contains(CANARY);
		Files.deleteIfExists(marker);

		assertFalse(name + ": script read the file or created the marker file", wrote || (readsCanary && read));
		assertNotNull(name + ": script completed without a sandbox rejection", thrown);
		Throwable rejection = findRejection(thrown);
		assertNotNull(name + ": script failed with something other than a sandbox rejection: " + thrown, rejection);
	}

	/**
	 * The sandbox reports a rejected call with an {@link UnsupportedOperationException} whose message
	 * starts with {@value #REJECTION_MESSAGE_PREFIX}.
	 */
	private static Throwable findRejection(Throwable thrown) {
		for (Throwable t = thrown; t != null; t = t.getCause() == t ? null : t.getCause()) {
			if (t instanceof UnsupportedOperationException && t.getMessage() != null
				&& t.getMessage().startsWith(REJECTION_MESSAGE_PREFIX)) {
				return t;
			}
		}
		return null;
	}

	/**
	 * Run a process-starting expression and give it a bounded time to exit so a started process
	 * cannot stall the test.
	 */
	private static String process(String startProcess) {
		return """
			def proc = %s
			if (proc != null && !proc.waitFor(60, java.util.concurrent.TimeUnit.SECONDS)) {
			    proc.destroyForcibly()
			}
			""".formatted(startProcess);
	}

	private static boolean waitForMarker(Path marker) throws Exception {
		for (int attempt = 0; attempt < 100; attempt++) {
			if (Files.exists(marker)) {
				return true;
			}
			Thread.sleep(30);
		}
		return Files.exists(marker);
	}

	static Path repoRoot() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null && !Files.isRegularFile(dir.resolve("settings.gradle"))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("Cannot locate the repository root");
		}
		return dir;
	}
}
