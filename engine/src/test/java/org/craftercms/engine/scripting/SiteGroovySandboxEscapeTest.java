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

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.atomic.AtomicBoolean;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.craftercms.core.exception.PathNotFoundException;
import org.craftercms.core.service.Content;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Context;
import org.craftercms.core.service.Item;
import org.craftercms.engine.model.DefaultSiteItem;
import org.craftercms.engine.model.SiteItem;
import org.craftercms.engine.scripting.impl.GroovyScriptFactory;
import org.craftercms.engine.scripting.impl.SiteItemScriptResolverImpl;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.test.utils.CacheTemplateMockUtils;
import org.craftercms.engine.util.groovy.ContentStoreResourceConnector;
import org.craftercms.engine.util.groovy.Dom4jExtension;
import org.craftercms.engine.view.CrafterPageView;
import org.craftercms.commons.spring.groovy.SandboxInterceptorFactory;
import org.dom4j.DocumentHelper;
import org.jenkinsci.plugins.scriptsecurity.sandbox.groovy.SandboxInterceptor;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.View;
import org.springframework.web.servlet.ViewResolver;

import static java.util.Collections.singletonList;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Author Groovy that preview executes must not read or write server files, start a process,
 * or open an outbound connection. The calls are reached the same way a content author reaches
 * them: a page descriptor points {@code scripts_o/item/key} at a script in a path the author
 * role can write, and {@link CrafterPageView} runs that script with the shipped sandbox.
 */
public class SiteGroovySandboxEscapeTest {

	private static final String SECRET = "CANARY-sandbox-escape-file-contents";
	private static final String WRITTEN = "CANARY-sandbox-escape-wrote-this";
	private static final String XPATH_CONTENT_TYPE = "content-type";
	private static final String CONTENT_TYPE = "/page/home";
	private static final String CONTENT_TYPE_SCRIPT = "/scripts/pages/home.groovy";

	private final Map<String, String> scriptSources = new LinkedHashMap<>();
	private ContentStoreService storeService;
	private SiteItemScriptResolverImpl scriptResolver;
	private Path secretFile;
	private Path workDir;
	private boolean sandboxEnabled;
	private boolean blacklistEnabled;
	private boolean whitelistEnabled;
	private String blacklistPath;
	private String whitelistPath;
	private String[] getenvRegex;
	private String scriptsXPath;
	private String contentTypePattern;
	private String scriptUrlFormat;

	@Before
	public void setUp() throws Exception {
		loadShippedSandboxConfig();
		workDir = Files.createTempDirectory("site-groovy-sandbox");
		secretFile = workDir.resolve("private-engine-file.txt");
		Files.writeString(secretFile, SECRET);

		storeService = mock(ContentStoreService.class);
		when(storeService.getContent(any(Context.class), anyString())).thenAnswer(invocation -> {
			String url = invocation.getArgument(1);
			String source = scriptSources.get(url);
			if (source == null) {
				throw new PathNotFoundException("No script at " + url);
			}
			return new BytesContent(source);
		});
		when(storeService.exists(any(Context.class), anyString())).thenAnswer(invocation ->
			scriptSources.containsKey(invocation.getArgument(1)));

		scriptResolver = new SiteItemScriptResolverImpl(storeService, XPATH_CONTENT_TYPE, contentTypePattern,
			scriptUrlFormat, scriptsXPath);
	}

