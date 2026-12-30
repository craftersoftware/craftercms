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

package org.craftercms.studio.impl.v2.service.notification;

import org.apache.commons.lang3.tuple.Pair;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v1.to.EmailMessageQueueTo;
import org.craftercms.studio.api.v1.to.EmailMessageTO;
import org.craftercms.studio.api.v1.to.EmailMessageTemplateTO;
import org.craftercms.studio.api.v1.to.NotificationConfigTO;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import org.junit.Before;
import org.junit.Test;

import java.util.List;

import static org.craftercms.studio.api.v2.utils.StudioConfiguration.NOTIFICATION_TIMEZONE;
import static org.junit.Assert.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

public class NotificationServiceImplTest {

    private static final String SITE = "test";
    private static final String KEY = "test";

    private NotificationConfigTO notificationConfig;
    private EmailMessageQueueTo emailMessages;
    private NotificationServiceImpl notificationService;

    @Before
    public void setUp() {
        notificationConfig = new NotificationConfigTO();
        emailMessages = new EmailMessageQueueTo();

        StudioConfiguration studioConfiguration = mock(StudioConfiguration.class);
        when(studioConfiguration.getProperty(NOTIFICATION_TIMEZONE)).thenReturn("EST");

        notificationService = new NotificationServiceImpl() {
            @Override
            protected NotificationConfigTO getNotificationConfig(String site) {
                return notificationConfig;
            }
        };
        notificationService.setStudioConfiguration(studioConfiguration);
        notificationService.setServicesConfig(mock(ServicesConfig.class));
        notificationService.setEmailMessages(emailMessages);
        notificationService.init();
    }

    @Test
    public void queuesTheEmailWhenTheTemplateRenders() {
        notify("Hello ${name}", "Hi ${name}");
        List<EmailMessageTO> queued = emailMessages.getAll();
        assertEquals(1, queued.size());
        assertEquals("Hello John", queued.get(0).getSubject());
        assertEquals("Hi John", queued.get(0).getContent());
    }

    @Test
    public void doesNotQueueTheEmailWhenTheBodyFailsToRender() {
        notify("Hello ${name}", "Hi ${missing}");
        assertEquals(0, emailMessages.size());
    }

    @Test
    public void doesNotQueueTheEmailWhenTheSubjectFailsToRender() {
        notify("Hello ${missing}", "Hi ${name}");
        assertEquals(0, emailMessages.size());
    }

    @SuppressWarnings("unchecked")
    private void notify(String subject, String body) {
        notificationConfig.getEmailMessageTemplates().put(KEY, new EmailMessageTemplateTO(subject, body));
        notificationService.notify(SITE, List.of("user@example.com"), KEY, Pair.<String, Object>of("name", "John"));
    }

}
