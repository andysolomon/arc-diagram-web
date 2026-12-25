import { solidOver as solid } from "../../contrast.ts";
import { rgba, type ResolvedTheme } from "../../themes.ts";
import {
  CLUSTER_TITLE,
  EDGE_LABEL,
  NODE_LABEL,
  NODE_SUB,
  NODE_TAG,
  NOTE_TEXT,
  clusterTitleType,
  cylinderCap,
  shapeCornerRadius,
  type FlowchartLayout,
  type Point,
  type PositionedFlowEdge,
  type PositionedFlowNode,
  type Rect,
} from "./layout.ts";
import type { FlowHead, FlowchartModel } from "./model.ts";
import { escapeXml, midpoint, MONO, mxFile, mxPoint, num, SANS } from "../shared/drawio.ts";
import {
  CLUSTER_ALPHA,
  GROUP_RADIUS,
  clusterRadius,
  clusterStroke,
  edgeTone,
  edgeDash,
  edgeWidth,
  groupStroke,
  lookOf,
  toneColor,
  treatmentFor,
} from "./view.ts";

/** The draw.io shape that matches the outline the view draws, with the same corner sizes. */
const shapeStyle = (n: PositionedFlowNode): string => {
  switch (n.node.shape) {
    case "rect":
    case "round":
    case "stadium":
    case "bar":
    case "note":
      // With absoluteArcSize, arcSize is the corner's diameter.
      return `rounded=1;absoluteArcSize=1;arcSize=${num(2 * shapeCornerRadius(n.node.shape, n.width, n.height))};`;
    case "diamond":
      return "rhombus;";
    case "hexagon":
      return `shape=hexagon;perimeter=hexagonPerimeter2;fixedSize=1;size=${num(n.height / 4)};`;
    case "cylinder":
      return `shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=${num(cylinderCap(n.height))};`;
    case "subroutine":
      return `shape=process;backgroundOutline=1;size=${num(8 / n.width)};`;
    case "circle":
    case "start":
      return "ellipse;";
    case "end":
      return "ellipse;shape=endState;";
    case "doublecircle":
      return "ellipse;shape=doubleEllipse;margin=5;";
  }
};

/** A node's text as draw.io HTML: tag, name lines, then the mono sublabel. */
const nodeHtml = (n: PositionedFlowNode, theme: ResolvedTheme, tagColor: string): string => {
  const mono = (text: string, size: number, color: string) =>
    `<font face="${MONO}" color="${color}" style="font-size: ${size}px;">${escapeXml(text)}</font>`;
  return [
    ...(n.node.tag !== undefined ? [mono(n.node.tag, NODE_TAG.size, tagColor)] : []),
    ...n.labelLines.map((line) => `<b>${escapeXml(line)}</b>`),
    ...n.sublabelLines.map((line) => mono(line, NODE_SUB.size, solid(theme.tokens.muted, theme.tokens.paper))),
  ].join("<br>");
};

/** Fill, stroke and text of the shapes only a state diagram has; the rest are painted by role. */
const markStyle = (n: PositionedFlowNode, theme: ResolvedTheme): string | undefined => {
  const t = theme.tokens;
  switch (n.node.shape) {
    case "start":
    case "end":
    case "bar":
      return `html=1;fillColor=${solid(t.ink, t.paper)};strokeColor=${n.node.shape === "end" ? solid(t.ink, t.paper) : "none"};`;
    case "note":
      return (
        `html=1;align=center;verticalAlign=middle;spacing=0;fillColor=${solid(t.paper2, t.paper)};` +
        `strokeColor=${solid(t.ruleSolid, t.paper)};strokeWidth=0.9;` +
        `fontColor=${solid(t.ink, t.paper)};fontSize=${NOTE_TEXT.size};fontFamily=${SANS};`
      );
    default:
      return undefined;
  }
};

const ARROWS: Record<FlowHead, readonly [arrow: string, fill: 0 | 1]> = {
  arrow: ["block", 1],
  circle: ["oval", 0],
  cross: ["cross", 0],
  none: ["none", 0],
};

/**
 * Generates an editable draw.io `<mxfile>` of a laid-out flowchart: a shape per node, a
 * container per subgraph holding its members, and a connector per visible edge, attached to
 * its nodes where the drawing attaches it. Moving a node in draw.io takes its edges along.
 * A state diagram's bands are containers too, and so are its composite states, which edges
 * attach to as well.
 */
