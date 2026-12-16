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
package org.craftercms.deployer.impl.processors.aws;

import org.apache.commons.configuration2.Configuration;
import org.apache.commons.configuration2.MapConfiguration;
import org.craftercms.commons.config.ConfigurationException;
import org.craftercms.commons.config.profiles.aws.S3Profile;
import org.craftercms.commons.file.stores.S3Utils;
import org.craftercms.deployer.api.ChangeSet;
import org.craftercms.deployer.api.Deployment;
import org.craftercms.deployer.api.ProcessorExecution;
import org.craftercms.deployer.api.exceptions.DeployerException;
import org.craftercms.deployer.impl.lifecycle.aws.DuplicateS3LifecycleHook;
import org.craftercms.deployer.utils.aws.AwsS3ClientBuilderConfigurer;
import org.junit.Test;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import software.amazon.awssdk.services.s3.S3AsyncClient;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Async S3 clients for blob publish ({@code S3Utils}), deployer sync ({@code AbstractS3Processor}) and site
 * duplication ({@code DuplicateS3LifecycleHook}) are built without an HTTP client or a buffer allocator.
 * The selected client must not be able to grow one pooled segment over a live neighbor. Netty's
 * {@code Magazine.allocate} retry passes the chunk's whole {@code remainingCapacity} into
 * {@code SizeClassedChunk.readInitInto}; that buffer owns a single segment.
 */
public class S3AsyncClientAllocatorIsolationTest {

	private static final String PLACEHOLDER_ACCESS_KEY = "placeholder";
	private static final String PLACEHOLDER_SECRET_KEY = "placeholder";

	/** Size class used for allocations of this many bytes. A chunk holds many of these segments. */
	private static final int SEGMENT_SIZE = 16 * 1024;
	private static final byte NEIGHBOR_MARK = 0x11;
	private static final byte SPILL_MARK = 0x5A;

	@Test
	public void asyncS3ClientsCannotGrowAPooledSegmentOverItsNeighbor() throws Exception {
		AwsS3ClientBuilderConfigurer configurer = new AwsS3ClientBuilderConfigurer(clientConfiguration());
		try (S3AsyncClient utilitiesClient = s3UtilsClient();
		     S3AsyncClient processorClient = new ProcessorProbe().open(configurer);
		     S3AsyncClient duplicationClient = duplicationClient(configurer)) {
			assertClientBuffersStayInTheirSegment(utilitiesClient);
			assertClientBuffersStayInTheirSegment(processorClient);
			assertClientBuffersStayInTheirSegment(duplicationClient);
		}
	}

	private static void assertClientBuffersStayInTheirSegment(S3AsyncClient client) throws Exception {
		HttpClientView view = inspect(client);
		String discovered = view.discovered.toString();
		if (!discovered.toLowerCase().contains("netty")) {
			assertTrue("async S3 client did not select the Netty HTTP client:\n" + discovered,
				discovered.toLowerCase().contains("crt"));
			return;
		}
		Object allocator = view.configuredAllocator != null
			? view.configuredAllocator
			: Class.forName("io.netty.buffer.ByteBufAllocator").getField("DEFAULT").get(null);
		assertSegmentIsolated(allocator);
	}

	/**
	 * A buffer initialized with the chunk's remaining capacity, which is what the allocator retry passes as
	 * the fast capacity, must not change a live neighbor when written past its own segment.
	 */
	static void assertSegmentIsolated(Object allocator) throws Exception {
		Class<?> adaptive = Class.forName("io.netty.buffer.AdaptiveByteBufAllocator");
		if (!adaptive.isInstance(allocator)) {
			assertPlainBuffersDoNotOverlap(allocator);
			return;
		}
		assertOneSegmentStaysInsideItsRange(allocator, "heapBuffer");
		assertOneSegmentStaysInsideItsRange(allocator, "directBuffer");
	}

