import { Effect } from "effect";
import { CuratedRenderUnsupportedError, DiagramRenderError } from "../errors.ts";
import type { CuratedEngine } from "../engine.ts";
import { renderDiagramHtml } from "../export/html.ts";
import { renderCuratedSvgString } from "../export/svg.ts";
import type { PreparedMermaidDiagram } from "../parser/mermaid.ts";
import type { ResolvedTheme } from "../themes.ts";
import { buildErMxFile } from "./er/drawio.ts";
import { layoutErDiagram } from "./er/layout.ts";
import { normalizeErModel } from "./er/normalize.ts";
import { erCuratedView } from "./er/view.ts";
import { buildFlowchartMxFile } from "./flowchart/drawio.ts";
import { layoutFlowchart } from "./flowchart/layout.ts";
import { normalizeFlowchartModel } from "./flowchart/normalize.ts";
import { flowchartCuratedView } from "./flowchart/view.ts";
import { buildSequenceMxFile } from "./sequence/drawio.ts";
import { layoutSequenceDiagram } from "./sequence/layout.ts";
import { normalizeSequenceModel } from "./sequence/normalize.ts";
import {
  buildSequenceDarkCss,
  renderSequenceSvgView,
  type SequenceSvgProps,
} from "./sequence/view.ts";
import type { CuratedView } from "./shared/svg.ts";
import { normalizeStateModel } from "./state/normalize.ts";

export interface CuratedRenderRequest {
  readonly prepared: PreparedMermaidDiagram;
  readonly theme: ResolvedTheme;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
  readonly title?: string | undefined;
  readonly eyebrow?: string | undefined;
  readonly dots: boolean;
  readonly framed: boolean;
  readonly showLegend?: boolean | undefined;
  readonly forced?: boolean | undefined;
}

export interface CuratedRenderOutput {
  readonly engine: CuratedEngine;
  readonly title: string;
  readonly eyebrow: string;
  readonly width: number;
  readonly height: number;
  readonly svg: string;
  readonly mxFileXml: string;
  readonly html: string;
  readonly warnings?: ReadonlyArray<string> | undefined;
}

export interface DiagramRenderer {
  readonly diagramType: string;
  readonly render: (
    req: CuratedRenderRequest,
  ) => Effect.Effect<CuratedRenderOutput, CuratedRenderUnsupportedError | DiagramRenderError>;
}

export const sequenceDiagramRenderer: DiagramRenderer = {
  diagramType: "sequence",
  render: (req) =>
    Effect.gen(function* () {
      const model = yield* normalizeSequenceModel(
        req.prepared.model,
        req.prepared.annotations,
        {
          title: req.title,
          eyebrow: req.eyebrow,
        },
      );
      const layout = layoutSequenceDiagram(model, {
        showLegend: req.showLegend ?? req.prepared.annotations.legend,
      });

      const svgProps: SequenceSvgProps = {
        model,
        layout,
        theme: req.theme,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
        dots: req.dots,
        mermaidSource: req.prepared.source,
      };

      const view: CuratedView = {
        componentName: "ArcSequenceSvg",
        render: (h) => renderSequenceSvgView(h, svgProps),
        darkCss: buildSequenceDarkCss,
      };
      const svg = yield* renderCuratedSvgString({
        view,
        engine: "curated-sequence",
        title: model.title,
        description: model.description,
        mermaidSource: req.prepared.source,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
      });
      const mxFileXml = buildSequenceMxFile(model, layout, req.theme);
      const html = yield* renderDiagramHtml({
        title: model.title,
        eyebrow: model.eyebrow,
        theme: req.theme,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
        framed: req.framed,
        engine: "curated-sequence",
        mermaidSource: req.prepared.source,
        curated: view,
      });

      return {
        engine: "curated-sequence" as const,
        title: model.title,
        eyebrow: model.eyebrow,
        width: layout.width,
        height: layout.height,
        svg,
        mxFileXml,
        html,
      };
    }),
};

