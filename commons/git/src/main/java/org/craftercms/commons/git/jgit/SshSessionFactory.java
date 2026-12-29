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
import org.eclipse.jgit.errors.InvalidPatternException;
import org.eclipse.jgit.errors.TransportException;
import org.eclipse.jgit.fnmatch.FileNameMatcher;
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
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.file.InvalidPathException;
import java.security.KeyPair;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/**
 * Extension of {@link SshdSessionFactory} that overrides the default SSH configuration.
 * <p>
 * Key exchange offers {@code mlkem768x25519-sha256} first, then {@code curve25519-sha256}, its libssh name, and
 * the NIST P-256, P-384, and P-521 curves. A server that supports the hybrid algorithm selects it. A server that
 * does not can still use Curve25519 or those NIST curves.
 * <p>
 * A host's SSH config {@code KexAlgorithms} entry can narrow that offer but never add to it. For example,
 * {@code KexAlgorithms mlkem768x25519-sha256} makes that host hybrid-only, and
 * {@code KexAlgorithms -ecdh-sha2-nistp*} drops the NIST curves for that host. An entry that leaves no algorithm,
 * such as a misspelled name, fails the connection instead of falling back to the full offer.
 * <p>
 * An algorithm that Apache SSHD reports as unsupported, for example ML-KEM without Bouncy Castle, is left out of
 * the offer.
 *
 * @author joseross
 * @since 4.0.0
 */
public class SshSessionFactory extends SshdSessionFactory {

	private static final Logger logger = LoggerFactory.getLogger(SshSessionFactory.class);

	/**
	 * Client key-exchange offer, most preferred first. Names come from Apache SSHD.
	 */
	private static final BuiltinDHFactories[] KEY_EXCHANGE = {
		BuiltinDHFactories.mlkem768x25519,
		BuiltinDHFactories.curve25519,
		BuiltinDHFactories.curve25519_libssh,
		BuiltinDHFactories.ecdhp256,
		BuiltinDHFactories.ecdhp384,
		BuiltinDHFactories.ecdhp521
	};

	/**
	 * {@link #KEY_EXCHANGE} without the algorithms this runtime cannot use.
	 */
	private static final List<BuiltinDHFactories> SUPPORTED_KEY_EXCHANGE = supportedKeyExchange();

	/**
	 * Host and {@code KexAlgorithms} pairs already warned about, so a repeated connection logs at debug only.
	 */
	private static final Set<String> WARNED = ConcurrentHashMap.newKeySet();

	/**
	 * The folder for the SSH configuration
	 */
	protected File sshConfig;

	public SshSessionFactory(File sshConfig) {
		this.sshConfig = sshConfig;
	}

	/**
	 * Opens a session whose key-exchange factories are {@code mlkem768x25519-sha256}, then Curve25519 and the
	 * NIST P-256, P-384, and P-521 curves.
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
		client.setKeyExchangeFactories(keyExchangeFactories());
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
	 * Replaces {@code KexAlgorithms} with this factory's list, narrowed by the host's ssh-config
	 * {@code KexAlgorithms} entry if it has one, so that entry cannot put any other algorithm into the proposal.
	 */
	private HostConfigEntryResolver hostConfigResolver(SshConfigStore store) {
		HostConfigEntryResolver delegate = new JGitSshConfig(store);
		return (host, port, localAddress, username, proxyJump, attributes) -> {
			HostConfigEntry entry = delegate.resolveEffectiveHost(
				host, port, localAddress, username, proxyJump, attributes);
			String configured = entry != null ? entry.getProperty(SshConstants.KEX_ALGORITHMS) : null;
			if (entry == null) {
				int resolvedPort = port > 0 ? port : SshConstants.SSH_DEFAULT_PORT;
				entry = new HostConfigEntry(host, host, resolvedPort, username);
			}
			entry.setProperty(SshConstants.KEX_ALGORITHMS, kexAlgorithmList(host, configured));
			return entry;
		};
	}

	private static List<BuiltinDHFactories> supportedKeyExchange() {
		List<BuiltinDHFactories> supported = new ArrayList<>();
		for (BuiltinDHFactories factory : KEY_EXCHANGE) {
			if (factory.isSupported()) {
				supported.add(factory);
			} else {
				logger.warn("SSH key exchange '{}' is not supported in this runtime and will not be offered",
					factory.getName());
			}
		}
		return Collections.unmodifiableList(supported);
	}

	private static List<KeyExchangeFactory> keyExchangeFactories() {
		List<KeyExchangeFactory> factories = new ArrayList<>();
		for (BuiltinDHFactories factory : SUPPORTED_KEY_EXCHANGE) {
			factories.add(ClientBuilder.DH2KEX.apply(factory));
		}
		return factories;
	}

	/**
	 * Narrows this factory's list by an ssh-config {@code KexAlgorithms} value, keeping this factory's order.
	 * <ul>
	 *     <li>An absent or blank value keeps the full list.</li>
	 *     <li>A plain list keeps only the algorithms it names.</li>
	 *     <li>A {@code -} list removes the algorithms it names.</li>
	 *     <li>A {@code +} or {@code ^} list would only add or reorder algorithms, so it is ignored.</li>
	 * </ul>
	 * Plain and {@code -} lists accept {@code *} and {@code ?} patterns. Names are case-sensitive, as in OpenSSH.
	 *
	 * @param host       the host being connected, for messages
	 * @param configured the host's ssh-config {@code KexAlgorithms} value, or {@code null}
	 * @return comma-separated algorithm names, most preferred first
	 * @throws IOException if a non-blank value leaves no algorithm, so a restriction that cannot be applied fails
	 *                     the connection instead of offering the full list
	 */
	static String kexAlgorithmList(String host, String configured) throws IOException {
		List<String> offer = new ArrayList<>();
		for (BuiltinDHFactories factory : SUPPORTED_KEY_EXCHANGE) {
			offer.add(factory.getName());
		}
		if (configured == null || configured.isBlank()) {
			return String.join(",", offer);
		}
		String value = configured.trim();
		List<String> narrowed = new ArrayList<>(offer);
		switch (value.charAt(0)) {
			case '+':
			case '^':
				warnOnce(host, value, "Ignoring KexAlgorithms '{}' for host '{}': it cannot add to or reorder the "
					+ "key exchange list");
				break;
			case '-':
				narrowed.removeIf(name -> matchesAny(host, name, value.substring(1)));
				break;
			default:
				narrowed.removeIf(name -> !matchesAny(host, name, value));
				break;
		}
		if (narrowed.isEmpty()) {
			throw new IOException("KexAlgorithms '" + value + "' for host '" + host + "' leaves no supported key "
				+ "exchange algorithm. Supported: " + String.join(",", offer));
		}
		return String.join(",", narrowed);
	}

	private static boolean matchesAny(String host, String name, String patterns) {
		for (String pattern : patterns.split("\\s*,\\s*")) {
			if (pattern.indexOf('*') < 0 && pattern.indexOf('?') < 0) {
				if (pattern.equals(name)) {
					return true;
				}
				continue;
			}
			try {
				FileNameMatcher matcher = new FileNameMatcher(pattern, null);
				matcher.append(name);
				if (matcher.isMatch()) {
					return true;
				}
			} catch (InvalidPatternException e) {
				warnOnce(host, pattern, "Ignoring invalid KexAlgorithms pattern '{}' for host '{}'");
			}
		}
		return false;
	}

	private static void warnOnce(String host, String value, String message) {
		if (WARNED.add(host + '\n' + value)) {
			logger.warn(message, value, host);
		} else {
			logger.debug(message, value, host);
		}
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
