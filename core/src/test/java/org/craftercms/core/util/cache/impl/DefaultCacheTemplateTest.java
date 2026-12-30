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

import org.craftercms.commons.lang.Callback;
import org.craftercms.core.service.CacheService;
import org.craftercms.core.service.Context;
import org.junit.Before;
import org.junit.Test;
import org.mockito.invocation.InvocationOnMock;
import org.mockito.stubbing.Answer;

import java.util.HashMap;
import java.util.Map;

import static org.craftercms.core.service.CachingOptions.CACHE_OFF_CACHING_OPTIONS;
import static org.craftercms.core.service.CachingOptions.DEFAULT_CACHING_OPTIONS;
import static org.craftercms.core.util.CacheUtils.generateKey;
import static org.junit.Assert.assertEquals;
import static org.mockito.Mockito.*;

/**
 * Class description goes HERE
 *
 * @author Alfonso Vásquez
 */
public class DefaultCacheTemplateTest {

    private static final String RANDOM_KEY_ELEM = "random";

    private DefaultCacheTemplate cacheTemplate;
    private CacheService cache;
    private Callback<Long> cacheTemplateCallback;
    private Context context;

    @Before
    public void setUp() throws Exception {
        setUpTestContext();
        setUpTestCache();
        setUpTestCacheCallback();
        setUpTestCacheTemplate();
    }

    @Test
    public void testTemplate() throws Exception {
        Long time1  = cacheTemplate.getObject(context, DEFAULT_CACHING_OPTIONS, cacheTemplateCallback, RANDOM_KEY_ELEM);

        Thread.sleep(100);

        Long time2 = cacheTemplate.getObject(context, DEFAULT_CACHING_OPTIONS, cacheTemplateCallback, RANDOM_KEY_ELEM);

        assertEquals(time1, time2);

        Object key = generateKey(RANDOM_KEY_ELEM);

        verify(cache, atLeast(2)).get(context, key);
        verify(cache).put(eq(context), eq(key), eq(time1), eq(DEFAULT_CACHING_OPTIONS), any());
    }

    @Test
    public void testCachingOffIgnoresCachedValueAndDoesNotStore() {
        Object key = generateKey(RANDOM_KEY_ELEM);
        when(cache.get(context, key)).thenReturn(-1L);

        Long value = cacheTemplate.getObject(context, CACHE_OFF_CACHING_OPTIONS, () -> 42L, RANDOM_KEY_ELEM);

        assertEquals(Long.valueOf(42L), value);
        verify(cache, never()).get(any(), any());
        verify(cache, never()).put(any(), any(), any(), any(), any());
    }

    @Test
    public void testCachedValueIsUsedWhenOptionsAreNull() {
        Object key = generateKey(RANDOM_KEY_ELEM);
        when(cache.get(context, key)).thenReturn(-1L);

        Long value = cacheTemplate.getObject(context, null, () -> 42L, RANDOM_KEY_ELEM);

        assertEquals(Long.valueOf(-1L), value);
    }

    @Test
    public void testNullOptionsUseDefaultCaching() {
        Object key = generateKey(RANDOM_KEY_ELEM);

        Long value = cacheTemplate.getObject(context, null, () -> 42L, RANDOM_KEY_ELEM);

        assertEquals(Long.valueOf(42L), value);
        verify(cache).put(eq(context), eq(key), eq(42L), eq(DEFAULT_CACHING_OPTIONS), any());
    }

    private void setUpTestContext() {
        context = mock(Context.class);
    }

    private void setUpTestCache() {
        cache = mock(CacheService.class);

        final Map<Object, Object> cache = new HashMap<Object, Object>();

        Answer<Object> getFromCacheAnswer = new Answer<Object>() {
            @Override
            public Object answer(InvocationOnMock invocation) throws Throwable {
                return cache.get(invocation.getArguments()[1]);
            }
        };

        Answer<Void> putInCacheAnswer = new Answer<Void>() {
            @Override
            public Void answer(InvocationOnMock invocation) throws Throwable {
                cache.put(invocation.getArguments()[1], invocation.getArguments()[2]);

                return null;
            }
        };

        Object key = generateKey(RANDOM_KEY_ELEM);

        when(this.cache.get(context, key)).thenAnswer(getFromCacheAnswer);
        doAnswer(putInCacheAnswer).when(this.cache).put(eq(context), eq(key), any(), eq(DEFAULT_CACHING_OPTIONS),
                                                        any());
    }

    private void setUpTestCacheCallback() {
        cacheTemplateCallback = new Callback<Long>() {

            @Override
            public Long execute() {
                return System.currentTimeMillis();
            }

        };
    }

    private void setUpTestCacheTemplate() {
        cacheTemplate = new DefaultCacheTemplate(cache);
    }

}
