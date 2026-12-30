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

package org.craftercms.studio.impl.v2.service.task;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.craftercms.studio.api.v2.task.TaskId;
import org.craftercms.studio.api.v2.task.TaskManager;
import org.craftercms.studio.api.v2.task.TaskProgress;
import org.craftercms.studio.model.task.PublishTask;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;
import org.springframework.context.ApplicationEventPublisher;

import java.util.Iterator;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

@RunWith(MockitoJUnitRunner.class)
public class TaskProgressImplTest {

	private static final String SITE_ID = "site1";

	@Mock
	TaskManager taskManager;

	@Mock
	ApplicationEventPublisher eventPublisher;

	private TaskProgressImpl<PublishTask.PublishTaskId, Long> progress;

	@Before
	public void setUp() {
		progress = new TaskProgressImpl<>(new PublishTask(SITE_ID, 123), taskManager);
		progress.setApplicationEventPublisher(eventPublisher);
	}

	@Test
	public void getStagesIteratorIsSafeWhenStageAddedDuringIteration() {
		progress.startStage("stage1");
		Iterator<TaskProgress.Stage> iterator = progress.getStages().iterator();

		progress.startStage("stage2");

		assertDoesNotThrow(iterator::next);
		assertEquals(2, progress.getStages().size());
	}

	@Test
	public void serializeStagesWhileStagesAreAdded() throws InterruptedException {
		ObjectMapper mapper = new ObjectMapper();
		AtomicBoolean done = new AtomicBoolean(false);
		AtomicReference<Throwable> failure = new AtomicReference<>();
		AtomicReference<Throwable> writerFailure = new AtomicReference<>();
		CountDownLatch start = new CountDownLatch(1);

		Thread writer = new Thread(() -> {
			try {
				start.await();
				for (int i = 0; i < 2000; i++) {
					progress.startStage("stage" + i);
				}
			} catch (Throwable t) {
				writerFailure.set(t);
			} finally {
				done.set(true);
			}
		});
		writer.start();
		start.countDown();

		while (!done.get() && failure.get() == null) {
			try {
				mapper.writeValueAsString(progress.getStages());
				mapper.writeValueAsString(progress);
			} catch (Throwable t) {
				failure.set(t);
			}
		}
		writer.join();

		assertNull(writerFailure.get(), () -> "Adding stages failed: " + writerFailure.get());
		assertNull(failure.get(), () -> "Serializing stages failed: " + failure.get());
	}
}