	private static void assertOneSegmentStaysInsideItsRange(Object allocator, String factory) throws Exception {
		Method allocate = allocator.getClass().getMethod(factory, int.class);
		ArrayList<Object> live = new ArrayList<>();
		Object opened = null;
		try {
			Object first = allocate.invoke(allocator, SEGMENT_SIZE);
			live.add(first);
			Object chunk = field(unwrap(first), "chunk");
			assertTrue(chunk.getClass().getSimpleName(), chunk.getClass().getSimpleName().contains("SizeClassedChunk"));
			for (int i = 0; i < 64; i++) {
				Object next = allocate.invoke(allocator, SEGMENT_SIZE);
				if (field(unwrap(next), "chunk") != chunk) {
					releaseQuietly(next);
					break;
				}
				live.add(next);
			}

			Object earliest = null;
			int earliestStart = Integer.MAX_VALUE;
			Object neighbor = null;
			int neighborStart = Integer.MAX_VALUE;
			for (Object buf : live) {
				int start = (Integer) field(unwrap(buf), "startIndex");
				if (start < earliestStart) {
					neighbor = earliest;
					neighborStart = earliestStart;
					earliest = buf;
					earliestStart = start;
				} else if (start < neighborStart) {
					neighbor = buf;
					neighborStart = start;
				}
			}
			assertTrue(neighbor != null);
			call(neighbor, "setByte", new Class<?>[] {int.class, int.class}, 0, NEIGHBOR_MARK & 0xFF);
			call(earliest, "release", new Class<?>[0]);
			live.remove(earliest);

			// A stale free-segment count makes Magazine.allocate pass the chunk's whole capacity here.
			int startingCapacity = (Integer) call(chunk, "capacity", new Class<?>[0]);
			assertTrue(startingCapacity > SEGMENT_SIZE);
			opened = newAdaptiveBuffer();
			boolean initialized = (Boolean) call(chunk, "readInitInto",
				new Class<?>[] {opened.getClass(), int.class, int.class, int.class},
				opened, SEGMENT_SIZE, startingCapacity, Integer.MAX_VALUE);
			assertTrue(initialized);

			int openedStart = (Integer) field(opened, "startIndex");
			assertTrue("retried buffer must occupy the released segment ahead of the live neighbor",
				openedStart < neighborStart);

			byte[] payload = new byte[neighborStart - openedStart + 1];
			Arrays.fill(payload, SPILL_MARK);
			try {
				call(opened, "writeBytes", new Class<?>[] {byte[].class}, payload);
			} catch (IndexOutOfBoundsException | IllegalArgumentException refused) {
				// Rejecting a write that would leave the owned segment is safe.
			}
			byte neighborByte = (Byte) call(neighbor, "getByte", new Class<?>[] {int.class}, 0);
			assertEquals("a buffer given the chunk's remaining capacity wrote into a live neighbor",
				NEIGHBOR_MARK, neighborByte);
		} finally {
			for (Object buf : live) {
				releaseQuietly(buf);
			}
			releaseQuietly(opened);
		}
	}

	private static void assertPlainBuffersDoNotOverlap(Object allocator) throws Exception {
		assertPlainPairIsolated(allocator, "heapBuffer");
		assertPlainPairIsolated(allocator, "directBuffer");
	}

	private static void assertPlainPairIsolated(Object allocator, String factory) throws Exception {
		Method allocate = allocator.getClass().getMethod(factory, int.class);
		Object first = allocate.invoke(allocator, SEGMENT_SIZE);
		Object second = allocate.invoke(allocator, SEGMENT_SIZE);
		try {
			call(second, "setByte", new Class<?>[] {int.class, int.class}, 0, NEIGHBOR_MARK & 0xFF);
			int writable = (Integer) call(first, "maxFastWritableBytes", new Class<?>[0]);
			if (writable > 0) {
				byte[] payload = new byte[writable];
				Arrays.fill(payload, SPILL_MARK);
				try {
					call(first, "writeBytes", new Class<?>[] {byte[].class}, payload);
				} catch (IndexOutOfBoundsException | IllegalArgumentException refused) {
					// Rejecting the write is safe.
				}
			}
			byte neighborByte = (Byte) call(second, "getByte", new Class<?>[] {int.class}, 0);
			assertEquals(NEIGHBOR_MARK, neighborByte);
		} finally {
			releaseQuietly(first);
			releaseQuietly(second);
		}
	}

