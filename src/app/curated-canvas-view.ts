import type { Html } from "effect/ui/html";
import type { ErLayout, PositionedEntity, PositionedRelationship } from "../engine/diagrams/er/layout.ts";
import type { ErModel } from "../engine/diagrams/er/model.ts";
import { renderErSvgView } from "../engine/diagrams/er/view.ts";
import type {
  FlowchartLayout,
  Point,
  PositionedFlowEdge,
  PositionedFlowNode,
} from "../engine/diagrams/flowchart/layout.ts";
import type { FlowchartModel } from "../engine/diagrams/flowchart/model.ts";
import { renderFlowchartSvgView } from "../engine/diagrams/flowchart/view.ts";
import { rgba, type ResolvedTheme } from "../engine/themes.ts";
import type { CanvasSelection, CanvasTool } from "./canvas-view.ts";

export interface FlowchartCanvasCallbacks<Msg> {
  readonly onSelectNode: (nodeId: string) => Msg;
  readonly onSelectEdge: (edgeIndex: number) => Msg;
  readonly onClearSelection: () => Msg;
  readonly onConnectClickNode: (nodeId: string) => Msg;
  readonly onHoverNode: (nodeId: string | undefined) => Msg;
}

export interface ErCanvasCallbacks<Msg> {
  readonly onSelectEntity: (entityId: string) => Msg;
  readonly onSelectRelationship: (relationshipIndex: number) => Msg;
  readonly onClearSelection: () => Msg;
}

const polylineD = (points: ReadonlyArray<Point>): string =>
  points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");

const renderFlowNodeHit = <Msg>(
  h: Html.H<Msg>,
  pn: PositionedFlowNode,
  theme: ResolvedTheme,
  selected: boolean,
  connectFrom: boolean,
  snapTarget: boolean,
  tool: CanvasTool,
  cb: FlowchartCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const highlight = connectFrom || snapTarget ? t.accent : t.link;
  const pad = pn.node.shape === "start" || pn.node.shape === "end" || pn.node.shape === "bar" ? 8 : 5;
  const hitW = Math.max(28, pn.width + pad * 2);
  const hitH = Math.max(28, pn.height + pad * 2);
  const hitX = pn.cx - hitW / 2;
  const hitY = pn.cy - hitH / 2;

  const handleClick = () => {
    if (tool === "arrow") return cb.onConnectClickNode(pn.node.id);
    return cb.onSelectNode(pn.node.id);
  };

  return h.g
    .class("ia-curated-hit", selected && "is-selected")
    .attr("data-curated-node", pn.node.id)
    .on("click", handleClick)
    .on("pointerenter", () => cb.onHoverNode(pn.node.id))
    .on("pointerleave", () => cb.onHoverNode(undefined))
    .children(
      selected || connectFrom || snapTarget
        ? h.rect.attrs({
            x: String(pn.x - 5),
            y: String(pn.y - 5),
            width: String(pn.width + 10),
            height: String(pn.height + 10),
            rx: pn.node.shape === "stadium" || pn.node.shape === "circle" ? "16" : "8",
            fill: connectFrom || snapTarget ? rgba(t.accentRgb, 0.08) : "none",
            stroke: highlight,
            "stroke-width": "1.8",
            "stroke-dasharray": snapTarget ? "5 3" : undefined,
            "pointer-events": "none",
          })
        : undefined,
      h.rect.attrs({
        x: String(hitX),
        y: String(hitY),
        width: String(hitW),
        height: String(hitH),
        rx: "6",
        fill: "transparent",
      }),
    );
};

