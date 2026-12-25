import { Effect } from "effect";
import type { ErLayout } from "../engine/diagrams/er/layout.ts";
import type { ErModel } from "../engine/diagrams/er/model.ts";
import { erCuratedView } from "../engine/diagrams/er/view.ts";
import type { FlowchartLayout } from "../engine/diagrams/flowchart/layout.ts";
import type { FlowchartModel } from "../engine/diagrams/flowchart/model.ts";
import { flowchartCuratedView } from "../engine/diagrams/flowchart/view.ts";
import type { SequenceLayout } from "../engine/diagrams/sequence/layout.ts";
import type { SequenceDiagramModel } from "../engine/diagrams/sequence/model.ts";
import type { CuratedEngine } from "../engine/engine.ts";
import type { DiagramRenderError } from "../engine/errors.ts";
import { renderCuratedSvgString } from "../engine/export/svg.ts";
import { sequenceCuratedView } from "../engine/pipeline.ts";
import type { ResolvedTheme } from "../engine/themes.ts";

/** A model and where its parts go: all that is needed to draw it. */
export type Placed =
  | { readonly kind: "sequence"; readonly model: SequenceDiagramModel; readonly layout: SequenceLayout }
  | { readonly kind: "flowchart" | "class"; readonly model: FlowchartModel; readonly layout: FlowchartLayout }
  | { readonly kind: "er"; readonly model: ErModel; readonly layout: ErLayout };

/** Draws a placed model as an SVG string, in any theme, without laying it out again. */
export const drawPlaced = (
  placed: Placed,
  engine: CuratedEngine,
  theme: ResolvedTheme,
  mermaidSource: string,
  adaptiveDarkTheme?: ResolvedTheme,
): Effect.Effect<string, DiagramRenderError> => {
  const plain = { theme, dots: false, ...(adaptiveDarkTheme !== undefined ? { adaptiveDarkTheme } : {}) };
  const view =
    placed.kind === "sequence"
      ? sequenceCuratedView({ ...plain, mermaidSource, model: placed.model, layout: placed.layout })
      : placed.kind === "er"
        ? erCuratedView({ ...plain, model: placed.model, layout: placed.layout })
        : flowchartCuratedView({ ...plain, model: placed.model, layout: placed.layout });
  return renderCuratedSvgString({
    view,
    engine,
    title: placed.model.title,
    description: placed.model.description,
    mermaidSource,
    ...(adaptiveDarkTheme !== undefined ? { adaptiveDarkTheme } : {}),
  });
};
