import { Effect } from "effect";
import { layoutGraphDiagram, type GraphLayout } from "./diagrams/graph/layout.ts";
import type { GraphDiagramModel } from "./diagrams/graph/model.ts";
import { parseGraphModel } from "./diagrams/graph/parse.ts";
import { renderGraphSvgString } from "./diagrams/graph/svg.ts";
import { buildSequenceMxFile } from "./diagrams/sequence/drawio.ts";
import { layoutSequenceDiagram, type SequenceLayout } from "./diagrams/sequence/layout.ts";
import type { SequenceDiagramModel } from "./diagrams/sequence/model.ts";
import { normalizeSequenceModel } from "./diagrams/sequence/normalize.ts";
import type { ArcDiagramError } from "./errors.ts";
import { buildFallbackMxFile, embedDrawioContent } from "./export/drawio.ts";
import { renderDiagramHtml } from "./export/html.ts";
import {
  enrichSvgAccessibilityAndSource,
  renderSequenceSvgString,
} from "./export/svg.ts";
import {
  buildMermaidFallbackDarkCss,
  prepareMermaid,
  renderMermaidFallback,
} from "./parser/mermaid.ts";
import {
  resolveThemeSync,
  type ColorMode,
  type ResolvedTheme,
  type ThemeName,
} from "./themes.ts";

export interface LiveRenderOptions {
  readonly theme: ThemeName;
  readonly mode: ColorMode;
  readonly dots: boolean;
  readonly showLegend?: boolean | undefined;
}

