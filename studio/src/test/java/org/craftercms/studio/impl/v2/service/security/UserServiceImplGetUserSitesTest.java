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

package org.craftercms.studio.impl.v2.service.security;

import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v2.dal.Group;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.security.NormalizedGroup;
import org.craftercms.studio.api.v1.service.security.SecurityService;
import org.craftercms.studio.api.v2.service.security.internal.GroupServiceInternal;
import org.craftercms.studio.api.v2.service.security.internal.UserServiceInternal;
import org.craftercms.studio.api.v2.service.site.SitesService;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Tests for {@link UserServiceImpl#getUserSites(long, String)} when some sites are
 * partially deleted or otherwise broken.
 */
@RunWith(MockitoJUnitRunner.class)
public class UserServiceImplGetUserSitesTest {

    private static final String USERNAME = "jdoe";
    private static final String HEALTHY_SITE = "healthy-site";
    private static final String OTHER_HEALTHY_SITE = "other-healthy-site";
    private static final String BROKEN_SITE = "broken-site";

    @Mock
    private UserServiceInternal userServiceInternal;

    @Mock
    private SitesService siteService;

    @Mock
    private GroupServiceInternal groupServiceInternal;

    @Mock
    private SecurityService securityService;

    @InjectMocks
    private UserServiceImpl userService;

    @Before
    public void setup() throws Exception {
        // Regular (non system admin) user belonging to the "author" group
        lenient().when(userServiceInternal.getUserGroups(-1, USERNAME)).thenReturn(List.of(group("author")));
        lenient().when(securityService.isSystemAdmin(USERNAME)).thenReturn(false);
        lenient().when(groupServiceInternal.getSiteGroups(HEALTHY_SITE)).thenReturn(List.of(new NormalizedGroup("author")));
        lenient().when(groupServiceInternal.getSiteGroups(OTHER_HEALTHY_SITE)).thenReturn(List.of(new NormalizedGroup("author")));
    }

    private static Group group(String name) {
        Group group = new Group();
        group.setGroupName(name);
        return group;
    }

    private static Site site(String siteId, String state) {
        Site site = new Site();
        site.setSiteId(siteId);
        site.setSiteUuid(siteId + "-uuid");
        site.setName(siteId);
        site.setState(state);
        return site;
    }

    private List<String> getUserSiteIds() throws Exception {
        return userService.getUserSites(-1, USERNAME).stream()
                .map(org.craftercms.studio.model.Site::getSiteId)
                .toList();
    }

    @Test
    public void returnsHealthySitesTest() throws Exception {
        when(siteService.getAllSites()).thenReturn(List.of(
                site(HEALTHY_SITE, Site.State.READY),
                site(OTHER_HEALTHY_SITE, Site.State.READY)));

        assertEquals(List.of(HEALTHY_SITE, OTHER_HEALTHY_SITE), getUserSiteIds());
    }

    @Test
    public void skipsSiteWhoseGroupsCannotBeLoadedTest() throws Exception {
        when(siteService.getAllSites()).thenReturn(List.of(
                site(HEALTHY_SITE, Site.State.READY),
                site(BROKEN_SITE, Site.State.READY),
                site(OTHER_HEALTHY_SITE, Site.State.READY)));
        when(groupServiceInternal.getSiteGroups(BROKEN_SITE))
                .thenThrow(new ServiceLayerException("Unable to get role mappings config for site '" + BROKEN_SITE + "'"));

        assertEquals(List.of(HEALTHY_SITE, OTHER_HEALTHY_SITE), getUserSiteIds());
    }

    @Test
    public void skipsSitesInDeletingOrDeletedStateTest() throws Exception {
        when(siteService.getAllSites()).thenReturn(List.of(
                site(HEALTHY_SITE, Site.State.READY),
                site("deleting-site", Site.State.DELETING),
                site("deleted-site", Site.State.DELETED),
                site(OTHER_HEALTHY_SITE, Site.State.READY)));
        // Even if the configuration of a site being deleted is still readable, it must not be listed
        lenient().when(groupServiceInternal.getSiteGroups("deleting-site")).thenReturn(List.of(new NormalizedGroup("author")));
        lenient().when(groupServiceInternal.getSiteGroups("deleted-site")).thenReturn(List.of(new NormalizedGroup("author")));

        assertEquals(List.of(HEALTHY_SITE, OTHER_HEALTHY_SITE), getUserSiteIds());
        verify(groupServiceInternal, never()).getSiteGroups("deleting-site");
        verify(groupServiceInternal, never()).getSiteGroups("deleted-site");
    }

    @Test
    public void skipsDeletingSiteWithMissingRepositoryForSystemAdminTest() throws Exception {
        when(securityService.isSystemAdmin(USERNAME)).thenReturn(true);
        when(siteService.getAllSites()).thenReturn(List.of(
                site(HEALTHY_SITE, Site.State.READY),
                site(BROKEN_SITE, Site.State.DELETING)));
        lenient().when(groupServiceInternal.getSiteGroups(BROKEN_SITE))
                .thenThrow(new ServiceLayerException("Unable to get role mappings config for site '" + BROKEN_SITE + "'"));

        assertEquals(List.of(HEALTHY_SITE), getUserSiteIds());
    }

    @Test
    public void skipsSiteWhoseGroupsLookupThrowsRuntimeExceptionTest() throws Exception {
        when(siteService.getAllSites()).thenReturn(List.of(
                site(HEALTHY_SITE, Site.State.READY),
                site(BROKEN_SITE, Site.State.READY),
                site(OTHER_HEALTHY_SITE, Site.State.READY)));
        when(groupServiceInternal.getSiteGroups(BROKEN_SITE))
                .thenThrow(new IllegalStateException("Unexpected error loading groups for site '" + BROKEN_SITE + "'"));

        assertEquals(List.of(HEALTHY_SITE, OTHER_HEALTHY_SITE), getUserSiteIds());
    }
}
