import { Effect } from "effect";
import { buildErMxFile } from "./diagrams/er/drawio.ts";
import { layoutErDiagram, type ErLayout } from "./diagrams/er/layout.ts";
import type { ErModel } from "./diagrams/er/model.ts";
import { normalizeErModel } from "./diagrams/er/normalize.ts";
import { erCuratedView } from "./diagrams/er/view.ts";
import { buildFlowchartMxFile } from "./diagrams/flowchart/drawio.ts";
import { layoutFlowchart, type FlowchartLayout } from "./diagrams/flowchart/layout.ts";
import type { FlowchartModel } from "./diagrams/flowchart/model.ts";
import { normalizeFlowchartModel } from "./diagrams/flowchart/normalize.ts";
import { flowchartCuratedView } from "./diagrams/flowchart/view.ts";
import { buildSequenceMxFile } from "./diagrams/sequence/drawio.ts";
import { layoutSequenceDiagram, type SequenceLayout } from "./diagrams/sequence/layout.ts";
import type { SequenceDiagramModel } from "./diagrams/sequence/model.ts";
import { normalizeSequenceModel } from "./diagrams/sequence/normalize.ts";
import {
  buildSequenceDarkCss,
  renderSequenceSvgView,
  type SequenceSvgProps,
} from "./diagrams/sequence/view.ts";
import type { CuratedView } from "./diagrams/shared/svg.ts";
import { normalizeStateModel } from "./diagrams/state/normalize.ts";
import type { CuratedEngine } from "./engine.ts";
import type { ArcDiagramError } from "./errors.ts";
import { buildFallbackMxFile, embedDrawioContent } from "./export/drawio.ts";
import type { Point } from "./diagrams/flowchart/layout.ts";
import type { PadAnnotation, PinAnnotation } from "./parser/annotations.ts";
import { pinErLayout, pinFlowchartLayout, type GroupSize, type PinnedLayout } from "./pinned-layout.ts";
import { renderDiagramHtml } from "./export/html.ts";
import { enrichSvgAccessibilityAndSource, renderCuratedSvgString } from "./export/svg.ts";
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

/** What a drag needs to move a node: the automatic layout the pins were applied to, and where it sits on the canvas. */
export interface PinState<L> {
  /** The automatic layout as it came, before any pin moved anything. Pins are places in its frame. */
  readonly base: L;
  /** Add this to a pinned position to get where it is drawn. */
  readonly offset: Point;
  /** The pins in force, by node or entity id. */
  readonly pins: Readonly<Record<string, PinAnnotation>>;
  /** The sizes the source gives groups, by subgraph or composite id. */
  readonly pads: Readonly<Record<string, PadAnnotation>>;
  /** The groups that can be resized, and how large each of them is and has to be. */
  readonly groups: Readonly<Record<string, GroupSize>>;
}

const pinWarnings = (pinned: PinnedLayout<unknown>): ReadonlyArray<string> => [
  ...pinned.ignored.map(({ id, reason }) =>
    reason === "unknown"
      ? `ignored the pinned position of "${id}": nothing has that name`
      : `ignored the pinned position of "${id}": it is always placed automatically`,
  ),
  ...pinned.ignoredPads.map(({ id, reason }) =>
    reason === "unknown"
      ? `ignored the size of "${id}": no group has that name`
      : `ignored the size of "${id}": it is always sized automatically`,
  ),
];

