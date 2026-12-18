import type { Html } from "effect/ui/html";
import type {
  GraphLayout,
  PositionedGraphEdge,
  PositionedGraphNode,
} from "../engine/diagrams/graph/layout.ts";
import type { GraphDiagramModel, GraphEdgeStyle } from "../engine/diagrams/graph/model.ts";
import { actorTreatment, rgba, type ResolvedTheme } from "../engine/themes.ts";
import type { ActiveCanvasDrag, CanvasSelection, CanvasTool } from "./canvas-view.ts";

export interface GraphCanvasCallbacks<Msg> {
  readonly onSelectNode: (nodeId: string) => Msg;
  readonly onSelectEdge: (edgeIndex: number) => Msg;
  readonly onClearSelection: () => Msg;
  readonly onConnectClickNode: (nodeId: string) => Msg;
  readonly onHoverNode: (nodeId: string | undefined) => Msg;
  readonly onPlaceNode: () => Msg;
}

const renderGraphMarkers = <Msg>(h: Html.H<Msg>, theme: ResolvedTheme) => {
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

  return h.defs.children(
    filledEnd("ig-arrow-muted", t.muted),
    filledStart("ig-arrow-muted-start", t.muted),
    filledEnd("ig-arrow-link", t.link),
    filledStart("ig-arrow-link-start", t.link),
    filledEnd("ig-arrow-accent", t.accent),
    filledStart("ig-arrow-accent-start", t.accent),
    h.pattern
      .attrs({ id: "ig-dots", width: "16", height: "16", patternUnits: "userSpaceOnUse" })
      .children(h.circle.attrs({ cx: "1", cy: "1", r: "0.75", fill: rgba(t.inkRgb, 0.1) })),
  );
};

const treatmentForShape = (theme: ResolvedTheme, shape: PositionedGraphNode["node"]["shape"]) => {
  const t = theme.tokens;
  if (shape === "diamond") return actorTreatment(theme, "focal");
  if (shape === "database") return actorTreatment(theme, "store");
  if (shape === "stadium") return actorTreatment(theme, "input");
  if (shape === "start" || shape === "end") {
    return { fill: t.accent, stroke: t.accent, tagFill: t.accent, tagInk: t.paper };
  }
  return actorTreatment(theme, "backend");
};

const renderNodeShape = <Msg>(
  h: Html.H<Msg>,
  pn: PositionedGraphNode,
  theme: ResolvedTheme,
  strokeOverride?: string | undefined,
  fillOverride?: string | undefined,
) => {
  const t = theme.tokens;
  const st = treatmentForShape(theme, pn.node.shape);
  const fill = fillOverride ?? st.fill;
  const stroke = strokeOverride ?? st.stroke;
  const sw = strokeOverride !== undefined ? "1.8" : "1.15";

  if (pn.node.shape === "start") {
    return h.circle.attrs({
      cx: String(pn.cx),
      cy: String(pn.cy),
      r: "10",
      fill: strokeOverride ?? t.accent,
      stroke: t.paper,
      "stroke-width": "2",
    });
  }
  if (pn.node.shape === "end") {
    return h.g.children(
      h.circle.attrs({
        cx: String(pn.cx),
        cy: String(pn.cy),
        r: "12",
        fill: "none",
        stroke: strokeOverride ?? t.muted,
        "stroke-width": "1.7",
      }),
      h.circle.attrs({
        cx: String(pn.cx),
        cy: String(pn.cy),
        r: "7",
        fill: strokeOverride ?? t.accent,
      }),
    );
  }
  if (pn.node.shape === "diamond") {
    const pts = `${pn.cx},${pn.y} ${pn.x + pn.width},${pn.cy} ${pn.cx},${pn.y + pn.height} ${pn.x},${pn.cy}`;
    return h.polygon.attrs({
      points: pts,
      fill,
      stroke,
      "stroke-width": sw,
    });
  }
  if (pn.node.shape === "database") {
    const ry = 7;
    const rx = pn.width / 2;
    const topY = pn.y + ry;
    const botY = pn.y + pn.height - ry;
    return h.g.children(
      h.path.attrs({
        d: `M ${pn.x} ${topY} L ${pn.x} ${botY} A ${rx} ${ry} 0 0 0 ${pn.x + pn.width} ${botY} L ${pn.x + pn.width} ${topY}`,
        fill,
        stroke,
        "stroke-width": sw,
      }),
      h.ellipse.attrs({
        cx: String(pn.cx),
        cy: String(topY),
        rx: String(rx),
        ry: String(ry),
        fill: t.paper2,
        stroke,
        "stroke-width": sw,
      }),
    );
  }
  if (pn.node.shape === "circle") {
    return h.circle.attrs({
      cx: String(pn.cx),
      cy: String(pn.cy),
      r: String(pn.width / 2),
      fill,
      stroke,
      "stroke-width": sw,
    });
  }

  const rx = pn.node.shape === "stadium" ? pn.height / 2 : pn.node.shape === "rounded" ? 10 : 6;
  return h.rect.attrs({
    x: String(pn.x),
    y: String(pn.y),
    width: String(pn.width),
    height: String(pn.height),
    rx: String(rx),
    fill,
    stroke,
    "stroke-width": sw,
  });
};

