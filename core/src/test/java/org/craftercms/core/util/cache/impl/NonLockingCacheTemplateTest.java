/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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
package org.craftercms.core.util.cache.impl;

import org.craftercms.core.service.CacheService;
import org.craftercms.core.service.CachingOptions;
import org.craftercms.core.service.Context;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * @author joseross
 */
@RunWith(MockitoJUnitRunner.class)
public class NonLockingCacheTemplateTest {

    public static final String CACHE_KEY = "test";

    public static final String CACHE_VALUE = "Hello";

    @Mock
    private Context context;

    @Mock
    private CacheService cacheService;

    @InjectMocks
    private NonLockingCacheTemplate cacheTemplate;

    @Test
    public void testCacheIsNotUsed() {
        cacheTemplate.lockByKey = spy(cacheTemplate.lockByKey);

        cacheTemplate.getObject(context, () -> CACHE_VALUE, CACHE_KEY);

        verify(cacheService, times(2)).get(eq(context), eq(List.of(CACHE_KEY).toString()));
        verify(cacheTemplate.lockByKey, never()).lock(any());
        verify(cacheTemplate.lockByKey, never()).unlock(any());
    }

	@Test
	public void testCachingOffIgnoresCachedValueAndDoesNotStore() {
		lenient().when(cacheService.get(eq(context), any())).thenReturn("stale");

		String value = cacheTemplate.getObject(context, CachingOptions.CACHE_OFF_CACHING_OPTIONS,
			() -> CACHE_VALUE, CACHE_KEY);

		assertEquals(CACHE_VALUE, value);
		verify(cacheService, never()).get(any(), any());
		verify(cacheService, never()).put(any(), any(), any(), any(), any());
	}

	@Test
	public void testNullOptionsUseDefaultCaching() {
		String value = cacheTemplate.getObject(context, null, () -> CACHE_VALUE, CACHE_KEY);

		assertEquals(CACHE_VALUE, value);
		verify(cacheService).put(eq(context), eq(List.of(CACHE_KEY).toString()), eq(CACHE_VALUE),
			eq(CachingOptions.DEFAULT_CACHING_OPTIONS), any());
	}

}
