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

package org.craftercms.engine.graphql.impl.fetchers;

import org.junit.Test;
import org.opensearch.client.opensearch._types.query_dsl.Query;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class RegexpFilterGuardTest {

    @Test
    public void acceptsCommonPatterns() {
        for (String pattern : new String[] { ".*foo.*", "/site/website/.*", "[a-z]+[0-9]{2,4}", "(red|green|blue)",
                "\"literal\"", "a\\.b", "prefix-.{0,10}", ".{1,1000}" }) {
            RegexpFilterGuard.validate(pattern);
        }
    }

    @Test
    public void rejectsPatternsThatExpandToLargeAutomata() {
        for (String pattern : new String[] { "(((a){1,40}){1,40}){1,40}", "a{1,40}{1,40}{1,40}",
                "((.{1,40}){1,40}){1,40}", "(a|aa|aaa){1,999}", "\"aaaa\"{1,400}", "(((a+)+)+){1,200}",
                "(()){1,999999}{1,999999}", "a{1,99999999999}", "a".repeat(RegexpFilterGuard.MAX_REGEX_LENGTH + 1) }) {
            assertThrows(pattern, IllegalArgumentException.class, () -> RegexpFilterGuard.validate(pattern));
        }
    }

    @Test
    public void rejectsInvalidPatterns() {
        for (String pattern : new String[] { "(a", "a)", "[a-z", "a{2,1}", "a{x}", "*a", "a\\" }) {
            assertThrows(pattern, IllegalArgumentException.class, () -> RegexpFilterGuard.validate(pattern));
        }
    }

    @Test
    public void queryCarriesLimits() {
        Query query = RegexpFilterGuard.regexpQuery("title_s", ".*foo.*");
        assertEquals("title_s", query.regexp().field());
        assertEquals(".*foo.*", query.regexp().value());
        assertEquals(RegexpFilterGuard.REGEX_FLAGS, query.regexp().flags());
        assertEquals(Integer.valueOf(RegexpFilterGuard.MAX_DETERMINIZED_STATES),
                query.regexp().maxDeterminizedStates());
    }

}
