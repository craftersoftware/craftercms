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
package org.craftercms.studio.impl.v2.repository.blob.s3;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import org.craftercms.commons.config.PublishingTargetResolver;
import org.craftercms.commons.file.blob.impl.AbstractBlobStore.Mapping;
import org.craftercms.studio.api.v2.dal.Site;
import org.craftercms.studio.api.v2.dal.publish.PublishItem;
import org.craftercms.studio.api.v2.dal.publish.PublishPackage;
import org.craftercms.studio.api.v2.repository.PublishItemTO;
import org.craftercms.studio.api.v2.repository.blob.StudioBlobStore.PublishChangeSet;
import org.craftercms.studio.api.v2.task.TaskProgress;
import org.craftercms.studio.impl.v2.repository.blob.BlobAwarePublishItemTOWrapper;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.services.s3.S3AsyncClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.CopyObjectResponse;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectsResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;

import static org.craftercms.studio.api.v2.dal.publish.PublishItem.Action.ADD;
import static org.craftercms.studio.api.v2.dal.publish.PublishItem.Action.DELETE;
import static org.craftercms.studio.api.v2.dal.publish.PublishItem.Action.UPDATE;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Publishing added, updated, moved and deleted items from preview to a target bucket.
 */
public class StudioAwsS3BlobStorePublishActionsTest {

	private final Map<String, String> objects = new ConcurrentHashMap<>();
	private final List<String> operations = new CopyOnWriteArrayList<>();
	private final Map<String, CompletableFuture<CopyObjectResponse>> hungCopies = new ConcurrentHashMap<>();
	private S3AsyncClient asyncClient;
	private S3Client client;
	private ThreadPoolExecutor executor;
	private TestBlobStore store;
	private PublishPackage publishPackage;
	private TaskProgress.Stage stage;

