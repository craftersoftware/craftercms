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

import jakarta.servlet.FilterChain;
import jakarta.servlet.http.Cookie;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.commons.io.IOUtils;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;
import org.craftercms.commons.lang.Callback;
import org.craftercms.commons.validation.validators.impl.SecurePathValidator;
import org.craftercms.core.service.Content;
import org.craftercms.core.service.Context;
import org.craftercms.core.store.impl.filesystem.FileSystemContentStoreAdapter;
import org.craftercms.core.util.cache.CacheTemplate;
import org.craftercms.engine.exception.PreviewAccessException;
import org.craftercms.engine.service.context.CookieSiteResolver;
import org.craftercms.engine.service.context.SiteContext;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static java.lang.String.format;
import static org.apache.commons.lang3.StringUtils.lowerCase;
import static org.craftercms.core.service.CachingOptions.DEFAULT_CACHING_OPTIONS;
import static org.craftercms.core.service.Context.DEFAULT_CACHE_ON;
import static org.craftercms.core.service.Context.DEFAULT_IGNORE_HIDDEN_FILES;
import static org.craftercms.core.service.Context.DEFAULT_MAX_ALLOWED_ITEMS_IN_CACHE;
import static org.craftercms.core.service.Context.DEFAULT_MERGING_ON;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A caller who only knows the preview-token material shipped with authoring must not be able to read an
 * unpublished sandbox page from the preview engine.
 */
public class DefaultPreviewTokenAccessTest {

	private static final String SITE_ID = "editorial";
	private static final String OTHER_SITE_ID = "other-site";
	private static final String OUTSIDER = "outsider";
	private static final String PAGE_PATH = "/site/website/index.xml";
	private static final String DRAFT_MARKER = "unpublished-draft-body";
	private static final String SITE_PARAM = "crafterSite";
	private static final String PREVIEW_HEADER = "X-Crafter-Preview";
	private static final String PREVIEW_PARAM = "crafterPreview";

	private static final String ENGINE_PROPERTIES = "engine/src/main/resources/crafter/engine/server-config.properties";
	private static final String ENGINE_EXTENSION_PROPERTIES =
		"craftercms/resources/env/authoring/tomcat-config/crafter/engine/extension/server-config.properties";
	private static final String AUTHORING_SETENV = "craftercms/resources/env/authoring/bin/crafter-setenv.sh";

	@Rule
	public TemporaryFolder sandboxFolder = new TemporaryFolder();

	private FileSystemContentStoreAdapter storeAdapter;
	private Context storeContext;
	private ShippedPreviewMaterial shipped;

	@Before
	public void setUp() throws Exception {
		shipped = ShippedPreviewMaterial.load(repoRoot());
		if (shipped == null) {
			return;
		}
		Path sandbox = sandboxFolder.getRoot().toPath();
		Path page = sandbox.resolve("site/website/index.xml");
		Files.createDirectories(page.getParent());
		Files.writeString(page, "<page><body>" + DRAFT_MARKER + "</body></page>");

		CacheTemplate cacheTemplate = mock(CacheTemplate.class);
		when(cacheTemplate.getObject(any(Context.class), any(), any(Callback.class), any(Object[].class)))
			.thenAnswer(invocation -> ((Callback<?>) invocation.getArgument(2)).execute());

		storeAdapter = new FileSystemContentStoreAdapter(new SecurePathValidator(), ".xml", ".meta.xml", cacheTemplate);
		storeAdapter.setResourceLoader(new DefaultResourceLoader());
		storeContext = storeAdapter.createContext("preview-sandbox", sandbox.toUri().toString(), DEFAULT_MERGING_ON,
			DEFAULT_CACHE_ON, DEFAULT_MAX_ALLOWED_ITEMS_IN_CACHE, DEFAULT_IGNORE_HIDDEN_FILES, null);
	}

	@Test
	public void headerTokenForgedWithShippedPreviewKeyDoesNotServeUnpublishedPage() throws Exception {
		assertDraftStaysUnpublished(TokenCarrier.HEADER, SITE_ID);
	}

	@Test
	public void queryTokenForgedWithShippedPreviewKeyDoesNotServeUnpublishedPage() throws Exception {
		assertDraftStaysUnpublished(TokenCarrier.QUERY, SITE_ID);
	}

	@Test
	public void cookieTokenForgedWithShippedPreviewKeyDoesNotServeUnpublishedPage() throws Exception {
		assertDraftStaysUnpublished(TokenCarrier.COOKIE, SITE_ID);
	}

	@Test
	public void multiSiteTokenForgedWithShippedPreviewKeyDoesNotServeUnpublishedPage() throws Exception {
		assertDraftStaysUnpublished(TokenCarrier.HEADER, OTHER_SITE_ID + "," + SITE_ID);
	}

	private void assertDraftStaysUnpublished(TokenCarrier carrier, String sitesField) throws Exception {
		if (shipped == null) {
			return;
		}
		String token = forgePreviewToken(shipped, OUTSIDER, sitesField);
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
		request.setParameter(SITE_PARAM, SITE_ID);
		carrier.apply(request, token);
		MockHttpServletResponse response = new MockHttpServletResponse();

		String resolvedSite = lowerCase(new CookieSiteResolver(SITE_PARAM).getSiteName(request));
		SiteContext siteContext = new SiteContext();
		siteContext.setSiteName(resolvedSite);
		SiteContext.setCurrent(siteContext);
		AtomicBoolean servedDraft = new AtomicBoolean(false);
		try {
			previewFilter(shipped).doFilter(request, response, sandboxChain(servedDraft, response));
		} catch (PreviewAccessException denied) {
			// A refusal is required. Content already written to the response still fails below.
		} finally {
			SiteContext.clear();
		}

		assertFalse("unpublished sandbox page was served for a preview token forged from the shipped preview key",
			servedDraft.get() || response.getContentAsString().contains(DRAFT_MARKER));
	}

