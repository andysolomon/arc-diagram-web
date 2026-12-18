import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { SequenceArrowOp } from "../engine/bidirectional.ts";
import { compositeOver, parseColor } from "../engine/contrast.ts";
import type {
  PositionedActor,
  PositionedFragment,
  PositionedMessage,
  PositionedNote,
  SequenceLayout,
} from "../engine/diagrams/sequence/layout.ts";
import { actorTreatment, rgba, type ResolvedTheme } from "../engine/themes.ts";

export type CanvasTool = "select" | "hand" | "actor" | "arrow" | "fragment" | "note";

export type CanvasSelection =
  | { readonly _tag: "None" }
  | { readonly _tag: "Actor"; readonly actorId: string }
  | { readonly _tag: "Message"; readonly messageIndex: number }
  | { readonly _tag: "Note"; readonly noteIndex: number };

export interface ArrowDraftState {
  readonly fromActorId: string;
  readonly toActorId?: string | undefined;
  readonly y: number;
}

export interface SequenceCanvasCallbacks<Msg> {
  readonly onSelectActor: (actorId: string) => Msg;
  readonly onSelectMessage: (messageIndex: number) => Msg;
  readonly onSelectNote: (noteIndex: number) => Msg;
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
  (host: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ svg }) =>
      Effect.sync(() => {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svg, "image/svg+xml");
        const svgEl = doc.documentElement;
        if (svgEl.tagName.toLowerCase() === "svg") {
          host.replaceChildren(document.importNode(svgEl, true));
        }
      }),
    ).pipe(Effect.as(Component.noop)),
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
      .attrs({ id: "ia-dots", width: "20", height: "20", patternUnits: "userSpaceOnUse" })
      .children(h.circle.attrs({ cx: "10", cy: "10", r: "0.85", fill: rgba(t.inkRgb, 0.12) })),
  );
};

const renderFragmentFrame = <Msg>(
  h: Html.H<Msg>,
  frag: PositionedFragment,
  theme: ResolvedTheme,
) => {
  const t = theme.tokens;
  const border = rgba(t.inkRgb, 0.22);
  const bg = rgba(t.inkRgb, 0.04);
  const tabW = frag.tabWidth;
  const tabH = 22;
  const tabPath = `M${frag.x} ${frag.y} H${frag.x + tabW} L${frag.x + tabW - 6} ${frag.y + tabH} H${frag.x} Z`;

  return h.g.attr("data-fragment", frag.operator).children(
    h.rect.attrs({
      x: String(frag.x),
      y: String(frag.y),
      width: String(frag.width),
      height: String(frag.height),
      rx: "6",
      fill: bg,
      stroke: border,
      "stroke-width": "1",
    }),
    h.path.attrs({ d: tabPath, fill: t.paper, stroke: border, "stroke-width": "1" }),
    h.svgText
      .attrs({
        x: String(frag.x + 10),
        y: String(frag.y + 15),
        fill: t.muted,
        "font-family": theme.fonts.mono,
        "font-size": "10",
        "font-weight": "700",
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
        "stroke-width": "1",
        "stroke-dasharray": "4 4",
      }),
    ),
  );
};

