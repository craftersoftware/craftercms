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

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.cache.RemovalListener;
import com.google.common.cache.RemovalNotification;
import org.craftercms.commons.config.profiles.aws.AbstractAwsProfile;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.InitializingBean;
import software.amazon.awssdk.awscore.AwsClient;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.S3Client;

import java.util.IdentityHashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Factory class that creates AWS clients based on {@link AbstractAwsProfile}s. It also caches the clients so
 * instead of creating a new client for the same profile, it will reuse a previous client. Clients that haven't been
 * used for a while will be evicted from the cache and shutdown.
 *
 * <p>
 * <strong>WARNING: </strong> the {@link AbstractAwsProfile}s that you pass to
 * {@link #getClient(AbstractAwsProfile)} should implement equals and hash code methods that take into account
 * most of the properties, so that the clients are cached correctly.
 * </p>
 *
 * @author avasquez
 */
public abstract class AbstractAwsClientCachingFactory<P extends AbstractAwsProfile, C extends AwsClient>
	implements InitializingBean, DisposableBean, RemovalListener<P, C> {

	private static final Logger logger = LoggerFactory.getLogger(S3ClientCachingFactory.class);

	public static final int DEFAULT_SHUTDOWN_CLIENT_AFTER_IDLE_SECS = 900;

	private int shutdownClientAfterIdleSecs;
	private Cache<P, C> cache;
	private final ScheduledExecutorService evictionService;
	private final Map<C, ClientRef> clientRefs = new IdentityHashMap<>();

	public AbstractAwsClientCachingFactory() {
		shutdownClientAfterIdleSecs = DEFAULT_SHUTDOWN_CLIENT_AFTER_IDLE_SECS;
		evictionService = Executors.newSingleThreadScheduledExecutor();
	}

	public void setShutdownClientAfterIdleSecs(int shutdownClientAfterIdleSecs) {
		this.shutdownClientAfterIdleSecs = shutdownClientAfterIdleSecs;
	}

	@Override
	public void onRemoval(RemovalNotification<P, C> notification) {
		shutdownClient(notification);
	}

	@Override
	public void destroy() {
		logger.info("Shutting down {}", getClass().getSimpleName());

		evictionService.shutdownNow();

		if (cache != null) {
			cache.invalidateAll();
			cache.cleanUp();
		}
	}

	@Override
	public void afterPropertiesSet() {
		cache = CacheBuilder.newBuilder()
			.removalListener(this)
			.expireAfterAccess(shutdownClientAfterIdleSecs, TimeUnit.SECONDS)
			.build();

		// Schedule eviction of expired items every minute
		evictionService.scheduleAtFixedRate(cache::cleanUp, 1, 1, TimeUnit.MINUTES);
	}

	public C getClient(P profile) {
		var client = cache.getIfPresent(profile);
		if (client == null) {
			synchronized (cache) {
				// Check again, just in case the element was added by another concurrent thread
				client = cache.getIfPresent(profile);
				if (client == null) {
					logger.info("Creating client for {}", profile);

					client = createClient(profile);
					// Track the client before it is cached so that an eviction can never find it untracked
					synchronized (clientRefs) {
						clientRefs.put(client, new ClientRef());
					}
					cache.put(profile, client);
				}
			}
		}

		return client;
	}

	/**
	 * Acquires a leased reference to the cached client for {@code profile}. While at least one lease is active,
	 * cache eviction will defer calling {@link AwsClient#close()} until the last active lease is closed.
	 *
	 * @param profile the AWS profile
	 * @return a {@link ClientLease} that must be closed when the operation finishes
	 */
	public ClientLease<C> acquireClient(P profile) {
		while (true) {
			C client = getClient(profile);
			// The ref is registered when the client is created and removed once it is closed, so never create one here:
			// a missing ref means the client was already evicted and closed
			ClientRef ref = getRef(client);
			if (ref == null) {
				continue;
			}
			synchronized (ref) {
				if (ref.evicted || ref.closed) {
					// Evicted concurrently before the lease was acquired; retry to obtain a fresh client
					continue;
				}
				ref.activeLeases++;
				return new ClientLease<>(client, () -> releaseClient(profile, client, ref));
			}
		}
	}

	protected void shutdownClient(RemovalNotification<P, C> notification) {
		C client = notification.getValue();
		if (!(client instanceof S3Client || client instanceof S3AsyncClient)) {
			removeRef(client);
			return;
		}
		ClientRef ref = getRef(client);
		if (ref == null) {
			closeClient(notification.getKey(), client);
			return;
		}
		boolean shouldClose;
		int remainingLeases;
		synchronized (ref) {
			ref.evicted = true;
			remainingLeases = ref.activeLeases;
			shouldClose = !ref.closed && remainingLeases == 0;
			if (shouldClose) {
				ref.closed = true;
			}
		}
		if (shouldClose) {
			removeRef(client);
			closeClient(notification.getKey(), client);
		} else {
			logger.info("Deferring shutdown of AWS client for {} while {} lease(s) are active",
				notification.getKey(), remainingLeases);
		}
	}

	private void releaseClient(P profile, C client, ClientRef ref) {
		boolean shouldClose = false;
		synchronized (ref) {
			if (ref.activeLeases > 0) {
				ref.activeLeases--;
			}
			if (ref.evicted && !ref.closed && ref.activeLeases == 0) {
				ref.closed = true;
				shouldClose = true;
			}
		}
		if (shouldClose) {
			removeRef(client);
			logger.info("Shutting down evicted AWS client for {} after last active lease was released", profile);
			client.close();
		} else if (cache != null) {
			// Refresh the cache idle timer after a long-running leased operation completes
			cache.getIfPresent(profile);
		}
	}

	private void closeClient(P profile, C client) {
		logger.info("Shutting down AWS client for {}", profile);
		client.close();
	}

	private ClientRef getRef(C client) {
		synchronized (clientRefs) {
			return clientRefs.get(client);
		}
	}

	private void removeRef(C client) {
		synchronized (clientRefs) {
			clientRefs.remove(client);
		}
	}

	int trackedClientCount() {
		synchronized (clientRefs) {
			return clientRefs.size();
		}
	}

	void cleanUpCache() {
		if (cache != null) {
			cache.cleanUp();
		}
	}

	void invalidateAllCache() {
		if (cache != null) {
			cache.invalidateAll();
			cache.cleanUp();
		}
	}

	protected abstract C createClient(P profile);

	private static final class ClientRef {
		int activeLeases;
		boolean evicted;
		boolean closed;
	}

	/**
	 * Auto-closeable lease on a cached AWS client that prevents idle eviction from closing the client while in use.
	 */
	public static final class ClientLease<C extends AwsClient> implements AutoCloseable {

		private final C client;
		private final Runnable onClose;
		private final AtomicBoolean closed = new AtomicBoolean(false);

		private ClientLease(C client, Runnable onClose) {
			this.client = client;
			this.onClose = onClose;
		}

		/**
		 * Creates a no-op lease for a client not managed by a caching factory.
		 */
		public static <C extends AwsClient> ClientLease<C> unmanaged(C client) {
			return new ClientLease<>(client, () -> {});
		}

		public C getClient() {
			return client;
		}

		@Override
		public void close() {
			if (closed.compareAndSet(false, true)) {
				onClose.run();
			}
		}
	}

}
