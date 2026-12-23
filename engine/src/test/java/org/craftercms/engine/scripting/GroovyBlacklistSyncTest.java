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
package org.craftercms.engine.scripting;

import org.junit.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import static org.junit.Assert.assertEquals;

/**
 * The Engine, Studio and Deployer Groovy blacklists share their entries, apart from a few entries
 * that only apply to one module. This test keeps them aligned.
 */
public class GroovyBlacklistSyncTest {

	private static final String ENGINE = "engine/src/main/resources/crafter/engine/groovy/blacklist";
	private static final String STUDIO = "studio/src/main/resources/crafter/studio/groovy/blacklist";
	private static final String DEPLOYER = "deployer/src/main/resources/groovy/blacklist";

	/** Entries that intentionally exist in only one module's blacklist. */
	private static final Set<String> MODULE_SPECIFIC = Set.of(
		"field org.craftercms.engine.service.context.SiteContext scriptSandbox",
		"field org.craftercms.studio.impl.v2.service.scripting.internal.ScriptingServiceInternalImpl sandboxInterceptor"
	);

	@Test
	public void engineAndStudioBlacklistsHaveTheSameEntries() throws Exception {
		assertSameEntries(ENGINE, STUDIO);
	}

	@Test
	public void engineAndDeployerBlacklistsHaveTheSameEntries() throws Exception {
		assertSameEntries(ENGINE, DEPLOYER);
	}

	@Test
	public void studioAndDeployerBlacklistsHaveTheSameEntries() throws Exception {
		assertSameEntries(STUDIO, DEPLOYER);
	}

	private static void assertSameEntries(String first, String second) throws Exception {
		Set<String> a = entries(first);
		Set<String> b = entries(second);
		Set<String> onlyFirst = new TreeSet<>(a);
		onlyFirst.removeAll(b);
		Set<String> onlySecond = new TreeSet<>(b);
		onlySecond.removeAll(a);
		assertEquals(first + " and " + second + " differ. Only in " + first + ": " + onlyFirst
			+ ". Only in " + second + ": " + onlySecond, Set.of(), union(onlyFirst, onlySecond));
	}

	private static Set<String> union(Set<String> a, Set<String> b) {
		Set<String> all = new LinkedHashSet<>(a);
		all.addAll(b);
		return all;
	}

	private static Set<String> entries(String relativePath) throws Exception {
		Path file = GroovySandboxBlacklistTest.repoRoot().resolve(relativePath);
		List<String> lines = Files.readAllLines(file);
		Set<String> entries = new LinkedHashSet<>();
		for (String line : lines) {
			String entry = line.trim();
			if (entry.isEmpty() || entry.startsWith("#") || MODULE_SPECIFIC.contains(entry)) {
				continue;
			}
			entries.add(entry);
		}
		return entries;
	}
}