const renderFlowEdgeHit = <Msg>(
  h: Html.H<Msg>,
  pe: PositionedFlowEdge,
  theme: ResolvedTheme,
  selected: boolean,
  cb: FlowchartCanvasCallbacks<Msg>,
) => {
  if (pe.points.length < 2 || pe.edge.note !== undefined || pe.edge.stroke === "invisible") {
    return undefined;
  }
  const d = polylineD(pe.points);
  const t = theme.tokens;

  return h.g
    .class("ia-curated-hit", selected && "is-selected")
    .attr("data-curated-edge", String(pe.edge.index))
    .on("click", () => cb.onSelectEdge(pe.edge.index))
    .children(
      selected
        ? h.path.attrs({
            d,
            fill: "none",
            stroke: t.link,
            "stroke-width": "8",
            "stroke-opacity": "0.22",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "pointer-events": "none",
          })
        : undefined,
      selected && pe.label !== undefined
        ? h.rect.attrs({
            x: String(pe.label.x - 3),
            y: String(pe.label.y - 3),
            width: String(pe.label.width + 6),
            height: String(pe.label.height + 6),
            rx: "4",
            fill: "none",
            stroke: t.link,
            "stroke-width": "1.5",
            "pointer-events": "none",
          })
        : undefined,
      h.path.attrs({
        d,
        fill: "none",
        stroke: "transparent",
        "stroke-width": "16",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
      pe.label !== undefined
        ? h.rect.attrs({
            x: String(pe.label.x - 4),
            y: String(pe.label.y - 4),
            width: String(pe.label.width + 8),
            height: String(pe.label.height + 8),
            fill: "transparent",
          })
        : undefined,
    );
};

/**
 * Renders a curated Flowchart or State diagram using the EXACT upstream `renderFlowchartSvgView`
 * (pixel-for-pixel identical to `arc-diagram`), with a transparent interactive selection overlay.
 */
export const renderInteractiveFlowchartCanvas = <Msg>(
  h: Html.H<Msg>,
  model: FlowchartModel,
  layout: FlowchartLayout,
  theme: ResolvedTheme,
  options: {
    readonly dots: boolean;
    readonly tool: CanvasTool;
    readonly selection: CanvasSelection;
    readonly connectFromNodeId: string | undefined;
    readonly hoveredNodeId: string | undefined;
  },
  cb: FlowchartCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const fromNode =
    options.connectFromNodeId !== undefined
      ? layout.nodes.find((n) => n.node.id === options.connectFromNodeId)
      : undefined;
  const toNode =
    options.connectFromNodeId !== undefined && options.hoveredNodeId !== undefined
      ? layout.nodes.find((n) => n.node.id === options.hoveredNodeId)
      : undefined;

  return h.div.class("curated-svg-host").children(
    renderFlowchartSvgView(h, {
      model,
      layout,
      theme,
      dots: options.dots,
    }),
    h.svg
      .class("ia-svg", "ia-overlay-svg", `tool-${options.tool}`)
      .attrs({
        width: String(layout.width),
        height: String(layout.height),
        viewBox: `0 0 ${layout.width} ${layout.height}`,
        "data-canvas-kind": model.kind,
        "aria-hidden": "true",
      })
      .children(
        h.rect
          .attrs({
            x: "0",
            y: "0",
            width: String(layout.width),
            height: String(layout.height),
            fill: "transparent",
          })
          .on("click", () => cb.onClearSelection()),

        ...layout.edges.map((pe) =>
          renderFlowEdgeHit(
            h,
            pe,
            theme,
            options.selection._tag === "FlowEdge" && options.selection.edgeIndex === pe.edge.index,
            cb,
          ),
        ),

        ...layout.nodes.map((pn) =>
          renderFlowNodeHit(
            h,
            pn,
            theme,
            options.selection._tag === "FlowNode" && options.selection.nodeId === pn.node.id,
            options.connectFromNodeId === pn.node.id,
            options.connectFromNodeId !== undefined &&
              options.hoveredNodeId === pn.node.id &&
              options.hoveredNodeId !== options.connectFromNodeId,
            options.tool,
            cb,
          ),
        ),

        fromNode !== undefined && toNode !== undefined && fromNode.node.id !== toNode.node.id
          ? h.line.attrs({
              x1: String(fromNode.cx),
              y1: String(fromNode.cy),
              x2: String(toNode.cx),
              y2: String(toNode.cy),
              stroke: t.accent,
              "stroke-width": "2",
              "stroke-dasharray": "5 4",
              "pointer-events": "none",
            })
          : undefined,
      ),
  );
};

const renderErEntityHit = <Msg>(
  h: Html.H<Msg>,
  pe: PositionedEntity,
  theme: ResolvedTheme,
  selected: boolean,
  cb: ErCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  return h.g
    .class("ia-curated-hit", selected && "is-selected")
    .attr("data-curated-entity", pe.entity.id)
    .on("click", () => cb.onSelectEntity(pe.entity.id))
    .children(
      selected
        ? h.rect.attrs({
            x: String(pe.x - 5),
            y: String(pe.y - 5),
            width: String(pe.width + 10),
            height: String(pe.height + 10),
            rx: "11",
            fill: "none",
            stroke: t.link,
            "stroke-width": "1.8",
            "pointer-events": "none",
          })
        : undefined,
      h.rect.attrs({
        x: String(pe.x),
        y: String(pe.y),
        width: String(pe.width),
        height: String(pe.height),
        rx: "8",
        fill: "transparent",
      }),
    );
};

const renderErRelationshipHit = <Msg>(
  h: Html.H<Msg>,
  pr: PositionedRelationship,
  theme: ResolvedTheme,
  selected: boolean,
  cb: ErCanvasCallbacks<Msg>,
) => {
  if (pr.points.length < 2) return undefined;
  const d = polylineD(pr.points);
  const t = theme.tokens;

  return h.g
    .class("ia-curated-hit", selected && "is-selected")
    .attr("data-curated-relationship", String(pr.relationship.index))
    .on("click", () => cb.onSelectRelationship(pr.relationship.index))
    .children(
      selected
        ? h.path.attrs({
            d,
            fill: "none",
            stroke: t.link,
            "stroke-width": "8",
            "stroke-opacity": "0.22",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "pointer-events": "none",
          })
        : undefined,
      selected && pr.label !== undefined
        ? h.rect.attrs({
            x: String(pr.label.x - 3),
            y: String(pr.label.y - 3),
            width: String(pr.label.width + 6),
            height: String(pr.label.height + 6),
            rx: "4",
            fill: "none",
            stroke: t.link,
            "stroke-width": "1.5",
            "pointer-events": "none",
          })
        : undefined,
      h.path.attrs({
        d,
        fill: "none",
        stroke: "transparent",
        "stroke-width": "16",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
      pr.label !== undefined
        ? h.rect.attrs({
            x: String(pr.label.x - 4),
            y: String(pr.label.y - 4),
            width: String(pr.label.width + 8),
            height: String(pr.label.height + 8),
            fill: "transparent",
          })
        : undefined,
    );
};

/**
 * Renders a curated ER diagram using the EXACT upstream `renderErSvgView`
 * (pixel-for-pixel identical to `arc-diagram`), with a transparent interactive selection overlay.
 */
export const renderInteractiveErCanvas = <Msg>(
  h: Html.H<Msg>,
  model: ErModel,
  layout: ErLayout,
  theme: ResolvedTheme,
  options: {
    readonly dots: boolean;
    readonly tool: CanvasTool;
    readonly selection: CanvasSelection;
  },
  cb: ErCanvasCallbacks<Msg>,
) =>
  h.div.class("curated-svg-host").children(
    renderErSvgView(h, {
      model,
      layout,
      theme,
      dots: options.dots,
    }),
    h.svg
      .class("ia-svg", "ia-overlay-svg", `tool-${options.tool}`)
      .attrs({
        width: String(layout.width),
        height: String(layout.height),
        viewBox: `0 0 ${layout.width} ${layout.height}`,
        "data-canvas-kind": "er",
        "aria-hidden": "true",
      })
      .children(
        h.rect
          .attrs({
            x: "0",
            y: "0",
            width: String(layout.width),
            height: String(layout.height),
            fill: "transparent",
          })
          .on("click", () => cb.onClearSelection()),

        ...layout.relationships.map((pr) =>
          renderErRelationshipHit(
            h,
            pr,
            theme,
            options.selection._tag === "ErRelationship" &&
              options.selection.relationshipIndex === pr.relationship.index,
            cb,
          ),
        ),

        ...layout.entities.map((pe) =>
          renderErEntityHit(
            h,
            pe,
            theme,
            options.selection._tag === "ErEntity" && options.selection.entityId === pe.entity.id,
            cb,
          ),
        ),
      ),
  );