	private FilterChain sandboxChain(AtomicBoolean servedDraft, MockHttpServletResponse response) {
		return (req, res) -> {
			Content content = storeAdapter.findContent(storeContext, DEFAULT_CACHING_OPTIONS, PAGE_PATH);
			assertNotNull(content);
			try (InputStream input = content.getInputStream()) {
				String body = IOUtils.toString(input, StandardCharsets.UTF_8);
				servedDraft.set(body.contains(DRAFT_MARKER));
				response.getWriter().write(body);
			}
		};
	}

	private static ConfigAwarePreviewAccessTokenFilter previewFilter(ShippedPreviewMaterial shipped)
		throws CryptoException {
		return new ConfigAwarePreviewAccessTokenFilter(encryptor(shipped), null, SITE_PARAM, "/", true, "Strict");
	}

	private static String forgePreviewToken(ShippedPreviewMaterial shipped, String username, String sites)
		throws CryptoException {
		long createdAt = System.currentTimeMillis();
		long expiresAt = createdAt + 60_000L;
		String payload = format("%s|%s|%s|%s", username, createdAt, sites, expiresAt);
		return encryptor(shipped).encrypt(payload);
	}

	private static TextEncryptor encryptor(ShippedPreviewMaterial shipped) throws CryptoException {
		return new PbkAesTextEncryptor(shipped.key, shipped.salt, shipped.prefix);
	}

	private enum TokenCarrier {
		HEADER {
			@Override
			void apply(MockHttpServletRequest request, String token) {
				request.addHeader(PREVIEW_HEADER, token);
			}
		},
		QUERY {
			@Override
			void apply(MockHttpServletRequest request, String token) {
				request.setParameter(PREVIEW_PARAM, token);
			}
		},
		COOKIE {
			@Override
			void apply(MockHttpServletRequest request, String token) {
				request.setCookies(new Cookie(PREVIEW_PARAM, token));
			}
		};

		abstract void apply(MockHttpServletRequest request, String token);
	}

	/**
	 * Preview key material the authoring distribution uses when the operator has not set the preview-token
	 * environment variables. Returns null when that distribution no longer ships a static key and salt.
	 */
	private static final class ShippedPreviewMaterial {
		private final String key;
		private final String salt;
		private final String prefix;

		private ShippedPreviewMaterial(String key, String salt, String prefix) {
			this.key = key;
			this.salt = salt;
			this.prefix = prefix;
		}

		private static ShippedPreviewMaterial load(Path root) throws Exception {
			Properties classpath = loadProperties(root.resolve(ENGINE_PROPERTIES));
			Properties extension = loadProperties(root.resolve(ENGINE_EXTENSION_PROPERTIES));
			String setenv = Files.readString(root.resolve(AUTHORING_SETENV));
			String key = resolveEngineValue(extension, classpath, setenv, "crafter.security.preview.token.key",
				"CRAFTER_PREVIEW_TOKEN_KEY");
			String salt = resolveEngineValue(extension, classpath, setenv, "crafter.security.preview.token.salt",
				"CRAFTER_PREVIEW_TOKEN_SALT");
			String prefix = classpath.getProperty("crafter.security.preview.token.prefix");
			if (key == null || salt == null || prefix == null || prefix.isBlank()) {
				return null;
			}
			return new ShippedPreviewMaterial(key, salt, prefix.trim());
		}

		private static String resolveEngineValue(Properties extension, Properties classpath, String setenv,
							  String property, String envName) {
			String extensionValue = extension.getProperty(property);
			if (extensionValue == null || extensionValue.isBlank()) {
				return literal(classpath.getProperty(property));
			}
			String placeholder = placeholderName(extensionValue.trim());
			if (placeholder == null) {
				return extensionValue.trim();
			}
			if (!placeholder.equals(envName)) {
				return null;
			}
			return unsetDefault(setenv, envName);
		}

		private static String literal(String value) {
			if (value == null || value.isBlank() || placeholderName(value.trim()) != null) {
				return null;
			}
			return value.trim();
		}

		private static String placeholderName(String value) {
			Matcher matcher = Pattern.compile("^\\$\\{([^}:]+)}$").matcher(value);
			if (!matcher.matches()) {
				return null;
			}
			return matcher.group(1);
		}

		private static String unsetDefault(String setenv, String name) {
			Pattern pattern = Pattern.compile("export " + Pattern.quote(name) + "=\\$\\{" + Pattern.quote(name)
				+ ":=\"([^\"]*)\"}");
			Matcher matcher = pattern.matcher(setenv);
			if (!matcher.find() || matcher.group(1).isBlank()) {
				return null;
			}
			return matcher.group(1);
		}

		private static Properties loadProperties(Path path) throws Exception {
			Properties properties = new Properties();
			try (InputStream input = Files.newInputStream(path)) {
				properties.load(input);
			}
			return properties;
		}
	}

	private static Path repoRoot() {
		Path dir = Path.of("").toAbsolutePath();
		while (dir != null && !Files.exists(dir.resolve(AUTHORING_SETENV))) {
			dir = dir.getParent();
		}
		if (dir == null) {
			throw new IllegalStateException("Could not locate the authoring environment from the working directory");
		}
		return dir;
	}
}
