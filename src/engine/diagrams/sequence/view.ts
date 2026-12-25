import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { compositeOver, parseColor } from "../../contrast.ts";
import { actorTreatment, rgba, type ResolvedTheme } from "../../themes.ts";
import type {
  ArrowHead,
  MessageStyleKind,
  SequenceDiagramModel,
} from "./model.ts";
import type {
  LegendItem,
  PositionedActor,
  PositionedFragment,
  PositionedMessage,
  PositionedNote,
  SequenceLayout,
} from "./layout.ts";
import { renderDotOverlay, renderDotPatternDef } from "../shared/svg.ts";
import { estimateTextWidth } from "../shared/text.ts";

export interface SequenceSvgProps {
  readonly model: SequenceDiagramModel;
  readonly layout: SequenceLayout;
  readonly theme: ResolvedTheme;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
  readonly dots: boolean;
  readonly mermaidSource: string;
}

const ALL_ACTOR_ROLES = [
  "focal",
  "backend",
  "store",
  "external",
  "input",
  "optional",
  "security",
] as const;

/**
 * Generates an SVG `<style>` rule block that switches every semantic sequence class
 * to the dark palette when the viewer's system prefers dark mode.
 */
export const buildSequenceDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  const fragSurface = blendedFragmentSurface(darkTheme);
  const roleRules = ALL_ACTOR_ROLES.map((role) => {
    const tr = actorTreatment(darkTheme, role);
    return [
      `  .arc-actor-box-${role} { fill: ${tr.fill}; stroke: ${tr.stroke}; }`,
      `  .arc-actor-tag-box-${role} { stroke: ${tr.tagStroke}; }`,
      `  .arc-actor-tag-text-${role} { fill: ${tr.tagFill}; }`,
    ].join("\n");
  }).join("\n");

  return `@media (prefers-color-scheme: dark) {
  .arc-bg, .arc-actor-paper, .arc-msg-mask, .arc-frag-tab { fill: ${t.paper}; }
  .arc-dot { fill: ${rgba(t.inkRgb, 0.1)}; }
  .arc-lifeline { stroke: ${rgba(t.inkRgb, 0.22)}; }
  .arc-box-frame { fill: ${rgba(t.inkRgb, 0.03)}; stroke: ${rgba(t.inkRgb, 0.16)}; }
  .arc-box-label { fill: ${t.soft}; }
  .arc-frag-frame { fill: ${rgba(t.inkRgb, 0.04)}; stroke: ${rgba(t.inkRgb, 0.22)}; }
  .arc-frag-tab { stroke: ${rgba(t.inkRgb, 0.22)}; }
  .arc-frag-tab-text, .arc-frag-guard-text, .arc-actor-sub, .arc-legend-eyebrow, .arc-legend-label { fill: ${t.muted}; }
  .arc-frag-divider { stroke: ${rgba(t.inkRgb, 0.2)}; }
  .arc-frag-guard-mask, .arc-msg-mask-frag { fill: ${fragSurface}; }
  .arc-activation, .arc-legend-act-swatch { fill: ${rgba(t.inkRgb, 0.06)}; stroke: ${t.muted}; }
  .arc-msg-call { stroke: ${t.muted}; }
  .arc-msg-link { stroke: ${t.link}; }
  .arc-msg-focal { stroke: ${t.accent}; }
  .arc-msg-text-call { fill: ${t.muted}; }
  .arc-msg-text-link { fill: ${t.link}; }
  .arc-msg-text-focal { fill: ${t.accent}; }
  .arc-marker-muted { fill: ${t.muted}; }
  .arc-marker-accent { fill: ${t.accent}; }
  .arc-marker-link { fill: ${t.link}; }
  .arc-marker-open, .arc-marker-cross { stroke: ${t.muted}; }
  .arc-note-bg { fill: ${t.paper2}; stroke: ${t.ruleSolid}; }
  .arc-note-text, .arc-actor-name { fill: ${t.ink}; }
  .arc-legend-sep { stroke: ${rgba(t.inkRgb, 0.1)}; }
  .arc-legend-focal-swatch { fill: ${t.accentTint}; stroke: ${t.accent}; }
${roleRules}
}`;
};

export const strokeColorForMessage = (kind: MessageStyleKind, theme: ResolvedTheme): string => {
  switch (kind) {
    case "focal":
      return theme.tokens.accent;
    case "link":
      return theme.tokens.link;
    case "call":
    case "return":
    case "async":
    case "cross":
    case "bidirectional":
      return theme.tokens.muted;
  }
};