const renderInteractiveGraphNode = <Msg>(
  h: Html.H<Msg>,
  pn: PositionedGraphNode,
  theme: ResolvedTheme,
  selected: boolean,
  connectFrom: boolean,
  snapTarget: boolean,
  tool: CanvasTool,
  cb: GraphCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const highlight = connectFrom || snapTarget ? t.accent : t.link;
  const isSpecial = pn.node.shape === "start" || pn.node.shape === "end";
  const textY = pn.node.shape === "database" ? pn.cy + 7 : pn.cy + 4;

  const handleClick = () => {
    if (tool === "arrow") return cb.onConnectClickNode(pn.node.id);
    if (tool === "actor") return cb.onPlaceNode();
    return cb.onSelectNode(pn.node.id);
  };

  return h.g
    .class(
      "ia-graph-node",
      selected && "is-selected",
      connectFrom && "is-arrow-source",
      snapTarget && "is-arrow-target",
    )
    .attr("data-graph-node-id", pn.node.id)
    .attr("data-drag-graph-node", pn.node.id)
    .on("click", handleClick)
    .on("pointerenter", () => cb.onHoverNode(pn.node.id))
    .on("pointerleave", () => cb.onHoverNode(undefined))
    .children(
      // Generous invisible touch target for tiny start/end circles
      isSpecial
        ? h.circle.attrs({
            cx: String(pn.cx),
            cy: String(pn.cy),
            r: "22",
            fill: "transparent",
          })
        : undefined,
      // Selection / snap ring
      selected || connectFrom || snapTarget
        ? h.rect.attrs({
            x: String(pn.x - 5),
            y: String(pn.y - 5),
            width: String(pn.width + 10),
            height: String(pn.height + 10),
            rx: isSpecial ? "18" : pn.node.shape === "stadium" ? "26" : "10",
            fill: "none",
            stroke: highlight,
            "stroke-width": "1.7",
            "stroke-dasharray": snapTarget ? "5 3" : undefined,
          })
        : undefined,
      renderNodeShape(
        h,
        pn,
        theme,
        selected || connectFrom || snapTarget ? highlight : undefined,
      ),
      !isSpecial
        ? h.svgText
            .attrs({
              x: String(pn.cx),
              y: String(textY),
              "text-anchor": "middle",
              fill: t.ink,
              "font-family": theme.fonts.sans,
              "font-size": "12",
              "font-weight": "600",
              "pointer-events": "none",
            })
            .children(pn.node.label)
        : undefined,
    );
};

