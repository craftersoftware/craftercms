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

package org.craftercms.engine.service.context;

import java.nio.file.Path;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ForkJoinPool;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import io.methvin.watcher.DirectoryWatcher;
import org.craftercms.commons.concurrency.locks.LockByKey;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.mockito.ArgumentCaptor;
import org.mockito.MockedStatic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.RETURNS_SELF;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

public class SiteContextManagerPreviewWatcherTest {

	@Rule
	public TemporaryFolder temp = new TemporaryFolder();

	private SiteContextManager manager;

	@Before
	public void setUp() throws Exception {
		SiteContextFactory contextFactory = mock(SiteContextFactory.class);
		when(contextFactory.resolveRootFolderPath(any())).thenReturn(temp.getRoot().getAbsolutePath());
		manager = new SiteContextManager(contextFactory, mock(SiteContextFactory.class), mock(SiteListResolver.class),
			false, mock(Executor.class), "default", 1, 0L, 1,
			true, new String[]{""}, new String[0], 1, 1, mock(LockByKey.class));
	}

	@After
	public void tearDown() {
		manager.destroy();
	}

	@Test
	public void previewWatchersUseDedicatedDaemonExecutor() throws Exception {
		DirectoryWatcher first = mock(DirectoryWatcher.class);
		DirectoryWatcher second = mock(DirectoryWatcher.class);
		register("first", first);
		register("second", second);

		ArgumentCaptor<Executor> captor = ArgumentCaptor.forClass(Executor.class);
		verify(first).watchAsync(captor.capture());
		Executor executor = captor.getValue();
		verify(second).watchAsync(executor);
		verify(first, never()).watchAsync();
		verify(second, never()).watchAsync();
		assertNotSame(ForkJoinPool.commonPool(), executor);

		AtomicReference<Thread> thread = new AtomicReference<>();
		CountDownLatch started = new CountDownLatch(1);
		CountDownLatch release = new CountDownLatch(1);
		CountDownLatch interrupted = new CountDownLatch(1);
		executor.execute(() -> {
			thread.set(Thread.currentThread());
			started.countDown();
			try {
				release.await();
			} catch (InterruptedException e) {
				interrupted.countDown();
				Thread.currentThread().interrupt();
			}
		});
		try {
			assertTrue(started.await(5, TimeUnit.SECONDS));
			assertEquals("site-preview-watcher-1", thread.get().getName());
			assertTrue(thread.get().isDaemon());
			assertFalse(thread.get().isVirtual());

			manager.destroy();

			assertTrue(((ExecutorService) executor).isShutdown());
			assertTrue(interrupted.await(5, TimeUnit.SECONDS));
			assertTrue(((ExecutorService) executor).awaitTermination(5, TimeUnit.SECONDS));
			verify(first).close();
			verify(second).close();
			assertTrue(manager.directoryWatcherRegistry.isEmpty());
		} finally {
			release.countDown();
		}
	}

	@Test
	public void destroyClosesWatcherOfRegisteredSiteAndShutsDownExecutor() throws Exception {
		DirectoryWatcher watcher = mock(DirectoryWatcher.class);
		register("editorial", watcher);
		SiteContext context = mock(SiteContext.class);
		when(context.getSiteName()).thenReturn("editorial");
		manager.contextRegistry.put("editorial", context);

		ArgumentCaptor<Executor> captor = ArgumentCaptor.forClass(Executor.class);
		verify(watcher).watchAsync(captor.capture());

		manager.destroy();

		verify(watcher, times(1)).close();
		verify(context).destroy();
		assertTrue(((ExecutorService) captor.getValue()).isShutdown());
	}

	@Test
	public void realPreviewWatcherRunsOnDedicatedThreadAndStopsOnDestroy() throws Exception {
		Path root = temp.getRoot().toPath();
		manager.registerPreviewWatcher("editorial");
		DirectoryWatcher watcher = manager.directoryWatcherRegistry.get("editorial");
		assertTrue("Watcher should be registered for " + root, watcher != null);

		boolean found = false;
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
		while (!found && System.nanoTime() < deadline) {
			found = Thread.getAllStackTraces().keySet().stream()
				.anyMatch(t -> t.isAlive() && t.isDaemon() && t.getName().startsWith("site-preview-watcher-"));
			if (!found) {
				Thread.sleep(10);
			}
		}
		assertTrue("Expected a dedicated preview watcher thread", found);

		manager.destroy();

		assertTrue(watcher.isClosed());
		assertTrue(manager.directoryWatcherRegistry.isEmpty());
	}

	private void register(String siteName, DirectoryWatcher watcher) throws Exception {
		DirectoryWatcher.Builder builder = mock(DirectoryWatcher.Builder.class, RETURNS_SELF);
		when(builder.build()).thenReturn(watcher);
		try (MockedStatic<DirectoryWatcher> watchers = mockStatic(DirectoryWatcher.class)) {
			watchers.when(DirectoryWatcher::builder).thenReturn(builder);
			manager.registerPreviewWatcher(siteName);
		}
		assertSame(watcher, manager.directoryWatcherRegistry.get(siteName));
	}
}