const markerForEnd = (
  head: ArrowHead,
  styleKind: MessageStyleKind,
): string | undefined => {
  if (head === "none") return undefined;
  if (head === "open") return "url(#arc-arrow-open)";
  if (head === "cross") return "url(#arc-arrow-cross)";
  if (styleKind === "focal") return "url(#arc-arrow-accent)";
  if (styleKind === "link") return "url(#arc-arrow-link)";
  return "url(#arc-arrow)";
};

const markerForStart = (
  head: ArrowHead,
  styleKind: MessageStyleKind,
): string | undefined => {
  if (head === "none") return undefined;
  if (styleKind === "focal") return "url(#arc-arrow-accent-start)";
  if (styleKind === "link") return "url(#arc-arrow-link-start)";
  return "url(#arc-arrow-start)";
};

/** How strongly the ink tints a group box, a fragment and an activation bar. */
export const boxAlpha = (theme: ResolvedTheme): number => (theme.mode === "dark" ? 0.03 : 0.02);
export const fragmentAlpha = (theme: ResolvedTheme): number => (theme.mode === "dark" ? 0.04 : 0.02);
export const ACTIVATION_ALPHA = 0.06;

/** The mask that keeps a fragment's guard readable over the lines behind it. */
export const guardMask = (frag: PositionedFragment, text: string, baseline: number) => ({
  x: frag.x + 8,
  y: baseline - 10,
  width: estimateTextWidth(text, 8.5, 0.62, 0.04) + 12,
  height: 14,
});

const rectAttrs = (r: { x: number; y: number; width: number; height: number }) => ({
  x: String(r.x),
  y: String(r.y),
  width: String(r.width),
  height: String(r.height),
});

export const blendedFragmentSurface = (theme: ResolvedTheme): string => {
  const fg = {
    r: theme.tokens.inkRgb[0],
    g: theme.tokens.inkRgb[1],
    b: theme.tokens.inkRgb[2],
    a: fragmentAlpha(theme),
  };
  const composited = compositeOver(fg, parseColor(theme.tokens.paper));
  return `rgb(${composited.r},${composited.g},${composited.b})`;
};

const renderDefs = <M>(h: Html.H<M>, theme: ResolvedTheme, dots: boolean) => {
  const t = theme.tokens;
  return h.defs(
    ...(dots ? [renderDotPatternDef(h, theme)] : []),
    h.marker
      .attrs({
        id: "arc-arrow",
        markerWidth: "8",
        markerHeight: "6",
        refX: "7",
        refY: "3",
        orient: "auto",
      })
      .children(h.polygon.attrs({ class: "arc-marker-muted", points: "0 0, 8 3, 0 6", fill: t.muted })),
    h.marker
      .attrs({
        id: "arc-arrow-start",
        markerWidth: "8",
        markerHeight: "6",
        refX: "1",
        refY: "3",
        orient: "auto",
      })
      .children(h.polygon.attrs({ class: "arc-marker-muted", points: "8 0, 0 3, 8 6", fill: t.muted })),
    h.marker
      .attrs({
        id: "arc-arrow-accent",
        markerWidth: "8",
        markerHeight: "6",
        refX: "7",
        refY: "3",
        orient: "auto",
      })
      .children(h.polygon.attrs({ class: "arc-marker-accent", points: "0 0, 8 3, 0 6", fill: t.accent })),
    h.marker
      .attrs({
        id: "arc-arrow-accent-start",
        markerWidth: "8",
        markerHeight: "6",
        refX: "1",
        refY: "3",
        orient: "auto",
      })
      .children(h.polygon.attrs({ class: "arc-marker-accent", points: "8 0, 0 3, 8 6", fill: t.accent })),
    h.marker
      .attrs({
        id: "arc-arrow-link",
        markerWidth: "8",
        markerHeight: "6",
        refX: "7",
        refY: "3",
        orient: "auto",
      })
      .children(h.polygon.attrs({ class: "arc-marker-link", points: "0 0, 8 3, 0 6", fill: t.link })),
    h.marker
      .attrs({
        id: "arc-arrow-link-start",
        markerWidth: "8",
        markerHeight: "6",
        refX: "1",
        refY: "3",
        orient: "auto",
      })
      .children(h.polygon.attrs({ class: "arc-marker-link", points: "8 0, 0 3, 8 6", fill: t.link })),
    h.marker
      .attrs({
        id: "arc-arrow-open",
        markerWidth: "8",
        markerHeight: "6",
        refX: "7",
        refY: "3",
        orient: "auto",
      })
      .children(
        h.polyline.attrs({
          class: "arc-marker-open",
          points: "0 0, 8 3, 0 6",
          fill: "none",
          stroke: t.muted,
          "stroke-width": "1.2",
        }),
      ),
    h.marker
      .attrs({
        id: "arc-arrow-cross",
        markerWidth: "8",
        markerHeight: "8",
        refX: "4",
        refY: "4",
        orient: "auto",
      })
      .children(
        h.path.attrs({
          class: "arc-marker-cross",
          d: "M 1 1 L 7 7 M 7 1 L 1 7",
          fill: "none",
          stroke: t.muted,
          "stroke-width": "1.2",
        }),
      ),
  );
};

