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
import software.amazon.awssdk.awscore.AwsClient;
import software.amazon.awssdk.services.s3.S3AsyncClient;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.ArrayDeque;
import java.util.Queue;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.doAnswer;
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

	private static class TestS3AsyncClientCachingFactory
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

	@Test
	public void concurrentAcquireAndEvictionNeverLeasesClosedClientAndDoesNotLeakRefs() throws Exception {
		Set<S3AsyncClient> closedClients = ConcurrentHashMap.newKeySet();
		AtomicInteger created = new AtomicInteger();
		TestS3AsyncClientCachingFactory concurrentFactory = new TestS3AsyncClientCachingFactory() {
			@Override
			protected S3AsyncClient createClient(S3Profile profile) {
				S3AsyncClient client = mock(S3AsyncClient.class);
				doAnswer(invocation -> {
					closedClients.add(client);
					return null;
				}).when(client).close();
				created.incrementAndGet();
				return client;
			}
		};
		concurrentFactory.afterPropertiesSet();

		int workers = 6;
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
		AtomicBoolean leasedClosedClient = new AtomicBoolean();
		AtomicInteger leases = new AtomicInteger();
		AtomicReference<Throwable> error = new AtomicReference<>();
		ExecutorService pool = Executors.newFixedThreadPool(workers + 1);
		CountDownLatch start = new CountDownLatch(1);
		try {
			List<Future<?>> tasks = new ArrayList<>();
			for (int i = 0; i < workers; i++) {
				tasks.add(pool.submit(() -> {
					try {
						start.await();
						while (System.nanoTime() < deadline) {
							try (ClientLease<S3AsyncClient> lease = concurrentFactory.acquireClient(profile)) {
								leases.incrementAndGet();
								if (closedClients.contains(lease.getClient())) {
									leasedClosedClient.set(true);
								}
							}
						}
					} catch (Throwable t) {
						error.compareAndSet(null, t);
					}
					return null;
				}));
			}
			tasks.add(pool.submit(() -> {
				try {
					start.await();
					while (System.nanoTime() < deadline) {
						concurrentFactory.invalidateAllCache();
						Thread.yield();
					}
				} catch (Throwable t) {
					error.compareAndSet(null, t);
				}
				return null;
			}));
			start.countDown();
			for (Future<?> task : tasks) {
				task.get(30, TimeUnit.SECONDS);
			}

			assertNull("Worker failed", error.get());
			assertTrue("Expected leases to be acquired", leases.get() > 0);
			assertTrue("Expected evictions to recreate clients", created.get() > 1);
			assertTrue("A lease was handed out for a client that was already closed", !leasedClosedClient.get());

			// Every client still leased is released, so only the cached client may remain tracked
			concurrentFactory.invalidateAllCache();
			assertEquals("Leaked client refs after eviction", 0, concurrentFactory.trackedClientCount());
		} finally {
			pool.shutdownNow();
			concurrentFactory.destroy();
		}
	}

	@Test
	public void getClientRegistersRefAndNonS3ClientRefIsRemovedOnEviction() {
		TestNonS3ClientCachingFactory nonS3Factory = new TestNonS3ClientCachingFactory();
		nonS3Factory.afterPropertiesSet();
		try {
			AwsClient client = mock(AwsClient.class);
			nonS3Factory.client = client;

			assertSame(client, nonS3Factory.getClient(profile));
			assertEquals(1, nonS3Factory.trackedClientCount());

			nonS3Factory.invalidateAllCache();
			assertEquals("Non-S3 client ref leaked after eviction", 0, nonS3Factory.trackedClientCount());
			verify(client, never()).close();
		} finally {
			nonS3Factory.destroy();
		}
	}

	private static final class TestNonS3ClientCachingFactory
		extends AbstractAwsClientCachingFactory<S3Profile, AwsClient> {

		private AwsClient client;

		@Override
		protected AwsClient createClient(S3Profile profile) {
			return client;
		}
	}
}
