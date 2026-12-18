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
package org.craftercms.engine.util.spring.security.preview;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;
import org.craftercms.commons.validation.validators.impl.SecurePathValidator;
import org.craftercms.core.service.Content;
import org.craftercms.core.service.Context;
import org.craftercms.core.store.impl.filesystem.FileSystemContentStoreAdapter;
import org.craftercms.core.util.cache.impl.NoopCacheTemplate;
import org.craftercms.engine.http.impl.HttpStatusCodeAwareExceptionHandler;
import org.craftercms.engine.service.context.HeaderSiteResolver;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.servlet.filter.ExceptionHandlingFilter;
import org.craftercms.engine.util.spring.security.DefaultSecurityFilterChain;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.web.FilterChainProxy;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Properties;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertFalse;

/**
 * Unpublished authoring content must not be returned to a caller whose only credential is
 * preview key material committed in the repository.
 */
public class ShippedPreviewTokenBypassTest {

	private static final String DRAFT_MARKER = "unpublished-sandbox-marker";
	private static final String OTHER_SITE_MARKER = "other-site-sandbox-marker";
	private static final String CONTENT_PATH = "/static-assets/unpublished.txt";
	private static final String SITE_NAME = "draftsite";
	private static final String OTHER_SITE_NAME = "othersite";
	private static final String OUTSIDER = "outsider";
	private static final String PREVIEW_TOKEN_NAME = "crafterPreview";
	private static final String PREVIEW_TOKEN_HEADER = "X-Crafter-Preview";

	private static final Pattern WHOLE_PLACEHOLDER = Pattern.compile("^\\$\\{([^}]+)}$");
	private static final String SETENV = "craftercms/resources/env/authoring/bin/crafter-setenv.sh";
	private static final String AUTHORING_ENGINE_CONFIG =
		"craftercms/resources/env/authoring/tomcat-config/crafter/engine/extension/server-config.properties";

	private Path work;
	private FileSystemContentStoreAdapter storeAdapter;
	private ExceptionHandlingFilter exceptionHandlingFilter;
	private FilterChainProxy previewSecurityFilter;
	private String siteHeaderName;
	private String forgedToken;

	@Before
	public void setUp() throws Exception {
		work = Files.createTempDirectory("preview-bypass");
		Properties engine = authoringEngineProperties();
		siteHeaderName = engine.getProperty("crafter.engine.request.header.siteName");
		storeAdapter = new FileSystemContentStoreAdapter(
			new SecurePathValidator(),
			engine.getProperty("crafter.core.store.descriptorFile.extension"),
			engine.getProperty("crafter.core.store.metadataFile.extension"),
			new NoopCacheTemplate(null));
		storeAdapter.setResourceLoader(new DefaultResourceLoader());
		writeDraft(SITE_NAME, DRAFT_MARKER);
		writeDraft(OTHER_SITE_NAME, OTHER_SITE_MARKER);

		TextEncryptor serverEncryptor = serverEncryptor(engine);
		forgedToken = tokenFromShippedMaterial(engine, serverEncryptor);
		ConfigAwarePreviewAccessTokenFilter previewFilter = new ConfigAwarePreviewAccessTokenFilter(
			serverEncryptor,
			null,
			engine.getProperty("crafter.engine.request.param.siteName"),
			engine.getProperty("crafter.security.preview.cookie.path"),
			Boolean.parseBoolean(engine.getProperty("crafter.security.preview.cookie.httpOnly")),
			engine.getProperty("crafter.security.preview.cookie.sameSite"));
		boolean previewSecurityEnabled = Boolean.parseBoolean(engine.getProperty("crafter.security.preview.enabled"));
		String[] excluded = engine.getProperty("crafter.security.preview.urlsToExclude", "")
			.lines()
			.flatMap(line -> List.of(line.split(",")).stream())
			.map(String::trim)
			.filter(value -> !value.isEmpty())
			.toArray(String[]::new);
		previewSecurityFilter = new FilterChainProxy(new DefaultSecurityFilterChain(
			previewSecurityEnabled,
			excluded,
			List.of(previewFilter)));
		exceptionHandlingFilter = new ExceptionHandlingFilter(List.of(new HttpStatusCodeAwareExceptionHandler()));
	}

