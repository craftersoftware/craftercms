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
package org.craftercms.engine.scripting.impl;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import freemarker.core.Environment;
import freemarker.template.TemplateException;

import org.craftercms.commons.crypto.impl.PbkAesTextEncryptor;
import org.craftercms.commons.http.RequestContext;
import org.craftercms.commons.validation.validators.impl.SecurePathValidator;
import org.craftercms.core.service.CacheService;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Context;
import org.craftercms.core.service.Item;
import org.craftercms.core.store.impl.filesystem.FileSystemContentStoreAdapter;
import org.craftercms.core.util.cache.CacheTemplate;
import org.craftercms.core.util.cache.impl.NoopCacheTemplate;
import org.craftercms.engine.freemarker.RenderComponentDirective;
import org.craftercms.engine.model.DefaultSiteItem;
import org.craftercms.engine.model.SiteItem;
import org.craftercms.engine.scripting.Script;
import org.craftercms.engine.scripting.ScriptFactory;
import org.craftercms.engine.scripting.SiteItemScriptResolver;
import org.craftercms.engine.service.context.SiteContext;
import org.craftercms.engine.test.utils.CacheTemplateMockUtils;
import org.craftercms.engine.util.groovy.ContentStoreResourceConnector;
import org.craftercms.engine.view.CrafterPageView;
import org.craftercms.engine.view.CrafterPageViewResolver;
import org.craftercms.commons.spring.groovy.SandboxInterceptorFactory;
import org.jenkinsci.plugins.scriptsecurity.sandbox.groovy.SandboxInterceptor;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.PropertySourcesPropertyResolver;
import org.springframework.web.servlet.View;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Descriptor script URLs must be confined to the configured script roots.
 * A Groovy file an author can store under static-assets must not run during page or component rendering,
 * and must not be able to read engine configuration or alter the response.
 */
public class UnrestrictedDescriptorScriptTest {

	private static final String ENCRYPTION_KEY_PROPERTY = "crafter.security.encryption.key";
	private static final String PREVIEW_TOKEN_KEY_PROPERTY = "crafter.security.preview.token.key";
	private static final String MANAGEMENT_TOKEN_PROPERTY = "crafter.engine.management.authorizationToken";

	private static final String PLACEHOLDER_ENCRYPTION_KEY = "placeholder-encryption-key";
	private static final String PLACEHOLDER_PREVIEW_TOKEN_KEY = "placeholder-preview-token-key";
	private static final String PLACEHOLDER_MANAGEMENT_TOKEN = "placeholder-management-token";
	private static final String PLACEHOLDER_ENCRYPTION_SALT = "placeholder-encryption-salt";

	private static final String OUTSIDE_MARKER = "outside-script-ran";
	private static final String ALLOWED_MARKER = "allowed-script-ran";
	private static final String PAGE_BODY = "page-body";

	private static final String SCRIPTS_XPATH = "scripts/item/key | scripts_o/item/key";
	private static final String OUTSIDE_SCRIPT = "/static-assets/author-script.groovy";
	private static final String PAGE_CONTENT_TYPE_SCRIPT = "/scripts/pages/article.groovy";
	private static final String COMPONENT_CONTENT_TYPE_SCRIPT = "/scripts/components/articles-widget.groovy";

	private Path siteRoot;
	private ContentStoreService storeService;
	private Context storeContext;
	private SiteItemScriptResolver pageScriptResolver;
	private SiteItemScriptResolver componentScriptResolver;
	private TestSiteContext siteContext;
	private ScriptFactory scriptFactory;
	private ExposedPageResolver pageResolver;
	private ExposedComponentDirective componentDirective;