const renderInteractiveGraphEdge = <Msg>(
  h: Html.H<Msg>,
  edge: PositionedGraphEdge,
  theme: ResolvedTheme,
  selected: boolean,
  cb: GraphCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const stroke = selected
    ? t.link
    : edge.style === "==>"
      ? t.accent
      : edge.isBackEdge
        ? t.link
        : t.muted;
  const sw = selected ? "2.2" : edge.style === "==>" ? "2.1" : "1.35";
  const markerEnd =
    edge.style === "---"
      ? undefined
      : selected
        ? "url(#ig-arrow-link)"
        : edge.style === "==>"
          ? "url(#ig-arrow-accent)"
          : edge.isBackEdge
            ? "url(#ig-arrow-link)"
            : "url(#ig-arrow-muted)";
  const markerStart =
    edge.style === "<-->"
      ? selected
        ? "url(#ig-arrow-link-start)"
        : "url(#ig-arrow-muted-start)"
      : undefined;

  return h.g
    .class("ia-graph-edge", selected && "is-selected")
    .attr("data-graph-edge-index", String(edge.index))
    .on("click", () => cb.onSelectEdge(edge.index))
    .children(
      // Wide invisible hit path for easy mouse & touch selection
      h.path.attrs({
        d: edge.pathD,
        fill: "none",
        stroke: "transparent",
        "stroke-width": "18",
      }),
      h.path.attrs({
        d: edge.pathD,
        fill: "none",
        stroke,
        "stroke-width": sw,
        "stroke-dasharray": edge.style === "-.->" ? "5 4" : undefined,
        "marker-start": markerStart,
        "marker-end": markerEnd,
      }),
      edge.label.length > 0
        ? h.g.children(
            h.rect.attrs({
              x: String(edge.labelX - edge.labelWidth / 2),
              y: String(edge.labelY - 10),
              width: String(edge.labelWidth),
              height: "20",
              rx: "5",
              fill: t.paper2,
              stroke: selected ? t.link : rgba(t.inkRgb, 0.16),
              "stroke-width": selected ? "1.3" : "0.9",
            }),
            h.svgText
              .attrs({
                x: String(edge.labelX),
                y: String(edge.labelY + 3.5),
                "text-anchor": "middle",
                fill: selected ? t.link : t.ink,
                "font-family": theme.fonts.mono,
                "font-size": "9",
                "font-weight": selected ? "700" : "500",
                "pointer-events": "none",
              })
              .children(edge.label),
          )
        : undefined,
      // Draggable tldraw-style endpoint handles when selected
      selected
        ? h.g.children(
            h.g
              .class("ia-handle")
              .attr("data-drag-graph-handle", "from")
              .attr("data-graph-edge-index", String(edge.index))
              .children(
                h.circle.attrs({ cx: String(edge.x1), cy: String(edge.y1), r: "16", fill: "transparent" }),
                h.circle.class("ia-handle-dot").attrs({
                  cx: String(edge.x1),
                  cy: String(edge.y1),
                  r: "5.5",
                  fill: t.paper,
                  stroke: t.link,
                  "stroke-width": "2.2",
                }),
              ),
            h.g
              .class("ia-handle")
              .attr("data-drag-graph-handle", "to")
              .attr("data-graph-edge-index", String(edge.index))
              .children(
                h.circle.attrs({ cx: String(edge.x2), cy: String(edge.y2), r: "16", fill: "transparent" }),
                h.circle.class("ia-handle-dot").attrs({
                  cx: String(edge.x2),
                  cy: String(edge.y2),
                  r: "5.5",
                  fill: t.paper,
                  stroke: t.link,
                  "stroke-width": "2.2",
                }),
              ),
          )
        : undefined,
    );
};

/**
 * Renders an interactive Flowchart or State diagram canvas using native Effect UI SVG nodes
 * with 2D node dragging, endpoint reconnection handles, and live connect-arrow preview.
 */
