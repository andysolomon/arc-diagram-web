import { solidOver as solid } from "../../contrast.ts";
import { entityTreatment, rgba, type ResolvedTheme } from "../../themes.ts";
import { CARD, CARD_NAME, CARD_TAG, MEMBER_NAME, MEMBER_TYPE, cardParts } from "./card.ts";
import {
  CLUSTER_TITLE,
  EDGE_LABEL,
  END_LABEL,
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
    case "card":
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
  open: ["open", 0],
  triangle: ["block", 0],
  diamond: ["diamond", 1],
  diamondHollow: ["diamond", 0],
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

  /** A class: a list container with a row per member, so the rows stay rows when it is edited. */
  const cardCells = (n: PositionedFlowNode): void => {
    const look = entityTreatment(theme, n.node.role);
    const card = solid(look.fill, t.paper);
    const header = solid(look.header, card);
    const id = nodeId(n.node.id);
    const at = placed(n, containerOf(n));
    const parts = cardParts(n.node, n);
    const mono = (text: string, size: number, color: string): string =>
      `<font face="${MONO}" color="${color}" style="font-size: ${size}px;">${escapeXml(text)}</font>`;
    const text = (cell: string, parent: string, box: string, html: string, style: string): string =>
      `<mxCell id="${cell}" value="${escapeXml(html)}" style="text;html=1;verticalAlign=middle;spacing=0;overflow=hidden;fillColor=none;strokeColor=none;${style}" vertex="1" parent="${parent}"><mxGeometry ${box} as="geometry"/></mxCell>`;
    const name = n.node.card?.isAbstract === true ? `<b><i>${escapeXml(n.node.label)}</i></b>` : `<b>${escapeXml(n.node.label)}</b>`;
    const { link, tooltip } = n.node;
    const style =
      `swimlane;html=1;align=left;verticalAlign=middle;spacing=0;spacingLeft=${CARD.pad};fontStyle=0;` +
      `startSize=${CARD.header};horizontal=1;container=1;collapsible=0;childLayout=stackLayout;horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;` +
      `rounded=1;absoluteArcSize=1;arcSize=${2 * CARD.radius};fillColor=${header};swimlaneFillColor=${card};strokeColor=${solid(look.stroke, t.paper)};` +
      `strokeWidth=${n.node.role === "focal" ? "1.4" : "1"};${look.strokeDasharray !== undefined ? `dashed=1;dashPattern=${look.strokeDasharray.replaceAll(",", " ")};` : ""}` +
      `fontColor=${solid(t.ink, header)};fontSize=${CARD_NAME.size};fontFamily=${SANS};`;
    const extras = (link !== undefined ? ` link="${escapeXml(link)}"` : "") + (tooltip !== undefined ? ` tooltip="${escapeXml(tooltip)}"` : "");
    cells.push(
      extras === ""
        ? `<mxCell id="${id}" value="${escapeXml(name)}" style="${style}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell>`
        : `<UserObject id="${id}" label="${escapeXml(name)}"${extras}><mxCell style="${style}" vertex="1" parent="${at.parent}">${at.geometry}</mxCell></UserObject>`,
    );
    const half = n.width / 2 - CARD.pad;
    if (n.node.tag !== undefined) {
      // Placed against the right side, so it stays there when the card is made wider.
      cells.push(
        `<mxCell id="${id}-tag" value="${escapeXml(mono(n.node.tag, CARD_TAG.size, solid(look.tag, header)))}" style="text;html=1;align=right;verticalAlign=middle;spacing=0;fillColor=none;strokeColor=none;movable=0;" vertex="1" connectable="0" parent="${id}">` +
          `<mxGeometry x="1" width="${num(half)}" height="${CARD.header}" relative="1" as="geometry">${mxPoint({ x: -half - CARD.pad, y: 0 }, "offset")}</mxGeometry></mxCell>`,
      );
    }
    let k = 0;
    for (const [i, section] of parts.sections.entries()) {
      for (const [j, { member, cy }] of section.rows.entries()) {
        const row = `${id}-m${k++}`;
        // A section's first and last rows take its padding, so the rows stack to the card's height.
        const top = j === 0 ? section.top : cy - CARD.row / 2;
        const bottom = j === section.rows.length - 1 ? cy + CARD.row / 2 + CARD.sectionPad : cy + CARD.row / 2;
        const shown = `${member.isStatic ? "<u>" : ""}${member.isAbstract ? "<i>" : ""}${mono(member.name, MEMBER_NAME.size, solid(t.ink, card))}${member.isAbstract ? "</i>" : ""}${member.isStatic ? "</u>" : ""}`;
        const named = member.visibility !== undefined ? `${mono(member.visibility, MEMBER_NAME.size, solid(t.muted, card))}&nbsp;${shown}` : shown;
        cells.push(
          text(
            row,
            id,
            `y="${num(top - n.y)}" width="${num(n.width)}" height="${num(bottom - top)}"`,
            named,
            `align=left;spacingLeft=${CARD.pad};container=1;collapsible=0;connectable=0;fontFamily=${SANS};` +
              // The rule over a section after the first; the header draws its own.
              (i > 0 && j === 0 ? `strokeColor=${solid(t.rule, card)};shape=partialRectangle;top=1;left=0;right=0;bottom=0;` : ""),
          ),
        );
        if (member.type !== undefined) {
          cells.push(
            text(
              `${row}-t`,
              row,
              `x="${num(n.width / 2)}" width="${num(n.width / 2 - CARD.pad)}" height="${num(bottom - top)}"`,
              mono(member.type, MEMBER_TYPE.size, solid(t.muted, card)),
              "align=right;connectable=0;",
            ),
          );
        }
      }
    }
  };

  for (const n of layout.nodes) {
    if (n.node.shape === "card") {
      cardCells(n);
      continue;
    }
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
    // A number is a label of its own on the line, at the end it is about.
    const numbered = ([["s", e.startLabel, start, -1], ["t", e.endLabel, end, 1]] as const).flatMap(([suffix, l, tip, along]) =>
      l === undefined
        ? []
        : [
            `<mxCell id="e-${e.edge.index}-${suffix}" value="${escapeXml(escapeXml(l.text))}" style="edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];labelBackgroundColor=none;fontColor=${color};fontSize=${END_LABEL.size};fontFamily=${MONO};" vertex="1" connectable="0" parent="e-${e.edge.index}">` +
              `<mxGeometry x="${along}" relative="1" as="geometry">${mxPoint({ x: l.x + l.width / 2 - tip.x, y: l.y + l.height / 2 - tip.y }, "offset")}</mxGeometry></mxCell>`,
          ],
    );
    return (
      `<mxCell id="e-${e.edge.index}" value="${label !== undefined ? escapeXml(escapeXml(label.text)) : ""}" style="${style}" edge="1" parent="1" source="${from.cell}" target="${to.cell}">` +
      `<mxGeometry relative="1" as="geometry">` +
      (bends.length > 0 ? `<Array as="points">${bends.map((p) => mxPoint(p)).join("")}</Array>` : "") +
      (label !== undefined
        ? mxPoint({ x: label.x + label.width / 2 - mid.x, y: label.y + label.height / 2 - mid.y }, "offset")
        : "") +
      `</mxGeometry></mxCell>` +
      numbered.join("")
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