	private static Object newAdaptiveBuffer() throws Exception {
		Class<?> bufType = Class.forName("io.netty.buffer.AdaptivePoolingAllocator$AdaptiveByteBuf");
		Class<?> handleType = Class.forName("io.netty.util.Recycler$EnhancedHandle");
		Constructor<?> constructor = bufType.getDeclaredConstructor(handleType);
		constructor.setAccessible(true);
		return constructor.newInstance(unusedHandle(handleType));
	}

	/**
	 * The buffer is initialized by {@code readInitInto}. The recycler handle is only stored and is not used
	 * unless the buffer is released, which this test does after the write.
	 */
	private static Object unusedHandle(Class<?> handleType) throws Exception {
		Class<?> unsafeType = Class.forName("sun.misc.Unsafe");
		Field theUnsafe = unsafeType.getDeclaredField("theUnsafe");
		theUnsafe.setAccessible(true);
		Object unsafe = theUnsafe.get(null);
		Class<?> defaultHandle = Class.forName("io.netty.util.Recycler$DefaultHandle");
		if (!handleType.isAssignableFrom(defaultHandle)) {
			throw new IllegalStateException(defaultHandle.getName());
		}
		return unsafeType.getMethod("allocateInstance", Class.class).invoke(unsafe, defaultHandle);
	}

	private static Object unwrap(Object buf) throws Exception {
		Object current = buf;
		while (true) {
			Object inner = call(current, "unwrap", new Class<?>[0]);
			if (inner == null) {
				return current;
			}
			current = inner;
		}
	}

	private static Object field(Object target, String name) throws Exception {
		Class<?> type = target.getClass();
		while (type != null) {
			try {
				Field found = type.getDeclaredField(name);
				found.setAccessible(true);
				return found.get(target);
			} catch (NoSuchFieldException ignored) {
				type = type.getSuperclass();
			}
		}
		fail("missing field " + name + " on " + target.getClass().getName());
		return null;
	}

	private static Object call(Object target, String name, Class<?>[] types, Object... args) throws Exception {
		Method method = target.getClass().getMethod(name, types);
		method.setAccessible(true);
		try {
			return method.invoke(target, args);
		} catch (java.lang.reflect.InvocationTargetException e) {
			if (e.getCause() instanceof Exception cause) {
				throw cause;
			}
			throw e;
		}
	}

	private static void releaseQuietly(Object buf) {
		if (buf == null) {
			return;
		}
		try {
			int refs = (Integer) call(buf, "refCnt", new Class<?>[0]);
			if (refs > 0) {
				call(buf, "release", new Class<?>[0]);
			}
		} catch (Exception ignored) {
			// A buffer created without a recycler still proved whether the write crossed segments.
		}
	}

	private static S3AsyncClient s3UtilsClient() {
		S3Profile profile = new S3Profile();
		profile.setRegion("us-east-1");
		profile.setAccessKey(PLACEHOLDER_ACCESS_KEY);
		profile.setSecretKey(PLACEHOLDER_SECRET_KEY);
		return S3Utils.createAsyncClient(profile);
	}

	private static S3AsyncClient duplicationClient(AwsS3ClientBuilderConfigurer configurer) throws Exception {
		DuplicateS3LifecycleHook hook = new DuplicateS3LifecycleHook(
			"site", "source", null, null, ".blob", null);
		Method buildClient = DuplicateS3LifecycleHook.class.getDeclaredMethod(
			"buildClient", AwsS3ClientBuilderConfigurer.class);
		buildClient.setAccessible(true);
		return (S3AsyncClient) buildClient.invoke(hook, configurer);
	}

