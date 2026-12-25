import ElkBundle, { type ELK } from "elkjs/lib/elk.bundled.js";

// The typings declare an ES default export, while Node's CJS interop and Vite's CJS bundler may
// expose either the constructor directly or `{ default: constructor }`.
const ElkConstructor = ((ElkBundle as unknown as { readonly default?: unknown }).default ??
  ElkBundle) as typeof ElkBundle;

/** One ELK instance for every layout: it keeps no state between calls. */
export const elk: ELK = new ElkConstructor();
