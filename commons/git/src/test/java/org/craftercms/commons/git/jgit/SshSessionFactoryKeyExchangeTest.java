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
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.fail;

/**
 * Negotiates {@link SshSessionFactory} key exchange against an in-process Apache SSHD server.
 */
public class SshSessionFactoryKeyExchangeTest {

	private static final String MLKEM768_X25519_SHA256 = BuiltinDHFactories.mlkem768x25519.getName();

	private static final String ECDH_SHA2_NISTP384 = BuiltinDHFactories.ecdhp384.getName();

	/**
	 * The bundled Git server offers only {@code mlkem768x25519-sha256}. The client uses the strict list.
	 */
	@Test(timeout = 20000)
	public void bundledGitServerNegotiatesMlkem768x25519() throws Exception {
		String[] result = negotiate(sshConfig("Host *", "StrictHostKeyChecking no"), BuiltinDHFactories.mlkem768x25519);
		assertEquals(MLKEM768_X25519_SHA256, result[0]);
		assertEquals(MLKEM768_X25519_SHA256, keyExchangeNames(result[1]));
	}

	/**
	 * {@code ecdh-sha2-nistp384} is negotiated only when the connected host sets the per-remote flag.
	 */
	@Test(timeout = 20000)
	public void perRemoteFlagNegotiatesEcdhSha2Nistp384() throws Exception {
		String[] result = negotiate(sshConfig(
			"Host 127.0.0.1",
			"StrictHostKeyChecking no",
			SshSessionFactory.ALLOW_ECDH_SHA2_NISTP384 + " yes"), BuiltinDHFactories.ecdhp384);
		assertEquals(ECDH_SHA2_NISTP384, result[0]);
		assertEquals(MLKEM768_X25519_SHA256 + "," + ECDH_SHA2_NISTP384, keyExchangeNames(result[1]));
	}

	/**
	 * A {@code KexAlgorithms} entry cannot add P-384 when the per-remote flag is unset.
	 */
	@Test(timeout = 20000)
	public void strictListIgnoresKexAlgorithmsEcdhSha2Nistp384() throws Exception {
		assertEcdhRefused(sshConfig(
			"Host *",
			"StrictHostKeyChecking no",
			"KexAlgorithms " + ECDH_SHA2_NISTP384));
	}

	/**
	 * The flag on a different host does not apply to this remote.
	 */
	@Test(timeout = 20000)
	public void flagForAnotherHostDoesNotAllowEcdhSha2Nistp384() throws Exception {
		assertEcdhRefused(sshConfig(
			"Host github.example",
			SshSessionFactory.ALLOW_ECDH_SHA2_NISTP384 + " yes",
			"Host *",
			"StrictHostKeyChecking no"));
	}

	private void assertEcdhRefused(File sshDir) throws Exception {
		AtomicReference<String> negotiated = new AtomicReference<>();
		assertThrows(TransportException.class,
			() -> connect(sshDir, BuiltinDHFactories.ecdhp384, negotiated));
		assertNotEquals(ECDH_SHA2_NISTP384, negotiated.get());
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