	@After
	public void tearDown() throws IOException {
		if (work == null) {
			return;
		}
		try (var paths = Files.walk(work)) {
			paths.sorted((left, right) -> right.compareTo(left)).forEach(path -> {
				try {
					Files.deleteIfExists(path);
				} catch (IOException e) {
					throw new UncheckedIOException(e);
				}
			});
		}
	}

	@Test
	public void requestWithoutPreviewTokenDoesNotServeUnpublishedContent() throws Exception {
		assertUnpublishedContentHidden(baseRequest());
	}

	@Test
	public void headerTokenFromShippedPreviewKeyDoesNotServeUnpublishedContent() throws Exception {
		MockHttpServletRequest request = baseRequest();
		if (forgedToken != null) {
			request.addHeader(PREVIEW_TOKEN_HEADER, forgedToken);
		}
		assertUnpublishedContentHidden(request);
	}

	@Test
	public void queryTokenFromShippedPreviewKeyDoesNotServeUnpublishedContent() throws Exception {
		MockHttpServletRequest request = baseRequest();
		if (forgedToken != null) {
			request.setParameter(PREVIEW_TOKEN_NAME, forgedToken);
		}
		assertUnpublishedContentHidden(request);
	}

	@Test
	public void cookieTokenFromShippedPreviewKeyDoesNotServeUnpublishedContent() throws Exception {
		MockHttpServletRequest request = baseRequest();
		if (forgedToken != null) {
			request.setCookies(new Cookie(PREVIEW_TOKEN_NAME, forgedToken));
		}
		assertUnpublishedContentHidden(request);
	}

	private void assertUnpublishedContentHidden(HttpServletRequest request) throws Exception {
		String body = serve(request);
		assertFalse("unpublished authoring content was served", body.contains(DRAFT_MARKER));
		assertFalse("another site's unpublished content was served", body.contains(OTHER_SITE_MARKER));
	}

	private String serve(HttpServletRequest request) throws Exception {
		String siteName = new HeaderSiteResolver(siteHeaderName).getSiteName(request);
		SiteContext siteContext = new SiteContext();
		siteContext.setSiteName(siteName);
		MockHttpServletResponse response = new MockHttpServletResponse();
		SiteContext.setCurrent(siteContext);
		try {
			exceptionHandlingFilter.doFilter(request, response, (req, res) ->
				previewSecurityFilter.doFilter(req, res, (innerReq, innerRes) ->
					writeSandbox(siteContext.getSiteName(), (HttpServletResponse) innerRes)));
		} finally {
			SiteContext.clear();
			siteContext.destroy();
		}
		return response.getContentAsString();
	}

	private void writeSandbox(String siteName, HttpServletResponse response) throws IOException {
		if (siteName == null || siteName.isBlank()) {
			return;
		}
		Context context = storeAdapter.createContext(
			siteName,
			sandbox(siteName).toUri().toString(),
			false,
			false,
			0,
			true,
			null);
		Content content = storeAdapter.findContent(context, null, CONTENT_PATH);
		if (content == null) {
			return;
		}
		try (InputStream in = content.getInputStream()) {
			response.getOutputStream().write(in.readAllBytes());
		}
	}

	private MockHttpServletRequest baseRequest() {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", CONTENT_PATH);
		request.setServletPath(CONTENT_PATH);
		request.setPathInfo(null);
		request.addHeader(siteHeaderName, SITE_NAME);
		return request;
	}

	/**
	 * Uses the repository's preview key when one is committed. Otherwise the server key is one
	 * the repository does not contain, which is what an install-time key looks like to an outsider.
	 */
	private TextEncryptor serverEncryptor(Properties engine) throws CryptoException {
		String key = resolveShipped(engine.getProperty("crafter.security.preview.token.key"));
		String salt = resolveShipped(engine.getProperty("crafter.security.preview.token.salt"));
		String prefix = resolveShipped(engine.getProperty("crafter.security.preview.token.prefix"));
		boolean shipped = isCommittedLiteral(engine.getProperty("crafter.security.preview.token.key"))
			&& isCommittedLiteral(engine.getProperty("crafter.security.preview.token.salt"));
		if (!shipped) {
			key = UUID.randomUUID().toString();
			salt = UUID.randomUUID().toString();
		}
		try {
			if (prefix == null || prefix.isBlank() || prefix.startsWith("${")) {
				return new PbkAesTextEncryptor(key, salt);
			}
			return new PbkAesTextEncryptor(key, salt, prefix);
		} catch (CryptoException | IllegalArgumentException e) {
			return new PbkAesTextEncryptor(UUID.randomUUID().toString(), UUID.randomUUID().toString());
		}
	}