export interface RenderedSequenceResult {
  readonly kind: "sequence";
  readonly engine: "curated-sequence";
  readonly diagramType: string;
  readonly renderer: "curated";
  readonly title: string;
  readonly eyebrow: string;
  readonly theme: ResolvedTheme;
  readonly model: SequenceDiagramModel;
  readonly layout: SequenceLayout;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export interface RenderedFlowchartResult {
  readonly kind: "flowchart";
  readonly engine: "curated-flowchart" | "curated-state";
  readonly diagramType: string;
  readonly renderer: "curated";
  readonly title: string;
  readonly eyebrow: string;
  readonly theme: ResolvedTheme;
  readonly model: FlowchartModel;
  /** The layout as drawn, with every pinned node where it was put. */
  readonly layout: FlowchartLayout;
  readonly pinned: PinState<FlowchartLayout>;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export interface RenderedErResult {
  readonly kind: "er";
  readonly engine: "curated-er";
  readonly diagramType: string;
  readonly renderer: "curated";
  readonly title: string;
  readonly eyebrow: string;
  readonly theme: ResolvedTheme;
  readonly model: ErModel;
  /** The layout as drawn, with every pinned entity where it was put. */
  readonly layout: ErLayout;
  readonly pinned: PinState<ErLayout>;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export interface RenderedFallbackResult {
  readonly kind: "fallback";
  readonly engine: "mermaid-fallback";
  readonly diagramType: string;
  readonly renderer: "mermaid-fallback";
  readonly fallbackReason?: string | undefined;
  readonly title: string;
  readonly eyebrow: string;
  readonly theme: ResolvedTheme;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: ReadonlyArray<string>;
}

export type RenderedDiagram =
  | RenderedSequenceResult
  | RenderedFlowchartResult
  | RenderedErResult
  | RenderedFallbackResult;

const sequenceCuratedView = (props: SequenceSvgProps): CuratedView => ({
  componentName: "ArcSequenceSvg",
  render: (h) => renderSequenceSvgView(h, props),
  darkCss: buildSequenceDarkCss,
});

const isFlowchartType = (diagramType: string): boolean =>
  diagramType === "flowchart-v2" ||
  diagramType === "flowchart" ||
  diagramType === "flowchart-elk";

const isStateType = (diagramType: string): boolean =>
  diagramType === "stateDiagram" || diagramType === "state";

/**
 * Live browser rendering pipeline:
 * 1. Parses Mermaid via mermaid.js (`prepareMermaid`).
 * 2. Renders Sequence, Flowchart, State, and ER diagrams through the curated Arc engines.
 * 3. Automatically falls back to themed mermaid.js rendering whenever a diagram type is not
 *    curated or a curated normalizer/layout declines.
 */
export const renderLiveDiagram = (
  source: string,
  options: LiveRenderOptions,
): Effect.Effect<RenderedDiagram, ArcDiagramError> =>
  Effect.gen(function* () {
    const theme = resolveThemeSync(options.theme, options.mode);
    const prepared = yield* prepareMermaid(source);
    const showLegend = options.showLegend ?? prepared.annotations.legend;
    let fallbackReason: string | undefined;

    if (prepared.diagramType === "sequence") {
      const normalized = yield* Effect.result(
        normalizeSequenceModel(prepared.model, prepared.annotations),
      );
      if (normalized._tag === "Success") {
        const model = normalized.success;
        const layout = layoutSequenceDiagram(model, { showLegend });
        const view = sequenceCuratedView({
          model,
          layout,
          theme,
          dots: options.dots,
          mermaidSource: prepared.source,
        });
        const svg = yield* renderCuratedSvgString({
          view,
          engine: "curated-sequence",
          title: model.title,
          description: model.description,
          mermaidSource: prepared.source,
        });
        return {
          kind: "sequence",
          engine: "curated-sequence",
          diagramType: prepared.diagramType,
          renderer: "curated",
          title: model.title,
          eyebrow: model.eyebrow,
          theme,
          model,
          layout,
          svg,
          width: layout.width,
          height: layout.height,
          warnings: prepared.warnings,
        } satisfies RenderedSequenceResult;
      }
      fallbackReason = normalized.failure.reason;
    }

    if (isFlowchartType(prepared.diagramType) || isStateType(prepared.diagramType)) {
      const isState = isStateType(prepared.diagramType);
      const engine: Extract<CuratedEngine, "curated-flowchart" | "curated-state"> = isState
        ? "curated-state"
        : "curated-flowchart";
      const normalize = isState ? normalizeStateModel : normalizeFlowchartModel;

      const attempt = yield* Effect.result(
        Effect.gen(function* () {
          const model = yield* normalize(prepared.model, prepared.annotations);
          const warnings = [...model.warnings];
          const layoutOptions = { showLegend };
          const base = yield* layoutFlowchart(model, layoutOptions).pipe(
            Effect.catch((cause) => {
              if (model.bands === undefined) return Effect.fail(cause);
              warnings.push(`drew the diagram without its bands: ${cause.reason}`);
              return layoutFlowchart({ ...model, bands: undefined }, layoutOptions);
            }),
          );
          const pinned = pinFlowchartLayout(model, base, prepared.annotations.pins, { pads: prepared.annotations.pads });
          const layout = pinned.layout;
          warnings.push(...pinWarnings(pinned));
          const view = flowchartCuratedView({
            model,
            layout,
            theme,
            dots: options.dots,
          });
          const svg = yield* renderCuratedSvgString({
            view,
            engine,
            title: model.title,
            description: model.description,
            mermaidSource: prepared.source,
          });
          return {
            kind: "flowchart",
            engine,
            diagramType: prepared.diagramType,
            renderer: "curated",
            title: model.title,
            eyebrow: model.eyebrow,
            theme,
            model,
            layout,
            pinned: { base, offset: pinned.offset, pins: pinned.pins, pads: prepared.annotations.pads, groups: pinned.groups },
            svg,
            width: layout.width,
            height: layout.height,
            warnings: [...prepared.warnings, ...warnings],
          } satisfies RenderedFlowchartResult;
        }),
      );

      if (attempt._tag === "Success") {
        return attempt.success;
      }
      if (attempt.failure._tag === "CuratedRenderUnsupportedError") {
        fallbackReason = attempt.failure.reason;
      } else {
        return yield* Effect.fail(attempt.failure);
      }
    }

    if (prepared.diagramType === "er") {
      const attempt = yield* Effect.result(
        Effect.gen(function* () {
          const model = yield* normalizeErModel(prepared.model, prepared.annotations);
          const base = yield* layoutErDiagram(model, { showLegend });
          const pinned = pinErLayout(model, base, prepared.annotations.pins);
          const layout = pinned.layout;
          const view = erCuratedView({
            model,
            layout,
            theme,
            dots: options.dots,
          });
          const svg = yield* renderCuratedSvgString({
            view,
            engine: "curated-er",
            title: model.title,
            description: model.description,
            mermaidSource: prepared.source,
          });
          return {
            kind: "er",
            engine: "curated-er",
            diagramType: prepared.diagramType,
            renderer: "curated",
            title: model.title,
            eyebrow: model.eyebrow,
            theme,
            model,
            layout,
            pinned: { base, offset: pinned.offset, pins: pinned.pins, pads: prepared.annotations.pads, groups: pinned.groups },
            svg,
            width: layout.width,
            height: layout.height,
            warnings: [...prepared.warnings, ...model.warnings, ...pinWarnings(pinned)],
          } satisfies RenderedErResult;
        }),
      );

      if (attempt._tag === "Success") {
        return attempt.success;
      }
      if (attempt.failure._tag === "CuratedRenderUnsupportedError") {
        fallbackReason = attempt.failure.reason;
      } else {
        return yield* Effect.fail(attempt.failure);
      }
    }

    const fallback = yield* renderMermaidFallback(source, theme, "arc-web-fallback");
    const title = prepared.annotations.title ?? `Arc ${fallback.diagramType} diagram`;
    const eyebrow =
      prepared.annotations.eyebrow ?? `${theme.label.toUpperCase()} · ${fallback.diagramType.toUpperCase()}`;
    const enrichedFallbackSvg = enrichSvgAccessibilityAndSource(fallback.svg, {
      title,
      description: `Rendered ${fallback.diagramType} diagram`,
      mermaidSource: prepared.source,
      engine: "mermaid-fallback",
    });

    return {
      kind: "fallback",
      engine: "mermaid-fallback",
      diagramType: fallback.diagramType,
      renderer: "mermaid-fallback",
      ...(fallbackReason !== undefined ? { fallbackReason } : {}),
      title,
      eyebrow,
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
 * from the active Mermaid source and rendered diagram using curated builders whenever available.
 */
export const buildExportArtifacts = (
  source: string,
  rendered: RenderedDiagram,
  options: LiveRenderOptions,
): Effect.Effect<ExportArtifacts, ArcDiagramError> =>
  Effect.gen(function* () {
    const lightTheme = resolveThemeSync(options.theme, "light");
    const darkTheme = resolveThemeSync(options.theme, "dark");
    const htmlTheme = resolveThemeSync(options.theme, options.mode, "web");

    if (rendered.kind === "sequence") {
      const autoView = sequenceCuratedView({
        model: rendered.model,
        layout: rendered.layout,
        theme: lightTheme,
        adaptiveDarkTheme: darkTheme,
        dots: options.dots,
        mermaidSource: source,
      });
      const autoSvg = yield* renderCuratedSvgString({
        view: autoView,
        engine: "curated-sequence",
        title: rendered.model.title,
        description: rendered.model.description,
        mermaidSource: source,
        adaptiveDarkTheme: darkTheme,
      });
      const mxfile = buildSequenceMxFile(rendered.model, rendered.layout, rendered.theme);
      const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
      const htmlView = sequenceCuratedView({
        model: rendered.model,
        layout: rendered.layout,
        theme: htmlTheme,
        dots: options.dots,
        mermaidSource: source,
      });
      const html = yield* renderDiagramHtml({
        title: rendered.model.title,
        eyebrow: rendered.model.eyebrow,
        theme: htmlTheme,
        framed: true,
        engine: "curated-sequence",
        mermaidSource: source,
        curated: htmlView,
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

    if (rendered.kind === "flowchart") {
      const autoView = flowchartCuratedView({
        model: rendered.model,
        layout: rendered.layout,
        theme: lightTheme,
        adaptiveDarkTheme: darkTheme,
        dots: options.dots,
      });
      const autoSvg = yield* renderCuratedSvgString({
        view: autoView,
        engine: rendered.engine,
        title: rendered.model.title,
        description: rendered.model.description,
        mermaidSource: source,
        adaptiveDarkTheme: darkTheme,
      });
      const mxfile = buildFlowchartMxFile(rendered.model, rendered.layout, rendered.theme);
      const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
      const htmlView = flowchartCuratedView({
        model: rendered.model,
        layout: rendered.layout,
        theme: htmlTheme,
        dots: options.dots,
      });
      const html = yield* renderDiagramHtml({
        title: rendered.model.title,
        eyebrow: rendered.model.eyebrow,
        theme: htmlTheme,
        framed: true,
        engine: rendered.engine,
        mermaidSource: source,
        curated: htmlView,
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

    if (rendered.kind === "er") {
      const autoView = erCuratedView({
        model: rendered.model,
        layout: rendered.layout,
        theme: lightTheme,
        adaptiveDarkTheme: darkTheme,
        dots: options.dots,
      });
      const autoSvg = yield* renderCuratedSvgString({
        view: autoView,
        engine: "curated-er",
        title: rendered.model.title,
        description: rendered.model.description,
        mermaidSource: source,
        adaptiveDarkTheme: darkTheme,
      });
      const mxfile = buildErMxFile(rendered.model, rendered.layout, rendered.theme);
      const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
      const htmlView = erCuratedView({
        model: rendered.model,
        layout: rendered.layout,
        theme: htmlTheme,
        dots: options.dots,
      });
      const html = yield* renderDiagramHtml({
        title: rendered.model.title,
        eyebrow: rendered.model.eyebrow,
        theme: htmlTheme,
        framed: true,
        engine: "curated-er",
        mermaidSource: source,
        curated: htmlView,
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
      title: rendered.title,
      description: `Adaptive light/dark ${rendered.diagramType} diagram`,
      mermaidSource: source,
      engine: "mermaid-fallback",
      embeddedCss: buildMermaidFallbackDarkCss(darkTheme),
    });

    const mxfile = buildFallbackMxFile({
      title: rendered.title,
      width: rendered.width,
      height: rendered.height,
      mermaidSource: source,
      theme: rendered.theme,
    });
    const drawioSvg = yield* embedDrawioContent(rendered.svg, mxfile);
    const html = yield* renderDiagramHtml({
      title: rendered.title,
      eyebrow: rendered.eyebrow,
      theme: htmlTheme,
      framed: true,
      engine: "mermaid-fallback",
      mermaidSource: source,
      fallbackReason: rendered.fallbackReason,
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
