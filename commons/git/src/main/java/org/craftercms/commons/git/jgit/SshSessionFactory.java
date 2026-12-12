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

import org.apache.sshd.client.ClientBuilder;
import org.apache.sshd.client.SshClient;
import org.apache.sshd.client.auth.UserAuthFactory;
import org.apache.sshd.client.auth.keyboard.UserAuthKeyboardInteractiveFactory;
import org.apache.sshd.client.auth.password.UserAuthPasswordFactory;
import org.apache.sshd.client.config.hosts.HostConfigEntry;
import org.apache.sshd.client.config.hosts.HostConfigEntryResolver;
import org.apache.sshd.common.NamedFactory;
import org.apache.sshd.common.compression.BuiltinCompressions;
import org.apache.sshd.common.config.keys.FilePasswordProvider;
import org.apache.sshd.common.kex.BuiltinDHFactories;
import org.apache.sshd.common.kex.KeyExchangeFactory;
import org.apache.sshd.common.keyprovider.KeyIdentityProvider;
import org.apache.sshd.common.signature.BuiltinSignatures;
import org.apache.sshd.common.signature.Signature;
import org.eclipse.jgit.errors.TransportException;
import org.eclipse.jgit.internal.transport.sshd.GssApiWithMicAuthFactory;
import org.eclipse.jgit.internal.transport.sshd.JGitPublicKeyAuthFactory;
import org.eclipse.jgit.internal.transport.sshd.JGitServerKeyVerifier;
import org.eclipse.jgit.internal.transport.sshd.JGitSshClient;
import org.eclipse.jgit.internal.transport.sshd.JGitSshConfig;
import org.eclipse.jgit.internal.transport.sshd.JGitUserInteraction;
import org.eclipse.jgit.internal.transport.sshd.PasswordProviderWrapper;
import org.eclipse.jgit.internal.transport.sshd.agent.JGitSshAgentFactory;
import org.eclipse.jgit.transport.CredentialsProvider;
import org.eclipse.jgit.transport.SshConfigStore;
import org.eclipse.jgit.transport.SshConstants;
import org.eclipse.jgit.transport.URIish;
import org.eclipse.jgit.transport.sshd.DefaultProxyDataFactory;
import org.eclipse.jgit.transport.sshd.KeyPasswordProvider;
import org.eclipse.jgit.transport.sshd.KeyPasswordProviderFactory;
import org.eclipse.jgit.transport.sshd.SshdSession;
import org.eclipse.jgit.transport.sshd.SshdSessionFactory;
import org.eclipse.jgit.transport.sshd.agent.ConnectorFactory;
import org.eclipse.jgit.util.FS;

import java.io.File;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.file.InvalidPathException;
import java.security.KeyPair;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.Supplier;

/**
 * Extension of {@link SshdSessionFactory} that overrides the default SSH configuration.
 * <p>
 * Key exchange is Apache SSHD {@code mlkem768x25519-sha256}. {@code ecdh-sha2-nistp384} is added only when the
 * remote's SSH config sets {@value #ALLOW_ECDH_SHA2_NISTP384} to {@code yes}. The bundled Git server does not set
 * that flag, so those connections stay on the strict list.
 *
 * @author joseross
 * @since 4.0.0
 */
public class SshSessionFactory extends SshdSessionFactory {

	/**
	 * Per-remote SSH config flag. {@code yes} allows {@code ecdh-sha2-nistp384} in addition to
	 * {@code mlkem768x25519-sha256} for hosts matched by that entry.
	 */
	public static final String ALLOW_ECDH_SHA2_NISTP384 = "AllowEcdhSha2Nistp384";

	/**
	 * The folder for the SSH configuration
	 */
	protected File sshConfig;

	public SshSessionFactory(File sshConfig) {
		this.sshConfig = sshConfig;
	}

	/**
	 * Opens a session whose key-exchange factories are {@code mlkem768x25519-sha256}, plus
	 * {@code ecdh-sha2-nistp384} when this remote's SSH config sets {@link #ALLOW_ECDH_SHA2_NISTP384}.
	 * <p>
	 * JGit builds the Apache SSHD client inside {@link SshdSessionFactory#getSession} and does not expose that
	 * client. {@link SshdSession}'s constructor and {@code connect} are package-private, so this override builds
	 * the client itself and opens the session reflectively in order to call {@code setKeyExchangeFactories}.
	 */
	@Override
	public SshdSession getSession(URIish uri, CredentialsProvider credentialsProvider, FS fs, int tms)
		throws TransportException {
		try {
			return openSession(uri, () -> createClient(uri, credentialsProvider), tms);
		} catch (TransportException e) {
			throw e;
		} catch (Exception e) {
			throw new TransportException(uri, e.getMessage(), e);
		}
	}