export interface RenderedSequenceResult {
  readonly kind: "sequence";
  readonly diagramType: string;
  readonly renderer: "curated";
  readonly theme: ResolvedTheme;
  readonly model: SequenceDiagramModel;
  readonly layout: SequenceLayout;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export interface RenderedGraphResult {
  readonly kind: "graph";
  readonly diagramType: string;
  readonly renderer: "curated";
  readonly theme: ResolvedTheme;
  readonly model: GraphDiagramModel;
  readonly layout: GraphLayout;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export interface RenderedFallbackResult {
  readonly kind: "fallback";
  readonly diagramType: string;
  readonly renderer: "mermaid-fallback";
  readonly theme: ResolvedTheme;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export type RenderedDiagram =
  | RenderedSequenceResult
  | RenderedGraphResult
  | RenderedFallbackResult;

/**
 * Live browser rendering pipeline:
 * 1. Parses Mermaid via mermaid.js (`prepareMermaid`).
 * 2. Uses curated Arc Sequence engine when diagramType === "sequence".
 * 3. Always falls back to themed mermaid.js rendering for all other diagram types.
 */
export const renderLiveDiagram = (
  source: string,
  options: LiveRenderOptions,
): Effect.Effect<RenderedDiagram, ArcDiagramError> =>
  Effect.gen(function* () {
    const theme = resolveThemeSync(options.theme, options.mode);
    const prepared = yield* prepareMermaid(source);

    if (prepared.diagramType === "sequence") {
      const normalized = yield* Effect.result(
        normalizeSequenceModel(prepared.model, prepared.annotations),
      );
      if (normalized._tag === "Success") {
        const model = normalized.success;
        const layout = layoutSequenceDiagram(model, { showLegend: options.showLegend });
        const svg = yield* renderSequenceSvgString({
          model,
          layout,
          theme,
          dots: options.dots,
          mermaidSource: prepared.source,
        });
        return {
          kind: "sequence",
          diagramType: prepared.diagramType,
          renderer: "curated",
          theme,
          model,
          layout,
          svg,
          width: layout.width,
          height: layout.height,
          warnings: prepared.warnings,
        } satisfies RenderedSequenceResult;
      }
    }

    if (
      prepared.diagramType === "flowchart" ||
      prepared.diagramType === "flowchart-v2" ||
      prepared.diagramType === "flowchart-elk" ||
      prepared.diagramType === "state" ||
      prepared.diagramType === "stateDiagram"
    ) {
      const graphModel = parseGraphModel(source, prepared.annotations);
      if (graphModel !== undefined) {
        const graphLayout = layoutGraphDiagram(graphModel);
        const svg = renderGraphSvgString({
          model: graphModel,
          layout: graphLayout,
          theme,
          dots: options.dots,
          mermaidSource: prepared.source,
        });
        return {
          kind: "graph",
          diagramType: prepared.diagramType,
          renderer: "curated",
          theme,
          model: graphModel,
          layout: graphLayout,
          svg,
          width: graphLayout.width,
          height: graphLayout.height,
          warnings: prepared.warnings,
        } satisfies RenderedGraphResult;
      }
    }

    const fallback = yield* renderMermaidFallback(source, theme, "arc-web-fallback");
    const enrichedFallbackSvg = enrichSvgAccessibilityAndSource(fallback.svg, {
      title: prepared.annotations.title ?? `Arc ${fallback.diagramType} diagram`,
      description: `Rendered ${fallback.diagramType} diagram`,
      mermaidSource: prepared.source,
      engine: "mermaid-fallback",
    });

    return {
      kind: "fallback",
      diagramType: fallback.diagramType,
      renderer: "mermaid-fallback",
      theme,
      svg: enrichedFallbackSvg,
      width: fallback.width,
      height: fallback.height,
      warnings: [...prepared.warnings, ...fallback.warnings],
    } satisfies RenderedFallbackResult;
  });

export interface ExportArtifacts {
  readonly svg: string;
  readonly autoSvg: string;
  readonly drawioSvg: string;
  readonly html: string;
  readonly width: number;
  readonly height: number;
}

/**
 * Builds full export payloads (static SVG, auto dark/light SVG, drawio.svg, standalone HTML)
 * from the active Mermaid source and rendered diagram.
 */
export const buildExportArtifacts = (
  source: string,
  rendered: RenderedDiagram,
  options: LiveRenderOptions,
): Effect.Effect<ExportArtifacts, ArcDiagramError> =>
  Effect.gen(function* () {
    const lightTheme = resolveThemeSync(options.theme, "light");
    const darkTheme = resolveThemeSync(options.theme, "dark");

    if (rendered.kind === "sequence") {
      const autoSvg = yield* renderSequenceSvgString({
        model: rendered.model,
        layout: rendered.layout,
        theme: lightTheme,
        adaptiveDarkTheme: darkTheme,
        dots: options.dots,
        mermaidSource: source,
      });
      const mxfile = buildSequenceMxFile(rendered.model, rendered.layout, rendered.theme);
      const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
      const html = yield* renderDiagramHtml({
        title: rendered.model.title ?? "Arc Sequence Diagram",
        eyebrow: `${rendered.theme.label.toUpperCase()} · SEQUENCE`,
        theme: rendered.theme,
        framed: true,
        engine: "curated-sequence",
        mermaidSource: source,
        curatedSequence: {
          model: rendered.model,
          layout: rendered.layout,
          theme: rendered.theme,
          dots: options.dots,
          mermaidSource: source,
        },
      });

      return {
        svg: rendered.svg,
        autoSvg,
        drawioSvg,
        html,
        width: rendered.width,
        height: rendered.height,
      };
    }

    if (rendered.kind === "graph") {
      const autoSvg = renderGraphSvgString({
        model: rendered.model,
        layout: rendered.layout,
        theme: lightTheme,
        adaptiveDarkTheme: darkTheme,
        dots: options.dots,
        mermaidSource: source,
      });
      const mxfile = buildFallbackMxFile({
        title: rendered.model.title,
        width: rendered.width,
        height: rendered.height,
        mermaidSource: source,
        theme: rendered.theme,
      });
      const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
      const html = yield* renderDiagramHtml({
        title: rendered.model.title,
        eyebrow: `${rendered.theme.label.toUpperCase()} · ${rendered.model.kind.toUpperCase()}`,
        theme: rendered.theme,
        framed: true,
        engine: "mermaid-fallback",
        mermaidSource: source,
        fallbackSvg: rendered.svg,
      });

      return {
        svg: rendered.svg,
        autoSvg,
        drawioSvg,
        html,
        width: rendered.width,
        height: rendered.height,
      };
    }

    const lightFallback = yield* renderMermaidFallback(source, lightTheme, "arc-export-auto");
    const autoSvg = enrichSvgAccessibilityAndSource(lightFallback.svg, {
      title: `Arc ${rendered.diagramType} diagram`,
      description: `Adaptive light/dark ${rendered.diagramType} diagram`,
      mermaidSource: source,
      engine: "mermaid-fallback",
      embeddedCss: buildMermaidFallbackDarkCss(darkTheme),
    });

    const mxfile = buildFallbackMxFile({
      title: `Arc ${rendered.diagramType} diagram`,
      width: rendered.width,
      height: rendered.height,
      mermaidSource: source,
      theme: rendered.theme,
    });
    const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
    const html = yield* renderDiagramHtml({
      title: `Arc ${rendered.diagramType} Diagram`,
      eyebrow: `${rendered.theme.label.toUpperCase()} · ${rendered.diagramType.toUpperCase()}`,
      theme: rendered.theme,
      framed: true,
      engine: "mermaid-fallback",
      mermaidSource: source,
      fallbackSvg: rendered.svg,
    });

    return {
      svg: rendered.svg,
      autoSvg,
      drawioSvg,
      html,
      width: rendered.width,
      height: rendered.height,
    };
  });