	private static Configuration clientConfiguration() {
		Map<String, String> values = new HashMap<>();
		values.put("region", "us-east-1");
		values.put("accessKey", PLACEHOLDER_ACCESS_KEY);
		values.put("secretKey", PLACEHOLDER_SECRET_KEY);
		return new MapConfiguration(values);
	}

	private static HttpClientView inspect(Object root) throws Exception {
		HttpClientView view = new HttpClientView();
		Class<?> channelOption = Class.forName("io.netty.channel.ChannelOption");
		Class<?> byteBufAllocator = Class.forName("io.netty.buffer.ByteBufAllocator");
		Method optionName = channelOption.getMethod("name");
		ArrayDeque<Object> pending = new ArrayDeque<>();
		Set<Object> seen = Collections.newSetFromMap(new IdentityHashMap<>());
		pending.add(root);
		int budget = 8000;
		while (!pending.isEmpty() && budget-- > 0) {
			Object current = pending.removeFirst();
			if (current == null || !seen.add(current)) {
				continue;
			}
			if (current instanceof Map<?, ?> map) {
				for (Map.Entry<?, ?> entry : map.entrySet()) {
					if (channelOption.isInstance(entry.getKey())
						&& "ALLOCATOR".equals(optionName.invoke(entry.getKey()))
						&& byteBufAllocator.isInstance(entry.getValue())) {
						view.configuredAllocator = entry.getValue();
					}
					offer(pending, entry.getValue());
				}
				continue;
			}
			Class<?> type = current.getClass();
			if (type.isArray()) {
				if (current instanceof Object[] items) {
					for (Object item : items) {
						offer(pending, item);
					}
				}
				continue;
			}
			String name = type.getName();
			if (name.startsWith("java.") || name.startsWith("jdk.") || name.startsWith("sun.")) {
				continue;
			}
			if (name.contains("Netty") || name.contains("Http") || name.contains("Crt")) {
				view.discovered.append(name).append('\n');
			}
			for (Class<?> cursor = type; cursor != null && cursor != Object.class; cursor = cursor.getSuperclass()) {
				String cursorName = cursor.getName();
				if (cursorName.startsWith("java.") || cursorName.startsWith("jdk.") || cursorName.startsWith("sun.")) {
					break;
				}
				for (Field field : cursor.getDeclaredFields()) {
					if (Modifier.isStatic(field.getModifiers())) {
						continue;
					}
					Object value;
					try {
						field.setAccessible(true);
						value = field.get(current);
					} catch (ReflectiveOperationException | java.lang.reflect.InaccessibleObjectException e) {
						continue;
					}
					offer(pending, value);
				}
			}
		}
		return view;
	}

	private static void offer(ArrayDeque<Object> pending, Object value) {
		if (value == null || value instanceof String || value instanceof Number
			|| value instanceof Boolean || value instanceof Enum<?>) {
			return;
		}
		pending.add(value);
	}

	private static final class HttpClientView {
		private final StringBuilder discovered = new StringBuilder();
		private Object configuredAllocator;
	}

	/**
	 * Calls {@link AbstractS3Processor#buildAsyncClient()} the way deployer sync does.
	 */
	private static final class ProcessorProbe extends AbstractS3Processor {

		private ProcessorProbe() {
			super(new ThreadPoolTaskExecutor());
		}

		private S3AsyncClient open(AwsS3ClientBuilderConfigurer configurer) throws ConfigurationException {
			builderConfigurer = configurer;
			return buildAsyncClient();
		}

		@Override
		protected ChangeSet doMainProcess(Deployment deployment, ProcessorExecution execution,
						  ChangeSet filteredChangeSet, ChangeSet originalChangeSet) throws DeployerException {
			return null;
		}
	}
}