	// Prevents the current user's home from being used
	@Override
	public File getHomeDirectory() {
		return sshConfig.getParentFile();
	}

	@Override
	public File getSshDirectory() {
		return sshConfig;
	}

	// Prevents other authentication methods from being used
	@Override
	protected String getDefaultPreferredAuthentications() {
		return "password";
	}

	// Prevents using the native ssh agent
	@Override
	protected ConnectorFactory getConnectorFactory() {
		return null;
	}

	private SshClient createClient(URIish uri, CredentialsProvider credentialsProvider) {
		File home = getHomeDirectory();
		if (home == null) {
			home = FS.DETECTED.userHome();
		}
		File sshDir = getSshDirectory();
		if (sshDir == null) {
			sshDir = new File(home, SshConstants.SSH_DIR);
		}
		SshConfigStore store = createSshConfigStore(home, getSshConfig(sshDir), getLocalUserName());
		boolean allowEcdhSha2Nistp384 = allowEcdhSha2Nistp384(store, uri);
		Supplier<KeyPasswordProvider> keyPasswordProvider = newKeyPasswordProvider(credentialsProvider);
		FilePasswordProvider filePasswordProvider = new PasswordProviderWrapper(keyPasswordProvider);
		Iterable<KeyPair> keys = getDefaultKeys(sshDir);
		KeyIdentityProvider defaultKeysProvider = keys instanceof KeyIdentityProvider
			? (KeyIdentityProvider) keys
			: session -> keys;
		SshClient client = ClientBuilder.builder()
			.factory(JGitSshClient::new)
			.filePasswordProvider(filePasswordProvider)
			.hostConfigEntryResolver(hostConfigResolver(store))
			.serverKeyVerifier(new JGitServerKeyVerifier(getServerKeyDatabase(home, sshDir)))
			.signatureFactories(signatureFactories())
			.compressionFactories(new ArrayList<>(BuiltinCompressions.VALUES))
			.build();
		client.setKeyExchangeFactories(keyExchangeFactories(allowEcdhSha2Nistp384));
		client.setUserInteraction(new JGitUserInteraction(credentialsProvider));
		client.setUserAuthFactories(userAuthFactories());
		client.setKeyIdentityProvider(defaultKeysProvider);
		ConnectorFactory connectors = getConnectorFactory();
		if (connectors != null) {
			client.setAgentFactory(new JGitSshAgentFactory(connectors, home));
		}
		JGitSshClient jgitClient = (JGitSshClient) client;
		jgitClient.setKeyCache(getKeyCache());
		jgitClient.setProxyDatabase(new DefaultProxyDataFactory());
		jgitClient.setCredentialsProvider(credentialsProvider);
		jgitClient.setKeyPasswordProviderFactory(keyPasswordProvider);
		String defaultAuths = getDefaultPreferredAuthentications();
		if (defaultAuths != null) {
			jgitClient.setAttribute(JGitSshClient.PREFERRED_AUTHENTICATIONS, defaultAuths);
		}
		if (home != null) {
			try {
				jgitClient.setAttribute(JGitSshClient.HOME_DIRECTORY, home.getAbsoluteFile().toPath());
			} catch (SecurityException | InvalidPathException e) {
				// Ignore a home path that cannot be stored on the client.
			}
		}
		return client;
	}

	/**
	 * Pins {@code KexAlgorithms} to this factory's list so an ssh-config {@code KexAlgorithms} line cannot put
	 * any other algorithm back into the proposal. The P-384 flag is read from the entry before that pin.
	 */
	private HostConfigEntryResolver hostConfigResolver(SshConfigStore store) {
		HostConfigEntryResolver delegate = new JGitSshConfig(store);
		return (host, port, localAddress, username, proxyJump, attributes) -> {
			HostConfigEntry entry = delegate.resolveEffectiveHost(
				host, port, localAddress, username, proxyJump, attributes);
			boolean allowEcdhSha2Nistp384 = entry != null && isEnabled(entry.getProperty(ALLOW_ECDH_SHA2_NISTP384));
			if (entry == null) {
				int resolvedPort = port > 0 ? port : SshConstants.SSH_DEFAULT_PORT;
				entry = new HostConfigEntry(host, host, resolvedPort, username);
			}
			entry.setProperty(SshConstants.KEX_ALGORITHMS, kexAlgorithmList(allowEcdhSha2Nistp384));
			return entry;
		};
	}

