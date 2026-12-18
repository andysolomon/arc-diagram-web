import { Data } from "effect";

export class MermaidParseError extends Data.TaggedError("MermaidParseError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class CuratedRenderUnsupportedError extends Data.TaggedError(
  "CuratedRenderUnsupportedError",
)<{
  readonly diagramType: string;
  readonly reason: string;
}> {}

export class DiagramRenderError extends Data.TaggedError("DiagramRenderError")<{
  readonly stage: "layout" | "svg" | "drawio" | "html" | "png" | "mermaid-fallback";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class ThemeNotFoundError extends Data.TaggedError("ThemeNotFoundError")<{
  readonly theme: string;
  readonly available: ReadonlyArray<string>;
}> {}

export type ArcDiagramError =
  | MermaidParseError
  | CuratedRenderUnsupportedError
  | DiagramRenderError
  | ThemeNotFoundError;