const renderFragmentGuards = <Msg>(
  h: Html.H<Msg>,
  frag: PositionedFragment,
  theme: ResolvedTheme,
) => {
  const t = theme.tokens;
  return h.g.children(
    frag.firstGuardText.length > 0
      ? h.svgText
          .attrs({
            x: String(frag.x + frag.tabWidth + 10),
            y: String(frag.firstGuardY),
            fill: t.muted,
            "font-family": theme.fonts.mono,
            "font-size": "10.5",
            "font-weight": "600",
          })
          .children(frag.firstGuardText)
      : undefined,
    ...frag.dividers.map((div) =>
      div.guardText.length > 0
        ? h.svgText
            .attrs({
              x: String(frag.x + 12),
              y: String(div.guardY),
              fill: t.muted,
              "font-family": theme.fonts.mono,
              "font-size": "10.5",
              "font-weight": "600",
            })
            .children(div.guardText)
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
  const tagX = pa.x + (pa.width - pa.tagWidth) / 2;
  const tagY = pa.y + 7;
  const labelY = pa.y + (hasSub ? 34 : 39);
  const sublabelY = pa.y + 48;

  const handleClick = () => {
    if (tool === "arrow") return cb.onArrowClickActor(pa.actor.id, layout.lifelineTopY + 52);
    if (tool === "note") return cb.onPlaceNoteOnActor(pa.actor.id);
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
        "stroke-width": selected || arrowFrom || arrowSnapTarget ? "2" : "1.25",
        "stroke-dasharray": arrowFrom || arrowSnapTarget ? "6 3" : "5 5",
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
            rx: "11",
            fill: "none",
            stroke: highlightStroke,
            "stroke-width": "1.75",
            "stroke-dasharray": arrowSnapTarget ? "5 3" : undefined,
          })
        : undefined,

      // Actor header card
      h.g
        .class("ia-actor-card")
        .on("click", handleClick)
        .on("pointerenter", () => cb.onHoverActor(pa.actor.id))
        .on("pointerleave", () => cb.onHoverActor(undefined))
        .children(
          h.rect.attrs({
            x: String(pa.x),
            y: String(pa.y),
            width: String(pa.width),
            height: String(pa.height),
            rx: "8",
            fill: t.paper,
          }),
          h.rect.attrs({
            x: String(pa.x),
            y: String(pa.y),
            width: String(pa.width),
            height: String(pa.height),
            rx: "8",
            fill: tr.fill,
            stroke: selected ? highlightStroke : tr.stroke,
            "stroke-width": selected || pa.actor.role === "focal" ? "2" : "1.4",
            "stroke-dasharray": tr.strokeDasharray,
          }),
          h.rect.attrs({
            x: String(tagX),
            y: String(tagY),
            width: String(pa.tagWidth),
            height: "13",
            rx: "3",
            fill: "none",
            stroke: tr.tagStroke,
            "stroke-width": "0.9",
          }),
          h.svgText
            .attrs({
              x: String(pa.cx),
              y: String(tagY + 9.5),
              "text-anchor": "middle",
              fill: tr.tagFill,
              "font-family": theme.fonts.mono,
              "font-size": "8.5",
              "font-weight": "700",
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
              "font-size": "13.5",
              "font-weight": "700",
            })
            .children(pa.actor.label),
          pa.actor.sublabel !== undefined
            ? h.svgText
                .attrs({
                  x: String(pa.cx),
                  y: String(sublabelY),
                  "text-anchor": "middle",
                  fill: t.muted,
                  "font-family": theme.fonts.mono,
                  "font-size": "10",
                })
                .children(pa.actor.sublabel)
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
  const isAsync = msg.styleKind === "async";
  const isReturn = msg.styleKind === "return";
  const isCross = msg.styleKind === "cross";

  const stroke = selected
    ? t.link
    : isFocal
      ? t.accent
      : isAsync
        ? t.link
        : isCross
          ? t.accent
          : t.muted;

  const strokeWidth = selected ? "2.4" : isFocal ? "2.25" : isReturn ? "1.35" : "1.6";
  const dashArray = msg.dashed ? (isReturn ? "6 4" : "5 4") : undefined;

  const endMarker = (() => {
    if (msg.headEnd === "none") return undefined;
    if (msg.headEnd === "cross") return "url(#ia-arrow-cross)";
    if (msg.headEnd === "open") {
      if (selected) return "url(#ia-arrow-selected-open)";
      if (isFocal) return "url(#ia-arrow-focal-open)";
      return isAsync ? "url(#ia-arrow-async)" : "url(#ia-arrow-return)";
    }
    if (selected) return "url(#ia-arrow-selected)";
    return isFocal ? "url(#ia-arrow-focal)" : "url(#ia-arrow-call)";
  })();

  const startMarker =
    msg.headStart === "filled"
      ? selected
        ? "url(#ia-arrow-selected-start)"
        : isFocal
          ? "url(#ia-arrow-focal-start)"
          : "url(#ia-arrow-call-start)"
      : undefined;

  const labelFill = selected ? t.link : isFocal ? t.accent : isReturn ? t.muted : t.ink;
  const labelWeight = selected || isFocal ? "700" : isReturn ? "500" : "600";
  const maskFill = msg.insideFragment ? fragMask : t.paper;

  const pathD = msg.isSelf
    ? `M${msg.x1} ${msg.y} H${msg.x1 + msg.selfLoopWidth} V${msg.y + msg.selfLoopHeight} H${msg.x2}`
    : undefined;

  return h.g
    .class("ia-message", selected && "is-selected")
    .attr("data-message-index", String(msg.index))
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
            "stroke-linejoin": "round",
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
        rx: "4",
        fill: maskFill,
        stroke: selected ? t.link : "none",
        "stroke-width": selected ? "1" : "0",
      }),
      h.svgText
        .attrs({
          x: String(msg.labelX),
          y: String(msg.labelY),
          "text-anchor": msg.isSelf ? "start" : "middle",
          fill: labelFill,
          "font-family": msg.uppercase ? theme.fonts.mono : theme.fonts.sans,
          "font-size": msg.uppercase ? "10.5" : "11.5",
          "font-weight": labelWeight,
          "letter-spacing": msg.uppercase ? "0.06em" : undefined,
        })
        .children(msg.displayText),

      selected && !msg.isSelf
        ? h.circle.attrs({
            cx: String(msg.x1),
            cy: String(msg.y),
            r: "4.5",
            fill: t.paper,
            stroke: t.link,
            "stroke-width": "2",
          })
        : undefined,
      selected && !msg.isSelf
        ? h.circle.attrs({
            cx: String(msg.x2),
            cy: String(msg.y),
            r: "4.5",
            fill: t.paper,
            stroke: t.link,
            "stroke-width": "2",
          })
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
    .on("click", () => cb.onSelectNote(noteIndex))
    .children(
      selected
        ? h.rect.attrs({
            x: String(note.x - 4),
            y: String(note.y - 4),
            width: String(note.width + 8),
            height: String(note.height + 8),
            rx: "8",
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
        rx: "5",
        fill: t.paper2,
        stroke: selected ? t.link : t.ruleSolid,
        "stroke-width": selected ? "1.5" : "1",
      }),
      ...note.lines.map((line, i) =>
        h.svgText
          .attrs({
            x: String(note.x + 12),
            y: String(note.y + 19 + i * 16),
            fill: t.ink,
            "font-family": theme.fonts.sans,
            "font-size": "11.5",
          })
          .children(line),
      ),
    );
};