	private boolean allowEcdhSha2Nistp384(SshConfigStore store, URIish uri) {
		if (store == null || uri.getHost() == null) {
			return false;
		}
		String value = store.lookup(uri.getHost(), uri.getPort(), uri.getUser()).getValue(ALLOW_ECDH_SHA2_NISTP384);
		return isEnabled(value);
	}

	private static boolean isEnabled(String value) {
		return "yes".equalsIgnoreCase(value) || "true".equalsIgnoreCase(value);
	}

	private static List<KeyExchangeFactory> keyExchangeFactories(boolean allowEcdhSha2Nistp384) {
		List<KeyExchangeFactory> factories = new ArrayList<>();
		factories.add(ClientBuilder.DH2KEX.apply(BuiltinDHFactories.mlkem768x25519));
		if (allowEcdhSha2Nistp384) {
			factories.add(ClientBuilder.DH2KEX.apply(BuiltinDHFactories.ecdhp384));
		}
		return factories;
	}

	private static String kexAlgorithmList(boolean allowEcdhSha2Nistp384) {
		String algorithms = BuiltinDHFactories.mlkem768x25519.getName();
		if (allowEcdhSha2Nistp384) {
			algorithms = algorithms + "," + BuiltinDHFactories.ecdhp384.getName();
		}
		return algorithms;
	}

	private Supplier<KeyPasswordProvider> newKeyPasswordProvider(CredentialsProvider credentialsProvider) {
		return () -> {
			KeyPasswordProvider provider = createKeyPasswordProvider(credentialsProvider);
			if (provider != null) {
				return provider;
			}
			return KeyPasswordProviderFactory.getInstance().apply(credentialsProvider);
		};
	}

	private static List<UserAuthFactory> userAuthFactories() {
		return Arrays.asList(
			GssApiWithMicAuthFactory.INSTANCE,
			JGitPublicKeyAuthFactory.FACTORY,
			UserAuthPasswordFactory.INSTANCE,
			UserAuthKeyboardInteractiveFactory.INSTANCE);
	}

	/**
	 * Same signature list as JGit's session factory. Overriding session setup must not drop certificate or DSA
	 * signatures that Apache SSHD no longer installs by default.
	 */
	@SuppressWarnings("deprecation")
	private static List<NamedFactory<Signature>> signatureFactories() {
		return Arrays.asList(
			BuiltinSignatures.nistp256_cert,
			BuiltinSignatures.nistp384_cert,
			BuiltinSignatures.nistp521_cert,
			BuiltinSignatures.ed25519_cert,
			BuiltinSignatures.rsaSHA512_cert,
			BuiltinSignatures.rsaSHA256_cert,
			BuiltinSignatures.rsa_cert,
			BuiltinSignatures.nistp256,
			BuiltinSignatures.nistp384,
			BuiltinSignatures.nistp521,
			BuiltinSignatures.ed25519,
			BuiltinSignatures.sk_ecdsa_sha2_nistp256,
			BuiltinSignatures.sk_ssh_ed25519,
			BuiltinSignatures.rsaSHA512,
			BuiltinSignatures.rsaSHA256,
			BuiltinSignatures.rsa,
			BuiltinSignatures.dsa_cert,
			BuiltinSignatures.dsa);
	}

	/**
	 * {@link SshdSession} does not expose a public constructor or connect method.
	 */
	private SshdSession openSession(URIish uri, Supplier<SshClient> clientFactory, int timeoutMillis) throws Exception {
		Constructor<SshdSession> constructor = SshdSession.class.getDeclaredConstructor(URIish.class, Supplier.class);
		constructor.setAccessible(true);
		SshdSession session;
		try {
			session = constructor.newInstance(uri, clientFactory);
		} catch (InvocationTargetException e) {
			throw unwrap(e);
		}
		Method connect = SshdSession.class.getDeclaredMethod("connect", Duration.class);
		connect.setAccessible(true);
		try {
			connect.invoke(session, Duration.ofMillis(timeoutMillis));
		} catch (InvocationTargetException e) {
			throw unwrap(e);
		}
		return session;
	}

	private static Exception unwrap(InvocationTargetException e) {
		Throwable cause = e.getCause();
		if (cause instanceof Error) {
			throw (Error) cause;
		}
		if (cause instanceof Exception) {
			return (Exception) cause;
		}
		return e;
	}

}