export const renderInteractiveGraphCanvas = <Msg>(
  h: Html.H<Msg>,
  model: GraphDiagramModel,
  layout: GraphLayout,
  theme: ResolvedTheme,
  options: {
    readonly dots: boolean;
    readonly tool: CanvasTool;
    readonly edgeStyle: GraphEdgeStyle;
    readonly selection: CanvasSelection;
    readonly connectFromNodeId: string | undefined;
    readonly hoveredNodeId: string | undefined;
    readonly activeDrag: ActiveCanvasDrag;
  },
  cb: GraphCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const fromNode =
    options.connectFromNodeId !== undefined
      ? layout.nodes.find((n) => n.node.id === options.connectFromNodeId)
      : undefined;
  const snapTargetId =
    options.connectFromNodeId !== undefined
      ? options.hoveredNodeId
      : options.activeDrag._tag === "GraphEdgeEndpoint"
        ? options.activeDrag.snapNodeId
        : undefined;
  const toNode =
    snapTargetId !== undefined ? layout.nodes.find((n) => n.node.id === snapTargetId) : undefined;

  return h.svg
    .class("ia-svg", `tool-${options.tool}`)
    .attrs({
      width: String(layout.width),
      height: String(layout.height),
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      role: "img",
      "aria-label": `Interactive Arc ${model.kind === "state" ? "State" : "Flowchart"} Diagram`,
      "data-graph-kind": model.kind,
    })
    .children(
      renderGraphMarkers(h, theme),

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
          if (options.tool === "actor") return cb.onPlaceNode();
          return cb.onClearSelection();
        }),

      options.dots
        ? h.rect.attrs({
            x: "1",
            y: "1",
            width: String(layout.width - 2),
            height: String(layout.height - 2),
            rx: "9",
            fill: "url(#ig-dots)",
            "pointer-events": "none",
          })
        : undefined,

      // Edges behind nodes
      ...layout.edges.map((edge) =>
        renderInteractiveGraphEdge(
          h,
          edge,
          theme,
          options.selection._tag === "GraphEdge" && options.selection.edgeIndex === edge.index,
          cb,
        ),
      ),

      // Nodes on top
      ...layout.nodes.map((pn) =>
        renderInteractiveGraphNode(
          h,
          pn,
          theme,
          options.selection._tag === "GraphNode" && options.selection.nodeId === pn.node.id,
          options.connectFromNodeId === pn.node.id,
          (options.connectFromNodeId !== undefined || options.activeDrag._tag === "GraphEdgeEndpoint") &&
            snapTargetId === pn.node.id,
          options.tool,
          cb,
        ),
      ),

      // Live 2D drag ghost when moving a Flowchart/State node
      options.activeDrag._tag === "GraphNode"
        ? (() => {
            const drag = options.activeDrag;
            const orig = layout.nodes.find((n) => n.node.id === drag.nodeId);
            if (orig === undefined) return undefined;
            const ghost: PositionedGraphNode = {
              ...orig,
              x: drag.x,
              y: drag.y,
              cx: drag.x + orig.width / 2,
              cy: drag.y + orig.height / 2,
            };
            return h.g.attr("pointer-events", "none").children(
              renderNodeShape(h, ghost, theme, t.accent, t.accentTint),
              orig.node.shape !== "start" && orig.node.shape !== "end"
                ? h.svgText
                    .attrs({
                      x: String(ghost.cx),
                      y: String(ghost.cy + 4),
                      "text-anchor": "middle",
                      fill: t.ink,
                      "font-family": theme.fonts.sans,
                      "font-size": "12",
                      "font-weight": "600",
                    })
                    .children(orig.node.label)
                : undefined,
            );
          })()
        : undefined,

      // Live rubber-band preview when dragging a selected graph edge endpoint handle
      options.activeDrag._tag === "GraphEdgeEndpoint"
        ? (() => {
            const drag = options.activeDrag;
            const edge = layout.edges.find((e) => e.index === drag.edgeIndex);
            if (edge === undefined) return undefined;
            const fixedId = drag.end === "from" ? edge.toId : edge.fromId;
            const fixedNode = layout.nodes.find((n) => n.node.id === fixedId);
            if (fixedNode === undefined) return undefined;
            const snapped =
              drag.snapNodeId !== undefined
                ? layout.nodes.find((n) => n.node.id === drag.snapNodeId)
                : undefined;
            const tx = snapped !== undefined ? snapped.cx : drag.svgX;
            const ty = snapped !== undefined ? snapped.cy : drag.svgY;
            const x1 = drag.end === "from" ? tx : fixedNode.cx;
            const y1 = drag.end === "from" ? ty : fixedNode.cy;
            const x2 = drag.end === "to" ? tx : fixedNode.cx;
            const y2 = drag.end === "to" ? ty : fixedNode.cy;
            return h.g.attr("pointer-events", "none").children(
              h.line.attrs({
                x1: String(x1),
                y1: String(y1),
                x2: String(x2),
                y2: String(y2),
                stroke: t.accent,
                "stroke-width": "2.2",
                "stroke-dasharray": "6 4",
                "marker-end": "url(#ig-arrow-accent)",
              }),
              h.circle.attrs({
                cx: String(tx),
                cy: String(ty),
                r: "6.5",
                fill: t.accent,
                stroke: t.paper,
                "stroke-width": "2",
              }),
            );
          })()
        : undefined,

      // Live connect-arrow preview when connecting two nodes in Arrow tool
      fromNode !== undefined && toNode !== undefined && fromNode.node.id !== toNode.node.id
        ? h.g.attr("pointer-events", "none").children(
            h.line.attrs({
              x1: String(fromNode.cx),
              y1: String(fromNode.cy),
              x2: String(toNode.cx),
              y2: String(toNode.cy),
              stroke: t.accent,
              "stroke-width": "2",
              "stroke-dasharray": "5 4",
              "marker-end": "url(#ig-arrow-accent)",
            }),
          )
        : undefined,
    );
};