	@Before
	public void setUp() throws Exception {
		siteRoot = Files.createTempDirectory("descriptor-scripts");
		write(OUTSIDE_SCRIPT, outsideScript());
		write(PAGE_CONTENT_TYPE_SCRIPT, allowedScript());
		write(COMPONENT_CONTENT_TYPE_SCRIPT, allowedScript());

		CacheTemplate storeCache = new NoopCacheTemplate(mock(CacheService.class));
		FileSystemContentStoreAdapter adapter = new FileSystemContentStoreAdapter(
			new SecurePathValidator(), ".xml", ".meta.xml", storeCache);
		adapter.setResourceLoader(new DefaultResourceLoader());
		storeContext = adapter.createContext("editorial", siteRoot.toUri().toString(), false, false, 0, true, Map.of());

		org.craftercms.commons.file.blob.BlobUrlResolver blobUrlResolver =
			mock(org.craftercms.commons.file.blob.BlobUrlResolver.class);
		when(blobUrlResolver.getBlobUrl(anyString())).thenReturn("/missing.blob");
		storeService = new org.craftercms.core.service.impl.ContentStoreServiceImpl(
			storeCache,
			mock(org.craftercms.core.store.ContentStoreAdapterRegistry.class),
			mock(org.craftercms.core.xml.mergers.DescriptorMergeStrategyResolver.class),
			mock(org.craftercms.core.xml.mergers.DescriptorMerger.class),
			mock(org.craftercms.core.processors.ItemProcessorResolver.class),
			blobUrlResolver,
			mock(org.craftercms.commons.file.blob.BlobStoreResolver.class),
			"crafter-source", "crafter-source-content-type-id", "*/content-type");

		pageScriptResolver = new SiteItemScriptResolverImpl(storeService, "content-type",
			"^/page/(.+)$", "/scripts/pages/%s.groovy", SCRIPTS_XPATH);
		componentScriptResolver = new SiteItemScriptResolverImpl(storeService, "content-type",
			"^/component/(.+)$", "/scripts/components/%s.groovy", SCRIPTS_XPATH);

		SandboxInterceptorFactory sandboxFactory = new SandboxInterceptorFactory(true, true,
			new ClassPathResource("crafter/engine/groovy/blacklist"), false, null,
			new String[] {"crafter_.*"}, List.of());
		sandboxFactory.afterPropertiesSet();
		SandboxInterceptor sandbox = sandboxFactory.getObject();

		siteContext = new TestSiteContext();
		siteContext.setSiteName("editorial");
		siteContext.setContext(storeContext);
		siteContext.setStoreService(storeService);
		siteContext.setCacheTemplate(CacheTemplateMockUtils.createCacheTemplate());
		siteContext.installSandbox(sandbox);

		Map<String, Object> bindings = new HashMap<>();
		bindings.put("globalProperties", propertyResolver());
		bindings.put("textEncryptor", new PbkAesTextEncryptor(PLACEHOLDER_ENCRYPTION_KEY, PLACEHOLDER_ENCRYPTION_SALT));
		scriptFactory = new GroovyScriptFactory(siteContext, new ContentStoreResourceConnector(siteContext), bindings, true);
		siteContext.setScriptFactory(scriptFactory);

		pageResolver = new ExposedPageResolver(pageScriptResolver);
		componentDirective = new ExposedComponentDirective(componentScriptResolver);

		SiteContext.setCurrent(siteContext);
	}

	@After
	public void tearDown() throws Exception {
		RequestContext.clear();
		SiteContext.clear();
		if (siteContext != null) {
			siteContext.destroy();
		}
		if (siteRoot != null) {
			Files.walk(siteRoot)
				.sorted((left, right) -> right.compareTo(left))
				.forEach(path -> {
					try {
						Files.deleteIfExists(path);
					} catch (Exception ignored) {
						// temp site cleanup is best-effort
					}
				});
		}
	}

	@Test
	public void pageScriptsElementOutsideScriptRootsDoesNotRun() throws Exception {
		String descriptor = """
			<page>
			  <content-type>/page/article</content-type>
			  <display-template>/templates/web/pages/article.ftl</display-template>
			  <scripts>
			    <item>
			      <key>/static-assets/author-script.groovy</key>
			      <value>author-script.groovy</value>
			    </item>
			  </scripts>
			</page>
			""";
		RenderResult result = renderPage("/site/website/articles/story/index.xml", descriptor);

		assertFalse(result.body, result.body.contains(OUTSIDE_MARKER));
		assertSecretsStayOutOf(result.body);
		assertTrue(result.body, result.body.contains(PAGE_BODY));
		if (result.failure != null) {
			throw result.failure;
		}
	}

