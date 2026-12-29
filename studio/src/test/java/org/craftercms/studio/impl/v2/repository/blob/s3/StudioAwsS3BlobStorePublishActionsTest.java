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

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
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