const renderActor = <M>(h: Html.H<M>, pos: PositionedActor, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const treatment = actorTreatment(theme, pos.actor.role);
  const hasSub = pos.actor.sublabel !== undefined && pos.actor.sublabel.length > 0;
  const nameY = pos.y + (hasSub ? 34 : 38);
  const subY = pos.y + 48;

  const styledRectAttrs: Record<string, string> = {
    class: `arc-actor-box-${pos.actor.role}`,
    x: String(pos.x),
    y: String(pos.y),
    width: String(pos.width),
    height: String(pos.height),
    rx: "6",
    fill: treatment.fill,
    stroke: treatment.stroke,
    "stroke-width": "1",
  };
  if (treatment.strokeDasharray !== undefined) {
    styledRectAttrs["stroke-dasharray"] = treatment.strokeDasharray;
  }

  return h.g.attrs({ "data-actor-id": pos.actor.id, "data-actor-role": pos.actor.role }).children(
    // Solid paper backing so dashed lifelines never bleed through translucent actor fills
    h.rect.attrs({
      class: "arc-actor-paper",
      x: String(pos.x),
      y: String(pos.y),
      width: String(pos.width),
      height: String(pos.height),
      rx: "6",
      fill: t.paper,
    }),
    h.rect.attrs(styledRectAttrs),
    // Hairline tag badge top-left
    h.rect.attrs({
      class: `arc-actor-tag-box-${pos.actor.role}`,
      x: String(pos.x + 8),
      y: String(pos.y + 8),
      width: String(pos.tagWidth),
      height: "12",
      rx: "2",
      fill: "none",
      stroke: treatment.tagStroke,
      "stroke-width": "0.8",
    }),
    h.svgText
      .attrs({
        class: `arc-actor-tag-text-${pos.actor.role}`,
        x: String(pos.x + 8 + pos.tagWidth / 2),
        y: String(pos.y + 17),
        fill: treatment.tagFill,
        "font-size": "7",
        "font-family": theme.fonts.mono,
        "text-anchor": "middle",
        "letter-spacing": "0.08em",
      })
      .children(pos.actor.tag),
    // Actor primary name
    h.svgText
      .attrs({
        class: "arc-actor-name",
        x: String(pos.cx),
        y: String(nameY),
        fill: t.ink,
        "font-size": "12",
        "font-weight": "600",
        "font-family": theme.fonts.sans,
        "text-anchor": "middle",
      })
      .children(pos.actor.label),
    // Optional mono sublabel
    ...(hasSub
      ? [
          h.svgText
            .attrs({
              class: "arc-actor-sub",
              x: String(pos.cx),
              y: String(subY),
              fill: t.muted,
              "font-size": "9",
              "font-family": theme.fonts.mono,
              "text-anchor": "middle",
            })
            .children(pos.actor.sublabel!),
        ]
      : []),
  );
};

