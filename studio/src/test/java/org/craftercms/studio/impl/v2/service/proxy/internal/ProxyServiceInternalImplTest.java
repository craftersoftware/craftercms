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

package org.craftercms.studio.impl.v2.service.proxy.internal;

import jakarta.servlet.http.Cookie;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.util.Set;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_PREVIEW_AUTHORIZATION_TOKEN;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_PREVIEW_PROTECTED_URLS;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

public class ProxyServiceInternalImplTest {

	private RestTemplate restTemplate;
	private ProxyServiceInternalImpl proxy;

	@Before
	public void setUp() {
		StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
		when(studioConfiguration.getProperty(CONFIGURATION_MANAGEMENT_PREVIEW_AUTHORIZATION_TOKEN))
			.thenReturn("engine-token-value");
		when(studioConfiguration.getProperty(CONFIGURATION_MANAGEMENT_PREVIEW_PROTECTED_URLS))
			.thenReturn("/api/1/monitoring/log.json,/api/1/site/cache/clear.json");

		ServicesConfig servicesConfig = mock(ServicesConfig.class);
		when(servicesConfig.getAuthoringUrl("editorial")).thenReturn("http://localhost:8080");

		restTemplate = mock(RestTemplate.class);
		when(restTemplate.exchange(any(URI.class), any(HttpMethod.class), any(HttpEntity.class), eq(Object.class)))
			.thenReturn(ResponseEntity.ok("ok"));

		proxy = new ProxyServiceInternalImpl(studioConfiguration, servicesConfig, restTemplate);
	}

	@Test
	public void proxyEngineReplacesSiteSelectorsInQueryHeaderAndCookie() throws Exception {
		MockHttpServletRequest request = request("/studio/engine/site/website/index.xml",
			"crafterSite=other&site=other&foo=a%26b");
		request.addHeader("X-Crafter-Site", "other");
		request.addHeader("Host", "evil.example");
		request.setCookies(new Cookie("crafterSite", "other"), new Cookie("theme", "dark"));

		proxy.proxyEngine(null, "editorial", request);

		URI uri = capturedUri();
		assertEquals(Set.of("foo=a%26b", "site=editorial", "crafterSite=editorial"),
			Set.of(uri.getRawQuery().split("&")));

		HttpHeaders headers = capturedEntity().getHeaders();
		assertEquals("editorial", headers.getFirst("X-Crafter-Site"));
		assertNull(headers.getFirst(HttpHeaders.HOST));
		assertEquals("theme=dark; crafterSite=editorial", headers.getFirst(HttpHeaders.COOKIE));
	}

	@Test
	public void caseVariantSiteParameterNamesAreReplacedByTheAuthorizedSite() throws Exception {
		MockHttpServletRequest request = request("/studio/engine/site/website/index.xml",
			"CrafterSite=other&SITE=other&CRAFTERSITE=other&Site=other&foo=1&bar=2&bar=3");

		proxy.proxyEngine(null, "editorial", request);

		URI uri = capturedUri();
		assertEquals(Set.of("foo=1", "bar=2", "bar=3", "site=editorial", "crafterSite=editorial"),
			Set.of(uri.getRawQuery().split("&")));
	}

	@Test
	public void ignoredCookiesAreNotForwarded() throws Exception {
		MockHttpServletRequest request = request("/studio/engine/site/website/index.xml", null);
		request.setCookies(new Cookie("JSESSIONID", "abc"), new Cookie("XSRF-TOKEN", "x"),
			new Cookie("CrafterSite", "other"), new Cookie("foo", "bar"));

		proxy.proxyEngine(null, "editorial", request);

		assertEquals("foo=bar; crafterSite=editorial",
			capturedEntity().getHeaders().getFirst(HttpHeaders.COOKIE));
	}

	@Test
	public void formPostParametersAreNotCopiedIntoTheForwardedQuery() throws Exception {
		MockHttpServletRequest request = request("/studio/engine/site/website/index.xml", "foo=1&&bar=2");
		request.setMethod("POST");
		request.setContentType("application/x-www-form-urlencoded");
		request.addParameter("bodyField", "bodyValue");
		request.addParameter("crafterSite", "other");

		proxy.proxyEngine(null, "editorial", request);

		URI uri = capturedUri();
		assertEquals(Set.of("foo=1", "bar=2", "site=editorial", "crafterSite=editorial"),
			Set.of(uri.getRawQuery().split("&")));
	}

	@Test
	public void proxyEngineNeverAttachesManagementTokenEvenForProtectedUrl() throws Exception {
		MockHttpServletRequest request = request("/studio/engine/api/1/monitoring/log.json", "token=client-token");

		proxy.proxyEngine(null, "editorial", request);

		URI uri = capturedUri();
		assertFalse(uri.getRawQuery().contains("token="));
	}

	@Test
	public void getSiteLogEventsAttachesManagementTokenForProtectedUrl() throws Exception {
		MockHttpServletRequest request = request("/studio/engine/api/1/monitoring/log.json", "token=client-token");

		proxy.getSiteLogEvents(null, "editorial", request);

		URI uri = capturedUri();
		assertTrue(Set.of(uri.getRawQuery().split("&")).contains("token=engine-token-value"));
		assertFalse(uri.getRawQuery().contains("client-token"));
	}

	private MockHttpServletRequest request(String uri, String queryString) {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", uri);
		request.setContextPath("/studio");
		request.setQueryString(queryString);
		return request;
	}

	private URI capturedUri() {
		ArgumentCaptor<URI> captor = ArgumentCaptor.forClass(URI.class);
		verify(restTemplate).exchange(captor.capture(), any(HttpMethod.class), any(HttpEntity.class), eq(Object.class));
		return captor.getValue();
	}

	@SuppressWarnings("unchecked")
	private HttpEntity<Object> capturedEntity() {
		ArgumentCaptor<HttpEntity<Object>> captor = ArgumentCaptor.forClass(HttpEntity.class);
		verify(restTemplate).exchange(any(URI.class), any(HttpMethod.class), captor.capture(), eq(Object.class));
		return captor.getValue();
	}
}
