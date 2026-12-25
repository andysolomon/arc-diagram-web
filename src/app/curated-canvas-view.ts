import type { Html } from "effect/ui/html";
import type { ErLayout, PositionedEntity, PositionedRelationship } from "../engine/diagrams/er/layout.ts";
import type { ErModel } from "../engine/diagrams/er/model.ts";
import { renderErSvgView } from "../engine/diagrams/er/view.ts";
import type {
  FlowchartLayout,
  Point,
  PositionedFlowCluster,
  PositionedFlowEdge,
  PositionedFlowNode,
} from "../engine/diagrams/flowchart/layout.ts";
import type { FlowchartModel } from "../engine/diagrams/flowchart/model.ts";
import { renderFlowchartSvgView } from "../engine/diagrams/flowchart/view.ts";
import { rgba, type ResolvedTheme } from "../engine/themes.ts";
import type { ActiveCanvasDrag, BoxResizeHandle, CanvasSelection, CanvasTool } from "./canvas-view.ts";

export interface FlowchartCanvasCallbacks<Msg> {
  readonly onSelectNode: (nodeId: string) => Msg;
  readonly onSelectEdge: (edgeIndex: number) => Msg;
  readonly onSelectCluster: (clusterId: string) => Msg;
  readonly onClearSelection: () => Msg;
  readonly onConnectClickNode: (nodeId: string) => Msg;
  readonly onHoverNode: (nodeId: string | undefined) => Msg;
}

export interface ErCanvasCallbacks<Msg> {
  readonly onSelectEntity: (entityId: string) => Msg;
  readonly onSelectRelationship: (relationshipIndex: number) => Msg;
  readonly onSelectField: (entityId: string, fieldIndex: number) => Msg;
  readonly onConnectClickEntity: (entityId: string) => Msg;
  readonly onClearSelection: () => Msg;
}

const polylineD = (points: ReadonlyArray<Point>): string =>
  points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The two ends of an edge's line, matched to the nodes it joins (layouts may draw a line in either direction). */
const edgeEnds = (
  points: ReadonlyArray<Point>,
  fromBox: Box | undefined,
): { readonly from: Point; readonly to: Point } | undefined => {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined || points.length < 2) return undefined;
  if (fromBox === undefined) return { from: first, to: last };
  const cx = fromBox.x + fromBox.width / 2;
  const cy = fromBox.y + fromBox.height / 2;
  const firstIsFrom = Math.hypot(first.x - cx, first.y - cy) <= Math.hypot(last.x - cx, last.y - cy);
  return firstIsFrom ? { from: first, to: last } : { from: last, to: first };
};

/**
 * Round grab handles on both ends of the selected edge. Dragging one onto another node reconnects that end;
 * while a drag is in progress the handle follows the pointer on a dashed line from the end that stays put.
 */
const renderEndpointHandles = <Msg>(
  h: Html.H<Msg>,
  theme: ResolvedTheme,
  edgeIndex: number,
  ends: { readonly from: Point; readonly to: Point },
  drag: ActiveCanvasDrag,
) => {
  const t = theme.tokens;
  const dragging = drag._tag === "CuratedEndpoint" && drag.edgeIndex === edgeIndex ? drag : undefined;
  const handle = (end: "from" | "to") => {
    const at = dragging?.end === end ? { x: dragging.svgX, y: dragging.svgY } : ends[end];
    return h.g
      .class("ia-handle")
      .attrs({ "data-curated-endpoint": end, "data-curated-edge-index": String(edgeIndex) })
      .children(
        h.circle.attrs({ cx: String(at.x), cy: String(at.y), r: "14", fill: "transparent" }),
        h.circle.class("ia-handle-dot").attrs({
          cx: String(at.x),
          cy: String(at.y),
          r: "5.5",
          fill: t.paper,
          stroke: dragging?.end === end && dragging.snapNodeId !== undefined ? t.accent : t.link,
          "stroke-width": "2.2",
        }),
      );
  };
  const anchor = dragging === undefined ? undefined : ends[dragging.end === "from" ? "to" : "from"];
  return h.g.children(
    dragging !== undefined && anchor !== undefined
      ? h.line.attrs({
          x1: String(anchor.x),
          y1: String(anchor.y),
          x2: String(dragging.svgX),
          y2: String(dragging.svgY),
          stroke: dragging.snapNodeId !== undefined ? t.accent : t.link,
          "stroke-width": "2",
          "stroke-dasharray": "5 4",
          "pointer-events": "none",
        })
      : undefined,
    handle("from"),
    handle("to"),
  );
};

