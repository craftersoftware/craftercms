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
package org.craftercms.engine.util.spring.security;

import java.util.List;

import jakarta.servlet.FilterChain;

import org.junit.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.web.header.HeaderWriter;
import org.springframework.security.web.header.writers.CacheControlHeadersWriter;
import org.springframework.security.web.header.writers.HstsHeaderWriter;
import org.springframework.security.web.header.writers.XContentTypeOptionsHeaderWriter;
import org.springframework.security.web.header.writers.frameoptions.XFrameOptionsHeaderWriter;
import org.springframework.security.web.header.writers.frameoptions.XFrameOptionsHeaderWriter.XFrameOptionsMode;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/**
 * Unit tests for {@link ConditionalHeaderWriterFilter}.
 */
public class ConditionalHeaderWriterFilterTest {

	private static final String CACHE_CONTROL = "Cache-Control";
	private static final String PRAGMA = "Pragma";
	private static final String EXPIRES = "Expires";
	private static final String X_FRAME_OPTIONS = "X-Frame-Options";
	private static final String X_CONTENT_TYPE_OPTIONS = "X-Content-Type-Options";
	private static final String STRICT_TRANSPORT_SECURITY = "Strict-Transport-Security";

	private static final List<HeaderWriter> HEADER_WRITERS = List.of(
		new CacheControlHeadersWriter(),
		new HstsHeaderWriter(),
		new XFrameOptionsHeaderWriter(XFrameOptionsMode.SAMEORIGIN),
		new XContentTypeOptionsHeaderWriter()
	);

	@Test
	public void testDisabledFilterDoesNotWriteSecurityHeaders() throws Exception {
		ConditionalHeaderWriterFilter filter = new ConditionalHeaderWriterFilter(false, HEADER_WRITERS);
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
		MockHttpServletResponse response = new MockHttpServletResponse();
		FilterChain filterChain = mock(FilterChain.class);

		filter.doFilter(request, response, filterChain);

		assertNull(response.getHeader(CACHE_CONTROL));
		assertNull(response.getHeader(PRAGMA));
		assertNull(response.getHeader(EXPIRES));
		assertNull(response.getHeader(X_FRAME_OPTIONS));
		assertNull(response.getHeader(X_CONTENT_TYPE_OPTIONS));
		assertNull(response.getHeader(STRICT_TRANSPORT_SECURITY));
		verify(filterChain).doFilter(request, response);
	}

	@Test
	public void testEnabledFilterWritesSecurityHeaders() throws Exception {
		ConditionalHeaderWriterFilter filter = new ConditionalHeaderWriterFilter(true, HEADER_WRITERS);
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
		MockHttpServletResponse response = new MockHttpServletResponse();
		FilterChain filterChain = mock(FilterChain.class);

		filter.doFilter(request, response, filterChain);

		assertEquals("no-cache, no-store, max-age=0, must-revalidate", response.getHeader(CACHE_CONTROL));
		assertEquals("no-cache", response.getHeader(PRAGMA));
		assertEquals("0", response.getHeader(EXPIRES));
		assertEquals("SAMEORIGIN", response.getHeader(X_FRAME_OPTIONS));
		assertEquals("nosniff", response.getHeader(X_CONTENT_TYPE_OPTIONS));
		verify(filterChain).doFilter(request, response);
	}

	@Test
	public void testEnabledFilterWritesHstsOnSecureRequests() throws Exception {
		ConditionalHeaderWriterFilter filter = new ConditionalHeaderWriterFilter(true, HEADER_WRITERS);
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
		request.setSecure(true);
		MockHttpServletResponse response = new MockHttpServletResponse();
		FilterChain filterChain = mock(FilterChain.class);

		filter.doFilter(request, response, filterChain);

		assertEquals("max-age=31536000 ; includeSubDomains", response.getHeader(STRICT_TRANSPORT_SECURITY));
		verify(filterChain).doFilter(request, response);
	}

	@Test
	public void testDisabledFilterPreservesExistingResponseHeaders() throws Exception {
		ConditionalHeaderWriterFilter filter = new ConditionalHeaderWriterFilter(false, HEADER_WRITERS);
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
		MockHttpServletResponse response = new MockHttpServletResponse();
		response.setHeader(CACHE_CONTROL, "max-age=60");
		response.setHeader("X-Custom-Header", "keep-me");
		FilterChain filterChain = mock(FilterChain.class);

		filter.doFilter(request, response, filterChain);

		assertEquals("max-age=60", response.getHeader(CACHE_CONTROL));
		assertEquals("keep-me", response.getHeader("X-Custom-Header"));
		assertNull(response.getHeader(X_FRAME_OPTIONS));
		assertNull(response.getHeader(X_CONTENT_TYPE_OPTIONS));
		verify(filterChain).doFilter(request, response);
	}

	@Test
	public void testDisabledFilterDoesNotWriteHeadersOnSecureRequests() throws Exception {
		ConditionalHeaderWriterFilter filter = new ConditionalHeaderWriterFilter(false, HEADER_WRITERS);
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/");
		request.setSecure(true);
		MockHttpServletResponse response = new MockHttpServletResponse();
		FilterChain filterChain = mock(FilterChain.class);

		filter.doFilter(request, response, filterChain);

		assertNull(response.getHeader(STRICT_TRANSPORT_SECURITY));
		assertNull(response.getHeader(CACHE_CONTROL));
		assertNull(response.getHeader(X_FRAME_OPTIONS));
		verify(filterChain).doFilter(request, response);
	}

}
