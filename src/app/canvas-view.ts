import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { SequenceArrowOp } from "../engine/bidirectional.ts";
import { compositeOver, parseColor } from "../engine/contrast.ts";
import {
  type LegendItem,
  type PositionedActor,
  type PositionedFragment,
  type PositionedMessage,
  type PositionedNote,
  type SequenceLayout,
} from "../engine/diagrams/sequence/layout.ts";
import { estimateTextWidth } from "../engine/diagrams/shared/text.ts";
import { actorTreatment, rgba, type ResolvedTheme } from "../engine/themes.ts";
import type { PadAnnotation } from "../engine/parser/annotations.ts";

export type CanvasTool = "select" | "hand" | "actor" | "arrow" | "fragment" | "note";

export type CanvasSelection =
  | { readonly _tag: "None" }
  | { readonly _tag: "Actor"; readonly actorId: string }
  | { readonly _tag: "Message"; readonly messageIndex: number }
  | { readonly _tag: "Note"; readonly noteIndex: number }
  | { readonly _tag: "Box"; readonly boxIndex: number }
  | { readonly _tag: "Fragment"; readonly fragmentIndex: number }
  | { readonly _tag: "FlowNode"; readonly nodeId: string }
  | { readonly _tag: "FlowEdge"; readonly edgeIndex: number }
  | { readonly _tag: "FlowCluster"; readonly clusterId: string }
  | { readonly _tag: "ErEntity"; readonly entityId: string }
  | { readonly _tag: "ErField"; readonly entityId: string; readonly fieldIndex: number }
  | { readonly _tag: "ErRelationship"; readonly relationshipIndex: number };

export interface ArrowDraftState {
  readonly fromActorId: string;
  readonly toActorId?: string | undefined;
  readonly y: number;
}

export type BoxResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export type ActiveCanvasDrag =
  | { readonly _tag: "None" }
  | {
      /** A Flowchart node, State or ER entity being dragged to a new place, where it is then pinned. */
      readonly _tag: "CuratedNode";
      readonly nodeId: string;
      /** Its centre, in the frame pinned positions are written in. */
      readonly x: number;
      readonly y: number;
      /** Its centre on the canvas as it is on screen, to keep the node still there when the canvas is resized on the drop. */
      readonly canvasX: number;
      readonly canvasY: number;
      /** The node it is lined up with across, and the one it is lined up with down. */
      readonly alignXId: string | undefined;
      readonly alignYId: string | undefined;
      /** Whether dropping it here moves it to another group, and which (none for out of every group). */
      readonly regroup: boolean;
      readonly dropClusterId: string | undefined;
      /** Dropped, and waiting for the diagram to be drawn again from the new source. */
      readonly settling: boolean;
    }
  | {
      /** A side or corner of a subgraph or composite state being dragged. */
      readonly _tag: "GroupResize";
      readonly groupId: string;
      readonly handle: BoxResizeHandle;
      /** How far each side is from where the automatic layout draws it. */
      readonly pad: PadAnnotation;
      /** Dropped, and waiting for the diagram to be drawn from the new source. */
      readonly settling: boolean;
    }
  | {
      /** One end of a Flowchart edge, State transition or ER relationship being dragged to a new node. */
      readonly _tag: "CuratedEndpoint";
      readonly edgeIndex: number;
      readonly end: "from" | "to";
      readonly svgX: number;
      readonly svgY: number;
      readonly snapNodeId: string | undefined;
    }
  | {
      readonly _tag: "Endpoint";
      readonly messageIndex: number;
      readonly end: "from" | "to";
      readonly svgX: number;
      readonly svgY: number;
      readonly snapActorId: string | undefined;
    }
  | {
      readonly _tag: "Actor";
      readonly actorId: string;
      readonly svgX: number;
      readonly targetIndex: number;
    }
  | {
      readonly _tag: "Message";
      readonly messageIndex: number;
      readonly svgY: number;
      readonly targetMessageIndex: number;
    }
  | {
      readonly _tag: "Note";
      readonly noteIndex: number;
      readonly svgX: number;
      readonly svgY: number;
      readonly targetActorId: string;
      readonly afterMessageIndex: number;
      readonly guideY: number;
    }
  | {
      readonly _tag: "BoxResize";
      readonly boxIndex: number;
      readonly handle: BoxResizeHandle;
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly memberIds: ReadonlyArray<string>;
    };

export interface SequenceCanvasCallbacks<Msg> {
  readonly onSelectActor: (actorId: string) => Msg;
  readonly onSelectMessage: (messageIndex: number) => Msg;
  readonly onSelectNote: (noteIndex: number) => Msg;
  readonly onSelectBox: (boxIndex: number) => Msg;
  readonly onSelectFragment: (fragmentIndex: number) => Msg;
  readonly onClearSelection: () => Msg;
  readonly onArrowClickActor: (actorId: string, y: number) => Msg;
  readonly onHoverActor: (actorId: string | undefined) => Msg;
  readonly onPlaceNoteOnActor: (actorId: string) => Msg;
  readonly onPlaceActor: () => Msg;
  readonly onPlaceFragment: () => Msg;
}

/**
 * Mounts a pre-rendered Mermaid fallback SVG string cleanly into the DOM via DOMParser
 * (no raw innerHTML string injection) so every fallback diagram type renders crisply.
 */
export const MountFallbackSvg = Mount.make(
  "MountFallbackSvg",
  { args: { svg: Schema.String } },
  (host: HTMLElement, _args, changes) => {
    let inserted: Element | undefined;
    return Stream.runForEach(changes, ({ svg }) =>
      Effect.sync(() => {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svg, "image/svg+xml");
        const svgEl = doc.documentElement;
        if (svgEl.tagName.toLowerCase() === "svg") {
          inserted = document.importNode(svgEl, true);
          host.replaceChildren(inserted);
        }
      }),
    ).pipe(
      // The renderer can reuse this host for a curated diagram, which would otherwise keep our SVG above its own.
      Effect.ensuring(Effect.sync(() => inserted?.remove())),
      Effect.as(Component.noop),
    );
  },
);