type NodeDrag = Extract<ActiveCanvasDrag, { readonly _tag: "CuratedNode" }>;

interface Centred extends Box {
  readonly id: string;
}

/**
 * What shows while a node is dragged: a dashed line through each node it is lined up with, and the
 * outline of the node itself in the accent colour.
 */
const renderDragGuides = <Msg>(
  h: Html.H<Msg>,
  theme: ResolvedTheme,
  drag: NodeDrag | undefined,
  boxes: ReadonlyArray<Centred>,
) => {
  if (drag === undefined || drag.settling) return undefined;
  const moving = boxes.find((b) => b.id === drag.nodeId);
  if (moving === undefined) return undefined;
  const t = theme.tokens;
  const cx = moving.x + moving.width / 2;
  const cy = moving.y + moving.height / 2;
  const guide = (x1: number, y1: number, x2: number, y2: number) =>
    h.line.attrs({
      "data-curated-guide": Math.abs(x1 - x2) < 0.01 ? "x" : "y",
      x1: String(x1),
      y1: String(y1),
      x2: String(x2),
      y2: String(y2),
      stroke: t.accent,
      "stroke-width": "1",
      "stroke-dasharray": "5 4",
      "pointer-events": "none",
    });
  const withX = boxes.find((b) => b.id === drag.alignXId);
  const withY = boxes.find((b) => b.id === drag.alignYId);
  return h.g.attr("pointer-events", "none").children(
    withX !== undefined
      ? guide(cx, Math.min(moving.y, withX.y) - 16, cx, Math.max(moving.y + moving.height, withX.y + withX.height) + 16)
      : undefined,
    withY !== undefined
      ? guide(Math.min(moving.x, withY.x) - 16, cy, Math.max(moving.x + moving.width, withY.x + withY.width) + 16, cy)
      : undefined,
  );
};

/** A small dot on the corner of each node that was placed by hand. Editor only: exports do not draw it. */
const renderPinMark = <Msg>(h: Html.H<Msg>, theme: ResolvedTheme, box: Box) =>
  h.circle.attrs({
    "data-curated-pin": "true",
    cx: String(box.x + box.width - 3),
    cy: String(box.y + 3),
    r: "3",
    fill: theme.tokens.link,
    stroke: theme.tokens.paper,
    "stroke-width": "1.2",
    "pointer-events": "none",
  });

