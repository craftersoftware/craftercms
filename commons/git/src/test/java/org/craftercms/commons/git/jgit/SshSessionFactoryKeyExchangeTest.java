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
package org.craftercms.commons.git.jgit;

import org.apache.commons.io.FileUtils;
import org.apache.sshd.common.kex.BuiltinDHFactories;
import org.apache.sshd.common.kex.KexProposalOption;
import org.apache.sshd.common.kex.extension.KexExtensions;
import org.apache.sshd.common.session.Session;
import org.apache.sshd.common.session.SessionListener;
import org.apache.sshd.server.SshServer;
import org.apache.sshd.server.ServerBuilder;
import org.apache.sshd.server.keyprovider.SimpleGeneratorHostKeyProvider;
import org.eclipse.jgit.errors.TransportException;
import org.eclipse.jgit.transport.URIish;
import org.eclipse.jgit.transport.sshd.SshdSession;
import org.eclipse.jgit.util.FS;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Negotiates {@link SshSessionFactory} key exchange against an in-process Apache SSHD server.
 */
public class SshSessionFactoryKeyExchangeTest {

	private static final String MLKEM768_X25519_SHA256 = BuiltinDHFactories.mlkem768x25519.getName();

	private static final String CURVE25519_SHA256 = BuiltinDHFactories.curve25519.getName();

	private static final String CURVE25519_SHA256_LIBSSH = BuiltinDHFactories.curve25519_libssh.getName();

	private static final String ECDH_SHA2_NISTP256 = BuiltinDHFactories.ecdhp256.getName();

	private static final String ECDH_SHA2_NISTP384 = BuiltinDHFactories.ecdhp384.getName();

	private static final String ECDH_SHA2_NISTP521 = BuiltinDHFactories.ecdhp521.getName();

	private static final String DIFFIE_HELLMAN_GROUP14_SHA256 = BuiltinDHFactories.dhg14_256.getName();

	private static final String OFFERED_KEY_EXCHANGE = String.join(",",
		MLKEM768_X25519_SHA256,
		CURVE25519_SHA256,
		CURVE25519_SHA256_LIBSSH,
		ECDH_SHA2_NISTP256,
		ECDH_SHA2_NISTP384,
		ECDH_SHA2_NISTP521);

	/**
	 * The bundled Git server offers only {@code mlkem768x25519-sha256}. The client prefers that algorithm.
	 */
	@Test(timeout = 20000)
	public void bundledGitServerNegotiatesMlkem768x25519() throws Exception {
		String[] result = negotiate(sshConfig("Host *", "StrictHostKeyChecking no"), BuiltinDHFactories.mlkem768x25519);
		assertEquals(MLKEM768_X25519_SHA256, result[0]);
		assertEquals(OFFERED_KEY_EXCHANGE, keyExchangeNames(result[1]));
	}

	/**
	 * A server that offers only {@code curve25519-sha256} negotiates that algorithm.
	 */
	@Test(timeout = 20000)
	public void curve25519ServerNegotiatesCurve25519Sha256() throws Exception {
		assertNegotiated(BuiltinDHFactories.curve25519, CURVE25519_SHA256);
	}

	/**
	 * A server that offers only the libssh name for Curve25519 negotiates that name.
	 */
	@Test(timeout = 20000)
	public void libsshCurve25519ServerNegotiatesCurve25519Sha256Libssh() throws Exception {
		assertNegotiated(BuiltinDHFactories.curve25519_libssh, CURVE25519_SHA256_LIBSSH);
	}

	/**
	 * A server that offers only {@code ecdh-sha2-nistp256} negotiates that algorithm.
	 */
	@Test(timeout = 20000)
	public void nistp256ServerNegotiatesEcdhSha2Nistp256() throws Exception {
		assertNegotiated(BuiltinDHFactories.ecdhp256, ECDH_SHA2_NISTP256);
	}

	/**
	 * {@code ecdh-sha2-nistp384} is in the default offer. No per-remote flag is required.
	 */
	@Test(timeout = 20000)
	public void nistp384ServerNegotiatesEcdhSha2Nistp384() throws Exception {
		assertNegotiated(BuiltinDHFactories.ecdhp384, ECDH_SHA2_NISTP384);
	}

	/**
	 * {@code ecdh-sha2-nistp521} is in the default offer.
	 */
	@Test(timeout = 20000)
	public void nistp521ServerNegotiatesEcdhSha2Nistp521() throws Exception {
		assertNegotiated(BuiltinDHFactories.ecdhp521, ECDH_SHA2_NISTP521);
	}

