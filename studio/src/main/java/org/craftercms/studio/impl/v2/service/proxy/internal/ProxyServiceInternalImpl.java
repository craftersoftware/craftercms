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

import org.apache.commons.lang3.StringUtils;
import org.craftercms.commons.proxy.ProxyUtils;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v2.service.proxy.ProxyService;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.UriUtils;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.beans.ConstructorProperties;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_PREVIEW_AUTHORIZATION_TOKEN;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_MANAGEMENT_PREVIEW_PROTECTED_URLS;
import static org.craftercms.studio.controller.rest.v2.RequestMappingConstants.PROXY_ENGINE;

/**
 * Default internal implementation for {@link ProxyService}.
 */
public class ProxyServiceInternalImpl implements ProxyService {

	/**
	 * Request parameter and cookie Engine uses to resolve the current site.
	 */
	private static final String CRAFTER_SITE = "crafterSite";
	private static final String CRAFTER_SITE_HEADER = "X-Crafter-Site";
	private static final String SITE_PARAM = "site";
	private static final String TOKEN_PARAM = "token";

	protected final StudioConfiguration studioConfiguration;

	protected final ServicesConfig servicesConfig;

	protected final RestTemplate restTemplate;

	@ConstructorProperties({"studioConfiguration", "servicesConfig"})
	public ProxyServiceInternalImpl(final StudioConfiguration studioConfiguration, final ServicesConfig servicesConfig) {
		this(studioConfiguration, servicesConfig, new RestTemplate());
	}

	ProxyServiceInternalImpl(final StudioConfiguration studioConfiguration, final ServicesConfig servicesConfig,
				 final RestTemplate restTemplate) {
		this.studioConfiguration = studioConfiguration;
		this.servicesConfig = servicesConfig;
		this.restTemplate = restTemplate;
	}

	/**
	 * Callers must have checked that the current user can monitor {@code siteId}; this is the only
	 * path that may attach the engine management token.
	 */
	@Override
	public ResponseEntity<Object> getSiteLogEvents(final String body,
						       final String siteId,
						       final HttpServletRequest request) throws URISyntaxException {
		return proxy(body, siteId, request, requiresManagementToken(request));
	}

	/**
	 * Generic preview proxy. The engine management token is never attached here.
	 */
	@Override
	@Valid
	public ResponseEntity<Object> proxyEngine(final String body, final String siteId,
						  final HttpServletRequest request) throws URISyntaxException {
		return proxy(body, siteId, request, false);
	}

	protected ResponseEntity<Object> proxy(final String body, final String siteId, final HttpServletRequest request,
					       final boolean sendManagementToken) throws URISyntaxException {
		URI uri = getProxyRequestUri(siteId, request, sendManagementToken);
		HttpEntity<Object> httpEntity = new HttpEntity<>(body, getProxyRequestHeaders(siteId, request));
		try {
			ResponseEntity response = restTemplate.exchange(uri, HttpMethod.valueOf(request.getMethod()), httpEntity, Object.class);
			return new ResponseEntity<>(response.getBody(), getProxyResponseHeaders(response), response.getStatusCode());
		} catch (HttpStatusCodeException e) {
			return ResponseEntity.status(e.getStatusCode())
				.headers(e.getResponseHeaders())
				.body(e.getResponseBodyAsString());
		}
	}

	private boolean requiresManagementToken(HttpServletRequest request) {
		return getEngineProtectedUrls().contains(getProxyPath(request));
	}

	/**
	 * Returns the request path sending to proxy server (internal engine server)
	 * @param request the current request from Studio
	 * @return proxy path
	 */
	private String getProxyPath(HttpServletRequest request) {
		String requestUrl = request.getRequestURI();
		String proxiedUrl = StringUtils.replace(requestUrl, request.getContextPath(), StringUtils.EMPTY);
		proxiedUrl = StringUtils.replace(proxiedUrl, PROXY_ENGINE, StringUtils.EMPTY);

		return proxiedUrl;
	}

	/**
	 * Returns the request URI sending to proxy server (internal engine server)
	 * @param siteId the current site id
	 * @param request the current request from Studio
	 * @param sendManagementToken whether to attach the management token query parameter
	 * @return proxying URI object
	 * @throws URISyntaxException if there are exceptions while forming the URI
	 */
	private URI getProxyRequestUri(String siteId, HttpServletRequest request, boolean sendManagementToken) throws URISyntaxException {
		String proxyPath = getProxyPath(request);
		URI uri = new URI(getAuthoringUrl(siteId));
		UriComponentsBuilder uriComponentsBuilder = UriComponentsBuilder.fromUri(uri)
			.path(proxyPath)
			.query(buildForwardedQuery(siteId, request));
		if (sendManagementToken) {
			uriComponentsBuilder = uriComponentsBuilder.queryParam(TOKEN_PARAM, getEngineManagementTokenValue());
		}
		uri = uriComponentsBuilder.build(true).toUri();

		return uri;
	}