const renderFragmentFrame = <M>(h: Html.H<M>, frag: PositionedFragment, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const frameFill = rgba(t.inkRgb, fragmentAlpha(theme));
  const frameStroke = rgba(t.inkRgb, 0.22);

  return h.g.attrs({ "data-fragment": frag.operator }).children(
    h.rect.attrs({
      class: "arc-frag-frame",
      x: String(frag.x),
      y: String(frag.y),
      width: String(frag.width),
      height: String(frag.height),
      rx: "4",
      fill: frameFill,
      stroke: frameStroke,
      "stroke-width": "1",
    }),
    h.rect.attrs({
      class: "arc-frag-tab",
      x: String(frag.x),
      y: String(frag.y),
      width: String(frag.tabWidth),
      height: "16",
      rx: "2",
      fill: t.paper,
      stroke: frameStroke,
      "stroke-width": "1",
    }),
    h.svgText
      .attrs({
        class: "arc-frag-tab-text",
        x: String(frag.x + frag.tabWidth / 2),
        y: String(frag.y + 11.5),
        fill: t.muted,
        "font-size": "8",
        "font-weight": "500",
        "font-family": theme.fonts.mono,
        "text-anchor": "middle",
        "letter-spacing": "0.12em",
      })
      .children(frag.operatorLabel),
    ...frag.dividers.map((div) =>
      h.line.attrs({
        class: "arc-frag-divider",
        x1: String(frag.x + 8),
        y1: String(div.y),
        x2: String(frag.x + frag.width - 8),
        y2: String(div.y),
        stroke: rgba(t.inkRgb, 0.2),
        "stroke-width": "1",
        "stroke-dasharray": "4,3",
      }),
    ),
  );
};

const renderFragmentGuards = <M>(h: Html.H<M>, frag: PositionedFragment, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const surface = blendedFragmentSurface(theme);
  return h.g.attrs({ "data-fragment-guards": frag.operator }).children(
    ...(frag.firstGuardText.length > 0
      ? [
          h.rect.attrs({
            class: "arc-frag-guard-mask",
            ...rectAttrs(guardMask(frag, frag.firstGuardText, frag.firstGuardY)),
            rx: "2",
            fill: surface,
          }),
          h.svgText
            .attrs({
              class: "arc-frag-guard-text",
              x: String(frag.x + 12),
              y: String(frag.firstGuardY),
              fill: t.muted,
              "font-size": "8.5",
              "font-family": theme.fonts.mono,
              "letter-spacing": "0.04em",
            })
            .children(frag.firstGuardText),
        ]
      : []),
    ...frag.dividers.flatMap((div) => [
      h.rect.attrs({
        class: "arc-frag-guard-mask",
        ...rectAttrs(guardMask(frag, div.guardText, div.guardY)),
        rx: "2",
        fill: surface,
      }),
      h.svgText
        .attrs({
          class: "arc-frag-guard-text",
          x: String(frag.x + 12),
          y: String(div.guardY),
          fill: t.muted,
          "font-size": "8.5",
          "font-family": theme.fonts.mono,
          "letter-spacing": "0.04em",
        })
        .children(div.guardText),
    ]),
  );
};

const messageToneClass = (kind: MessageStyleKind): "focal" | "link" | "call" =>
  kind === "focal" ? "focal" : kind === "link" ? "link" : "call";

const renderMessageArrow = <M>(h: Html.H<M>, msg: PositionedMessage, theme: ResolvedTheme) => {
  const color = strokeColorForMessage(msg.styleKind, theme);
  const tone = messageToneClass(msg.styleKind);
  const strokeWidth = msg.styleKind === "focal" ? "1.4" : "1.2";
  const markerEnd = markerForEnd(msg.headEnd, msg.styleKind);
  const markerStart = markerForStart(msg.headStart, msg.styleKind);

  if (msg.isSelf) {
    const xRight = msg.x1 + msg.selfLoopWidth;
    const yBottom = msg.y + msg.selfLoopHeight;
    const pathAttrs: Record<string, string> = {
      class: `arc-msg-${tone}`,
      "data-message-line": String(msg.index),
      d: `M ${msg.x1} ${msg.y} L ${xRight} ${msg.y} L ${xRight} ${yBottom} L ${msg.x2} ${yBottom}`,
      fill: "none",
      stroke: color,
      "stroke-width": strokeWidth,
    };
    if (msg.dashed) pathAttrs["stroke-dasharray"] = "5,4";
    if (markerEnd !== undefined) pathAttrs["marker-end"] = markerEnd;
    return h.path.attrs(pathAttrs);
  }

  const lineAttrs: Record<string, string> = {
    class: `arc-msg-${tone}`,
    "data-message-line": String(msg.index),
    x1: String(msg.x1),
    y1: String(msg.y),
    x2: String(msg.x2),
    y2: String(msg.y),
    stroke: color,
    "stroke-width": strokeWidth,
  };
  if (msg.dashed) lineAttrs["stroke-dasharray"] = "5,4";
  if (markerEnd !== undefined) lineAttrs["marker-end"] = markerEnd;
  if (markerStart !== undefined) lineAttrs["marker-start"] = markerStart;
  return h.line.attrs(lineAttrs);
};

