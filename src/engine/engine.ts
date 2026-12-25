/** The engines that draw a diagram with arc-diagram's own layout and view, one per curated type. */
export type CuratedEngine = "curated-sequence" | "curated-flowchart" | "curated-state" | "curated-er" | "curated-class";

/** Every engine a render can report: a curated one, or Mermaid's own renderer. */
export type RenderEngine = CuratedEngine | "mermaid-fallback";
