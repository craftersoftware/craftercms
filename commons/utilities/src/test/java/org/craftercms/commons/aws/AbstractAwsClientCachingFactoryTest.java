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
package org.craftercms.commons.aws;

import org.craftercms.commons.aws.AbstractAwsClientCachingFactory.ClientLease;
import org.craftercms.commons.config.profiles.aws.S3Profile;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import software.amazon.awssdk.services.s3.S3AsyncClient;

import java.util.ArrayDeque;
import java.util.Queue;

import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

public class AbstractAwsClientCachingFactoryTest {

	private TestS3AsyncClientCachingFactory factory;
	private S3Profile profile;

	@Before
	public void setUp() {
		profile = new S3Profile();
		profile.setProfileId("s3-store");
		profile.setRegion("us-east-1");
		factory = new TestS3AsyncClientCachingFactory();
		factory.afterPropertiesSet();
	}

	@After
	public void tearDown() {
		factory.destroy();
	}

	@Test
	public void idleClientWithoutLeaseIsClosedOnEviction() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		factory.enqueue(client);

		assertSame(client, factory.getClient(profile));
		factory.invalidateAllCache();

		verify(client, times(1)).close();
	}

	@Test
	public void leasedClientIsNotClosedWhileLeaseIsActiveAndClosesOnRelease() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		factory.enqueue(client);

		ClientLease<S3AsyncClient> lease = factory.acquireClient(profile);
		assertSame(client, lease.getClient());

		factory.invalidateAllCache();
		verify(client, never()).close();

		lease.close();
		verify(client, times(1)).close();

		// Closing lease again must be a no-op
		lease.close();
		verify(client, times(1)).close();
	}

	@Test
	public void multipleLeasesDeferCloseUntilLastLeaseReleased() {
		S3AsyncClient client = mock(S3AsyncClient.class);
		factory.enqueue(client);

		ClientLease<S3AsyncClient> lease1 = factory.acquireClient(profile);
		ClientLease<S3AsyncClient> lease2 = factory.acquireClient(profile);
		assertSame(client, lease1.getClient());
		assertSame(client, lease2.getClient());

		factory.invalidateAllCache();
		verify(client, never()).close();

		lease1.close();
		verify(client, never()).close();

		lease2.close();
		verify(client, times(1)).close();
	}

	@Test
	public void acquireAfterEvictionReturnsFreshClientWhileOldLeaseStillActive() {
		S3AsyncClient firstClient = mock(S3AsyncClient.class);
		S3AsyncClient secondClient = mock(S3AsyncClient.class);
		factory.enqueue(firstClient);
		factory.enqueue(secondClient);

		ClientLease<S3AsyncClient> oldLease = factory.acquireClient(profile);
		assertSame(firstClient, oldLease.getClient());

		factory.invalidateAllCache();
		verify(firstClient, never()).close();

		ClientLease<S3AsyncClient> newLease = factory.acquireClient(profile);
		assertSame(secondClient, newLease.getClient());
		assertNotSame(firstClient, newLease.getClient());

		oldLease.close();
		verify(firstClient, times(1)).close();
		verify(secondClient, never()).close();

		newLease.close();
		verify(secondClient, never()).close();
	}

	private static final class TestS3AsyncClientCachingFactory
		extends AbstractAwsClientCachingFactory<S3Profile, S3AsyncClient> {

		private final Queue<S3AsyncClient> clients = new ArrayDeque<>();

		void enqueue(S3AsyncClient client) {
			clients.add(client);
		}

		@Override
		protected S3AsyncClient createClient(S3Profile profile) {
			return clients.remove();
		}
	}
}