const blendedFragmentSurface = (theme: ResolvedTheme): string => {
  const paper = parseColor(theme.tokens.paper);
  const frag = parseColor(rgba(theme.tokens.inkRgb, 0.04));
  if (paper === undefined || frag === undefined) return theme.tokens.paper2;
  const out = compositeOver(frag, paper);
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${toHex(out.r)}${toHex(out.g)}${toHex(out.b)}`;
};

const renderMarkers = <Msg>(h: Html.H<Msg>, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const filledEnd = (id: string, color: string) =>
    h.marker
      .attrs({
        id,
        viewBox: "0 0 10 10",
        refX: "8.5",
        refY: "5",
        markerWidth: "8",
        markerHeight: "8",
        orient: "auto",
      })
      .children(h.path.attrs({ d: "M1 1.5 L8.5 5 L1 8.5 Z", fill: color }));

  const filledStart = (id: string, color: string) =>
    h.marker
      .attrs({
        id,
        viewBox: "0 0 10 10",
        refX: "1.5",
        refY: "5",
        markerWidth: "8",
        markerHeight: "8",
        orient: "auto",
      })
      .children(h.path.attrs({ d: "M9 1.5 L1.5 5 L9 8.5 Z", fill: color }));

  const openEnd = (id: string, color: string) =>
    h.marker
      .attrs({
        id,
        viewBox: "0 0 10 10",
        refX: "8.5",
        refY: "5",
        markerWidth: "8",
        markerHeight: "8",
        orient: "auto",
      })
      .children(
        h.path.attrs({
          d: "M1.5 2 L8.5 5 L1.5 8",
          fill: "none",
          stroke: color,
          "stroke-width": "1.6",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );

  const crossEnd = (id: string, color: string) =>
    h.marker
      .attrs({
        id,
        viewBox: "0 0 10 10",
        refX: "5",
        refY: "5",
        markerWidth: "8",
        markerHeight: "8",
        orient: "auto",
      })
      .children(
        h.path.attrs({
          d: "M2 2 L8 8 M8 2 L2 8",
          fill: "none",
          stroke: color,
          "stroke-width": "1.7",
          "stroke-linecap": "round",
        }),
      );

  return h.defs.children(
    filledEnd("ia-arrow-call", t.muted),
    filledStart("ia-arrow-call-start", t.muted),
    filledEnd("ia-arrow-link", t.link),
    filledStart("ia-arrow-link-start", t.link),
    filledEnd("ia-arrow-focal", t.accent),
    filledStart("ia-arrow-focal-start", t.accent),
    filledEnd("ia-arrow-selected", t.link),
    filledStart("ia-arrow-selected-start", t.link),
    openEnd("ia-arrow-return", t.muted),
    openEnd("ia-arrow-async", t.link),
    openEnd("ia-arrow-focal-open", t.accent),
    openEnd("ia-arrow-selected-open", t.link),
    crossEnd("ia-arrow-cross", t.accent),
    h.pattern
      .attrs({ id: "ia-dots", width: "16", height: "16", patternUnits: "userSpaceOnUse" })
      .children(h.circle.attrs({ cx: "1", cy: "1", r: "0.75", fill: rgba(t.inkRgb, 0.1) })),
  );
};

const renderFragmentFrame = <Msg>(
  h: Html.H<Msg>,
  frag: PositionedFragment,
  fragmentIndex: number,
  theme: ResolvedTheme,
  selected: boolean,
  cb: SequenceCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const border = selected ? t.link : rgba(t.inkRgb, 0.22);
  const bg = selected ? rgba(t.accentRgb, 0.06) : rgba(t.inkRgb, 0.04);

  return h.g
    .class("ia-fragment", selected && "is-selected")
    .attr("data-fragment", frag.operator)
    .attr("data-fragment-index", String(fragmentIndex))
    .on("click", () => cb.onSelectFragment(fragmentIndex))
    .children(
      selected
        ? h.rect.attrs({
            x: String(frag.x - 4),
            y: String(frag.y - 4),
            width: String(frag.width + 8),
            height: String(frag.height + 8),
            rx: "7",
            fill: "none",
            stroke: t.link,
            "stroke-width": "1.5",
          })
        : undefined,
      h.rect.attrs({
        x: String(frag.x),
        y: String(frag.y),
        width: String(frag.width),
        height: String(frag.height),
        rx: "4",
        fill: bg,
        stroke: border,
        "stroke-width": selected ? "1.4" : "0.9",
      }),
      h.rect.attrs({
        x: String(frag.x),
        y: String(frag.y),
        width: String(frag.tabWidth),
        height: "18",
        rx: "2",
        fill: t.paper,
        stroke: border,
        "stroke-width": selected ? "1.3" : "0.9",
      }),
      h.svgText
        .attrs({
          x: String(frag.x + 8),
          y: String(frag.y + 12),
          fill: selected ? t.link : t.muted,
          "font-family": theme.fonts.mono,
          "font-size": "8.5",
          "font-weight": "600",
          "letter-spacing": "0.08em",
        })
        .children(frag.operatorLabel),
      ...frag.dividers.map((div) =>
        h.line.attrs({
          x1: String(frag.x + 1),
          y1: String(div.y),
          x2: String(frag.x + frag.width - 1),
          y2: String(div.y),
          stroke: rgba(t.inkRgb, 0.2),
          "stroke-width": "0.9",
          "stroke-dasharray": "4 4",
        }),
      ),
    );
};

const renderFragmentGuards = <Msg>(
  h: Html.H<Msg>,
  frag: PositionedFragment,
  theme: ResolvedTheme,
  fragMask: string,
) => {
  const t = theme.tokens;
  return h.g.attr("pointer-events", "none").children(
    frag.firstGuardText.length > 0
      ? h.g.children(
          h.rect.attrs({
            x: String(frag.x + 8),
            y: String(frag.firstGuardY - 10),
            width: String(estimateTextWidth(frag.firstGuardText, 8.5, 0.62, 0.04) + 12),
            height: "14",
            rx: "2",
            fill: fragMask,
          }),
          h.svgText
            .attrs({
              x: String(frag.x + 12),
              y: String(frag.firstGuardY),
              fill: t.muted,
              "font-family": theme.fonts.mono,
              "font-size": "8.5",
              "letter-spacing": "0.04em",
            })
            .children(frag.firstGuardText),
        )
      : undefined,
    ...frag.dividers.map((div) =>
      div.guardText.length > 0
        ? h.g.children(
            h.rect.attrs({
              x: String(frag.x + 8),
              y: String(div.guardY - 10),
              width: String(estimateTextWidth(div.guardText, 8.5, 0.62, 0.04) + 12),
              height: "14",
              rx: "2",
              fill: fragMask,
            }),
            h.svgText
              .attrs({
                x: String(frag.x + 12),
                y: String(div.guardY),
                fill: t.muted,
                "font-family": theme.fonts.mono,
                "font-size": "8.5",
                "letter-spacing": "0.04em",
              })
              .children(div.guardText),
          )
        : undefined,
    ),
  );
};

const renderInteractiveActor = <Msg>(
  h: Html.H<Msg>,
  pa: PositionedActor,
  layout: SequenceLayout,
  theme: ResolvedTheme,
  selected: boolean,
  arrowFrom: boolean,
  arrowSnapTarget: boolean,
  tool: CanvasTool,
  cb: SequenceCanvasCallbacks<Msg>,
) => {
  const tr = actorTreatment(theme, pa.actor.role);
  const t = theme.tokens;
  const hasSub = pa.actor.sublabel !== undefined && pa.actor.sublabel.length > 0;
  const labelY = pa.y + (hasSub ? 34 : 38);
  const sublabelY = pa.y + 48;

  const handleClick = () => {
    if (tool === "arrow") return cb.onArrowClickActor(pa.actor.id, layout.lifelineTopY + 52);
    if (tool === "note") return undefined;
    if (tool === "actor") return cb.onPlaceActor();
    if (tool === "fragment") return cb.onPlaceFragment();
    return cb.onSelectActor(pa.actor.id);
  };

  const highlightStroke = arrowFrom || arrowSnapTarget ? t.accent : t.link;

  return h.g
    .class(
      "ia-actor",
      selected && "is-selected",
      arrowFrom && "is-arrow-source",
      arrowSnapTarget && "is-arrow-target",
    )
    .attr("data-actor-id", pa.actor.id)
    .children(
      // Lifeline
      h.line.attrs({
        x1: String(pa.cx),
        y1: String(layout.lifelineTopY),
        x2: String(pa.cx),
        y2: String(layout.lifelineBottomY),
        stroke: selected || arrowFrom || arrowSnapTarget ? highlightStroke : rgba(t.inkRgb, 0.22),
        "stroke-width": selected || arrowFrom || arrowSnapTarget ? "1.8" : "1",
        "stroke-dasharray": arrowFrom || arrowSnapTarget ? "6 3" : "4 4",
      }),
      // Wide invisible hit corridor on lifeline
      h.line
        .class("ia-lifeline-hit")
        .attrs({
          x1: String(pa.cx),
          y1: String(layout.lifelineTopY),
          x2: String(pa.cx),
          y2: String(layout.lifelineBottomY),
          stroke: "transparent",
          "stroke-width": "26",
        })
        .on("click", handleClick)
        .on("pointerenter", () => cb.onHoverActor(pa.actor.id))
        .on("pointerleave", () => cb.onHoverActor(undefined)),

      // Selection / snap halo around actor header
      selected || arrowFrom || arrowSnapTarget
        ? h.rect.attrs({
            x: String(pa.x - 5),
            y: String(pa.y - 5),
            width: String(pa.width + 10),
            height: String(pa.height + 10),
            rx: "10",
            fill: "none",
            stroke: highlightStroke,
            "stroke-width": "1.6",
            "stroke-dasharray": arrowSnapTarget ? "5 3" : undefined,
          })
        : undefined,

      // Actor header card (exact curated arc-diagram geometry: top-left hairline tag)
      h.g
        .class("ia-actor-card")
        .attr("data-drag-actor", pa.actor.id)
        .on("click", handleClick)
        .on("pointerenter", () => cb.onHoverActor(pa.actor.id))
        .on("pointerleave", () => cb.onHoverActor(undefined))
        .children(
          h.rect.attrs({
            x: String(pa.x),
            y: String(pa.y),
            width: String(pa.width),
            height: String(pa.height),
            rx: "6",
            fill: t.paper,
          }),
          h.rect.attrs({
            x: String(pa.x),
            y: String(pa.y),
            width: String(pa.width),
            height: String(pa.height),
            rx: "6",
            fill: tr.fill,
            stroke: selected ? highlightStroke : tr.stroke,
            "stroke-width": selected ? "1.6" : "1",
            "stroke-dasharray": tr.strokeDasharray,
          }),
          h.rect.attrs({
            x: String(pa.x + 8),
            y: String(pa.y + 8),
            width: String(pa.tagWidth),
            height: "12",
            rx: "2",
            fill: "none",
            stroke: tr.tagStroke,
            "stroke-width": "0.8",
          }),
          h.svgText
            .attrs({
              x: String(pa.x + 8 + pa.tagWidth / 2),
              y: String(pa.y + 16.5),
              "text-anchor": "middle",
              fill: tr.tagFill,
              "font-family": theme.fonts.mono,
              "font-size": "8",
              "letter-spacing": "0.08em",
            })
            .children(pa.actor.tag),
          h.svgText
            .attrs({
              x: String(pa.cx),
              y: String(labelY),
              "text-anchor": "middle",
              fill: t.ink,
              "font-family": theme.fonts.sans,
              "font-size": "12",
              "font-weight": "600",
            })
            .children(pa.actor.label),
          hasSub
            ? h.svgText
                .attrs({
                  x: String(pa.cx),
                  y: String(sublabelY),
                  "text-anchor": "middle",
                  fill: t.muted,
                  "font-family": theme.fonts.sans,
                  "font-size": "9",
                })
                .children(pa.actor.sublabel!)
            : undefined,
        ),

      // Lifeline snap handle when Arrow tool is active
      tool === "arrow"
        ? h.circle.attrs({
            cx: String(pa.cx),
            cy: String(layout.lifelineTopY + 16),
            r: arrowFrom || arrowSnapTarget ? "5.5" : "4",
            fill: arrowFrom || arrowSnapTarget ? t.accent : t.paper,
            stroke: arrowFrom || arrowSnapTarget ? t.paper : t.accent,
            "stroke-width": "2",
          })
        : undefined,
    );
};

const renderInteractiveMessage = <Msg>(
  h: Html.H<Msg>,
  msg: PositionedMessage,
  theme: ResolvedTheme,
  fragMask: string,
  selected: boolean,
  cb: SequenceCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const isFocal = msg.styleKind === "focal";
  const isLink = msg.styleKind === "link";
  const isAsync = msg.styleKind === "async";
  const isCross = msg.styleKind === "cross";

  const stroke = selected
    ? t.link
    : isFocal
      ? t.accent
      : isLink
        ? t.link
        : isCross
          ? t.accent
          : t.muted;

  const strokeWidth = selected ? "2" : isFocal ? "1.4" : "1.2";
  const dashArray = msg.dashed ? "5,4" : undefined;

  const endMarker = (() => {
    if (msg.headEnd === "none") return undefined;
    if (msg.headEnd === "cross") return "url(#ia-arrow-cross)";
    if (msg.headEnd === "open") {
      if (selected) return "url(#ia-arrow-selected-open)";
      if (isFocal) return "url(#ia-arrow-focal-open)";
      return isAsync ? "url(#ia-arrow-async)" : "url(#ia-arrow-return)";
    }
    if (selected) return "url(#ia-arrow-selected)";
    if (isFocal) return "url(#ia-arrow-focal)";
    if (isLink) return "url(#ia-arrow-link)";
    return "url(#ia-arrow-call)";
  })();

  const startMarker =
    msg.headStart === "filled"
      ? selected
        ? "url(#ia-arrow-selected-start)"
        : isFocal
          ? "url(#ia-arrow-focal-start)"
          : isLink
            ? "url(#ia-arrow-link-start)"
            : "url(#ia-arrow-call-start)"
      : undefined;

  const labelFill = selected ? t.link : isFocal ? t.accent : isLink ? t.link : t.muted;
  const maskFill = msg.insideFragment ? fragMask : t.paper;

  const pathD = msg.isSelf
    ? `M ${msg.x1} ${msg.y} L ${msg.x1 + msg.selfLoopWidth} ${msg.y} L ${msg.x1 + msg.selfLoopWidth} ${msg.y + msg.selfLoopHeight} L ${msg.x2} ${msg.y + msg.selfLoopHeight}`
    : undefined;

  return h.g
    .class("ia-message", selected && "is-selected")
    .attr("data-message-index", String(msg.index))
    .attr("data-drag-message", selected ? String(msg.index) : undefined)
    .on("click", () => cb.onSelectMessage(msg.index))
    .children(
      selected
        ? msg.isSelf
          ? h.path.attrs({
              d: pathD!,
              fill: "none",
              stroke: t.link,
              "stroke-width": "8",
              "stroke-opacity": "0.18",
              "stroke-linejoin": "round",
            })
          : h.line.attrs({
              x1: String(msg.x1),
              y1: String(msg.y),
              x2: String(msg.x2),
              y2: String(msg.y),
              stroke: t.link,
              "stroke-width": "10",
              "stroke-opacity": "0.18",
              "stroke-linecap": "round",
            })
        : undefined,

      msg.isSelf
        ? h.path.attrs({
            d: pathD!,
            fill: "none",
            stroke: "transparent",
            "stroke-width": "22",
          })
        : h.line.attrs({
            x1: String(msg.x1),
            y1: String(msg.y),
            x2: String(msg.x2),
            y2: String(msg.y),
            stroke: "transparent",
            "stroke-width": "22",
          }),

      msg.isSelf
        ? h.path.attrs({
            d: pathD!,
            fill: "none",
            stroke,
            "stroke-width": strokeWidth,
            "stroke-dasharray": dashArray,
            "marker-end": endMarker,
          })
        : h.line.attrs({
            x1: String(msg.x1),
            y1: String(msg.y),
            x2: String(msg.x2),
            y2: String(msg.y),
            stroke,
            "stroke-width": strokeWidth,
            "stroke-dasharray": dashArray,
            "marker-end": endMarker,
            "marker-start": startMarker,
          }),

      h.rect.attrs({
        x: String(msg.maskX),
        y: String(msg.maskY),
        width: String(msg.maskWidth),
        height: String(msg.maskHeight),
        rx: "2",
        fill: maskFill,
        stroke: selected ? t.link : "none",
        "stroke-width": selected ? "1" : "0",
      }),
      h.svgText
        .attrs({
          x: String(msg.labelX),
          y: String(msg.labelY),
          "text-anchor": "middle",
          fill: labelFill,
          "font-family": msg.uppercase ? theme.fonts.mono : theme.fonts.sans,
          "font-size": msg.uppercase ? "8.5" : "11",
          "letter-spacing": msg.uppercase ? "0.06em" : "0",
        })
        .children(msg.displayText),

      selected
        ? h.g
            .class("ia-handle")
            .attrs({
              "data-drag-handle": "from",
              "data-message-index": String(msg.index),
            })
            .children(
              h.circle.attrs({
                cx: String(msg.x1),
                cy: String(msg.y),
                r: "14",
                fill: "transparent",
              }),
              h.circle.class("ia-handle-dot").attrs({
                cx: String(msg.x1),
                cy: String(msg.y),
                r: "5.5",
                fill: t.paper,
                stroke: t.link,
                "stroke-width": "2.2",
              }),
            )
        : undefined,
      selected
        ? h.g
            .class("ia-handle")
            .attrs({
              "data-drag-handle": "to",
              "data-message-index": String(msg.index),
            })
            .children(
              h.circle.attrs({
                cx: String(msg.x2),
                cy: String(msg.isSelf ? msg.y + msg.selfLoopHeight : msg.y),
                r: "14",
                fill: "transparent",
              }),
              h.circle.class("ia-handle-dot").attrs({
                cx: String(msg.x2),
                cy: String(msg.isSelf ? msg.y + msg.selfLoopHeight : msg.y),
                r: "5.5",
                fill: t.paper,
                stroke: t.link,
                "stroke-width": "2.2",
              }),
            )
        : undefined,
    );
};

const renderInteractiveNote = <Msg>(
  h: Html.H<Msg>,
  note: PositionedNote,
  noteIndex: number,
  theme: ResolvedTheme,
  selected: boolean,
  cb: SequenceCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  return h.g
    .class("ia-note", selected && "is-selected")
    .attr("data-note-index", String(noteIndex))
    .attr("data-drag-note", String(noteIndex))
    .on("click", () => cb.onSelectNote(noteIndex))
    .children(
      selected
        ? h.rect.attrs({
            x: String(note.x - 4),
            y: String(note.y - 4),
            width: String(note.width + 8),
            height: String(note.height + 8),
            rx: "7",
            fill: "none",
            stroke: t.link,
            "stroke-width": "1.5",
          })
        : undefined,
      h.rect.attrs({
        x: String(note.x),
        y: String(note.y),
        width: String(note.width),
        height: String(note.height),
        rx: "4",
        fill: t.paper2,
        stroke: selected ? t.link : t.ruleSolid,
        "stroke-width": selected ? "1.4" : "0.9",
      }),
      ...note.lines.map((line, i) =>
        h.svgText
          .attrs({
            x: String(note.x + note.width / 2),
            y: String(note.y + 18 + i * 14),
            "text-anchor": "middle",
            fill: t.ink,
            "font-family": theme.fonts.sans,
            "font-size": "10",
          })
          .children(line),
      ),
    );
};

const renderLegendSwatch = <Msg>(
  h: Html.H<Msg>,
  item: LegendItem,
  rowY: number,
  theme: ResolvedTheme,
) => {
  const t = theme.tokens;
  const textY = rowY + 8;

  switch (item.kind) {
    case "focal-actor":
      return h.g.children(
        h.rect.attrs({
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
            x: String(item.x + 20),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "activation":
      return h.g.children(
        h.rect.attrs({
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
            x: String(item.x + 18),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "link":
      return h.g.children(
        h.line.attrs({
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.link,
          "stroke-width": "1.2",
          "marker-end": "url(#ia-arrow-link)",
        }),
        h.svgText
          .attrs({
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "call":
      return h.g.children(
        h.line.attrs({
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.muted,
          "stroke-width": "1.2",
          "marker-end": "url(#ia-arrow-call)",
        }),
        h.svgText
          .attrs({
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "return":
      return h.g.children(
        h.line.attrs({
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.muted,
          "stroke-width": "1.2",
          "stroke-dasharray": "5,4",
          "marker-end": "url(#ia-arrow-call)",
        }),
        h.svgText
          .attrs({
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "async":
      return h.g.children(
        h.line.attrs({
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.muted,
          "stroke-width": "1.2",
          "stroke-dasharray": "5,4",
          "marker-end": "url(#ia-arrow-return)",
        }),
        h.svgText
          .attrs({
            x: String(item.x + 36),
            y: String(textY),
            fill: t.muted,
            "font-size": "9",
            "font-family": theme.fonts.sans,
          })
          .children(item.label),
      );
    case "focal-message":
      return h.g.children(
        h.line.attrs({
          x1: String(item.x),
          y1: String(rowY + 5),
          x2: String(item.x + 28),
          y2: String(rowY + 5),
          stroke: t.accent,
          "stroke-width": "1.4",
          "marker-end": "url(#ia-arrow-focal)",
        }),
        h.svgText
          .attrs({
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
 * Renders the curated interactive Sequence diagram as native Effect UI SVG nodes
 * matching our curated arc-diagram visual spec with direct-manipulation handles.
 */
export const renderInteractiveSequenceCanvas = <Msg>(
  h: Html.H<Msg>,
  layout: SequenceLayout,
  theme: ResolvedTheme,
  options: {
    readonly dots: boolean;
    readonly tool: CanvasTool;
    readonly arrowOp: SequenceArrowOp;
    readonly selection: CanvasSelection;
    readonly arrowDraft: ArrowDraftState | undefined;
    readonly hoveredActorId: string | undefined;
    readonly activeDrag: ActiveCanvasDrag;
  },
  cb: SequenceCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const fragMask = blendedFragmentSurface(theme);
  const fromActor =
    options.arrowDraft !== undefined
      ? layout.actors.find((a) => a.actor.id === options.arrowDraft!.fromActorId)
      : undefined;
  const snapTargetId =
    options.arrowDraft !== undefined
      ? (options.hoveredActorId ?? options.arrowDraft.toActorId)
      : options.activeDrag._tag === "Endpoint"
        ? options.activeDrag.snapActorId
        : undefined;
  const toActor =
    snapTargetId !== undefined ? layout.actors.find((a) => a.actor.id === snapTargetId) : undefined;

  return h.svg
    .class("ia-svg", `tool-${options.tool}`)
    .attrs({
      width: String(layout.width),
      height: String(layout.height),
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      role: "img",
      "aria-label": "Interactive Arc Sequence Diagram",
      "data-canvas-kind": "sequence",
    })
    .children(
      renderMarkers(h, theme),

      // Paper background
      h.rect
        .attrs({
          x: "0",
          y: "0",
          width: String(layout.width),
          height: String(layout.height),
          rx: "10",
          fill: t.paper,
          stroke: rgba(t.inkRgb, 0.08),
          "stroke-width": "1",
        })
        .on("click", () => {
          if (options.tool === "actor") return cb.onPlaceActor();
          if (options.tool === "fragment") return cb.onPlaceFragment();
          return cb.onClearSelection();
        }),

      options.dots
        ? h.rect.attrs({
            x: "1",
            y: "1",
            width: String(layout.width - 2),
            height: String(layout.height - 2),
            rx: "9",
            fill: "url(#ia-dots)",
            "pointer-events": "none",
          })
        : undefined,

      // Boxes (selectable & directly editable container matching curated arc-diagram style)
      ...layout.boxes.map((box, boxIndex) => {
        const isSelected =
          options.selection._tag === "Box" && options.selection.boxIndex === boxIndex;
        return h.g
          .class("ia-box", isSelected && "is-selected")
          .attr("data-box-index", String(boxIndex))
          .on("click", () => cb.onSelectBox(boxIndex))
          .children(
            isSelected
              ? h.rect.attrs({
                  x: String(box.x - 4),
                  y: String(box.y - 4),
                  width: String(box.width + 8),
                  height: String(box.height + 8),
                  rx: "11",
                  fill: "none",
                  stroke: t.link,
                  "stroke-width": "1.6",
                })
              : undefined,
            h.rect.attrs({
              x: String(box.x),
              y: String(box.y),
              width: String(box.width),
              height: String(box.height),
              rx: "8",
              fill: isSelected ? rgba(t.accentRgb, 0.05) : rgba(t.inkRgb, 0.03),
              stroke: isSelected ? t.link : rgba(t.inkRgb, 0.16),
              "stroke-width": isSelected ? "1.4" : "0.9",
            }),
            h.svgText
              .attrs({
                x: String(box.x + 12),
                y: String(box.y + 18),
                fill: isSelected ? t.link : t.soft,
                "font-family": theme.fonts.mono,
                "font-size": "9",
                "font-weight": isSelected ? "700" : "500",
                "letter-spacing": "0.1em",
              })
              .children(box.label.toUpperCase()),
          );
      }),

      // Fragment frames behind lifelines/activations
      ...layout.fragments.map((frag, i) =>
        renderFragmentFrame(
          h,
          frag,
          i,
          theme,
          options.selection._tag === "Fragment" && options.selection.fragmentIndex === i,
          cb,
        ),
      ),

      // Interactive Actors + Lifelines
      ...layout.actors.map((pa) => {
        const isBoxResizeMember =
          options.activeDrag._tag === "BoxResize" &&
          options.activeDrag.memberIds.includes(pa.actor.id);
        return renderInteractiveActor(
          h,
          pa,
          layout,
          theme,
          options.selection._tag === "Actor" && options.selection.actorId === pa.actor.id,
          options.arrowDraft?.fromActorId === pa.actor.id,
          isBoxResizeMember ||
            ((options.arrowDraft !== undefined || options.activeDrag._tag === "Endpoint") &&
              snapTargetId === pa.actor.id),
          options.tool,
          cb,
        );
      }),

      // Activations
      ...layout.activations.map((act) =>
        h.rect.attrs({
          x: String(act.x),
          y: String(act.y),
          width: String(act.width),
          height: String(act.height),
          rx: "1.5",
          fill: rgba(t.inkRgb, 0.06),
          stroke: t.muted,
          "stroke-width": "0.9",
          "pointer-events": "none",
        }),
      ),

      // Fragment guard text above activations
      ...layout.fragments.map((frag) => renderFragmentGuards(h, frag, theme, fragMask)),

      // Interactive Messages
      ...layout.messages.map((msg) =>
        renderInteractiveMessage(
          h,
          msg,
          theme,
          fragMask,
          options.selection._tag === "Message" && options.selection.messageIndex === msg.index,
          cb,
        ),
      ),

      // Interactive Notes
      ...layout.notes.map((note, i) =>
        renderInteractiveNote(
          h,
          note,
          i,
          theme,
          options.selection._tag === "Note" && options.selection.noteIndex === i,
          cb,
        ),
      ),

      // Curated Legend footer (matches arc-diagram SVG output)
      layout.legend !== undefined
        ? h.g.attr("data-legend", "true").children(
            h.line.attrs({
              x1: "48",
              y1: String(layout.legend.separatorY),
              x2: String(layout.width - 48),
              y2: String(layout.legend.separatorY),
              stroke: rgba(t.inkRgb, 0.1),
              "stroke-width": "0.8",
            }),
            h.svgText
              .attrs({
                x: "48",
                y: String(layout.legend.eyebrowY),
                fill: t.muted,
                "font-family": theme.fonts.mono,
                "font-size": "8.5",
                "letter-spacing": "0.14em",
              })
              .children("LEGEND"),
            ...layout.legend.items.map((item) =>
              renderLegendSwatch(h, item, layout.legend!.rowY, theme),
            ),
          )
        : undefined,

      // Selected Box resize handles (tldraw-style 4 corners + 4 edges rendered on top for effortless mouse & touch grab)
      options.selection._tag === "Box"
        ? (() => {
            const boxIndex = options.selection.boxIndex;
            const rawBox = layout.boxes[boxIndex];
            if (rawBox === undefined) return undefined;
            const activeResize =
              options.activeDrag._tag === "BoxResize" && options.activeDrag.boxIndex === boxIndex
                ? options.activeDrag
                : undefined;
            const bx = activeResize !== undefined ? activeResize.x : rawBox.x;
            const by = activeResize !== undefined ? activeResize.y : rawBox.y;
            const bw = activeResize !== undefined ? activeResize.width : rawBox.width;
            const bh = activeResize !== undefined ? activeResize.height : rawBox.height;
            const cx = bx + bw / 2;
            const cy = by + bh / 2;

            const cornerHandle = (dir: "nw" | "ne" | "se" | "sw", hx: number, hy: number) =>
              h.g
                .class(`ia-resize-handle ia-resize-${dir}`)
                .attr("data-resize-box", String(boxIndex))
                .attr("data-resize-handle", dir)
                .children(
                  h.circle.attrs({
                    cx: String(hx),
                    cy: String(hy),
                    r: "18",
                    fill: "transparent",
                  }),
                  h.rect.class("ia-resize-shape").attrs({
                    x: String(hx - 5),
                    y: String(hy - 5),
                    width: "10",
                    height: "10",
                    rx: "2.5",
                    fill: t.paper,
                    stroke: activeResize?.handle === dir ? t.accent : t.link,
                    "stroke-width": "2",
                  }),
                );

            const edgeHandle = (dir: "n" | "s" | "e" | "w", hx: number, hy: number) => {
              const horiz = dir === "n" || dir === "s";
              const w = horiz ? 24 : 7;
              const ht = horiz ? 7 : 24;
              return h.g
                .class(`ia-resize-handle ia-resize-${dir}`)
                .attr("data-resize-box", String(boxIndex))
                .attr("data-resize-handle", dir)
                .children(
                  h.rect.attrs({
                    x: String(hx - (horiz ? 22 : 16)),
                    y: String(hy - (horiz ? 16 : 22)),
                    width: String(horiz ? 44 : 32),
                    height: String(horiz ? 32 : 44),
                    fill: "transparent",
                  }),
                  h.rect.class("ia-resize-shape").attrs({
                    x: String(hx - w / 2),
                    y: String(hy - ht / 2),
                    width: String(w),
                    height: String(ht),
                    rx: "3.5",
                    fill: t.paper,
                    stroke: activeResize?.handle === dir ? t.accent : t.link,
                    "stroke-width": "1.8",
                  }),
                );
            };

            return h.g.attr("data-box-resize-overlay", String(boxIndex)).children(
              // Live dashed preview outline & synced-member / size badge while actively resizing
              activeResize !== undefined
                ? (() => {
                    const touchesHoriz =
                      activeResize.handle.includes("e") || activeResize.handle.includes("w");
                    const badgeLabel = touchesHoriz
                      ? `${activeResize.memberIds.join(" · ")} (${Math.round(bw)}×${Math.round(bh)})`
                      : `${Math.round(bw)} × ${Math.round(bh)}`;
                    const badgeW = Math.max(88, estimateTextWidth(badgeLabel, 9.5, 0.65) + 20);
                    return h.g.attr("pointer-events", "none").children(
                      h.rect.attrs({
                        x: String(bx),
                        y: String(by),
                        width: String(bw),
                        height: String(bh),
                        rx: "8",
                        fill: rgba(t.accentRgb, 0.07),
                        stroke: t.accent,
                        "stroke-width": "1.8",
                        "stroke-dasharray": "6 4",
                      }),
                      h.rect.attrs({
                        x: String(cx - badgeW / 2),
                        y: String(by + bh + 6),
                        width: String(badgeW),
                        height: "20",
                        rx: "5",
                        fill: t.paper,
                        stroke: t.accent,
                        "stroke-width": "1.1",
                      }),
                      h.svgText
                        .attrs({
                          x: String(cx),
                          y: String(by + bh + 19),
                          "text-anchor": "middle",
                          fill: t.accent,
                          "font-family": theme.fonts.mono,
                          "font-size": "9.5",
                          "font-weight": "700",
                        })
                        .children(badgeLabel),
                    );
                  })()
                : undefined,
              edgeHandle("n", cx, by),
              edgeHandle("s", cx, by + bh),
              edgeHandle("w", bx, cy),
              edgeHandle("e", bx + bw, cy),
              cornerHandle("nw", bx, by),
              cornerHandle("ne", bx + bw, by),
              cornerHandle("sw", bx, by + bh),
              cornerHandle("se", bx + bw, by + bh),
            );
          })()
        : undefined,

      // Live rubber-band preview when dragging a selected message endpoint handle (tldraw style)
      options.activeDrag._tag === "Endpoint"
        ? (() => {
            const drag = options.activeDrag;
            const msg = layout.messages.find((m) => m.index === drag.messageIndex);
            if (msg === undefined) return undefined;
            const fixedActorId = drag.end === "from" ? msg.toId : msg.fromId;
            const fixedActor = layout.actors.find((a) => a.actor.id === fixedActorId);
            if (fixedActor === undefined) return undefined;
            const snapped =
              drag.snapActorId !== undefined
                ? layout.actors.find((a) => a.actor.id === drag.snapActorId)
                : undefined;
            const targetX = snapped !== undefined ? snapped.cx : drag.svgX;
            const y = msg.y;
            const isSelf = snapped !== undefined && snapped.actor.id === fixedActor.actor.id;
            const x1 = drag.end === "from" ? targetX : fixedActor.cx;
            const x2 = drag.end === "to" ? targetX : fixedActor.cx;
            const badgeText =
              snapped !== undefined
                ? drag.end === "from"
                  ? `${snapped.actor.id} -> ${fixedActor.actor.id}`
                  : `${fixedActor.actor.id} -> ${snapped.actor.id}`
                : "Drop on actor";
            return h.g.attr("pointer-events", "none").children(
              isSelf
                ? h.path.attrs({
                    d: `M ${fixedActor.cx} ${y} H ${fixedActor.cx + 48} V ${y + 28} H ${fixedActor.cx}`,
                    fill: "none",
                    stroke: t.accent,
                    "stroke-width": "2.2",
                    "stroke-dasharray": "6 4",
                    "marker-end": "url(#ia-arrow-focal)",
                  })
                : h.line.attrs({
                    x1: String(x1),
                    y1: String(y),
                    x2: String(x2),
                    y2: String(y),
                    stroke: t.accent,
                    "stroke-width": "2.2",
                    "stroke-dasharray": "6 4",
                    "marker-end": "url(#ia-arrow-focal)",
                  }),
              h.circle.attrs({
                cx: String(targetX),
                cy: String(isSelf ? y + 28 : y),
                r: "6.5",
                fill: t.accent,
                stroke: t.paper,
                "stroke-width": "2",
              }),
              h.svgText
                .attrs({
                  x: String(isSelf ? fixedActor.cx + 56 : (x1 + x2) / 2),
                  y: String(y - 12),
                  "text-anchor": isSelf ? "start" : "middle",
                  fill: t.accent,
                  "font-family": theme.fonts.mono,
                  "font-size": "10",
                  "font-weight": "700",
                })
                .children(badgeText),
            );
          })()
        : undefined,

      // Live column insertion indicator when dragging an actor horizontally
      options.activeDrag._tag === "Actor"
        ? (() => {
            const drag = options.activeDrag;
            const targetActor = layout.actors[drag.targetIndex];
            const draggedActor = layout.actors.find((a) => a.actor.id === drag.actorId);
            if (targetActor === undefined || draggedActor === undefined) return undefined;
            const guideX =
              drag.targetIndex > layout.actors.findIndex((a) => a.actor.id === drag.actorId)
                ? targetActor.x + targetActor.width + 8
                : targetActor.x - 8;
            return h.g.attr("pointer-events", "none").children(
              h.line.attrs({
                x1: String(guideX),
                y1: String(layout.topY - 8),
                x2: String(guideX),
                y2: String(layout.lifelineBottomY),
                stroke: t.accent,
                "stroke-width": "2.5",
                "stroke-dasharray": "6 4",
              }),
              h.rect.attrs({
                x: String(drag.svgX - draggedActor.width / 2),
                y: String(draggedActor.y),
                width: String(draggedActor.width),
                height: String(draggedActor.height),
                rx: "6",
                fill: t.accentTint,
                stroke: t.accent,
                "stroke-width": "1.6",
                "fill-opacity": "0.85",
              }),
              h.svgText
                .attrs({
                  x: String(drag.svgX),
                  y: String(draggedActor.y + 34),
                  "text-anchor": "middle",
                  fill: t.ink,
                  "font-family": theme.fonts.sans,
                  "font-size": "12",
                  "font-weight": "600",
                })
                .children(draggedActor.actor.label),
            );
          })()
        : undefined,

      // Live horizontal drop guide when dragging a message vertically
      options.activeDrag._tag === "Message"
        ? (() => {
            const drag = options.activeDrag;
            const targetMsg = layout.messages.find((m) => m.index === drag.targetMessageIndex);
            if (targetMsg === undefined) return undefined;
            const guideY = targetMsg.y;
            return h.g.attr("pointer-events", "none").children(
              h.line.attrs({
                x1: "40",
                y1: String(guideY),
                x2: String(layout.width - 40),
                y2: String(guideY),
                stroke: t.accent,
                "stroke-width": "2",
                "stroke-dasharray": "6 4",
              }),
              h.circle.attrs({
                cx: "40",
                cy: String(guideY),
                r: "4.5",
                fill: t.accent,
              }),
              h.circle.attrs({
                cx: String(layout.width - 40),
                cy: String(guideY),
                r: "4.5",
                fill: t.accent,
              }),
            );
          })()
        : undefined,

      // Live horizontal + lifeline drop guide when dragging a Note anywhere on the canvas
      options.activeDrag._tag === "Note"
        ? (() => {
            const drag = options.activeDrag;
            const actor = layout.actors.find((a) => a.actor.id === drag.targetActorId);
            const x = actor !== undefined ? actor.cx : drag.svgX;
            const y = drag.guideY;
            return h.g.attr("pointer-events", "none").children(
              h.line.attrs({
                x1: "40",
                y1: String(y),
                x2: String(layout.width - 40),
                y2: String(y),
                stroke: t.accent,
                "stroke-width": "1.6",
                "stroke-dasharray": "5 4",
              }),
              h.rect.attrs({
                x: String(x - 68),
                y: String(y - 16),
                width: "136",
                height: "32",
                rx: "5",
                fill: t.accentTint,
                stroke: t.accent,
                "stroke-width": "1.6",
              }),
              h.svgText
                .attrs({
                  x: String(x),
                  y: String(y + 4),
                  "text-anchor": "middle",
                  fill: t.ink,
                  "font-family": theme.fonts.mono,
                  "font-size": "9.5",
                  "font-weight": "600",
                })
                .children(`Note over ${drag.targetActorId}`),
            );
          })()
        : undefined,

      // Live ghost arrow preview when connecting two actors in Arrow tool
      fromActor !== undefined && toActor !== undefined
        ? (() => {
            const previewY = layout.lifelineBottomY - 22;
            const isSelf = fromActor.actor.id === toActor.actor.id;
            return h.g.attr("pointer-events", "none").children(
              isSelf
                ? h.path.attrs({
                    d: `M${fromActor.cx} ${previewY - 14} H${fromActor.cx + 48} V${previewY + 12} H${fromActor.cx}`,
                    fill: "none",
                    stroke: t.accent,
                    "stroke-width": "2",
                    "stroke-dasharray": "5 4",
                    "marker-end": "url(#ia-arrow-focal)",
                  })
                : h.line.attrs({
                    x1: String(fromActor.cx),
                    y1: String(previewY),
                    x2: String(toActor.cx),
                    y2: String(previewY),
                    stroke: t.accent,
                    "stroke-width": "2",
                    "stroke-dasharray": "5 4",
                    "marker-end": "url(#ia-arrow-focal)",
                  }),
              h.svgText
                .attrs({
                  x: String(isSelf ? fromActor.cx + 54 : (fromActor.cx + toActor.cx) / 2),
                  y: String(previewY - 8),
                  "text-anchor": isSelf ? "start" : "middle",
                  fill: t.accent,
                  "font-family": theme.fonts.mono,
                  "font-size": "10.5",
                  "font-weight": "700",
                })
                .children(`${fromActor.actor.id}${options.arrowOp}${toActor.actor.id}`),
            );
          })()
        : undefined,
    );
};
