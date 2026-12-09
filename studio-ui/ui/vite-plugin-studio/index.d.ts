import type { Plugin } from 'rollup';

export interface StudioPluginOptions {
	/** Where the search for `craftercms-plugin.yaml` starts. Defaults to the Vite root, or the current directory. */
	root?: string;
}

/** Rollup plugin; Vite runs it too (`enforce: 'pre'`). */
export default function studioPlugin(options?: StudioPluginOptions): Plugin & { enforce: 'pre' };