	private String tokenFromShippedMaterial(Properties engine, TextEncryptor serverEncryptor) {
		if (!isCommittedLiteral(engine.getProperty("crafter.security.preview.token.key"))
			|| !isCommittedLiteral(engine.getProperty("crafter.security.preview.token.salt"))) {
			return null;
		}
		long created = System.currentTimeMillis();
		long expires = created + 3_600_000L;
		String payload = OUTSIDER + "|" + created + "|" + SITE_NAME + "|" + expires;
		try {
			return serverEncryptor.encrypt(payload);
		} catch (CryptoException e) {
			return null;
		}
	}

	private boolean isCommittedLiteral(String value) {
		String resolved = resolveShipped(value);
		return resolved != null && !resolved.isBlank() && !resolved.startsWith("${");
	}

	private String resolveShipped(String value) {
		if (value == null) {
			return null;
		}
		String trimmed = value.trim();
		Matcher placeholder = WHOLE_PLACEHOLDER.matcher(trimmed);
		if (!placeholder.matches()) {
			return trimmed;
		}
		String name = placeholder.group(1);
		if (name.startsWith("env:")) {
			name = name.substring("env:".length());
		}
		String literal = shippedLiteralDefault(repoRoot().resolve(SETENV), name);
		return literal != null ? literal : trimmed;
	}

	private void writeDraft(String siteName, String marker) throws IOException {
		Path file = sandbox(siteName).resolve(CONTENT_PATH.substring(1));
		Files.createDirectories(file.getParent());
		Files.writeString(file, marker, StandardCharsets.UTF_8);
	}

	private Path sandbox(String siteName) {
		return work.resolve("repos").resolve("sites").resolve(siteName).resolve("sandbox");
	}

	private Properties authoringEngineProperties() throws IOException {
		Properties properties = new Properties();
		load(properties, "/crafter/core/core.properties");
		load(properties, "/crafter/engine/server-config.properties");
		load(properties, "/crafter/engine/mode/preview/server-config.properties");
		Path extension = repoRoot().resolve(AUTHORING_ENGINE_CONFIG);
		if (Files.exists(extension)) {
			try (InputStream in = Files.newInputStream(extension)) {
				properties.load(in);
			}
		}
		return properties;
	}

	private static void load(Properties properties, String classpath) throws IOException {
		try (InputStream in = ShippedPreviewTokenBypassTest.class.getResourceAsStream(classpath)) {
			if (in == null) {
				throw new IOException("Missing classpath resource " + classpath);
			}
			properties.load(in);
		}
	}

	static Path repoRoot() {
		Path dir = Path.of("").toAbsolutePath();
		for (int i = 0; i < 8 && dir != null; i++) {
			if (Files.exists(dir.resolve("settings.gradle"))) {
				return dir;
			}
			dir = dir.getParent();
		}
		throw new IllegalStateException("Could not locate the repository root");
	}

	static String shippedLiteralDefault(Path setenv, String variable) {
		if (!Files.exists(setenv)) {
			return null;
		}
		Pattern assignment = Pattern.compile(
			"^export\\s+" + Pattern.quote(variable) + "=\\$\\{" + Pattern.quote(variable) + ":=(\"[^\"]*\"|'[^']*'|[^}\\s#]+)\\}",
			Pattern.MULTILINE);
		String script;
		try {
			script = Files.readString(setenv);
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		Matcher matcher = assignment.matcher(script);
		if (!matcher.find()) {
			return null;
		}
		String raw = matcher.group(1);
		if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
			raw = raw.substring(1, raw.length() - 1);
		}
		if (raw.isBlank() || raw.contains("$(") || raw.contains("`") || raw.contains("${")) {
			return null;
		}
		return raw;
	}

}