	/**
	 * A {@code KexAlgorithms} entry cannot add an algorithm outside this factory's list. Naming only such an
	 * algorithm leaves nothing, so the connection fails before key exchange.
	 */
	@Test(timeout = 20000)
	public void kexAlgorithmsCannotAddDiffieHellmanGroup14Sha256() throws Exception {
		assertFailsClosed(DIFFIE_HELLMAN_GROUP14_SHA256, BuiltinDHFactories.dhg14_256);
	}

	/**
	 * A misspelled hybrid-only entry fails the connection instead of offering the classical algorithms.
	 */
	@Test(timeout = 20000)
	public void misspelledHybridOnlyEntryFailsClosed() throws Exception {
		assertFailsClosed("mlkem768x25519-sha265", BuiltinDHFactories.curve25519);
	}

	/**
	 * Names are case-sensitive, so a wrong-case entry leaves nothing and fails the connection.
	 */
	@Test(timeout = 20000)
	public void wrongCaseEntryFailsClosed() throws Exception {
		assertFailsClosed("MLKEM768X25519-SHA256", BuiltinDHFactories.curve25519);
	}

	/**
	 * A {@code -*} entry removes everything and fails the connection.
	 */
	@Test(timeout = 20000)
	public void removeAllEntryFailsClosed() throws Exception {
		assertFailsClosed("-*", BuiltinDHFactories.curve25519);
	}

	/**
	 * A plain entry accepts patterns, so {@code mlkem*} makes the host hybrid-only.
	 */
	@Test(timeout = 20000)
	public void wildcardHybridOnlyEntryOffersOnlyMlkem768x25519() throws Exception {
		String[] result = negotiate(sshConfig(
			"Host 127.0.0.1",
			"StrictHostKeyChecking no",
			"KexAlgorithms mlkem*"), BuiltinDHFactories.mlkem768x25519);
		assertEquals(MLKEM768_X25519_SHA256, result[0]);
		assertEquals(MLKEM768_X25519_SHA256, keyExchangeNames(result[1]));
	}

	/**
	 * Without a {@code KexAlgorithms} entry, the client offers the full list.
	 */
	@Test(timeout = 20000)
	public void absentEntryOffersFullList() throws Exception {
		String[] result = negotiate(sshConfig("Host *", "StrictHostKeyChecking no"), BuiltinDHFactories.ecdhp521);
		assertEquals(ECDH_SHA2_NISTP521, result[0]);
		assertEquals(OFFERED_KEY_EXCHANGE, keyExchangeNames(result[1]));
	}

	/**
	 * {@code KexAlgorithms mlkem768x25519-sha256} on a host makes that host hybrid-only.
	 */
	@Test(timeout = 20000)
	public void hybridOnlyHostOffersOnlyMlkem768x25519() throws Exception {
		String[] result = negotiate(sshConfig(
			"Host 127.0.0.1",
			"StrictHostKeyChecking no",
			"KexAlgorithms " + MLKEM768_X25519_SHA256), BuiltinDHFactories.mlkem768x25519);
		assertEquals(MLKEM768_X25519_SHA256, result[0]);
		assertEquals(MLKEM768_X25519_SHA256, keyExchangeNames(result[1]));
	}

	/**
	 * A hybrid-only host does not fall back to Curve25519.
	 */
	@Test(timeout = 20000)
	public void hybridOnlyHostRefusesCurve25519() throws Exception {
		assertRefused(sshConfig(
			"Host 127.0.0.1",
			"StrictHostKeyChecking no",
			"KexAlgorithms " + MLKEM768_X25519_SHA256), BuiltinDHFactories.curve25519);
	}

	/**
	 * A hybrid-only entry for a different host does not apply to this remote.
	 */
	@Test(timeout = 20000)
	public void hybridOnlyForAnotherHostDoesNotApply() throws Exception {
		String[] result = negotiate(sshConfig(
			"Host github.example",
			"KexAlgorithms " + MLKEM768_X25519_SHA256,
			"Host *",
			"StrictHostKeyChecking no"), BuiltinDHFactories.curve25519);
		assertEquals(CURVE25519_SHA256, result[0]);
		assertEquals(OFFERED_KEY_EXCHANGE, keyExchangeNames(result[1]));
	}

	/**
	 * A {@code -} entry removes algorithms from the offer, with patterns.
	 */
	@Test(timeout = 20000)
	public void kexAlgorithmsRemovalDropsNistCurves() throws Exception {
		String[] result = negotiate(removeNistCurves(), BuiltinDHFactories.curve25519);
		assertEquals(CURVE25519_SHA256, result[0]);
		assertEquals(String.join(",", MLKEM768_X25519_SHA256, CURVE25519_SHA256, CURVE25519_SHA256_LIBSSH),
			keyExchangeNames(result[1]));
		assertRefused(removeNistCurves(), BuiltinDHFactories.ecdhp256);
	}

