package org.kohsuke.groovy.sandbox.impl;

/**
 * Receiver passed by {@link org.kohsuke.groovy.sandbox.SandboxTransformer} to {@link Checker#checkedCall}
 * for an implicit-this method call inside a closure body. It wraps the closure itself.
 * <p>
 * A dedicated type is used so that the marker cannot be confused with a value produced by script code,
 * such as the result of an explicit {@code closure.asWritable()} call.
 */
public final class ImplicitClosureReceiver {
	private final Object closure;

	public ImplicitClosureReceiver(Object closure) {
		this.closure = closure;
	}

	public Object getClosure() {
		return closure;
	}
}
