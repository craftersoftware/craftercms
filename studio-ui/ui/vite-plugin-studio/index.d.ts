import type { Plugin } from 'rollup';

export interface StudioPluginOptions {
	/** Where the search for `craftercms-plugin.yaml` starts. Defaults to the Vite root, or the current directory. */
	root?: string;
	/** The W4 contract map: see `src/contract.mjs`. Defaults to `getContractExports` there, which has no map yet. */
	contractExports?: (specifier: string) => string[] | null | undefined;
}

/** Rollup plugin; Vite runs it too (`enforce: 'pre'`). */
export default function studioPlugin(options?: StudioPluginOptions): Plugin & { enforce: 'pre' };