	private File removeNistCurves() throws Exception {
		return sshConfig(
			"Host *",
			"StrictHostKeyChecking no",
			"KexAlgorithms -ecdh-sha2-nistp*");
	}

	/**
	 * A {@code +} entry cannot add an algorithm outside this factory's list.
	 */
	@Test(timeout = 20000)
	public void kexAlgorithmsAppendCannotAddDiffieHellmanGroup14Sha256() throws Exception {
		assertRefused(sshConfig(
			"Host *",
			"StrictHostKeyChecking no",
			"KexAlgorithms +" + DIFFIE_HELLMAN_GROUP14_SHA256), BuiltinDHFactories.dhg14_256);
	}

	/**
	 * Narrowing keeps this factory's preference order, and {@code ^} cannot reorder it.
	 */
	@Test
	public void kexAlgorithmListKeepsFactoryOrder() throws Exception {
		assertEquals(MLKEM768_X25519_SHA256 + "," + CURVE25519_SHA256,
			SshSessionFactory.kexAlgorithmList("host", CURVE25519_SHA256 + ", " + MLKEM768_X25519_SHA256));
		assertEquals(OFFERED_KEY_EXCHANGE,
			SshSessionFactory.kexAlgorithmList("host", "^" + ECDH_SHA2_NISTP521));
	}

	/**
	 * An absent or blank value keeps the full list, and {@code +} cannot add to it.
	 */
	@Test
	public void kexAlgorithmListKeepsFullListForAbsentBlankOrAppend() throws Exception {
		assertEquals(OFFERED_KEY_EXCHANGE, SshSessionFactory.kexAlgorithmList("host", null));
		assertEquals(OFFERED_KEY_EXCHANGE, SshSessionFactory.kexAlgorithmList("host", ""));
		assertEquals(OFFERED_KEY_EXCHANGE, SshSessionFactory.kexAlgorithmList("host", "  \t"));
		assertEquals(OFFERED_KEY_EXCHANGE,
			SshSessionFactory.kexAlgorithmList("host", "+" + DIFFIE_HELLMAN_GROUP14_SHA256));
	}

	/**
	 * Plain and {@code -} values accept patterns, whitespace, and a trailing comma.
	 */
	@Test
	public void kexAlgorithmListNarrowsWithPatternsAndWhitespace() throws Exception {
		assertEquals(MLKEM768_X25519_SHA256 + "," + CURVE25519_SHA256,
			SshSessionFactory.kexAlgorithmList("host", " " + MLKEM768_X25519_SHA256 + " ,\t" + CURVE25519_SHA256 + ","));
		assertEquals(MLKEM768_X25519_SHA256, SshSessionFactory.kexAlgorithmList("host", "mlkem*"));
		assertEquals(CURVE25519_SHA256 + "," + CURVE25519_SHA256_LIBSSH,
			SshSessionFactory.kexAlgorithmList("host", "curve25519-sha256*"));
		assertEquals(String.join(",", MLKEM768_X25519_SHA256, CURVE25519_SHA256, CURVE25519_SHA256_LIBSSH),
			SshSessionFactory.kexAlgorithmList("host", "-ecdh-sha2-nistp*"));
		assertEquals(String.join(",", MLKEM768_X25519_SHA256, ECDH_SHA2_NISTP256, ECDH_SHA2_NISTP384,
				ECDH_SHA2_NISTP521),
			SshSessionFactory.kexAlgorithmList("host", "-curve25519-sha256, curve25519-sha256@libssh.org"));
	}

	/**
	 * A non-blank value that leaves nothing throws, naming the host and the value.
	 */
	@Test
	public void kexAlgorithmListFailsClosedWhenNothingIsLeft() {
		for (String value : List.of("mlkem768x25519-sha265", "MLKEM768X25519-SHA256", "-*", "nomatch*",
				DIFFIE_HELLMAN_GROUP14_SHA256, ",")) {
			IOException e = assertThrows(value, IOException.class,
				() -> SshSessionFactory.kexAlgorithmList("git.example", value));
			assertTrue(e.getMessage(), e.getMessage().contains("'git.example'"));
			assertTrue(e.getMessage(), e.getMessage().contains("'" + value + "'"));
		}
	}

	/**
	 * ML-KEM needs Bouncy Castle at runtime. If a dependency change drops it, this fails instead of the client
	 * quietly offering only classical key exchange.
	 */
	@Test
	public void mlkem768x25519IsSupported() {
		assertTrue(BuiltinDHFactories.mlkem768x25519.isSupported());
	}