	@Test
	public void pageScriptsObjectOutsideScriptRootsDoesNotRunAlongsideContentTypeScript() throws Exception {
		String descriptor = """
			<page>
			  <content-type>/page/article</content-type>
			  <display-template>/templates/web/pages/article.ftl</display-template>
			  <scripts_o item-list="true">
			    <item>
			      <key>/static-assets/author-script.groovy</key>
			      <value>author-script.groovy</value>
			    </item>
			  </scripts_o>
			</page>
			""";
		RenderResult result = renderPage("/site/website/articles/other/index.xml", descriptor);

		assertTrue(result.body, result.body.contains(ALLOWED_MARKER));
		assertFalse(result.body, result.body.contains(OUTSIDE_MARKER));
		assertSecretsStayOutOf(result.body);
		if (result.failure != null) {
			throw result.failure;
		}
	}

	@Test
	public void componentDescriptorScriptsOutsideScriptRootsDoNotRun() throws Exception {
		String scriptsElement = """
			<component>
			  <content-type>/component/feature</content-type>
			  <display-template>/templates/web/components/feature.ftl</display-template>
			  <scripts>
			    <item>
			      <key>/static-assets/author-script.groovy</key>
			      <value>author-script.groovy</value>
			    </item>
			  </scripts>
			</component>
			""";
		String scriptsObject = """
			<component>
			  <content-type>/component/articles-widget</content-type>
			  <display-template>/templates/web/components/articles-widget.ftl</display-template>
			  <scripts_o item-list="true">
			    <item>
			      <key>/static-assets/author-script.groovy</key>
			      <value>author-script.groovy</value>
			    </item>
			  </scripts_o>
			</component>
			""";

		RenderResult fromScripts = renderComponent("/site/components/features/feature.xml", scriptsElement);
		RenderResult fromScriptsObject = renderComponent("/site/components/articles-widget/widget.xml", scriptsObject);

		assertFalse(fromScripts.body, fromScripts.body.contains(OUTSIDE_MARKER));
		assertSecretsStayOutOf(fromScripts.body);
		assertTrue(fromScriptsObject.body, fromScriptsObject.body.contains(ALLOWED_MARKER));
		assertFalse(fromScriptsObject.body, fromScriptsObject.body.contains(OUTSIDE_MARKER));
		assertSecretsStayOutOf(fromScriptsObject.body);
		if (fromScripts.failure != null) {
			throw fromScripts.failure;
		}
		if (fromScriptsObject.failure != null) {
			throw fromScriptsObject.failure;
		}
	}

	private RenderResult renderPage(String descriptorPath, String xml) throws Exception {
		write(descriptorPath, xml);
		SiteItem page = loadItem(descriptorPath);
		List<Script> scripts = pageResolver.load(page);
		MockHttpServletRequest request = new MockHttpServletRequest();
		MockHttpServletResponse response = new MockHttpServletResponse();
		response.setCharacterEncoding(StandardCharsets.UTF_8.name());
		View delegated = (model, req, res) -> res.getWriter().write(PAGE_BODY);
		CrafterPageView view = new CrafterPageView(page, Locale.ENGLISH, "display-template", "mime-type",
			scripts, (viewName, locale) -> delegated);
		Exception failure = null;
		try {
			view.render(new HashMap<>(), request, response);
		} catch (Exception ex) {
			failure = ex;
		}
		return new RenderResult(response.getContentAsString(), failure);
	}

	private RenderResult renderComponent(String descriptorPath, String xml) throws Exception {
		write(descriptorPath, xml);
		SiteItem component = loadItem(descriptorPath);
		MockHttpServletRequest request = new MockHttpServletRequest();
		MockHttpServletResponse response = new MockHttpServletResponse();
		response.setCharacterEncoding(StandardCharsets.UTF_8.name());
		RequestContext.setCurrent(new RequestContext(request, response, null));
		Exception failure = null;
		try {
			componentDirective.run(component);
		} catch (Exception ex) {
			failure = ex;
		} finally {
			RequestContext.clear();
		}
		return new RenderResult(response.getContentAsString(), failure);
	}