	@Before
	public void setUp() {
		asyncClient = mock(S3AsyncClient.class);
		client = mock(S3Client.class);
		executor = new ThreadPoolExecutor(2, 2, 1, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
		ThreadPoolTaskExecutor taskExecutor = mock(ThreadPoolTaskExecutor.class);
		when(taskExecutor.getThreadPoolExecutor()).thenReturn(executor);
		stage = mock(TaskProgress.Stage.class);

		when(asyncClient.copyObject(any(CopyObjectRequest.class))).thenAnswer(invocation -> {
			CopyObjectRequest request = invocation.getArgument(0);
			String name = request.sourceKey().substring(request.sourceKey().lastIndexOf('/') + 1);
			if (name.startsWith("hung")) {
				CompletableFuture<CopyObjectResponse> future = new CompletableFuture<>();
				hungCopies.put(name, future);
				operations.add("copy " + request.destinationKey());
				return future;
			}
			String content = objects.get(request.sourceBucket() + "/" + request.sourceKey());
			if (content == null) {
				return CompletableFuture.failedFuture(NoSuchKeyException.builder().message("missing").build());
			}
			objects.put(request.destinationBucket() + "/" + request.destinationKey(), content);
			operations.add("copy " + request.destinationKey());
			return CompletableFuture.completedFuture(CopyObjectResponse.builder().build());
		});
		when(client.deleteObjects(any(DeleteObjectsRequest.class))).thenAnswer(invocation -> {
			DeleteObjectsRequest request = invocation.getArgument(0);
			request.delete().objects().forEach(object -> {
				objects.remove(request.bucket() + "/" + object.key());
				operations.add("delete " + object.key());
			});
			return DeleteObjectsResponse.builder().build();
		});

		Site site = new Site();
		site.setSiteId("test-site");
		publishPackage = new PublishPackage();
		publishPackage.setId(1L);
		publishPackage.setSite(site);
		store = new TestBlobStore(taskExecutor);
	}

	@After
	public void tearDown() {
		executor.shutdownNow();
	}

	@Test
	public void updatedItemsAreCopiedToLiveAndStaging() {
		put("preview", "image.png", "new content");
		put("live", "image.png", "old content");
		put("staging", "image.png", "old content");

		for (String target : List.of("staging", "live")) {
			TestItem item = new TestItem("image.png", UPDATE);
			PublishChangeSet<TestItem> result = publish(target, item);

			assertEquals("new content", get(target, "image.png"));
			assertEquals(List.of(item), List.copyOf(result.successfulItems()));
			assertTrue(result.failedItems().isEmpty());
			assertTrue(item.completed);
			assertEquals(0, item.getError());
		}
		verify(stage, times(2)).advanceOne();
	}

	@Test
	public void movedItemDeletesOldPathAndCopiesNewPath() {
		put("preview", "new.png", "moved content");
		put("live", "old.png", "moved content");
		// The publisher expands a move into an UPDATE of the new path and a DELETE of the previous path
		TestItem moved = new TestItem("new.png", UPDATE);
		TestItem previous = new TestItem("old.png", DELETE);
		previous.copyDependency = moved;

		PublishChangeSet<TestItem> result = publish("live", previous, moved);

		assertEquals(List.of("copy live/static-assets/new.png", "delete live/static-assets/old.png"), operations);

		assertFalse(objects.containsKey(key("live", "old.png")));
		assertEquals("moved content", get("live", "new.png"));
		assertEquals(2, result.successfulItems().size());
		assertTrue(result.failedItems().isEmpty());
		assertTrue(moved.completed);
		assertTrue(previous.completed);
	}

	@Test
	public void failedMoveKeepsOldObjectAndStillDeletesUnrelatedItems() {
		put("live", "old.png", "old content");
		put("live", "deleted.png", "deleted");
		put("preview", "other-new.png", "other");
		put("live", "other-old.png", "other");
		TestItem failedMove = new TestItem("new.png", UPDATE);
		TestItem previous = new TestItem("old.png", DELETE);
		previous.copyDependency = failedMove;
		TestItem deleted = new TestItem("deleted.png", DELETE);
		TestItem successfulMove = new TestItem("other-new.png", UPDATE);
		TestItem successfulPrevious = new TestItem("other-old.png", DELETE);
		successfulPrevious.copyDependency = successfulMove;

		// The repository wraps every item before passing it to the blob store
		List<BlobAwarePublishItemTOWrapper<TestItem>> items =
			List.of(failedMove, previous, deleted, successfulMove, successfulPrevious).stream()
				.map(item -> new BlobAwarePublishItemTOWrapper<>(item, item.getPath()))
				.toList();
		var result = store.publish(publishPackage, "live", items, stage);

		assertEquals("old content", get("live", "old.png"));
		assertFalse(objects.containsKey(key("live", "new.png")));
		assertFalse(objects.containsKey(key("live", "deleted.png")));
		assertEquals("other", get("live", "other-new.png"));
		assertFalse(objects.containsKey(key("live", "other-old.png")));
		assertEquals(List.of(items.get(0), items.get(1)), List.copyOf(result.failedItems()));
		assertEquals(List.of(items.get(2), items.get(3), items.get(4)), List.copyOf(result.successfulItems()));
		assertFalse(failedMove.completed);
		assertFalse(previous.completed);
		assertNotEquals(0, failedMove.getError());
		assertEquals(failedMove.getError(), previous.getError());
		assertTrue(deleted.completed);
		assertTrue(successfulMove.completed);
		assertTrue(successfulPrevious.completed);
		verify(stage, times(3)).advanceOne();
		verify(stage).advance(2);
		verify(stage, times(2)).setErrors();
	}

	@Test
	public void deletingPreviousPathDoesNotRemoveAnObjectPublishedToThatPath() {
		put("live", "old.png", "original");
		put("preview", "new.png", "original");
		put("preview", "old.png", "replacement");
		TestItem moved = new TestItem("new.png", UPDATE);
		TestItem previous = new TestItem("old.png", DELETE);
		previous.copyDependency = moved;
		TestItem replacement = new TestItem("old.png", ADD);

		PublishChangeSet<TestItem> result = publish("live", moved, previous, replacement);

		assertEquals("original", get("live", "new.png"));
		assertEquals("replacement", get("live", "old.png"));
		assertEquals(3, result.successfulItems().size());
		assertTrue(result.failedItems().isEmpty());
		assertTrue(previous.completed);
		verify(stage, times(3)).advanceOne();
		verifyNoInteractions(client);
	}

	@Test
	public void reconciledReplacementMovedAgainDeletesItsPreviousPathOnSuccess() {
		// Sumer's Medium case after the upgrade reconciliation: B, published at current/hero.png, is moved to
		// spring/hero.png, and only B is published. The copy of spring succeeds, so current is deleted.
		put("live", "current/hero.png", "replacement");
		put("preview", "spring/hero.png", "replacement");
		TestItem moved = new TestItem("spring/hero.png", UPDATE);
		TestItem previous = previousItem("current/hero.png", moved);

		PublishChangeSet<TestItem> result = publish("live", moved, previous);

		assertEquals("replacement", get("live", "spring/hero.png"));
		assertFalse(objects.containsKey(key("live", "current/hero.png")));
		assertEquals(2, result.successfulItems().size());
		assertTrue(result.failedItems().isEmpty());
		assertTrue(previous.completed);
	}

	@Test
	public void reconciledReplacementMovedAgainKeepsItsPreviousPathWhenItsCopyFails() {
		// Same case, but the copy of spring/hero.png fails, so current/hero.png is kept.
		put("live", "current/hero.png", "replacement");
		TestItem moved = new TestItem("spring/hero.png", UPDATE);
		TestItem previous = previousItem("current/hero.png", moved);

		PublishChangeSet<TestItem> result = publish("live", moved, previous);

		assertEquals("replacement", get("live", "current/hero.png"));
		assertFalse(objects.containsKey(key("live", "spring/hero.png")));
		assertEquals(2, result.failedItems().size());
		assertFalse(previous.completed);
	}

	@Test(timeout = 10000)
	public void timedOutMoveKeepsOldObjectAndStillDeletesUnrelatedItems() {
		store.setCopyItemTimeout(Duration.ofMillis(500));
		store.setCopyApiCallAttemptTimeout(Duration.ofMillis(250));
		store.setCopyMaxConcurrency(1);

		TestItem failedMove = movedItem("hung.png", "old.png");
		TestItem previous = previousItem("old.png", failedMove);
		TestItem successfulMove = movedItem("new.png", "other-old.png");
		TestItem successfulPrevious = previousItem("other-old.png", successfulMove);
		put("live", "deleted.png", "deleted");
		TestItem deleted = new TestItem("deleted.png", DELETE);

		List<BlobAwarePublishItemTOWrapper<TestItem>> items =
			wrap(successfulMove, successfulPrevious, failedMove, previous, deleted);
		var result = store.publish(publishPackage, "live", items, stage);

		assertTrue(hungCopies.get("hung.png").isCancelled());
		assertEquals("hung.png", get("live", "old.png"));
		assertFalse(objects.containsKey(key("live", "hung.png")));
		assertEquals("new.png", get("live", "new.png"));
		assertFalse(objects.containsKey(key("live", "other-old.png")));
		assertFalse(objects.containsKey(key("live", "deleted.png")));
		assertEquals(List.of(items.get(2), items.get(3)), List.copyOf(result.failedItems()));
		assertEquals(List.of(items.get(0), items.get(1), items.get(4)), List.copyOf(result.successfulItems()));
		assertFalse(failedMove.completed);
		assertFalse(previous.completed);
		assertNotEquals(0, failedMove.getError());
		assertEquals(failedMove.getError(), previous.getError());
		assertTrue(deleted.completed);
		verify(stage, times(3)).advanceOne();
		verify(stage).advance(2);
	}

	@Test(timeout = 10000)
	public void consecutiveTimeoutCutoffKeepsOldObjectsAndStillDeletesUnrelatedItems() {
		store.setCopyItemTimeout(Duration.ofMillis(300));
		store.setCopyApiCallAttemptTimeout(Duration.ofMillis(150));
		store.setCopyMaxConcurrency(1);
		store.setCopyMaxConsecutiveTimeouts(2);

		TestItem successfulMove = movedItem("new.png", "other-old.png");
		TestItem successfulPrevious = previousItem("other-old.png", successfulMove);
		put("live", "deleted.png", "deleted");
		TestItem deleted = new TestItem("deleted.png", DELETE);
		List<TestItem> publishItems = new ArrayList<>(List.of(successfulMove, successfulPrevious, deleted));
		List<TestItem> expectedFailed = new ArrayList<>();
		for (String name : List.of("hung1.png", "hung2.png", "queued.png")) {
			String oldName = "old-" + name;
			TestItem moved = movedItem(name, oldName);
			TestItem previous = previousItem(oldName, moved);
			publishItems.add(moved);
			publishItems.add(previous);
			expectedFailed.add(moved);
			expectedFailed.add(previous);
		}

		var items = wrap(publishItems.toArray(new TestItem[0]));
		var result = store.publish(publishPackage, "live", items, stage);

		// The cutoff fails the remaining copy without dispatching it
		assertTrue(hungCopies.get("hung1.png").isCancelled());
		assertTrue(hungCopies.get("hung2.png").isCancelled());
		assertFalse(operations.contains("copy live/static-assets/queued.png"));
		assertFalse(objects.containsKey(key("live", "queued.png")));
		for (String name : List.of("hung1.png", "hung2.png", "queued.png")) {
			assertEquals(name, get("live", "old-" + name));
		}
		for (TestItem item : expectedFailed) {
			assertFalse(item.completed);
			assertNotEquals(0, item.getError());
		}
		assertEquals(items.subList(3, 9).size(), result.failedItems().size());
		assertTrue(result.failedItems().containsAll(items.subList(3, 9)));
		assertEquals(items.subList(0, 3), List.copyOf(result.successfulItems()));
		assertEquals("new.png", get("live", "new.png"));
		assertFalse(objects.containsKey(key("live", "other-old.png")));
		assertFalse(objects.containsKey(key("live", "deleted.png")));
		assertTrue(deleted.completed);
		verify(stage, times(7)).advanceOne();
		verify(stage).advance(2);
	}

	private TestItem movedItem(String newName, String oldName) {
		put("preview", newName, newName);
		put("live", oldName, newName);
		return new TestItem(newName, UPDATE);
	}

	private TestItem previousItem(String oldName, TestItem moved) {
		TestItem previous = new TestItem(oldName, DELETE);
		previous.copyDependency = moved;
		return previous;
	}

	private List<BlobAwarePublishItemTOWrapper<TestItem>> wrap(TestItem... items) {
		return List.of(items).stream()
			.map(item -> new BlobAwarePublishItemTOWrapper<>(item, item.getPath()))
			.toList();
	}

	@Test
	public void mixedActionsPublishEveryItem() {
		put("preview", "added.png", "added");
		put("preview", "updated.png", "updated");
		put("live", "updated.png", "old");
		put("live", "deleted.png", "deleted");
		TestItem added = new TestItem("added.png", ADD);
		TestItem updated = new TestItem("updated.png", UPDATE);
		TestItem deleted = new TestItem("deleted.png", DELETE);

		PublishChangeSet<TestItem> result = publish("live", added, updated, deleted);

		assertEquals("added", get("live", "added.png"));
		assertEquals("updated", get("live", "updated.png"));
		assertFalse(objects.containsKey(key("live", "deleted.png")));
		assertEquals(3, result.successfulItems().size());
		assertTrue(result.failedItems().isEmpty());
		for (TestItem item : List.of(added, updated, deleted)) {
			assertTrue(item.completed);
		}
	}

	@Test
	public void failedUpdateIsReportedAsFailed() {
		put("preview", "added.png", "added");
		put("live", "missing.png", "old");
		TestItem added = new TestItem("added.png", ADD);
		TestItem missing = new TestItem("missing.png", UPDATE);

		PublishChangeSet<TestItem> result = publish("live", added, missing);

		assertEquals(List.of(added), List.copyOf(result.successfulItems()));
		assertEquals(List.of(missing), List.copyOf(result.failedItems()));
		assertTrue(added.completed);
		assertFalse(missing.completed);
		assertNotEquals(0, missing.getError());
		assertEquals("old", get("live", "missing.png"));
		verify(stage).setErrors();
	}

	@Test
	public void addedAndDeletedItemsArePublished() {
		put("preview", "added.png", "added");
		put("live", "deleted.png", "deleted");
		TestItem added = new TestItem("added.png", ADD);
		TestItem deleted = new TestItem("deleted.png", DELETE);

		PublishChangeSet<TestItem> result = publish("live", added, deleted);

		assertEquals("added", get("live", "added.png"));
		assertFalse(objects.containsKey(key("live", "deleted.png")));
		assertEquals(2, result.successfulItems().size());
		assertTrue(result.failedItems().isEmpty());
	}

	@Test
	public void readOnlyStoreSkipsUpdates() {
		store.readOnly = true;
		put("preview", "image.png", "new");
		put("live", "image.png", "old");
		TestItem item = new TestItem("image.png", UPDATE);

		PublishChangeSet<TestItem> result = publish("live", item);

		assertEquals("old", get("live", "image.png"));
		assertEquals(List.of(item), List.copyOf(result.successfulItems()));
		verifyNoInteractions(asyncClient, client);
	}

	private PublishChangeSet<TestItem> publish(String target, TestItem... items) {
		return store.publish(publishPackage, target, List.of(items), stage);
	}

	private static String key(String environment, String name) {
		return environment + "-bucket/" + environment + "/static-assets/" + name;
	}

	private void put(String environment, String name, String content) {
		objects.put(key(environment, name), content);
	}

	private String get(String environment, String name) {
		return objects.get(key(environment, name));
	}

	private static Mapping mapping(String environment) {
		Mapping mapping = new Mapping();
		mapping.target = environment + "-bucket";
		mapping.prefix = environment;
		return mapping;
	}

	private static class TestItem implements PublishItemTO {
		private final String path;
		private final PublishItem.Action action;
		private int error;
		private boolean completed;
		private PublishItemTO copyDependency;

		TestItem(String name, PublishItem.Action action) {
			this.path = "/static-assets/" + name;
			this.action = action;
		}

		@Override
		public String getPath() {
			return path;
		}

		@Override
		public PublishItem.Action getAction() {
			return action;
		}

		@Override
		public int getError() {
			return error;
		}

		@Override
		public void setFailed(int error) {
			this.error = error;
		}

		@Override
		public void setCompleted() {
			completed = true;
		}

		@Override
		public PublishItemTO getCopyDependency() {
			return copyDependency;
		}
	}

	private class TestBlobStore extends StudioAwsS3BlobStore {
		TestBlobStore(ThreadPoolTaskExecutor taskExecutor) {
			super(taskExecutor);
			this.id = "s3-store";
			this.mappings = Map.of("preview", mapping("preview"), "staging", mapping("staging"),
				"live", mapping("live"));
			PublishingTargetResolver resolver = mock(PublishingTargetResolver.class);
			when(resolver.getPublishingTarget()).thenReturn("preview");
			this.publishingTargetResolver = resolver;
		}

		@Override
		protected S3AsyncClient getAsyncClient() {
			return asyncClient;
		}

		@Override
		protected S3Client getClient() {
			return client;
		}
	}
}