	private void assertFailsClosed(String kexAlgorithms, BuiltinDHFactories serverKex) throws Exception {
		AtomicReference<String> negotiated = new AtomicReference<>();
		TransportException e = assertThrows(TransportException.class,
			() -> connect(sshConfig(
				"Host *",
				"StrictHostKeyChecking no",
				"KexAlgorithms " + kexAlgorithms), serverKex, negotiated));
		assertNull(negotiated.get());
		StringBuilder messages = new StringBuilder();
		for (Throwable t = e; t != null; t = t.getCause()) {
			messages.append(t.getMessage()).append('\n');
		}
		assertTrue(messages.toString(), messages.toString().contains("leaves no supported key exchange algorithm"));
		assertTrue(messages.toString(), messages.toString().contains("'" + kexAlgorithms + "'"));
	}

	private void assertRefused(File sshDir, BuiltinDHFactories serverKex) throws Exception {
		AtomicReference<String> negotiated = new AtomicReference<>();
		assertThrows(TransportException.class, () -> connect(sshDir, serverKex, negotiated));
		assertNotEquals(serverKex.getName(), negotiated.get());
	}

	private void assertNegotiated(BuiltinDHFactories serverKex, String expected) throws Exception {
		String[] result = negotiate(sshConfig("Host *", "StrictHostKeyChecking no"), serverKex);
		assertEquals(expected, result[0]);
		assertEquals(OFFERED_KEY_EXCHANGE, keyExchangeNames(result[1]));
	}

	/**
	 * Drops SSH key-exchange extension markers such as {@code ext-info-c} from a proposal.
	 */
	private static String keyExchangeNames(String proposal) {
		StringBuilder names = new StringBuilder();
		for (String name : proposal.split(",")) {
			if (KexExtensions.IS_KEX_EXTENSION_SIGNAL.test(name)
				|| KexExtensions.STRICT_KEX_CLIENT_EXTENSION.equalsIgnoreCase(name)
				|| KexExtensions.STRICT_KEX_SERVER_EXTENSION.equalsIgnoreCase(name)) {
				continue;
			}
			if (names.length() > 0) {
				names.append(',');
			}
			names.append(name);
		}
		return names.toString();
	}

	/**
	 * @return negotiated algorithm, then the client key-exchange proposal
	 */
	private String[] negotiate(File sshDir, BuiltinDHFactories serverKex) throws Exception {
		AtomicReference<String> negotiated = new AtomicReference<>();
		AtomicReference<String> proposal = new AtomicReference<>();
		connect(sshDir, serverKex, negotiated, proposal);
		if (negotiated.get() == null) {
			fail("SSH key exchange did not complete");
		}
		return new String[] { negotiated.get(), proposal.get() };
	}

	private void connect(File sshDir, BuiltinDHFactories serverKex, AtomicReference<String> negotiated) throws Exception {
		connect(sshDir, serverKex, negotiated, new AtomicReference<>());
	}

	private void connect(File sshDir, BuiltinDHFactories serverKex, AtomicReference<String> negotiated,
			     AtomicReference<String> proposal) throws Exception {
		Path dir = sshDir.toPath();
		SshServer server = SshServer.setUpDefaultServer();
		server.setPort(0);
		server.setKeyExchangeFactories(List.of(ServerBuilder.DH2KEX.apply(serverKex)));
		server.setKeyPairProvider(new SimpleGeneratorHostKeyProvider(dir.resolve("host.ser")));
		server.setPasswordAuthenticator((username, password, session) -> true);
		server.addSessionListener(new SessionListener() {
			@Override
			public void sessionEvent(Session session, Event event) {
				if (event == Event.KexCompleted || event == Event.KeyEstablished) {
					negotiated.set(session.getNegotiatedKexParameter(KexProposalOption.ALGORITHMS));
					proposal.set(session.getClientKexProposals().get(KexProposalOption.ALGORITHMS));
				}
			}
		});
		SshSessionFactory factory = new SshSessionFactory(sshDir);
		SshdSession session = null;
		try {
			server.start();
			URIish uri = new URIish("ssh://git@127.0.0.1:" + server.getPort() + "/repo.git");
			session = factory.getSession(uri, new SshUsernamePasswordCredentialsProvider("git", "secret"), FS.DETECTED, 15000);
		} finally {
			if (session != null) {
				session.disconnect();
			}
			factory.close();
			server.stop();
			FileUtils.deleteDirectory(sshDir);
		}
	}

	private File sshConfig(String... lines) throws Exception {
		Path dir = Files.createTempDirectory("crafter-ssh-kex");
		StringBuilder config = new StringBuilder();
		for (String line : lines) {
			if (line.startsWith("Host ") || line.startsWith("Match ")) {
				config.append(line).append('\n');
			} else {
				config.append('\t').append(line).append('\n');
			}
		}
		Files.writeString(dir.resolve("config"), config.toString());
		return dir.toFile();
	}

}