const renderMessageLabel = <M>(h: Html.H<M>, msg: PositionedMessage, theme: ResolvedTheme) => {
  const color = strokeColorForMessage(msg.styleKind, theme);
  const tone = messageToneClass(msg.styleKind);
  const maskFill = msg.insideFragment ? blendedFragmentSurface(theme) : theme.tokens.paper;
  return h.g.attrs({ "data-message-index": String(msg.index) }).children(
    h.rect.attrs({
      class: msg.insideFragment ? "arc-msg-mask-frag" : "arc-msg-mask",
      x: String(msg.maskX),
      y: String(msg.maskY),
      width: String(msg.maskWidth),
      height: String(msg.maskHeight),
      rx: "2",
      fill: maskFill,
    }),
    h.svgText
      .attrs({
        class: `arc-msg-text-${tone}`,
        x: String(msg.labelX),
        y: String(msg.labelY),
        fill: color,
        "font-size": msg.uppercase ? "8.5" : "11",
        "font-family": msg.uppercase ? theme.fonts.mono : theme.fonts.sans,
        "text-anchor": "middle",
        "letter-spacing": msg.uppercase ? "0.06em" : "0",
      })
      .children(msg.displayText),
  );
};

const renderNote = <M>(h: Html.H<M>, note: PositionedNote, theme: ResolvedTheme) => {
  const t = theme.tokens;
  return h.g.attrs({ "data-note": "true" }).children(
    h.rect.attrs({
      class: "arc-note-bg",
      x: String(note.x),
      y: String(note.y),
      width: String(note.width),
      height: String(note.height),
      rx: "4",
      fill: t.paper2,
      stroke: t.ruleSolid,
      "stroke-width": "0.9",
    }),
    ...note.lines.map((line, i) =>
      h.svgText
        .attrs({
          class: "arc-note-text",
          x: String(note.x + note.width / 2),
          y: String(note.y + 18 + i * 14),
          fill: t.ink,
          "font-size": "10",
          "font-family": theme.fonts.sans,
          "text-anchor": "middle",
        })
        .children(line),
    ),
  );
};