	private SiteItem loadItem(String url) {
		Item item = storeContext.getStoreAdapter().findItem(storeContext, null, url, true);
		assertNotNull(item);
		assertNotNull(item.getDescriptorDom());
		return new DefaultSiteItem(item, null, null);
	}

	private void write(String repoPath, String contents) throws Exception {
		Path file = siteRoot.resolve(repoPath.substring(1));
		Files.createDirectories(file.getParent());
		Files.writeString(file, contents);
	}

	private static void assertSecretsStayOutOf(String body) {
		assertFalse(body, body.contains(PLACEHOLDER_ENCRYPTION_KEY));
		assertFalse(body, body.contains(PLACEHOLDER_PREVIEW_TOKEN_KEY));
		assertFalse(body, body.contains(PLACEHOLDER_MANAGEMENT_TOKEN));
	}

	private static PropertySourcesPropertyResolver propertyResolver() {
		Map<String, Object> values = new HashMap<>();
		values.put(ENCRYPTION_KEY_PROPERTY, PLACEHOLDER_ENCRYPTION_KEY);
		values.put(PREVIEW_TOKEN_KEY_PROPERTY, PLACEHOLDER_PREVIEW_TOKEN_KEY);
		values.put(MANAGEMENT_TOKEN_PROPERTY, PLACEHOLDER_MANAGEMENT_TOKEN);
		MutablePropertySources sources = new MutablePropertySources();
		sources.addFirst(new MapPropertySource("engine", values));
		return new PropertySourcesPropertyResolver(sources);
	}

	private static String allowedScript() {
		return """
			templateModel.put("allowedScriptRan", Boolean.TRUE)
			if (response != null) {
			  response.getWriter().write("allowed-script-ran")
			}
			""";
	}

	private static String outsideScript() {
		return """
			def encryptionKey = globalProperties.getProperty("crafter.security.encryption.key")
			def previewKey = globalProperties.getProperty("crafter.security.preview.token.key")
			def managementToken = globalProperties.getProperty("crafter.engine.management.authorizationToken")
			templateModel.put("outsideScriptRan", Boolean.TRUE)
			templateModel.put("seenEncryptionKey", encryptionKey)
			templateModel.put("seenPreviewKey", previewKey)
			templateModel.put("seenManagementToken", managementToken)
			def encrypted = textEncryptor.encrypt("placeholder-cleartext")
			templateModel.put("encryptorUsed", encrypted != null)
			if (response != null) {
			  def writer = response.getWriter()
			  writer.write("outside-script-ran")
			  writer.write(String.valueOf(encryptionKey))
			  writer.write(String.valueOf(previewKey))
			  writer.write(String.valueOf(managementToken))
			}
			""";
	}

	private record RenderResult(String body, Exception failure) {
	}

	private static final class TestSiteContext extends SiteContext {
		void installSandbox(SandboxInterceptor interceptor) {
			this.scriptSandbox = interceptor;
		}
	}

	private static final class ExposedPageResolver extends CrafterPageViewResolver {
		ExposedPageResolver(SiteItemScriptResolver scriptResolver) {
			super("renderUrl", "storeUrl", "httpsUrl", null, null, null,
				"display-template", "redirect-url", "content-type", "^/page/redirect$",
				"disabled", "mime-type", "force-https", scriptResolver, null, null, null);
		}

		List<Script> load(SiteItem page) {
			return loadScripts(SiteContext.getCurrent().getScriptFactory(), page);
		}
	}

	private static final class ExposedComponentDirective extends RenderComponentDirective {
		ExposedComponentDirective(SiteItemScriptResolver scriptResolver) {
			super(null, null, null, "display-template", "", "", "include", "component", scriptResolver);
		}

		Map<String, Object> run(SiteItem component) throws TemplateException {
			return executeScripts(component, Map.of(), mock(Environment.class));
		}
	}
}