	/**
	 * Rebuilds the forwarded query string from the decoded query string parameters, leaving out the management token
	 * and any {@code site} or {@code crafterSite} parameter (regardless of case), then appends the checked site id.
	 * Only the query string is read, so form POST body fields are not copied.
	 */
	private String buildForwardedQuery(String siteId, HttpServletRequest request) {
		StringBuilder query = new StringBuilder();
		String queryString = request.getQueryString();
		if (queryString != null) {
			for (String pair : queryString.split("&")) {
				if (pair.isEmpty()) {
					continue;
				}
				int separator = pair.indexOf('=');
				String name = URLDecoder.decode(separator < 0 ? pair : pair.substring(0, separator), UTF_8);
				if (TOKEN_PARAM.equalsIgnoreCase(name) || SITE_PARAM.equalsIgnoreCase(name)
					|| CRAFTER_SITE.equalsIgnoreCase(name)) {
					continue;
				}
				String value = separator < 0 ? null : URLDecoder.decode(pair.substring(separator + 1), UTF_8);
				appendQueryParam(query, name, value);
			}
		}
		appendQueryParam(query, SITE_PARAM, siteId);
		appendQueryParam(query, CRAFTER_SITE, siteId);
		return query.toString();
	}

	private static void appendQueryParam(StringBuilder query, String name, String value) {
		if (query.length() > 0) {
			query.append('&');
		}
		query.append(UriUtils.encodeQueryParam(name, UTF_8));
		if (value != null) {
			query.append('=').append(UriUtils.encodeQueryParam(value, UTF_8));
		}
	}

	/**
	 * Returns headers which should be passed to the proxy server (internal engine server)
	 * @param siteId the authorized site id; Engine resolves the site from it only
	 * @param request the current request from Studio
	 * @return headers sending to proxy server
	 */
	private HttpHeaders getProxyRequestHeaders(String siteId, HttpServletRequest request) {
		HttpHeaders headers = new HttpHeaders();
		Enumeration<String> headerNames = request.getHeaderNames();
		// Skip Host here so the HTTP client sets it from the Engine URL.
		while (headerNames.hasMoreElements()) {
			String headerName = headerNames.nextElement();
			if (!ProxyUtils.IGNORE_REQUEST_HEADERS.contains(headerName.toLowerCase())
				&& !headerName.equalsIgnoreCase(HttpHeaders.COOKIE)
				&& !headerName.equalsIgnoreCase(HttpHeaders.HOST)
				&& !headerName.equalsIgnoreCase(CRAFTER_SITE_HEADER)) {
				headers.set(headerName, request.getHeader(headerName));
			}
		}
		headers.set(CRAFTER_SITE_HEADER, siteId);

		// rebuild cookie headers to remove ignored list of cookies
		headers.set(HttpHeaders.COOKIE, getProxyCookieHeader(siteId, request));

		return headers;
	}

	/**
	 * Same as {@link ProxyUtils#getProxyCookieHeader(HttpServletRequest)}, with any {@code crafterSite}
	 * cookie replaced by the authorized site id.
	 */
	private String getProxyCookieHeader(String siteId, HttpServletRequest request) {
		String cookies = ProxyUtils.getProxyCookieHeader(request, List.of(CRAFTER_SITE));
		String siteCookie = CRAFTER_SITE + '=' + siteId;
		return StringUtils.isEmpty(cookies) ? siteCookie : cookies + "; " + siteCookie;
	}

	/**
	 * Returns headers sending back Studio from proxy server (internal engine server)
	 * @param response the response to Studio
	 * @return headers object send back to Studio
	 */
	private HttpHeaders getProxyResponseHeaders(ResponseEntity response) {
		HttpHeaders headers = new HttpHeaders();
		// https://www.rfc-editor.org/rfc/rfc9112#name-transfer-encoding
		// A sender MUST NOT apply the chunked transfer coding more than once to a message body
		response.getHeaders().forEach((key, value) -> {
			if (!key.equals(HttpHeaders.TRANSFER_ENCODING)) {
				headers.addAll(key, value);
			}
		});

		return headers;
	}

	/**
	 * Returns the full authoring url used for preview
	 */
	protected String getAuthoringUrl(String siteId) {
		return servicesConfig.getAuthoringUrl(siteId);
	}

	/**
	 * Returns the management token for preview
	 */
	protected String getEngineManagementTokenValue() {
		return studioConfiguration.getProperty(CONFIGURATION_MANAGEMENT_PREVIEW_AUTHORIZATION_TOKEN);
	}

	/**
	 * Returns the list of preview URLs that require the management token
	 */
	protected List<String> getEngineProtectedUrls() {
		return Arrays.asList(
			studioConfiguration.getProperty(CONFIGURATION_MANAGEMENT_PREVIEW_PROTECTED_URLS).split("\\s*,\\s*"));
	}
}