export const buildFlowchartMxFile = (
  model: FlowchartModel,
  layout: FlowchartLayout,
  theme: ResolvedTheme,
): string => {
  const t = theme.tokens;
  const cells: Array<string> = [];
  const clusterById = new Map(layout.clusters.map((c) => [c.cluster.id, c]));
  const nodeById = new Map(layout.nodes.map((n) => [n.node.id, n]));
  const state = model.kind === "state";
  const titleType = clusterTitleType(model);
  // Prefixes keep Mermaid ids apart from each other and from draw.io's own cells 0 and 1.
  const nodeId = (id: string) => `n-${escapeXml(id)}`;
  const clusterId = (id: string) => `c-${escapeXml(id)}`;

  const bandOf = new Map((layout.bands ?? []).flatMap((b, i) => b.band.nodes.map((id) => [id, { cell: `b-${i}`, box: b }] as const)));
  const containerOf = (n: PositionedFlowNode) => (n.node.cluster !== undefined ? holderOf(n.node.cluster) : bandOf.get(n.node.id));
  const holderOf = (cluster: string) => ({ cell: clusterId(cluster), box: clusterById.get(cluster)! });

  /** draw.io places a container's members relative to its corner. */
  const placed = (r: Rect, holder: { readonly cell: string; readonly box: Rect } | undefined) => {
    const p = holder?.box;
    return {
      parent: holder?.cell ?? "1",
      geometry: `<mxGeometry x="${num(r.x - (p?.x ?? 0))}" y="${num(r.y - (p?.y ?? 0))}" width="${num(r.width)}" height="${num(r.height)}" as="geometry"/>`,
    };
  };

  for (const [i, b] of (layout.bands ?? []).entries()) {
    const fill = solid(rgba(t.inkRgb, CLUSTER_ALPHA(theme)), t.paper);
    const style =
      `rounded=1;absoluteArcSize=1;arcSize=${2 * GROUP_RADIUS};html=1;container=1;collapsible=0;recursiveResize=0;` +
      `align=left;verticalAlign=top;spacing=0;spacingLeft=${num(b.titleBox.x - b.x)};spacingTop=${num(b.titleBox.y - b.y)};` +
      `fillColor=${fill};strokeColor=${solid(groupStroke(theme), t.paper)};fontColor=${solid(t.soft, fill)};` +
      `fontSize=${CLUSTER_TITLE.size};fontFamily=${MONO};`;
    const at = placed(b, undefined);
    cells.push(
      `<mxCell id="b-${i}" value="${escapeXml(escapeXml(b.titleText))}" style="${style}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell>`,
    );
  }

  // Outermost first, so a container always comes before what it holds.
  const tint = new Map<string, string>();
  for (const c of [...layout.clusters].sort((a, b) => a.cluster.depth - b.cluster.depth)) {
    const under = c.cluster.parent !== undefined ? (tint.get(c.cluster.parent) ?? t.paper) : t.paper;
    const fill = solid(rgba(t.inkRgb, CLUSTER_ALPHA(theme)), under);
    tint.set(c.cluster.id, fill);
    const style =
      `rounded=1;absoluteArcSize=1;arcSize=${2 * clusterRadius(model)};html=1;container=1;collapsible=0;recursiveResize=0;` +
      `align=left;verticalAlign=top;spacing=0;spacingLeft=${num(c.titleBox.x - c.x)};spacingTop=${num(c.titleBox.y - c.y)};` +
      `fillColor=${fill};strokeColor=${solid(clusterStroke(model, theme), under)};fontColor=${solid(state ? t.ink : t.soft, fill)};` +
      `fontSize=${titleType.size};fontFamily=${state ? `${SANS};fontStyle=1` : MONO};`;
    const at = placed(c, c.cluster.parent !== undefined ? holderOf(c.cluster.parent) : undefined);
    cells.push(
      `<mxCell id="${clusterId(c.cluster.id)}" value="${escapeXml(escapeXml(c.titleText))}" style="${style}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell>`,
    );
  }

  // A divider is a loose line inside its composite, so it moves with it.
  for (const [i, d] of (layout.dividers ?? []).entries()) {
    const c = clusterById.get(d.cluster)!;
    const within = (p: Point): Point => ({ x: p.x - c.x, y: p.y - c.y });
    cells.push(
      `<mxCell id="d-${i}" value="" style="endArrow=none;html=1;dashed=1;dashPattern=6 5;strokeColor=${solid(t.muted, t.paper)};strokeWidth=1;" edge="1" parent="${clusterId(d.cluster)}">` +
        `<mxGeometry relative="1" as="geometry">${mxPoint(within(d.from), "sourcePoint")}${mxPoint(within(d.to), "targetPoint")}</mxGeometry></mxCell>`,
    );
  }

  for (const n of layout.nodes) {
    const mark = markStyle(n, theme);
    if (mark !== undefined) {
      const at = placed(n, containerOf(n));
      cells.push(
        `<mxCell id="${nodeId(n.node.id)}" value="${escapeXml(n.labelLines.map(escapeXml).join("<br>"))}" style="${shapeStyle(n)}${mark}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell>`,
      );
      continue;
    }
    const look = treatmentFor(theme, lookOf(n.node));
    const style =
      shapeStyle(n) +
      `html=1;align=center;verticalAlign=middle;spacing=0;` +
      `fillColor=${solid(look.fill, t.paper)};strokeColor=${solid(look.stroke, t.paper)};` +
      `strokeWidth=${n.node.role === "focal" ? "1.4" : "1"};` +
      (look.strokeDasharray !== undefined ? `dashed=1;dashPattern=${look.strokeDasharray.replaceAll(",", " ")};` : "") +
      `fontColor=${solid(t.ink, t.paper)};fontSize=${NODE_LABEL.size};fontFamily=${SANS};`;
    const at = placed(n, containerOf(n));
    const value = escapeXml(nodeHtml(n, theme, solid(look.tagFill, t.paper)));
    const id = nodeId(n.node.id);
    const { link, tooltip } = n.node;
    if (link === undefined && tooltip === undefined) {
      cells.push(`<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell>`);
      continue;
    }
    // draw.io keeps links and tooltips on an object around the cell, which takes over its id.
    const extras =
      (link !== undefined ? ` link="${escapeXml(link)}"` : "") +
      (tooltip !== undefined ? ` tooltip="${escapeXml(tooltip)}"` : "");
    cells.push(
      `<UserObject id="${id}" label="${value}"${extras}><mxCell style="${style}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell></UserObject>`,
    );
  }

  /** What an edge ends on: a node, or a composite state. */
  const endOf = (id: string): { readonly cell: string; readonly box: Rect } => {
    const n = nodeById.get(id);
    return n !== undefined ? { cell: nodeId(id), box: n } : { cell: clusterId(id), box: clusterById.get(id)! };
  };

  const renderEdge = (e: PositionedFlowEdge): string => {
    const dash = edgeDash(e);
    const from = endOf(e.edge.from);
    const to = endOf(e.edge.to);
    const start = e.points[0]!;
    const end = e.points[e.points.length - 1]!;
    const color = solid(toneColor(edgeTone(e.edge), theme), t.paper);
    // Where on its node an end attaches, as a fraction of the node's box.
    const attach = (kind: "exit" | "entry", p: Point, n: Rect) =>
      `${kind}X=${num((p.x - n.x) / n.width)};${kind}Y=${num((p.y - n.y) / n.height)};${kind}Dx=0;${kind}Dy=0;${kind}Perimeter=0;`;
    const [endArrow, endFill] = ARROWS[e.edge.headEnd];
    const [startArrow, startFill] = ARROWS[e.edge.headStart];
    const style =
      `edgeStyle=orthogonalEdgeStyle;rounded=1;arcSize=16;html=1;` +
      attach("exit", start, from.box) +
      attach("entry", end, to.box) +
      `endArrow=${endArrow};endFill=${endFill};endSize=8;startArrow=${startArrow};startFill=${startFill};startSize=8;` +
      (dash !== undefined ? `dashed=1;dashPattern=${dash.replaceAll(",", " ")};` : "") +
      `strokeColor=${color};strokeWidth=${edgeWidth(e.edge)};fontColor=${color};` +
      `fontSize=${e.label?.uppercase === false ? EDGE_LABEL.sizeNonLatin : EDGE_LABEL.size};` +
      `fontFamily=${e.label?.uppercase === false ? SANS : MONO};labelBackgroundColor=none;`;
    const bends = e.points.slice(1, -1);
    const mid = midpoint(e.points);
    const label = e.label;
    return (
      `<mxCell id="e-${e.edge.index}" value="${label !== undefined ? escapeXml(escapeXml(label.text)) : ""}" style="${style}" edge="1" parent="1" source="${from.cell}" target="${to.cell}">` +
      `<mxGeometry relative="1" as="geometry">` +
      (bends.length > 0 ? `<Array as="points">${bends.map((p) => mxPoint(p)).join("")}</Array>` : "") +
      (label !== undefined
        ? mxPoint({ x: label.x + label.width / 2 - mid.x, y: label.y + label.height / 2 - mid.y }, "offset")
        : "") +
      `</mxGeometry></mxCell>`
    );
  };
  for (const e of layout.edges) if (e.points.length > 1) cells.push(renderEdge(e));

  return mxFile({
    title: model.title,
    id: `arc-${model.kind}-1`,
    width: layout.width,
    height: layout.height,
    background: t.paper,
    cells,
  });
};
