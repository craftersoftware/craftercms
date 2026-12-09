import type { Plugin } from 'rollup';

/** Rollup plugin; Vite runs it too (`enforce: 'pre'`). */
export default function studioPlugin(): Plugin & { enforce: 'pre' };