/**
 * Renders the curated interactive Sequence diagram as native Effect UI SVG nodes
 * with direct-manipulation click/snap handles synced to the Mermaid source.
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
    })
    .children(
      renderMarkers(h, theme),

      h.rect
        .attrs({
          x: "0",
          y: "0",
          width: String(layout.width),
          height: String(layout.height),
          rx: "10",
          fill: t.paper,
          stroke: t.ruleSolid,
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

      ...layout.boxes.map((box) =>
        h.g.children(
          h.rect.attrs({
            x: String(box.x),
            y: String(box.y),
            width: String(box.width),
            height: String(box.height),
            rx: "10",
            fill: rgba(t.inkRgb, 0.03),
            stroke: rgba(t.inkRgb, 0.16),
            "stroke-width": "1",
            "stroke-dasharray": "4 4",
          }),
          h.svgText
            .attrs({
              x: String(box.x + 12),
              y: String(box.y + 18),
              fill: t.soft,
              "font-family": theme.fonts.mono,
              "font-size": "10",
              "font-weight": "700",
              "letter-spacing": "0.08em",
            })
            .children(box.label.toUpperCase()),
        ),
      ),

      ...layout.fragments.map((frag) => renderFragmentFrame(h, frag, theme)),

      ...layout.actors.map((pa) =>
        renderInteractiveActor(
          h,
          pa,
          layout,
          theme,
          options.selection._tag === "Actor" && options.selection.actorId === pa.actor.id,
          options.arrowDraft?.fromActorId === pa.actor.id,
          options.arrowDraft !== undefined && snapTargetId === pa.actor.id,
          options.tool,
          cb,
        ),
      ),

      ...layout.activations.map((act) =>
        h.rect.attrs({
          x: String(act.x),
          y: String(act.y),
          width: String(act.width),
          height: String(act.height),
          rx: "2",
          fill: rgba(t.inkRgb, 0.06),
          stroke: t.muted,
          "stroke-width": "1.2",
          "pointer-events": "none",
        }),
      ),

      ...layout.fragments.map((frag) => renderFragmentGuards(h, frag, theme)),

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