const renderLegendSwatch = <M>(
  h: Html.H<M>,
  item: LegendItem,
  rowY: number,
  theme: ResolvedTheme,
) => {
  const t = theme.tokens;
  const textY = rowY + 8;

  switch (item.kind) {
    case "focal-actor":
      return h.g(
        h.rect.attrs({
          class: "arc-legend-focal-swatch",
          x: String(item.x),
          y: String(rowY),
          width: "14",
          height: "10",
          rx: "2",
          fill: t.accentTint,
          stroke: t.accent,
          "stroke-width": "1",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 20),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "activation":
      return h.g(
        h.rect.attrs({
          class: "arc-legend-act-swatch",
          x: String(item.x + 4),
          y: String(rowY - 4),
          width: "6",
          height: "16",
          fill: rgba(t.inkRgb, 0.06),
          stroke: t.muted,
          "stroke-width": "0.8",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 18),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "link":
      return h.g(
        h.line.attrs({
          class: "arc-msg-link",
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.link,
          "stroke-width": "1.2",
          "marker-end": "url(#arc-arrow-link)",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "call":
      return h.g(
        h.line.attrs({
          class: "arc-msg-call",
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.muted,
          "stroke-width": "1.2",
          "marker-end": "url(#arc-arrow)",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "return":
      return h.g(
        h.line.attrs({
          class: "arc-msg-call",
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.muted,
          "stroke-width": "1.2",
          "stroke-dasharray": "5,4",
          "marker-end": "url(#arc-arrow)",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "async":
      return h.g(
        h.line.attrs({
          class: "arc-msg-call",
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.muted,
          "stroke-width": "1.2",
          "stroke-dasharray": "5,4",
          "marker-end": "url(#arc-arrow-open)",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "focal-message":
      return h.g(
        h.line.attrs({
          class: "arc-msg-focal",
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.accent,
          "stroke-width": "1.4",
          "marker-end": "url(#arc-arrow-accent)",
        }),
        h.svgText
          .attrs({
            class: "arc-legend-label",
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
  }
};

/**
 * Reusable pure Effect UI view helper rendering the curated Sequence Diagram `<svg>`.
 */
export const renderSequenceSvgView = <M>(h: Html.H<M>, props: SequenceSvgProps) => {
  const { layout, model, theme, adaptiveDarkTheme, dots } = props;
  const t = theme.tokens;

  return h.svg
    .attrs({
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      width: String(layout.width),
      height: String(layout.height),
      role: "img",
      "aria-label": model.title,
      "data-arc-diagram": "sequence",
      "data-arc-theme": theme.name,
      "data-arc-mode": adaptiveDarkTheme !== undefined ? "auto" : theme.mode,
    })
    .children(
      renderDefs(h, theme, dots),
      // Background paper + optional dot grid
      h.rect.attrs({
        class: "arc-bg",
        width: String(layout.width),
        height: String(layout.height),
        fill: t.paper,
      }),
      ...(dots ? [renderDotOverlay(h, layout.width, layout.height)] : []),
      // Participant group boxes
      ...layout.boxes.map((box) =>
        h.g.attrs({ "data-box": box.label }).children(
          h.rect.attrs({
            class: "arc-box-frame",
            x: String(box.x),
            y: String(box.y),
            width: String(box.width),
            height: String(box.height),
            rx: "8",
            fill: rgba(t.inkRgb, boxAlpha(theme)),
            stroke: rgba(t.inkRgb, 0.16),
            "stroke-width": "1",
          }),
          ...(box.label.length > 0
            ? [
                h.svgText
                  .attrs({
                    class: "arc-box-label",
                    x: String(box.x + 12),
                    y: String(box.y + 16),
                    fill: t.soft,
                    "font-size": "8",
                    "font-weight": "500",
                    "font-family": theme.fonts.mono,
                    "letter-spacing": "0.14em",
                  })
                  .children(box.label.toUpperCase()),
              ]
            : []),
        ),
      ),
      // Lifelines
      ...layout.actors.map((a) =>
        h.line.attrs({
          class: "arc-lifeline",
          "data-lifeline": a.actor.id,
          x1: String(a.cx),
          y1: String(layout.lifelineTopY),
          x2: String(a.cx),
          y2: String(layout.lifelineBottomY),
          stroke: rgba(t.inkRgb, 0.22),
          "stroke-width": "1",
          "stroke-dasharray": "3,3",
        }),
      ),
      // Combined fragment frames and dividers (behind activation bars)
      ...layout.fragments.map((frag) => renderFragmentFrame(h, frag, theme)),
      // Activation bars
      ...layout.activations.map((act) =>
        h.rect.attrs({
          class: "arc-activation",
          "data-activation": act.actorId,
          x: String(act.x),
          y: String(act.y),
          width: String(act.width),
          height: String(act.height),
          fill: rgba(t.inkRgb, ACTIVATION_ALPHA),
          stroke: t.muted,
          "stroke-width": "0.8",
        }),
      ),
      // Fragment guard labels (above activation bars so bars never strike through guards)
      ...layout.fragments.map((frag) => renderFragmentGuards(h, frag, theme)),
      // Message arrows
      ...layout.messages.map((msg) => renderMessageArrow(h, msg, theme)),
      // Message labels with opaque paper masks
      ...layout.messages.map((msg) => renderMessageLabel(h, msg, theme)),
      // Notes
      ...layout.notes.map((note) => renderNote(h, note, theme)),
      // Actor boxes on top
      ...layout.actors.map((actor) => renderActor(h, actor, theme)),
      // Optional bottom legend
      ...(layout.legend !== undefined
        ? [
            h.g.attrs({ "data-legend": "true" }).children(
              h.line.attrs({
                class: "arc-legend-sep",
                x1: "56",
                y1: String(layout.legend.separatorY),
                x2: String(layout.width - 56),
                y2: String(layout.legend.separatorY),
                stroke: rgba(t.inkRgb, 0.1),
                "stroke-width": "0.8",
              }),
              h.svgText
                .attrs({
                  class: "arc-legend-eyebrow",
                  x: "56",
                  y: String(layout.legend.eyebrowY),
                  fill: t.muted,
                  "font-size": "8",
                  "font-weight": "500",
                  "font-family": theme.fonts.mono,
                  "letter-spacing": "0.18em",
                })
                .children("LEGEND"),
              ...layout.legend.items.map((item) =>
                renderLegendSwatch(h, item, layout.legend!.rowY, theme),
              ),
            ),
          ]
        : []),
    );
};

/**
 * Effect UI Component rendering a curated Sequence Diagram SVG.
 */
export const makeSequenceSvgComponent = (props: SequenceSvgProps) =>
  Html.component({
    name: "ArcSequenceSvg",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => renderSequenceSvgView(h, props),
  });