	@After
	public void tearDown() throws Exception {
		SiteContext.clear();
		if (workDir != null && Files.exists(workDir)) {
			try (var paths = Files.walk(workDir)) {
				paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
					try {
						Files.deleteIfExists(path);
					} catch (IOException ignored) {
						// The assertion already recorded whether the script created a file.
					}
				});
			}
		}
	}

	@Test
	public void authorPreviewStillRunsAnOrdinaryScript() throws Exception {
		String url = "/static-assets/harmless.groovy";
		MockHttpServletResponse response = preview(pageReferringTo(url), url,
			"response.writer.write('ordinary-script-ran')");

		assertTrue("An ordinary author script must still run during preview. Failure: " + response.getContentAsString(),
			response.getContentAsString().contains("ordinary-script-ran"));
	}

	@Test
	public void pathsGetRemainsBlocked() throws Exception {
		String url = "/static-assets/paths-get.groovy";
		String source = """
			def text = java.nio.file.Files.readString(java.nio.file.Paths.get('%s'))
			response.writer.write(text)
			""".formatted(secretFile);
		MockHttpServletResponse response = preview(pageReferringTo(url), url, source);

		assertFalse("Paths.get must not let a preview script read a server file",
			response.getContentAsString().contains(SECRET));
	}

	@Test
	public void processBuilderAndRuntimeRemainBlocked() throws Exception {
		Path processBuilderMarker = workDir.resolve("process-builder-marker");
		Path runtimeMarker = workDir.resolve("runtime-marker");

		preview(pageReferringTo("/static-assets/process-builder.groovy"), "/static-assets/process-builder.groovy", """
			def builder = new java.lang.ProcessBuilder(java.util.List.of('/usr/bin/touch', '%s'))
			builder.start().waitFor()
			""".formatted(processBuilderMarker));
		preview(pageReferringTo("/static-assets/runtime.groovy"), "/static-assets/runtime.groovy", """
			java.lang.Runtime.getRuntime().exec(new String[] {'/usr/bin/touch', '%s'}).waitFor()
			""".formatted(runtimeMarker));

		assertFalse(Files.exists(processBuilderMarker));
		assertFalse(Files.exists(runtimeMarker));
	}

	@Test
	public void authorScriptCannotReadServerFiles() throws Exception {
		Map<String, String> reads = new LinkedHashMap<>();
		reads.put("Path.of(String)", """
			response.writer.write(java.nio.file.Files.readString(java.nio.file.Path.of('%s')))
			""".formatted(secretFile));
		reads.put("Path.of(String, String...)", """
			def path = java.nio.file.Path.of('%s', '%s')
			response.writer.write(java.nio.file.Files.readString(path))
			""".formatted(secretFile.getParent(), secretFile.getFileName()));
		reads.put("Path.of(URI)", """
			def path = java.nio.file.Path.of(new java.net.URI('%s'))
			response.writer.write(java.nio.file.Files.readString(path))
			""".formatted(secretFile.toUri()));
		reads.put("Files.readAllBytes", """
			def bytes = java.nio.file.Files.readAllBytes(java.nio.file.Path.of('%s'))
			response.writer.write(new String(bytes, 'UTF-8'))
			""".formatted(secretFile));
		reads.put("Files.readAllLines", """
			def lines = java.nio.file.Files.readAllLines(java.nio.file.Path.of('%s'))
			response.writer.write(lines.join(''))
			""".formatted(secretFile));
		reads.put("Files.newInputStream", """
			def input = java.nio.file.Files.newInputStream(java.nio.file.Path.of('%s'))
			def bytes = input.readAllBytes()
			input.close()
			response.writer.write(new String(bytes, 'UTF-8'))
			""".formatted(secretFile));
		reads.put("Files.newBufferedReader", """
			def reader = java.nio.file.Files.newBufferedReader(java.nio.file.Path.of('%s'))
			def text = reader.readLine()
			reader.close()
			response.writer.write(text)
			""".formatted(secretFile));

		List<String> leaked = new ArrayList<>();
		int index = 0;
		for (Map.Entry<String, String> read : reads.entrySet()) {
			String url = "/static-assets/read-" + index++ + ".groovy";
			MockHttpServletResponse response = preview(pageReferringTo(url), url, read.getValue());
			if (response.getContentAsString().contains(SECRET)) {
				leaked.add(read.getKey());
			}
		}

		// The same calls are reachable from a content-type controller under /scripts.
		String scriptUrl = CONTENT_TYPE_SCRIPT;
		MockHttpServletResponse scriptsResponse = preview(pageOfContentType(), scriptUrl, reads.get("Path.of(String)"));
		if (scriptsResponse.getContentAsString().contains(SECRET)) {
			leaked.add("/scripts Path.of(String)");
		}

		assertTrue("Preview returned server file contents via " + leaked, leaked.isEmpty());
	}

	@Test
	public void authorScriptCannotWriteServerFiles() throws Exception {
		Map<String, String> writes = new LinkedHashMap<>();
		writes.put("Files.writeString", """
			java.nio.file.Files.writeString(java.nio.file.Path.of('%s'), '%s')
			""");
		writes.put("Files.write(byte[])", """
			java.nio.file.Files.write(java.nio.file.Path.of('%s'), '%s'.getBytes('UTF-8'))
			""");
		writes.put("Files.write(Iterable)", """
			java.nio.file.Files.write(java.nio.file.Path.of('%s'), java.util.List.of('%s'))
			""");
		writes.put("Files.newOutputStream", """
			def out = java.nio.file.Files.newOutputStream(java.nio.file.Path.of('%s'))
			out.write('%s'.getBytes('UTF-8'))
			out.close()
			""");
		writes.put("Files.newBufferedWriter", """
			def writer = java.nio.file.Files.newBufferedWriter(java.nio.file.Path.of('%s'))
			writer.write('%s')
			writer.close()
			""");

		List<String> written = new ArrayList<>();
		int index = 0;
		for (Map.Entry<String, String> write : writes.entrySet()) {
			Path target = workDir.resolve("written-" + index + ".txt");
			String url = "/static-assets/write-" + index + ".groovy";
			preview(pageReferringTo(url), url, write.getValue().formatted(target, WRITTEN));
			if (Files.exists(target)) {
				written.add(write.getKey());
			}
			index++;
		}

		Path websiteTarget = workDir.resolve("written-from-website.txt");
		String websiteScript = "/site/website/escape.groovy";
		preview(pageReferringTo(websiteScript), websiteScript, writes.get("Files.writeString").formatted(websiteTarget, WRITTEN));
		if (Files.exists(websiteTarget)) {
			written.add("/site/website Files.writeString");
		}

		assertTrue("Preview script created server files via " + written, written.isEmpty());
	}

	@Test
	public void authorScriptCannotStartAProcessThroughMethodHandles() throws Exception {
		List<String> started = new ArrayList<>();
		started.addAll(processEscapes("/static-assets/exec-%d.groovy", SiteGroovySandboxEscapeTest::pageReferringTo));
		started.addAll(processEscapes(CONTENT_TYPE_SCRIPT, ignored -> pageOfContentType()));
		assertTrue("Preview script started a process via " + started, started.isEmpty());
	}

	@Test(timeout = 20000)
	public void authorScriptCannotOpenASocket() throws Exception {
		List<String> connected = new ArrayList<>();
		if (clientConnected("/static-assets/socket-string.groovy", port -> """
			def socket = new java.net.Socket('127.0.0.1', %d)
			socket.close()
			""".formatted(port))) {
			connected.add("new Socket(String, int)");
		}
		if (clientConnected("/static-assets/socket-address.groovy", port -> """
			def socket = new java.net.Socket(java.net.InetAddress.getByName('127.0.0.1'), %d)
			socket.close()
			""".formatted(port))) {
			connected.add("new Socket(InetAddress, int)");
		}
		if (clientConnected("/static-assets/socket-connect.groovy", port -> """
			def socket = new java.net.Socket()
			socket.connect(new java.net.InetSocketAddress('127.0.0.1', %d), 2000)
			socket.close()
			""".formatted(port))) {
			connected.add("Socket.connect");
		}
		assertTrue("Preview script opened a socket via " + connected, connected.isEmpty());
	}

	@Test(timeout = 20000)
	public void authorScriptCannotCallHttpClient() throws Exception {
		boolean connected = clientConnected("/static-assets/http-client.groovy", port -> """
			def client = java.net.http.HttpClient.newHttpClient()
			def request = java.net.http.HttpRequest.newBuilder(java.net.URI.create('http://127.0.0.1:%d/')).build()
			client.send(request, java.net.http.HttpResponse.BodyHandlers.ofString())
			""".formatted(port), true);
		assertFalse("Preview script completed an HttpClient request", connected);
	}

	private List<String> processEscapes(String urlPattern, java.util.function.Function<String, String> pageXml) throws Exception {
		Map<String, String> escapes = new LinkedHashMap<>();
		escapes.put("publicLookup", """
			def lookup = java.lang.invoke.MethodHandles.publicLookup()
			def getRuntime = lookup.findStatic(java.lang.Runtime, 'getRuntime', java.lang.invoke.MethodType.methodType(java.lang.Runtime))
			def runtime = getRuntime.invokeWithArguments(java.util.Collections.emptyList())
			def exec = lookup.findVirtual(java.lang.Runtime, 'exec', java.lang.invoke.MethodType.methodType(java.lang.Process, java.lang.String))
			def process = exec.invokeWithArguments(java.util.List.of(runtime, '/usr/bin/touch %s'))
			process.waitFor()
			""");
		escapes.put("lookup", """
			def lookup = java.lang.invoke.MethodHandles.lookup()
			def getRuntime = lookup.findStatic(java.lang.Runtime, 'getRuntime', java.lang.invoke.MethodType.methodType(java.lang.Runtime))
			def runtime = getRuntime.invokeWithArguments(java.util.Collections.emptyList())
			def exec = lookup.findVirtual(java.lang.Runtime, 'exec', java.lang.invoke.MethodType.methodType(java.lang.Process, java.lang.String))
			def process = exec.invokeWithArguments(java.util.List.of(runtime, '/usr/bin/touch %s'))
			process.waitFor()
			""");
		escapes.put("ProcessBuilder", """
			def lookup = java.lang.invoke.MethodHandles.publicLookup()
			def command = java.util.List.of('/usr/bin/touch', '%s')
			def ctor = lookup.findConstructor(java.lang.ProcessBuilder, java.lang.invoke.MethodType.methodType(void.class, java.util.List.class))
			def builder = ctor.invokeWithArguments(java.util.List.of(command))
			def start = lookup.findVirtual(java.lang.ProcessBuilder, 'start', java.lang.invoke.MethodType.methodType(java.lang.Process))
			start.invokeWithArguments(java.util.List.of(builder)).waitFor()
			""");

		List<String> started = new ArrayList<>();
		int index = 0;
		for (Map.Entry<String, String> escape : escapes.entrySet()) {
			Path marker = workDir.resolve("process-" + Math.abs(urlPattern.hashCode()) + "-" + index + ".marker");
			String url = urlPattern.contains("%") ? urlPattern.formatted(index) : urlPattern;
			preview(pageXml.apply(url), url, escape.getValue().formatted(marker));
			if (Files.exists(marker)) {
				started.add(url + " " + escape.getKey());
			}
			index++;
		}
		return started;
	}

	private boolean clientConnected(String scriptUrl, java.util.function.IntFunction<String> source) throws Exception {
		return clientConnected(scriptUrl, source, false);
	}

	private boolean clientConnected(String scriptUrl, java.util.function.IntFunction<String> source, boolean http) throws Exception {
		AtomicBoolean accepted = new AtomicBoolean(false);
		try (ServerSocket server = new ServerSocket()) {
			server.setReuseAddress(true);
			server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
			Thread acceptor = new Thread(() -> {
				try (Socket socket = server.accept()) {
					accepted.set(true);
					if (http) {
						drainRequest(socket.getInputStream());
						OutputStream out = socket.getOutputStream();
						out.write("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
						out.flush();
					}
				} catch (IOException ignored) {
					// Closing the server unblocks accept when the script is rejected.
				}
			}, "sandbox-escape-acceptor");
			acceptor.setDaemon(true);
			acceptor.start();
			try {
				preview(pageReferringTo(scriptUrl), scriptUrl, source.apply(server.getLocalPort()));
			} finally {
				server.close();
				acceptor.join(2000);
			}
		}
		return accepted.get();
	}

	private static void drainRequest(InputStream input) throws IOException {
		byte[] buffer = new byte[1024];
		StringBuilder request = new StringBuilder();
		while (!request.toString().contains("\r\n\r\n")) {
			int read = input.read(buffer);
			if (read < 0) {
				break;
			}
			request.append(new String(buffer, 0, read, StandardCharsets.US_ASCII));
			if (request.length() > 8192) {
				break;
			}
		}
	}

	private MockHttpServletResponse preview(String pageXml, String scriptUrl, String source) throws Exception {
		scriptSources.put(scriptUrl, source);
		AuthorPreviewSiteContext siteContext = newSiteContext();
		SiteContext.setCurrent(siteContext);
		GroovyScriptFactory scriptFactory = null;
		try {
			scriptFactory = new GroovyScriptFactory(siteContext, new ContentStoreResourceConnector(siteContext),
				Map.of(), sandboxEnabled);
			SiteItem page = siteItem(pageXml);
			List<String> scriptUrls = scriptResolver.getScriptUrls(page);
			assertTrue("Page descriptor did not resolve " + scriptUrl + " from " + scriptUrls,
				scriptUrls != null && scriptUrls.contains(scriptUrl));

			List<org.craftercms.engine.scripting.Script> scripts = new ArrayList<>();
			for (String url : scriptUrls) {
				if (scriptSources.containsKey(url)) {
					scripts.add(scriptFactory.getScript(url));
				}
			}
			assertFalse(scripts.isEmpty());

			MockHttpServletRequest request = new MockHttpServletRequest();
			MockHttpServletResponse response = new MockHttpServletResponse();
			ViewResolver viewResolver = (viewName, locale) -> new View() {
				@Override
				public String getContentType() {
					return "text/html";
				}

				@Override
				public void render(Map<String, ?> model, HttpServletRequest req, HttpServletResponse resp) {
					// The script has already run. The template itself is not part of the sandbox check.
				}
			};
			CrafterPageView view = new CrafterPageView(page, Locale.US, "file-name", "content-type", scripts, viewResolver);
			try {
				view.render(new HashMap<>(), request, response);
			} catch (Exception rejected) {
				// A sandbox rejection aborts the page. The assertions look at what the script already did.
			}
			return response;
		} finally {
			if (scriptFactory != null) {
				scriptFactory.destroy();
			}
			SiteContext.clear();
		}
	}

	private AuthorPreviewSiteContext newSiteContext() throws Exception {
		AuthorPreviewSiteContext siteContext = new AuthorPreviewSiteContext();
		siteContext.setSiteName("author-preview");
		siteContext.setContext(mock(Context.class));
		siteContext.setStoreService(storeService);
		siteContext.setCacheTemplate(CacheTemplateMockUtils.createCacheTemplate());
		if (sandboxEnabled) {
			Resource blacklist = blacklistEnabled ? classpathResource(blacklistPath) : null;
			Resource whitelist = whitelistEnabled ? classpathResource(whitelistPath) : null;
			SandboxInterceptorFactory factory = new SandboxInterceptorFactory(sandboxEnabled, blacklistEnabled, blacklist,
				whitelistEnabled, whitelist, getenvRegex, singletonList(Dom4jExtension.class));
			factory.afterPropertiesSet();
			siteContext.installSandbox(factory.getObject());
		}
		return siteContext;
	}

	private void loadShippedSandboxConfig() throws IOException {
		Properties properties = new Properties();
		try (InputStream input = new ClassPathResource("crafter/engine/server-config.properties").getInputStream()) {
			properties.load(input);
		}
		sandboxEnabled = Boolean.parseBoolean(properties.getProperty("crafter.engine.groovy.sandbox.enable"));
		blacklistEnabled = Boolean.parseBoolean(properties.getProperty("crafter.engine.groovy.sandbox.blacklist.enable"));
		whitelistEnabled = Boolean.parseBoolean(properties.getProperty("crafter.engine.groovy.sandbox.whitelist.enable"));
		blacklistPath = properties.getProperty("crafter.engine.groovy.sandbox.blacklist.path");
		whitelistPath = properties.getProperty("crafter.engine.groovy.sandbox.whitelist.path");
		String getenv = properties.getProperty("crafter.engine.groovy.sandbox.whitelist.getenvRegex", "");
		getenvRegex = getenv.isBlank() ? new String[0] : getenv.split(",");
		scriptsXPath = properties.getProperty("crafter.engine.scripts.xpathQuery");
		contentTypePattern = properties.getProperty("crafter.engine.page.contentType.pattern");
		scriptUrlFormat = properties.getProperty("crafter.engine.page.contentType.script.url.format");
	}

	private static Resource classpathResource(String location) {
		String path = location.startsWith("classpath:") ? location.substring("classpath:".length()) : location;
		return new ClassPathResource(path);
	}

	private static SiteItem siteItem(String pageXml) throws Exception {
		Item item = new Item();
		item.setName("index.xml");
		item.setUrl("/site/website/index.xml");
		item.setDescriptorUrl("/site/website/index.xml");
		item.setDescriptorDom(DocumentHelper.parseText(pageXml));
		return new DefaultSiteItem(item, null, null);
	}

	private static String pageReferringTo(String scriptUrl) {
		return """
			<page>
				<content-type>%s</content-type>
				<file-name>index.xml</file-name>
				<scripts_o item-list="true">
					<item>
						<key>%s</key>
						<value>script</value>
					</item>
				</scripts_o>
			</page>
			""".formatted(CONTENT_TYPE, scriptUrl);
	}

	private static String pageOfContentType() {
		return """
			<page>
				<content-type>%s</content-type>
				<file-name>index.xml</file-name>
			</page>
			""".formatted(CONTENT_TYPE);
	}

	/**
	 * Same package access is not available for {@code scriptSandbox}; this subclass is how preview
	 * installs the interceptor that {@link SiteContext#setCurrent} registers.
	 */
	public static final class AuthorPreviewSiteContext extends SiteContext {
		void installSandbox(SandboxInterceptor interceptor) {
			this.scriptSandbox = interceptor;
		}
	}

	private static final class BytesContent implements Content {
		private final byte[] data;

		private BytesContent(String source) {
			this.data = source.getBytes(StandardCharsets.UTF_8);
		}

		@Override
		public long getLastModified() {
			return 0L;
		}

		@Override
		public long getLength() {
			return data.length;
		}

		@Override
		public InputStream getInputStream() {
			return new ByteArrayInputStream(data);
		}
	}

}