/** A renderer over the flowchart layout, view and exports, which state diagrams share. */
const flowRenderer = (
  diagramType: string,
  engine: CuratedEngine,
  normalize: typeof normalizeFlowchartModel,
): DiagramRenderer => ({
  diagramType,
  render: (req) =>
    Effect.gen(function* () {
      const model = yield* normalize(req.prepared.model, req.prepared.annotations, {
        title: req.title,
        eyebrow: req.eyebrow,
        forced: req.forced,
      });
      const warnings = [...model.warnings];
      const options = { showLegend: req.showLegend ?? req.prepared.annotations.legend };
      const layout = yield* layoutFlowchart(model, options).pipe(
        Effect.catch((cause) => {
          if (model.bands === undefined) return Effect.fail(cause);
          warnings.push(`drew the diagram without its bands: ${cause.reason}`);
          return layoutFlowchart({ ...model, bands: undefined }, options);
        }),
      );
      const view = flowchartCuratedView({
        model,
        layout,
        theme: req.theme,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
        dots: req.dots,
      });
      const svg = yield* renderCuratedSvgString({
        view,
        engine,
        title: model.title,
        description: model.description,
        mermaidSource: req.prepared.source,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
      });
      const html = yield* renderDiagramHtml({
        title: model.title,
        eyebrow: model.eyebrow,
        theme: req.theme,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
        framed: req.framed,
        engine,
        mermaidSource: req.prepared.source,
        curated: view,
      });
      const mxFileXml = buildFlowchartMxFile(model, layout, req.theme);

      return {
        engine,
        title: model.title,
        eyebrow: model.eyebrow,
        width: layout.width,
        height: layout.height,
        svg,
        mxFileXml,
        html,
        warnings,
      };
    }),
});

export const flowchartDiagramRenderer = flowRenderer(
  "flowchart-v2",
  "curated-flowchart",
  normalizeFlowchartModel,
);

/** Mermaid reports `stateDiagram` and `stateDiagram-v2` sources both as `stateDiagram`. */
export const stateDiagramRenderer = flowRenderer(
  "stateDiagram",
  "curated-state",
  normalizeStateModel,
);

export const erDiagramRenderer: DiagramRenderer = {
  diagramType: "er",
  render: (req) =>
    Effect.gen(function* () {
      const model = yield* normalizeErModel(req.prepared.model, req.prepared.annotations, {
        title: req.title,
        eyebrow: req.eyebrow,
        forced: req.forced,
      });
      const layout = yield* layoutErDiagram(model, {
        showLegend: req.showLegend ?? req.prepared.annotations.legend,
      });
      const view = erCuratedView({
        model,
        layout,
        theme: req.theme,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
        dots: req.dots,
      });
      const engine = "curated-er" as const;
      const svg = yield* renderCuratedSvgString({
        view,
        engine,
        title: model.title,
        description: model.description,
        mermaidSource: req.prepared.source,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
      });
      const html = yield* renderDiagramHtml({
        title: model.title,
        eyebrow: model.eyebrow,
        theme: req.theme,
        adaptiveDarkTheme: req.adaptiveDarkTheme,
        framed: req.framed,
        engine,
        mermaidSource: req.prepared.source,
        curated: view,
      });
      return {
        engine,
        title: model.title,
        eyebrow: model.eyebrow,
        width: layout.width,
        height: layout.height,
        svg,
        mxFileXml: buildErMxFile(model, layout, req.theme),
        html,
        warnings: model.warnings,
      };
    }),
};

/**
 * Extensible registry of curated diagram renderers covering Sequence, Flowchart, State, and ER.
 * Any unregistered diagram type automatically falls back to mermaid.js.
 */
export const CURATED_RENDERERS: ReadonlyMap<string, DiagramRenderer> = new Map<
  string,
  DiagramRenderer
>([
  [sequenceDiagramRenderer.diagramType, sequenceDiagramRenderer],
  [flowchartDiagramRenderer.diagramType, flowchartDiagramRenderer],
  ["flowchart", flowchartDiagramRenderer],
  ["flowchart-elk", flowchartDiagramRenderer],
  [stateDiagramRenderer.diagramType, stateDiagramRenderer],
  ["state", stateDiagramRenderer],
  [erDiagramRenderer.diagramType, erDiagramRenderer],
]);