const renderFlowNodeHit = <Msg>(
  h: Html.H<Msg>,
  pn: PositionedFlowNode,
  theme: ResolvedTheme,
  selected: boolean,
  connectFrom: boolean,
  snapTarget: boolean,
  tool: CanvasTool,
  movable: boolean,
  pinned: boolean,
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
    .attrs({ "data-curated-node": pn.node.id, "data-curated-drag": movable ? pn.node.id : undefined })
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
      pinned ? renderPinMark(h, theme, pn) : undefined,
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

/**
 * The handles on the corners and sides of the selected subgraph or composite state. They keep about
 * the same size on screen at any zoom, and a side too short for three of them has only its corners.
 */
const renderGroupHandles = <Msg>(
  h: Html.H<Msg>,
  theme: ResolvedTheme,
  pc: PositionedFlowCluster,
  zoom: number,
  active: BoxResizeHandle | undefined,
) => {
  const t = theme.tokens;
  const k = Math.min(3, Math.max(1, 0.9 / zoom));
  const box = { x: pc.x - 3, y: pc.y - 3, width: pc.width + 6, height: pc.height + 6 };
  const handle = (dir: BoxResizeHandle, x: number, y: number) => {
    const corner = dir.length === 2;
    const w = (corner ? 10 : dir === "n" || dir === "s" ? 24 : 7) * k;
    const ht = (corner ? 10 : dir === "n" || dir === "s" ? 7 : 24) * k;
    const reach = 7 * k;
    return h.g
      .class(`ia-resize-handle ia-resize-${dir}`)
      .attrs({ "data-resize-group": pc.cluster.id, "data-group-handle": dir })
      .children(
        h.rect.attrs({
          x: String(x - w / 2 - reach),
          y: String(y - ht / 2 - reach),
          width: String(w + 2 * reach),
          height: String(ht + 2 * reach),
          fill: "transparent",
        }),
        h.rect.class("ia-resize-shape").attrs({
          x: String(x - w / 2),
          y: String(y - ht / 2),
          width: String(w),
          height: String(ht),
          rx: String((corner ? 2.5 : 3.5) * k),
          fill: t.paper,
          stroke: active === dir ? t.accent : t.link,
          "stroke-width": String(1.8 * k),
        }),
      );
  };
  const { x, y } = box;
  const right = x + box.width;
  const foot = y + box.height;
  const cx = x + box.width / 2;
  const cy = y + box.height / 2;
  const wide = box.width >= 84 * k;
  const tall = box.height >= 84 * k;
  return h.g.children(
    wide ? handle("n", cx, y) : undefined,
    wide ? handle("s", cx, foot) : undefined,
    tall ? handle("e", right, cy) : undefined,
    tall ? handle("w", x, cy) : undefined,
    handle("nw", x, y),
    handle("ne", right, y),
    handle("se", right, foot),
    handle("sw", x, foot),
  );
};

/** A subgraph or composite state is picked up by its title, or with the Select tool by any empty part of it. */
const renderFlowClusterHit = <Msg>(
  h: Html.H<Msg>,
  pc: PositionedFlowCluster,
  theme: ResolvedTheme,
  selected: boolean,
  dropTarget: boolean,
  tool: CanvasTool,
  cb: FlowchartCanvasCallbacks<Msg>,
) =>
  h.g
    .class("ia-curated-hit", selected && "is-selected")
    .attr("data-curated-cluster", pc.cluster.id)
    .on("click", () => cb.onSelectCluster(pc.cluster.id))
    .children(
      selected || dropTarget
        ? h.rect.attrs({
            "data-curated-drop": dropTarget ? "true" : undefined,
            x: String(pc.x - 3),
            y: String(pc.y - 3),
            width: String(pc.width + 6),
            height: String(pc.height + 6),
            rx: "12",
            fill: dropTarget ? rgba(theme.tokens.accentRgb, 0.08) : "none",
            stroke: dropTarget ? theme.tokens.accent : theme.tokens.link,
            "stroke-width": "1.8",
            "stroke-dasharray": dropTarget ? "5 3" : undefined,
            "pointer-events": "none",
          })
        : undefined,
      tool === "select"
        ? h.rect.attrs({
            x: String(pc.x),
            y: String(pc.y),
            width: String(pc.width),
            height: String(pc.height),
            rx: "10",
            fill: "transparent",
          })
        : undefined,
      h.rect.attrs({
        x: String(pc.titleBox.x - 6),
        y: String(pc.titleBox.y - 5),
        width: String(Math.max(44, pc.titleBox.width + 12)),
        height: String(Math.max(26, pc.titleBox.height + 10)),
        rx: "5",
        fill: "transparent",
      }),
    );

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
    readonly activeDrag: ActiveCanvasDrag;
    /** The nodes that can be dragged to a new place. */
    readonly movableIds: ReadonlySet<string>;
    /** The nodes that have been. */
    readonly pinnedIds: ReadonlySet<string>;
    /** The subgraphs and composite states that can be resized. */
    readonly resizableIds: ReadonlySet<string>;
    readonly zoom: number;
  },
  cb: FlowchartCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  const nodeDrag = options.activeDrag._tag === "CuratedNode" ? options.activeDrag : undefined;
  const groupDrag = options.activeDrag._tag === "GroupResize" ? options.activeDrag : undefined;
  const sel = options.selection;
  const openGroup =
    options.tool === "select" && sel._tag === "FlowCluster" && options.resizableIds.has(sel.clusterId)
      ? layout.clusters.find((c) => c.cluster.id === sel.clusterId)
      : undefined;
  const fromNode =
    options.connectFromNodeId !== undefined
      ? layout.nodes.find((n) => n.node.id === options.connectFromNodeId)
      : undefined;
  const toNode =
    options.connectFromNodeId !== undefined && options.hoveredNodeId !== undefined
      ? layout.nodes.find((n) => n.node.id === options.hoveredNodeId)
      : undefined;
  const dropTargetId =
    options.activeDrag._tag === "CuratedEndpoint" ? options.activeDrag.snapNodeId : undefined;
  const selectedEdge =
    options.tool === "select" && options.selection._tag === "FlowEdge"
      ? layout.edges.find(
          (pe) =>
            options.selection._tag === "FlowEdge" &&
            pe.edge.index === options.selection.edgeIndex &&
            pe.edge.note === undefined &&
            pe.edge.stroke !== "invisible",
        )
      : undefined;
  const selectedEdgeEnds =
    selectedEdge === undefined
      ? undefined
      : edgeEnds(
          selectedEdge.points,
          layout.nodes.find((n) => n.node.id === selectedEdge.edge.from),
        );

  return h.div.class("curated-svg-host", (nodeDrag !== undefined || groupDrag !== undefined) && "is-moving").children(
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

        ...layout.clusters.map((pc) =>
          renderFlowClusterHit(
            h,
            pc,
            theme,
            options.selection._tag === "FlowCluster" && options.selection.clusterId === pc.cluster.id,
            nodeDrag !== undefined && !nodeDrag.settling && nodeDrag.regroup && nodeDrag.dropClusterId === pc.cluster.id,
            options.tool,
            cb,
          ),
        ),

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
            (options.selection._tag === "FlowNode" && options.selection.nodeId === pn.node.id) ||
              nodeDrag?.nodeId === pn.node.id,
            options.connectFromNodeId === pn.node.id || (nodeDrag?.nodeId === pn.node.id && !nodeDrag.settling),
            dropTargetId === pn.node.id ||
              (options.connectFromNodeId !== undefined &&
                options.hoveredNodeId === pn.node.id &&
                options.hoveredNodeId !== options.connectFromNodeId),
            options.tool,
            options.movableIds.has(pn.node.id),
            options.pinnedIds.has(pn.node.id) || nodeDrag?.nodeId === pn.node.id,
            cb,
          ),
        ),

        renderDragGuides(h, theme, nodeDrag, layout.nodes.map((n) => ({ id: n.node.id, x: n.x, y: n.y, width: n.width, height: n.height }))),

        openGroup !== undefined ? renderGroupHandles(h, theme, openGroup, options.zoom, groupDrag?.handle) : undefined,

        selectedEdge !== undefined && selectedEdgeEnds !== undefined
          ? renderEndpointHandles(h, theme, selectedEdge.edge.index, selectedEdgeEnds, options.activeDrag)
          : undefined,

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
  dropTarget: boolean,
  tool: CanvasTool,
  movable: boolean,
  pinned: boolean,
  cb: ErCanvasCallbacks<Msg>,
) => {
  const t = theme.tokens;
  return h.g
    .class("ia-curated-hit", selected && "is-selected")
    .attrs({ "data-curated-entity": pe.entity.id, "data-curated-drag": movable ? pe.entity.id : undefined })
    .on("click", () =>
      tool === "arrow" ? cb.onConnectClickEntity(pe.entity.id) : cb.onSelectEntity(pe.entity.id),
    )
    .children(
      selected || dropTarget
        ? h.rect.attrs({
            x: String(pe.x - 5),
            y: String(pe.y - 5),
            width: String(pe.width + 10),
            height: String(pe.height + 10),
            rx: "11",
            fill: dropTarget ? rgba(t.accentRgb, 0.08) : "none",
            stroke: dropTarget ? t.accent : t.link,
            "stroke-width": "1.8",
            "stroke-dasharray": dropTarget ? "5 3" : undefined,
            "pointer-events": "none",
          })
        : undefined,
      pinned ? renderPinMark(h, theme, pe) : undefined,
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

/**
 * The rows of the entity that is selected. Picking an entity comes first, then a click on one of its
 * rows picks that field, so a click anywhere on an unselected entity still selects the entity.
 */
const renderErFieldHits = <Msg>(
  h: Html.H<Msg>,
  pe: PositionedEntity,
  theme: ResolvedTheme,
  selectedField: number | undefined,
  movable: boolean,
  cb: ErCanvasCallbacks<Msg>,
) =>
  pe.fields.map((field, index) =>
    h.g
      .class("ia-curated-hit", selectedField === index && "is-selected")
      // A press on a row still picks the field; a drag from it moves the whole card.
      .attrs({ "data-curated-field": `${pe.entity.id}:${index}`, "data-curated-drag": movable ? pe.entity.id : undefined })
      .on("click", () => cb.onSelectField(pe.entity.id, index))
      .children(
        h.rect.attrs({
          x: String(pe.x + 2),
          y: String(field.y),
          width: String(pe.width - 4),
          height: String(field.height),
          rx: "4",
          fill: selectedField === index ? rgba(theme.tokens.accentRgb, 0.1) : "transparent",
          stroke: selectedField === index ? theme.tokens.link : "none",
          "stroke-width": "1.5",
        }),
      ),
  );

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
    readonly connectFromEntityId: string | undefined;
    readonly activeDrag: ActiveCanvasDrag;
    /** The entities that can be dragged to a new place. */
    readonly movableIds: ReadonlySet<string>;
    /** The entities that have been. */
    readonly pinnedIds: ReadonlySet<string>;
  },
  cb: ErCanvasCallbacks<Msg>,
) => {
  const nodeDrag = options.activeDrag._tag === "CuratedNode" ? options.activeDrag : undefined;
  const dropTargetId =
    options.activeDrag._tag === "CuratedEndpoint" ? options.activeDrag.snapNodeId : undefined;
  const openEntityId =
    options.tool !== "select"
      ? undefined
      : options.selection._tag === "ErEntity" || options.selection._tag === "ErField"
        ? options.selection.entityId
        : undefined;
  const openEntity =
    openEntityId === undefined ? undefined : layout.entities.find((e) => e.entity.id === openEntityId);
  const selectedRelationship =
    options.tool === "select" && options.selection._tag === "ErRelationship"
      ? layout.relationships.find(
          (pr) =>
            options.selection._tag === "ErRelationship" &&
            pr.relationship.index === options.selection.relationshipIndex,
        )
      : undefined;
  const selectedRelationshipEnds =
    selectedRelationship === undefined
      ? undefined
      : edgeEnds(
          selectedRelationship.points,
          layout.entities.find((e) => e.entity.id === selectedRelationship.relationship.from.entity),
        );

  return h.div.class("curated-svg-host", nodeDrag !== undefined && "is-moving").children(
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
            ((options.selection._tag === "ErEntity" || options.selection._tag === "ErField") &&
              options.selection.entityId === pe.entity.id) ||
              nodeDrag?.nodeId === pe.entity.id,
            dropTargetId === pe.entity.id || options.connectFromEntityId === pe.entity.id,
            options.tool,
            options.movableIds.has(pe.entity.id),
            options.pinnedIds.has(pe.entity.id) || nodeDrag?.nodeId === pe.entity.id,
            cb,
          ),
        ),

        renderDragGuides(h, theme, nodeDrag, layout.entities.map((e) => ({ id: e.entity.id, x: e.x, y: e.y, width: e.width, height: e.height }))),

        ...(openEntity !== undefined
          ? renderErFieldHits(
              h,
              openEntity,
              theme,
              options.selection._tag === "ErField" ? options.selection.fieldIndex : undefined,
              options.movableIds.has(openEntity.entity.id),
              cb,
            )
          : []),

        selectedRelationship !== undefined && selectedRelationshipEnds !== undefined
          ? renderEndpointHandles(
              h,
              theme,
              selectedRelationship.relationship.index,
              selectedRelationshipEnds,
              options.activeDrag,
            )
          : undefined,
      ),
  );
};
