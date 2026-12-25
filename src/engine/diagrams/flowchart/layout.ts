import type { ElkExtendedEdge, ElkLabel, ElkNode } from "elkjs/lib/elk.bundled.js";
import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import { elk } from "../shared/elk.ts";
import { estimateTextWidth, hasNonLatinScript, round4, snap4, wrapWords } from "../shared/text.ts";
import { cardSize, CARD } from "./card.ts";
import { anyOverlap, planBands, settleEnds, type BandEdge, type BandItem, type BandPlan } from "./bands.ts";
import { foldRows, type FoldItem } from "./fold.ts";
import { crossesRect, horizontal, runsAlongside, simplified, vertical } from "./geometry.ts";
import type { FlowBand, FlowCluster, FlowEdge, FlowHead, FlowNode, FlowShape, FlowchartModel } from "./model.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PositionedFlowNode extends Rect {
  readonly node: FlowNode;
  readonly cx: number;
  readonly cy: number;
  /** Where the tag, label and sublabel lines are drawn; always inside the shape. */
  readonly textBox: Rect;
  readonly labelLines: ReadonlyArray<string>;
  readonly sublabelLines: ReadonlyArray<string>;
  /** Width of the tag chip, when the node has a tag. */
  readonly tagWidth?: number | undefined;
}

export interface PositionedEdgeLabel extends Rect {
  readonly text: string;
  readonly uppercase: boolean;
}

/** How many, written beside one end of a class's relation. */
export interface PositionedEndLabel extends Rect {
  readonly text: string;
  /** The side of the box its text starts from: the one nearer the line. */
  readonly anchor: "start" | "end";
}

export interface PositionedFlowEdge {
  readonly edge: FlowEdge;
  /** First point on the source's outline, last on the target's. Empty for invisible edges. */
  readonly points: ReadonlyArray<Point>;
  readonly label?: PositionedEdgeLabel | undefined;
  readonly startLabel?: PositionedEndLabel | undefined;
  readonly endLabel?: PositionedEndLabel | undefined;
  readonly back?: true | undefined;
}

export interface PositionedFlowCluster extends Rect {
  readonly cluster: FlowCluster;
  /** The title's box: a band at the top of the cluster that nothing else is drawn in. */
  readonly titleBox: Rect;
  readonly titleText: string;
}

/** A shaded strip across the whole chart, behind the states it holds. */
export interface PositionedFlowBand extends Rect {
  readonly band: FlowBand;
  readonly titleBox: Rect;
  readonly titleText: string;
}

/** The dashed line between two neighbouring regions of a composite state. */
export interface RegionDivider {
  readonly cluster: string;
  readonly from: Point;
  readonly to: Point;
}

export interface FlowLegendItem {
  readonly kind: "shape" | "focal-node" | "store" | "link" | "back" | "dotted" | "thick" | "focal-edge" | "relation";
  /** For a `relation` item, the mark its line ends in and whether the line is dashed. */
  readonly head?: FlowHead | undefined;
  readonly dashed?: boolean | undefined;
  /** For a `shape` item, the shape its glyph is drawn as. */
  readonly shape?: FlowShape | undefined;
  /** For a `shape` item, the kind of banded state it stands for. */
  readonly stage?: FlowNode["stage"];
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

export interface FlowLegend {
  readonly separatorY: number;
  readonly eyebrowY: number;
  readonly items: ReadonlyArray<FlowLegendItem>;
}

export interface FlowchartLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyArray<PositionedFlowNode>;
  readonly edges: ReadonlyArray<PositionedFlowEdge>;
  /** Parents before children, so drawing in order puts inner clusters on top. */
  readonly clusters: ReadonlyArray<PositionedFlowCluster>;
  readonly dividers?: ReadonlyArray<RegionDivider> | undefined;
  readonly bands?: ReadonlyArray<PositionedFlowBand> | undefined;
  readonly legend?: FlowLegend | undefined;
}

export interface FlowchartLayoutOptions {
  readonly showLegend?: boolean | undefined;
}

// ---------------------------------------------------------------- text metrics

export const NODE_LABEL = { size: 12, advance: 0.62, lineHeight: 16 } as const;
export const NODE_SUB = { size: 9, advance: 0.62, lineHeight: 13 } as const;
export const NODE_TAG = { size: 7, advance: 0.65, spacing: 0.08, height: 12, gap: 6 } as const;
/** Latin edge labels are uppercase mono; others keep their case in a larger sans. */
export const EDGE_LABEL = { size: 8.5, sizeNonLatin: 10, advance: 0.62, spacing: 0.08, height: 16 } as const;
export const CLUSTER_TITLE = { size: 8.5, advance: 0.62, spacing: 0.12, height: 16 } as const;
/** A composite state is a state, so its title is a name, not a group's caption. */
export const COMPOSITE_TITLE = { size: 11, advance: 0.62, spacing: 0, height: 16 } as const;
export const NOTE_TEXT = { size: 10, advance: 0.6, lineHeight: 14 } as const;
export const END_LABEL = { size: 9, advance: 0.62, height: 12 } as const;

const MARGIN = 48;
const LEGEND_MIN_ROW = 560;

const widest = (lines: ReadonlyArray<string>, size: number, advance: number): number =>
  Math.max(0, ...lines.map((l) => estimateTextWidth(l, size, advance)));

const tagWidthFor = (tag: string): number =>
  Math.max(28, snap4(estimateTextWidth(tag, NODE_TAG.size, NODE_TAG.advance, NODE_TAG.spacing) + 12));

const NO_CONTENT = { contentWidth: 0, contentHeight: 0, contentDy: 0, labelLines: [], sublabelLines: [] } as const;

interface SizedNode {
  readonly node: FlowNode;
  readonly width: number;
  readonly height: number;
  /** Content box size, and how far its center sits below the shape's center. */
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly contentDy: number;
  readonly labelLines: ReadonlyArray<string>;
  readonly sublabelLines: ReadonlyArray<string>;
  readonly tagWidth?: number | undefined;
}

/** Sizes of the shapes a state diagram draws without text. */
const START_SIZE = 16;
const END_SIZE = 20;
const CHOICE_SIZE = 28;
const BAR = { thickness: 8, minLength: 72, perEdge: 32 } as const;

/** The longest line of a name. A diamond is twice as wide as its text, so a question wraps sooner. */
const NAME_CHARS = 28;
const DECISION_CHARS = 18;

/** Sizes a node so its text fits inside the shape's outline, not just its bounding box. */
/** The lines that leave one class as one: those to the kinds of it, and those to what implements it. */
const fansOf = (model: FlowchartModel): ReadonlyArray<ReadonlyArray<FlowEdge>> =>
  model.kind !== "class"
    ? []
    : model.nodes.flatMap((n) =>
        (["normal", "dotted"] as const).flatMap((stroke) => {
          const kinds = model.edges.filter(
            (e) => e.from === n.id && e.to !== n.id && e.headStart === "triangle" && e.headEnd === "none" && e.stroke === stroke,
          );
          return kinds.length < 2 ? [] : [kinds];
        }),
      );

/**
 * How far apart the lines on one side of a class are: far enough for their marks, and for the
 * widest of the numbers `on` them to sit between two of them.
 */
const endsApart = (numbers: ReadonlyArray<string>, across: boolean): number => {
  if (numbers.length === 0) return ENDS_ROOM.class.apart;
  // A number sits beside a line that runs up or down, and above or below one that runs across.
  const widest = across ? END_LABEL.height : Math.max(...numbers.map((t) => Math.ceil(estimateTextWidth(t, END_LABEL.size, END_LABEL.advance))));
  return Math.max(ENDS_ROOM.class.apart, TRIANGLE.width + END_LABEL_OFF.mark + widest + 2);
};

/**
 * How long the side of a class that its lines leave or arrive on has to be. ELK spreads the
 * lines on a side evenly along it, so a short side would have their marks and numbers touch.
 */
const endsRoom = (node: FlowNode, model: FlowchartModel): number => {
  const shared = new Map(fansOf(model).flatMap((fan) => fan.slice(1).map((e) => [e.index, fan[0]!.index] as const)));
  const drawn = model.edges.filter((e) => e.stroke !== "invisible" && e.note === undefined && e.from !== e.to);
  const own = drawn.filter((e) => e.from === node.id || e.to === node.id);
  // The lines to one class are all on the side that faces it. Lines that only leave are on one
  // side and lines that only arrive on the other, and where both run, either side may be theirs.
  const sides = { leaving: 0, arriving: 0 };
  for (const other of new Set(own.map((e) => (e.from === node.id ? e.to : e.from)))) {
    const leaving = new Set(own.filter((e) => e.to === other).map((e) => shared.get(e.index) ?? e.index)).size;
    const arriving = own.filter((e) => e.from === other).length;
    if (arriving === 0 || leaving === 0) {
      sides.leaving += leaving;
      sides.arriving += arriving;
    } else {
      sides.leaving += leaving + arriving;
      sides.arriving += leaving + arriving;
    }
  }
  const most = Math.max(sides.leaving, sides.arriving);
  if (most < 2) return 0;
  const numbers = own.flatMap((e) => [e.from === node.id ? e.startLabel : undefined, e.to === node.id ? e.endLabel : undefined].filter((t) => t !== undefined));
  return (most + 1) * endsApart(numbers, flowsAcross(model));
};

const sizeNode = (node: FlowNode, model: FlowchartModel, backward: ReadonlySet<number>): SizedNode => {
  if (node.label === "") return { node, ...textlessSize(node, model, backward), ...NO_CONTENT };
  if (node.shape === "card") {
    const size = cardSize(node);
    const room = endsRoom(node, model);
    const across = flowsAcross(model);
    return {
      ...NO_CONTENT,
      node,
      width: across ? size.width : Math.max(size.width, snap4(room)),
      height: across ? Math.max(size.height, snap4(room)) : size.height,
      labelLines: [node.label],
    };
  }
  if (node.shape === "note") {
    const labelLines = node.label.split("\n").flatMap((line) => wrapWords(line, 34));
    const contentWidth = widest(labelLines, NOTE_TEXT.size, NOTE_TEXT.advance);
    const contentHeight = labelLines.length * NOTE_TEXT.lineHeight;
    return {
      ...NO_CONTENT,
      node,
      width: snap4(contentWidth + 24),
      height: snap4(contentHeight + 16),
      contentWidth,
      contentHeight,
      labelLines,
    };
  }
  const labelLines = node.label.split("\n").flatMap((line) => wrapWords(line, node.shape === "diamond" ? DECISION_CHARS : NAME_CHARS));
  const sublabelLines = (node.sublabel ?? "")
    .split("\n")
    .flatMap((line) => (line.trim().length > 0 ? wrapWords(line, 34) : []));
  const tagWidth = node.tag !== undefined ? tagWidthFor(node.tag) : undefined;

  const contentWidth = Math.max(
    widest(labelLines, NODE_LABEL.size, NODE_LABEL.advance),
    widest(sublabelLines, NODE_SUB.size, NODE_SUB.advance),
    tagWidth ?? 0,
  );
  const contentHeight =
    (tagWidth !== undefined ? NODE_TAG.height + NODE_TAG.gap : 0) +
    labelLines.length * NODE_LABEL.lineHeight +
    (sublabelLines.length > 0 ? 4 + sublabelLines.length * NODE_SUB.lineHeight : 0);

  const cw = contentWidth;
  const ch = contentHeight;
  let width: number;
  let height: number;
  let contentDy = 0;
  switch (node.shape) {
    case "rect":
    case "round":
    // The state markers and bars have no text, so they were sized above.
    case "start":
    case "end":
    case "bar":
      width = Math.max(96, cw + 32);
      height = Math.max(40, ch + 24);
      break;
    case "subroutine":
      width = Math.max(112, cw + 48);
      height = Math.max(40, ch + 24);
      break;
    case "stadium": {
      height = Math.max(40, ch + 24);
      width = Math.max(112, cw + height + 8);
      break;
    }
    case "cylinder":
      width = Math.max(96, cw + 32);
      height = Math.max(56, ch + 40);
      contentDy = 4;
      break;
    case "diamond":
      // A w×h box fits in a rhombus of 2w×2h: its corners touch the sides.
      width = Math.max(96, 2 * (cw + 12));
      height = Math.max(64, 2 * (ch + 8));
      break;
    case "hexagon": {
      height = Math.max(40, ch + 24);
      width = Math.max(112, cw + height / 2 + 24);
      break;
    }
    case "circle":
    case "doublecircle": {
      const d = Math.max(64, Math.hypot(cw + 16, ch + 12));
      width = node.shape === "doublecircle" ? d + 12 : d;
      height = width;
      break;
    }
  }
  // States often have several transitions a side, both ways between two of them, so a state is
  // as long as it takes to keep those apart.
  if (model.kind === "state") {
    const length = STATE_EDGE_STEP * (edgesOnBusierSide(node, model, backward) + 1);
    const forLoops = lengthForLoops(node, model);
    height = Math.max(height, flowsAcross(model) ? length : forLoops);
    width = Math.max(width, flowsAcross(model) ? forLoops : length);
  }
  return {
    node,
    width: snap4(width),
    height: snap4(height),
    contentWidth: cw,
    contentHeight: ch,
    contentDy,
    labelLines,
    sublabelLines,
    ...(tagWidth !== undefined ? { tagWidth } : {}),
  };
};

/** A marker, a choice, or a fork or join bar, which lies across the flow with room for its edges. */
const textlessSize = (
  node: FlowNode,
  model: FlowchartModel,
  backward: ReadonlySet<number>,
): { readonly width: number; readonly height: number } => {
  const square = (size: number) => ({ width: size, height: size });
  if (node.shape === "start") return square(START_SIZE);
  if (node.shape === "end") return square(END_SIZE);
  if (node.shape !== "bar") {
    // One exit leaves from the corner ahead. The rest share the side corners that no note or
    // transition to itself is on (see `decisionPorts`), or with none free, go ahead too.
    const exits = model.edges.filter((e) => e.from === node.id && e.to !== node.id && e.note === undefined).length;
    const loops = model.edges.filter((e) => e.from === node.id && e.to === node.id).length;
    const free = 2 - sidesWithNotes(model, node.id).size - loops;
    const along = edgesOnBusierSide(node, model, backward);
    const busiest = free > 0 && exits > 1 ? Math.max(along - (exits - 1), Math.ceil((exits - 1) / free)) : along;
    return square(Math.max(CHOICE_SIZE, snap4(CHOICE_EDGE_STEP * (busiest + 1)), snap4(lengthForLoops(node, model))));
  }
  const into = model.edges.filter((e) => e.to === node.id).length;
  const outOf = model.edges.filter((e) => e.from === node.id && e.note === undefined).length;
  const length = Math.max(BAR.minLength, BAR.perEdge * Math.max(into, outOf));
  return flowsAcross(model) ? { width: BAR.thickness, height: length } : { width: length, height: BAR.thickness };
};

/** Room along a state's side for each transition that ends on it. */
const STATE_EDGE_STEP = 14;

const CHOICE_EDGE_STEP = 12;

/** The shortest side that holds a state's transitions to itself apart, on the sides free of notes. */
const lengthForLoops = (node: FlowNode, model: FlowchartModel): number => {
  const loops = model.edges.filter((e) => e.from === node.id && e.to === node.id).length;
  if (loops === 0) return 0;
  const deepest = Math.ceil(loops / Math.max(1, 2 - sidesWithNotes(model, node.id).size)) - 1;
  return 2 * (loopSpread(deepest) + 4);
};

/** How many transitions end on the side of a state facing along the flow, or against it if more do. */
const edgesOnBusierSide = (node: FlowNode, model: FlowchartModel, backward: ReadonlySet<number>): number => {
  const own = model.edges.filter((e) => e.note === undefined && e.from !== e.to && (e.from === node.id || e.to === node.id));
  const ahead = own.filter((e) => (e.from === node.id) !== backward.has(e.index)).length;
  return Math.max(ahead, own.length - ahead);
};

/** Space between two steps along the flow. A flowchart's also holds a label beside its line. */
// A class's lines end in marks up to 14px long, with a number beside them.
const LAYER_GAP = { flowchart: 40, state: 32, class: 56 } as const;
/**
 * How far a line runs from a node before it may turn, and how far apart the lines on one side
 * of a node are. A class's lines end in marks, with a number beside them, which need more of both.
 */
const ENDS_ROOM = { flowchart: { stub: 20, apart: 12 }, state: { stub: 20, apart: 12 }, class: { stub: 28, apart: 28 } } as const;
const LABEL_MARGIN = 6;
const LABELS_HELPED_ONE_BY_ONE = 4;

/**
 * How much room ELK is asked to keep for a label along the flow. It puts a label in a layer of
 * its own with a whole gap on both sides, which makes a labelled edge two or three times longer
 * than it has to be. So a `snug` label counts the gaps as its own room and asks only for the
 * rest, and a `roomy` one gets its full length on top. A flowchart that runs down starts with
 * `none`: a label is one line tall, which fits beside its line in the gap there already is.
 */
type LabelRoom = "none" | "snug" | "roomy";

const firstLabelRoom = (model: FlowchartModel): LabelRoom =>
  model.kind !== "state" && !flowsAcross(model) ? "none" : "snug";

const snugLabelSize = (size: { readonly width: number; readonly height: number }, model: FlowchartModel) => {
  const rest = (length: number): number => Math.max(1, length + 2 * LABEL_MARGIN - 2 * LAYER_GAP[model.kind]);
  return flowsAcross(model) ? { ...size, width: rest(size.width) } : { ...size, height: rest(size.height) };
};

/** Whether the chart runs left to right or right to left. */
const flowsAcross = (model: FlowchartModel): boolean => model.direction === "LR" || model.direction === "RL";

export const edgeLabelText = (text: string) => {
  const nonLatin = hasNonLatinScript(text);
  return { text: nonLatin ? text : text.toUpperCase(), uppercase: !nonLatin };
};

export const edgeLabelSize = (lbl: { readonly text: string; readonly uppercase: boolean }) => ({
  width: snap4(
    (lbl.uppercase
      ? estimateTextWidth(lbl.text, EDGE_LABEL.size, EDGE_LABEL.advance, EDGE_LABEL.spacing)
      : estimateTextWidth(lbl.text, EDGE_LABEL.sizeNonLatin, EDGE_LABEL.advance)) + 16,
  ),
  height: EDGE_LABEL.height,
});

const clusterTitleText = (title: string, model: FlowchartModel): string =>
  model.kind === "state" || hasNonLatinScript(title) ? title : title.toUpperCase();

/** The type a chart's subgraph titles are set in. */
export const clusterTitleType = (model: FlowchartModel) => (model.kind === "state" ? COMPOSITE_TITLE : CLUSTER_TITLE);

const clusterTitleWidth = (text: string, model: FlowchartModel): number => {
  const { size, advance, spacing } = clusterTitleType(model);
  return snap4(estimateTextWidth(text, size, advance, spacing));
};

// ---------------------------------------------------------------- outlines

/** Exit point of the ray from the node's center toward `toward`, on a rounded rectangle. */
const roundedRectExit = (c: Point, w: number, h: number, r: number, toward: Point): Point => {
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return { x: c.x, y: c.y - h / 2 };
  const hw = w / 2;
  const hh = h / 2;
  const t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  const px = dx * t;
  const py = dy * t;
  const radius = Math.min(r, hw, hh);
  // In a corner zone the outline is the corner's arc, not the box edge.
  if (radius > 0 && Math.abs(px) > hw - radius && Math.abs(py) > hh - radius) {
    const ccx = Math.sign(px) * (hw - radius);
    const ccy = Math.sign(py) * (hh - radius);
    // |t·d − cc| = radius, the larger root is where the ray leaves the arc.
    const a = dx * dx + dy * dy;
    const b = -2 * (dx * ccx + dy * ccy);
    const k = ccx * ccx + ccy * ccy - radius * radius;
    const disc = Math.max(0, b * b - 4 * a * k);
    const s = (-b + Math.sqrt(disc)) / (2 * a);
    return { x: c.x + dx * s, y: c.y + dy * s };
  }
  return { x: c.x + px, y: c.y + py };
};

/** Exit point of the ray from `c` toward `toward` through a convex polygon around `c`. */
const polygonExit = (c: Point, polygon: ReadonlyArray<Point>, toward: Point): Point => {
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const p = polygon[i]!;
    const q = polygon[(i + 1) % polygon.length]!;
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((p.x - c.x) * ey - (p.y - c.y) * ex) / den;
    const u = ((p.x - c.x) * dy - (p.y - c.y) * dx) / den;
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
  }
  return Number.isFinite(best) ? { x: c.x + dx * best, y: c.y + dy * best } : toward;
};

/** The outline of a diamond or hexagon, as drawn by the view. */
export const shapePolygon = (shape: FlowShape, r: Rect): ReadonlyArray<Point> | undefined => {
  const { x, y, width: w, height: h } = r;
  if (shape === "diamond") {
    return [
      { x: x + w / 2, y },
      { x: x + w, y: y + h / 2 },
      { x: x + w / 2, y: y + h },
      { x, y: y + h / 2 },
    ];
  }
  if (shape === "hexagon") {
    const inset = h / 4;
    return [
      { x: x + inset, y },
      { x: x + w - inset, y },
      { x: x + w, y: y + h / 2 },
      { x: x + w - inset, y: y + h },
      { x: x + inset, y: y + h },
      { x, y: y + h / 2 },
    ];
  }
  return undefined;
};

/** Corner radius the view draws each box-like shape with. */
export const shapeCornerRadius = (shape: FlowShape, w: number, h: number): number => {
  switch (shape) {
    case "round":
      return 10;
    case "stadium":
      return h / 2;
    case "circle":
    case "doublecircle":
    case "start":
    case "end":
      return Math.min(w, h) / 2;
    case "bar":
      return 2;
    case "card":
      return CARD.radius;
    default:
      return 4;
  }
};

/** Cap height of a cylinder's top and bottom ellipse. */
export const cylinderCap = (h: number): number => Math.min(8, h / 6);

/** Where an edge leaves (or meets) a node, toward `toward`, on the shape the view draws. */
export const outlinePoint = (n: PositionedFlowNode, toward: Point): Point => {
  const c = { x: n.cx, y: n.cy };
  const polygon = shapePolygon(n.node.shape, n);
  if (polygon !== undefined) return polygonExit(c, polygon, toward);
  const p = roundedRectExit(c, n.width, n.height, shapeCornerRadius(n.node.shape, n.width, n.height), toward);
  if (n.node.shape === "cylinder" && p.y < n.cy) {
    // The top is an ellipse: drop to its curve so the arrow touches the drawn line.
    const rx = n.width / 2;
    const ry = cylinderCap(n.height);
    const ux = Math.max(-1, Math.min(1, (p.x - n.cx) / rx));
    const top = n.y + ry - ry * Math.sqrt(1 - ux * ux);
    if (Math.abs(p.y - n.y) < 1e-6) return { x: p.x, y: top };
  }
  return p;
};

/** Whether `p` lies inside the shape the view draws for `n` (its outline counts as inside). */
export const insideShape = (n: PositionedFlowNode, p: Point): boolean => {
  const polygon = shapePolygon(n.node.shape, n);
  if (polygon !== undefined) {
    // Convex and listed clockwise: inside is on the same side of every edge.
    for (let i = 0; i < polygon.length; i += 1) {
      const a = polygon[i]!;
      const b = polygon[(i + 1) % polygon.length]!;
      if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < -1e-9) return false;
    }
    return true;
  }
  const hw = n.width / 2;
  const hh = n.height / 2;
  const dx = Math.abs(p.x - n.cx);
  const dy = Math.abs(p.y - n.cy);
  if (dx > hw + 1e-9 || dy > hh + 1e-9) return false;
  if (n.node.shape === "cylinder") {
    // Elliptic caps top and bottom, straight sides between.
    const ry = cylinderCap(n.height);
    const u = Math.min(1, dx / hw);
    const bulge = ry * Math.sqrt(1 - u * u);
    return p.y >= n.y + ry - bulge - 1e-9 && p.y <= n.y + n.height - ry + bulge + 1e-9;
  }
  const r = Math.min(shapeCornerRadius(n.node.shape, n.width, n.height), hw, hh);
  const qx = dx - (hw - r);
  const qy = dy - (hh - r);
  return qx <= 0 || qy <= 0 || Math.hypot(qx, qy) <= r + 1e-9;
};

// ---------------------------------------------------------------- layout

/** The title sits this far below a subgraph's top edge... */
const TITLE_TOP = 8;

/** ...in a band this tall, which a subgraph's members stay below. */
const TITLE_BAND = TITLE_TOP + CLUSTER_TITLE.height + 12;

/** The least space between a title and either side of its subgraph or band. */
const TITLE_INSET = 12;

/** Space kept between a subgraph's edge and its members. */
const CLUSTER_PAD = 16;

const ELK_DIRECTION = { TB: "DOWN", BT: "UP", LR: "RIGHT", RL: "LEFT" } as const;

const DIAGRAM_TYPE = { flowchart: "flowchart-v2", state: "stateDiagram", class: "classDiagram" } as const;

/**
 * Lays out a curated flowchart with ELK's layered algorithm and orthogonal edge routing: every
 * edge is horizontal and vertical runs, edges on one side of a node get their own attach
 * points, and edge labels sit beside their line. Subgraphs are ELK compound nodes, so they hold
 * their members by construction, with the title reserved as the node's label. Edge ends are then
 * moved from ELK's bounding boxes onto the outlines the view draws, and the canvas is sized to
 * hold everything. Fails with `CuratedRenderUnsupportedError` if ELK fails or hands back a
 * subgraph that doesn't hold its members; the pipeline then falls back to Mermaid.
 *
 * State diagrams are laid out here too. Their composite states are subgraphs that edges may
 * end on, a composite's parallel regions are ELK compounds of their own inside it, and notes sit
 * beside their state. Their states are handed over in flow order (see `flowOrder`).
 */
export const layoutFlowchart = (
  model: FlowchartModel,
  options: FlowchartLayoutOptions = {},
): Effect.Effect<FlowchartLayout, CuratedRenderUnsupportedError> => {
  const engineFailure = failureIn(model);
  const order = model.kind === "state" ? flowOrder(model) : undefined;
  const backward: ReadonlySet<number> = order?.backward ?? new Set();
  const sized = new Map(model.nodes.map((n) => [n.id, sizeNode(n, model, backward)]));
  const titleTexts = new Map(model.clusters.map((c) => [c.id, clusterTitleText(c.title, model)]));
  const direction = ELK_DIRECTION[model.direction];
  const labels = new Map<number, ReturnType<typeof edgeLabelText>>();
  for (const e of model.edges) {
    if (e.stroke !== "invisible" && e.label !== undefined) labels.set(e.index, edgeLabelText(e.label));
  }

  // Self-loops are drawn here, not by ELK (whose loops are a few pixels across, with the label
  // off to one side). ELK only keeps their room free, as a margin on the node's loop sides.
  const loops = planSelfLoops(model, sized, labels);
  for (const [id, plan] of loops) {
    if (plan.overflow) {
      return Effect.fail(engineFailure(`node "${id}" loops back to itself more times than fit beside it`));
    }
  }

  const main = mainExits(model, backward);
  const sidePorts = decisionPorts(model, main, direction, loops);
  const notes = notesBeside(model);
  // ELK doesn't hand a container's spacing down, so the same steps inside a composite state and
  // out have to be asked for at every level.
  const layerGap = String(LAYER_GAP[model.kind]);
  // Beside a fan ELK sets the lines as close as this, not evenly along the side.
  const apart =
    model.kind === "class"
      ? endsApart(model.edges.flatMap((e) => [e.startLabel, e.endLabel].filter((t) => t !== undefined)), flowsAcross(model))
      : ENDS_ROOM[model.kind].apart;

  const attempt = (
    ports: ReturnType<typeof decisionPorts>,
    fold: boolean,
  ): Effect.Effect<FlowchartLayout, CuratedRenderUnsupportedError> => {
    // A side exit to a dead end puts that node beside the decision, on its row, and the layout
    // places it there itself: ELK puts every edge's target in a later layer, so it only keeps
    // the room free, as it does for self-loops.
    const beside = new Map([...notes, ...besideNodes(model, main, ports, labels)]);
    const besideEdges = new Set([...beside.values()].map((b) => b.edge));

    // Subgraph titles are not ELK labels: a top-left label takes a whole left column as well as
    // the top band, and a centered one doesn't widen its subgraph. The band is top padding, and a
    // subgraph narrower than its title gets the shortfall as right padding on a second pass.
    const roomBeside = (id: string): Array<ElkLabel> => {
      const m = loops.get(id)?.margins;
      // ELK computes node margins itself, from labels, so the room for a loop or a node
      // beside this one is reserved as a label outside the node on that side; nothing else
      // is routed through it.
      const room: Array<ElkLabel> = [];
      const reserve = (size: number, placement: string, w: number, h: number) => {
        if (size > 0) room.push({ text: "room", width: w, height: h, layoutOptions: { "elk.nodeLabels.placement": placement } });
      };
      if (m !== undefined) {
        reserve(m.east.depth, "[H_RIGHT, V_CENTER, OUTSIDE]", m.east.depth, m.east.breadth);
        reserve(m.west.depth, "[H_LEFT, V_CENTER, OUTSIDE]", m.west.depth, m.west.breadth);
        reserve(m.south.depth, "[H_CENTER, V_BOTTOM, OUTSIDE]", m.south.breadth, m.south.depth);
        reserve(m.north.depth, "[H_CENTER, V_TOP, OUTSIDE]", m.north.breadth, m.north.depth);
      }
      for (const [other, b] of beside) {
        if (b.anchor !== id) continue;
        const leaf = sized.get(other)!;
        if (b.side === "EAST") reserve(1, "[H_RIGHT, V_CENTER, OUTSIDE]", b.gap + leaf.width, leaf.height);
        if (b.side === "WEST") reserve(1, "[H_LEFT, V_CENTER, OUTSIDE]", b.gap + leaf.width, leaf.height);
        if (b.side === "SOUTH") reserve(1, "[H_CENTER, V_BOTTOM, OUTSIDE]", leaf.width, b.gap + leaf.height);
        if (b.side === "NORTH") reserve(1, "[H_CENTER, V_TOP, OUTSIDE]", leaf.width, b.gap + leaf.height);
      }
      return room;
    };

    /** What a container (a subgraph, a region, or the chart itself) holds directly. */
    const childrenOf = (container: string | undefined, extra: ReadonlyMap<string, number>): Array<ElkNode> => {
      const children = [
        ...model.clusters
          .filter((c) => (c.region ?? c.parent) === container)
          .map((c): ElkNode => {
            const room = roomBeside(c.id);
            return {
              id: c.id,
              // ELK sizes a subgraph from its members; an empty one is sized here.
              ...(model.nodes.some((n) => n.cluster === c.id) || model.clusters.some((k) => k.parent === c.id)
                ? {}
                : { width: clusterTitleWidth(titleTexts.get(c.id)!, model) + 24, height: TITLE_BAND + CLUSTER_PAD }),
              ...(room.length > 0 ? { labels: room } : {}),
              layoutOptions: {
                "elk.direction": direction,
                "elk.padding": `[top=${TITLE_BAND},left=${CLUSTER_PAD},bottom=${CLUSTER_PAD},right=${CLUSTER_PAD + (extra.get(c.id) ?? 0)}]`,
                ...(room.length > 0 ? { "elk.spacing.labelNode": "0" } : {}),
                "elk.layered.spacing.nodeNodeBetweenLayers": layerGap,
                // A line in a namespace needs the same run before it turns as one outside, and as much room beside it.
                ...(model.kind === "class"
                  ? { "elk.layered.spacing.edgeNodeBetweenLayers": String(ENDS_ROOM.class.stub), "elk.spacing.portPort": String(apart) }
                  : {}),
                // Keeps the regions in order, by their positions. That only holds when ELK arranges
                // the composite on its own (-1), not in one sweep with what is around it.
                ...((model.regions ?? []).some((r) => r.cluster === c.id)
                  ? {
                      "elk.layered.crossingMinimization.semiInteractive": "true",
                      "elk.layered.crossingMinimization.hierarchicalSweepiness": "-1",
                    }
                  : {}),
              },
              children: childrenOf(c.id, extra),
            };
          }),
        ...(model.regions ?? [])
          .filter((r) => r.cluster === container)
          .map(
            (r, i): ElkNode => ({
              id: r.id,
              layoutOptions: {
                // Only the order counts, along whichever axis ELK compares.
                "elk.position": `(${i}, ${i})`,
                "elk.direction": direction,
                "elk.padding": "[top=0,left=0,bottom=0,right=0]",
                "elk.layered.spacing.nodeNodeBetweenLayers": layerGap,
              },
              children: childrenOf(r.id, extra),
            }),
          ),
        ...model.nodes
          .filter((n) => (n.region ?? n.cluster) === container && !beside.has(n.id))
          .map((n): ElkNode => {
            const s = sized.get(n.id)!;
            const room = roomBeside(n.id);
            const own = ports.get(n.id)?.filter((pt) => !besideEdges.has(pt.edge));
            return {
              id: n.id,
              width: s.width,
              height: s.height,
              ...(room.length > 0 ? { labels: room } : {}),
              ...(own !== undefined
                ? {
                    // The lines of a fan share a port.
                    ports: [...new Map(own.map((pt) => [pt.id, pt])).values()].map((pt) => ({ id: pt.id, width: 0, height: 0, layoutOptions: { "elk.port.side": pt.side } })),
                  }
                : {}),
              layoutOptions: {
                ...(room.length > 0 ? { "elk.spacing.labelNode": "0" } : {}),
                ...(own !== undefined ? { "elk.portConstraints": "FIXED_SIDE", "elk.portAlignment.default": "CENTER" } : {}),
              },
            };
          }),
      ];
      return order === undefined ? children : children.sort((a, b) => order.rank.get(a.id)! - order.rank.get(b.id)!);
    };

    interface Asked {
      readonly extra: ReadonlyMap<string, number>;
      /** Labels given more or less room than `firstLabelRoom`, by edge. */
      readonly room: ReadonlyMap<number, LabelRoom>;
    }
    const firstRoom = firstLabelRoom(model);
    const allRoomy: ReadonlyMap<number, LabelRoom> = new Map([...labels.keys()].map((index) => [index, "roomy"]));
    const graphFor = ({ extra, room }: Asked): ElkNode => ({
      id: "\u0000root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": direction,
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.hierarchyHandling": "INCLUDE_CHILDREN",
        "elk.spacing.nodeNode": "40",
        "elk.layered.spacing.nodeNodeBetweenLayers": layerGap,
        "elk.spacing.edgeNode": "20",
        "elk.layered.spacing.edgeNodeBetweenLayers": String(ENDS_ROOM[model.kind].stub),
        "elk.spacing.edgeEdge": "12",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
        "elk.spacing.portPort": String(apart),
        "elk.spacing.edgeLabel": "6",
        "elk.edgeLabels.inline": "false",
        "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
        "elk.layered.nodePlacement.favorStraightEdges": "true",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      },
      children: childrenOf(undefined, extra),
      edges: model.edges.filter((e) => e.from !== e.to && !besideEdges.has(e.index)).map(
        (e): ElkExtendedEdge => {
          const lbl = labels.get(e.index);
          const port = ports.get(e.from)?.find((pt) => pt.edge === e.index);
          const from = port?.id ?? e.from;
          const back = backward.has(e.index);
          const given = room.get(e.index) ?? firstRoom;
          return {
            id: `e${e.index}`,
            sources: [back ? e.to : from],
            targets: [back ? from : e.to],
            ...(lbl !== undefined && given !== "none"
              ? { labels: [{ text: lbl.text, ...(given === "roomy" ? edgeLabelSize(lbl) : snugLabelSize(edgeLabelSize(lbl), model)) }] }
              : {}),
            // The main path is kept in one straight line wherever ELK can manage it.
            ...(main.has(e.index) ? { layoutOptions: { "elk.layered.priority.straightness": "10" } } : {}),
          };
        },
      ),
    });

    const run = (asked: Asked, pass: number): Effect.Effect<{ readonly laid: ElkNode; readonly asked: Asked }, CuratedRenderUnsupportedError> =>
      Effect.tryPromise({
        try: () => elk.layout(graphFor(asked)),
        catch: (cause) => engineFailure(`the layout engine failed: ${String(cause)}`),
      }).pipe(
        Effect.flatMap((laid) => {
          const widths = new Map<string, number>();
          const collect = (n: ElkNode): void => {
            for (const c of n.children ?? []) {
              widths.set(c.id, c.width ?? 0);
              collect(c);
            }
          };
          collect(laid);
          const next = new Map(asked.extra);
          let short = false;
          for (const c of model.clusters) {
            const need = clusterTitleWidth(titleTexts.get(c.id)!, model) + 24 - widths.get(c.id)!;
            if (need > 0.01) {
              next.set(c.id, (next.get(c.id) ?? 0) + snap4(need));
              short = true;
            }
          }
          if (!short) return Effect.succeed({ laid, asked });
          if (pass >= 3) return Effect.fail(engineFailure("the layout could not make every subgraph as wide as its title"));
          return run({ ...asked, extra: next }, pass + 1);
        }),
      );

    const banded = (bands: ReadonlyArray<FlowBand>): Effect.Effect<FlowchartLayout, CuratedRenderUnsupportedError> =>
      Effect.gen(function* () {
        const { laid } = yield* run({ extra: new Map(), room: allRoomy }, 1);
        const first = yield* chartFrom(model, sized, titleTexts, beside, backward, laid);
        const itemOf = topLevelItems(model, beside);
        const ids = [...new Set(itemOf.values())];
        // Planned and routed left to right, then turned round again for a chart that runs right to left.
        const turnedRound = model.direction === "RL";
        const planned = (r: Rect): Rect => (turnedRound ? { ...r, x: -r.x - r.width } : r);
        const items = ids.map((id): BandItem => {
          const box = first.boxes.get(id)!;
          const room = roomsAround(id, first, loops, beside).reduce(around, box);
          return { id, box: planned(box), room: planned(room), rank: order!.rank.get(id)! };
        });
        const between = model.edges
          .filter((e) => e.from !== e.to && e.note === undefined && itemOf.get(e.from) !== itemOf.get(e.to))
          .map((e) => ({ index: e.index, from: backward.has(e.index) ? e.to : e.from, to: backward.has(e.index) ? e.from : e.to, labelled: labels.has(e.index) }));
        const plan = planBands(bands, items, between, TITLE_BAND, CLUSTER_PAD);
        const pinned = yield* Effect.tryPromise({
          try: () => elk.layout(pinnedGraph(items, between, plan, roomBeside)),
          catch: (cause) => engineFailure(`the layout engine failed: ${String(cause)}`),
        });
        const corners = new Map(pinned.children!.map((c) => [c.id, { x: turnedRound ? -c.x! - c.width! : c.x!, y: c.y! }]));
        const drops = ids.map((id) => corners.get(id)!.y - plan.corners.get(id)!.y);
        if (Math.max(...drops) - Math.min(...drops) > 0.5) {
          return yield* Effect.fail(engineFailure("the layout engine could not keep every state in its row"));
        }

        // A composite state, and the notes of any state, move with it as the first pass drew them.
        const moved = <T extends Point>(id: string, p: T): T => {
          const item = itemOf.get(id)!;
          const [from, to] = [first.boxes.get(item)!, corners.get(item)!];
          return { ...p, x: p.x + to.x - from.x, y: p.y + to.y - from.y };
        };
        const all = (placed: ReadonlyMap<string, Rect>): ReadonlyMap<string, Rect> => new Map([...placed].map(([id, r]) => [id, moved(id, r)]));
        const boxes = all(first.boxes);
        const inBand = new Set(bands.flatMap((b) => b.nodes));
        const bars = new Set(model.nodes.filter((n) => n.shape === "bar").map((n) => n.id));
        const routes = settleEnds(
          new Map(
            between.map((e) => {
              const legs = pinned.edges!.filter((leg) => leg.id.startsWith(`e${e.index}.`));
              const route = simplified(legs.flatMap((leg) => routeOf(leg, { x: 0, y: 0 })));
              return [e.index, turnedRound ? route.map((p) => ({ ...p, x: -p.x })) : route];
            }),
          ),
          between,
          ids.map((id) => {
            const box = boxes.get(id)!;
            const own = loops.get(id)?.loops ?? [];
            return {
              id,
              box,
              around: roomsAround(id, { boxes }, loops, beside),
              inMainRow: !inBand.has(id),
              turns: !bars.has(id),
              loopsToCorners: own.some((l) => loopSpread(l.level) > box.width / 2 - 8),
            };
          }),
        );
        if (anyOverlap(routes)) return yield* Effect.fail(engineFailure("two transitions would lie on top of each other"));
        let chart: Chart = {
          boxes,
          titleBoxes: all(first.titleBoxes),
          routes: new Map(
            [...first.routes].map(([index, points]) => {
              const route = routes.get(index);
              if (route !== undefined) return [index, backward.has(index) ? [...route].reverse() : route];
              return [index, points.map((p) => moved(model.edges.find((e) => e.index === index)!.from, p))];
            }),
          ),
        };

        const widened = new Map<number, number>();
        for (;;) {
          const { layout, cramped } = yield* placeLayout(
            model, sized, titleTexts, labels, loops, backward, chart,
            bandsAcross(plan, drops[0]!, chart, ids.flatMap((id) => roomsAround(id, chart, loops, beside))), options,
          );
          if (cramped === undefined) return layout!;
          const by = (widened.get(cramped) ?? 0) + WIDEN_STEP;
          const gap = routes.has(cramped) ? gapFor([...chart.boxes.values()], chart.routes.get(cramped)!, turnedRound) : undefined;
          if (gap === undefined || by > edgeLabelSize(labels.get(cramped)!).width + MOST_EXTRA_WIDTH) {
            return layout ?? (yield* Effect.fail(engineFailure(`the label of edge ${cramped} has no room beside its line`)));
          }
          widened.set(cramped, by);
          chart = widenedAt(chart, gap, WIDEN_STEP);
        }
      });

    // A title that an edge passes behind everywhere gets room beside that edge on another pass.
    // Room is worth trying for, not failing over: the layout in hand is kept if it can't be made.
    const settle = (asking: Asked, pass: number): Effect.Effect<FlowchartLayout, CuratedRenderUnsupportedError> =>
      run(asking, 1).pipe(
        Effect.flatMap(({ laid, asked }) =>
          chartFrom(model, sized, titleTexts, beside, backward, laid).pipe(
            Effect.map((chart) => (fold ? folded(model, loops, chart) : chart)),
            Effect.flatMap((chart) => placeLayout(model, sized, titleTexts, labels, loops, backward, chart, [], options)),
            Effect.flatMap((placed) => {
              const { layout, crowded, cramped } = placed;
              const given = cramped === undefined ? undefined : (asked.room.get(cramped) ?? firstRoom);
              if (cramped !== undefined && given !== "roomy") {
                const more: LabelRoom = given === "none" ? "snug" : "roomy";
                const room = asked.room.has(cramped) || asked.room.size < LABELS_HELPED_ONE_BY_ONE ? new Map([...asked.room, [cramped, more]]) : allRoomy;
                const again = settle({ ...asked, room }, pass);
                return layout === undefined ? again : again.pipe(Effect.catch(() => Effect.succeed(layout)));
              }
              if (layout === undefined) return Effect.fail(engineFailure(`the label of edge ${cramped} has no room beside its line`));
              if (crowded.size === 0 || pass >= 4) return Effect.succeed(layout);
              const extra = new Map(asked.extra);
              for (const [id, need] of crowded) extra.set(id, (extra.get(id) ?? 0) + snap4(need));
              return settle({ ...asked, extra }, pass + 1).pipe(Effect.catch(() => Effect.succeed(layout)));
            }),
          ),
        ),
      );
    if (model.bands !== undefined) return banded(model.bands);
    return settle({ extra: new Map(), room: new Map() }, 1);
  };

  if (model.bands !== undefined) return attempt(new Map(), false);

  // A diamond's side exits are a nicety, and so is a fan: when the layout they lead to can't be
  // used (a label with no room beside its line, say), the chart is laid out again with every
  // exit free.
  const foldable = model.kind === "state" && flowsAcross(model);
  const foldedOrPlain = (ports: ReturnType<typeof decisionPorts>) =>
    foldable ? attempt(ports, true).pipe(Effect.catch(() => attempt(ports, false))) : attempt(ports, false);
  return sidePorts.size === 0
    ? foldedOrPlain(sidePorts)
    : foldedOrPlain(sidePorts).pipe(Effect.catch(() => foldedOrPlain(new Map())));
};

/**
 * The states where `plan` puts them, with ELK only routing the transitions between them. A
 * transition is an edge through a flat node in each column it passes over, which holds it at the
 * height planned.
 */
const pinnedGraph = (
  items: ReadonlyArray<BandItem>,
  edges: ReadonlyArray<BandEdge>,
  { corners, ways }: BandPlan,
  roomBeside: (id: string) => ReadonlyArray<ElkLabel>,
): ElkNode => {
  const boxes = new Map(items.map((i) => [i.id, i.box]));
  const middle = (id: string): number => corners.get(id)!.y + boxes.get(id)!.height / 2;
  /** Its ends on one side, in the order of where each goes next, so none cross on the way. */
  const portsOf = (id: string, end: "from" | "to") => {
    const next = (e: BandEdge): number => ways.get(e.index)?.at(end === "from" ? 0 : -1)?.y ?? middle(end === "from" ? e.to : e.from);
    const own = edges.filter((e) => e[end] === id).sort((a, b) => next(a) - next(b) || a.index - b.index);
    // ELK counts ports clockwise.
    return (end === "from" ? own : own.reverse()).map((e, i) => ({
      id: `${e.index} ${end}`,
      width: 0,
      height: 0,
      layoutOptions: { "elk.port.side": end === "from" ? "EAST" : "WEST", "elk.port.index": String(i) },
    }));
  };
  return {
    id: "\u0000root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      // Less than the plan leaves anywhere, or ELK would push a state out of its row.
      "elk.spacing.nodeNode": "12",
      "elk.layered.spacing.nodeNodeBetweenLayers": String(LAYER_GAP.state),
      "elk.layered.spacing.edgeNodeBetweenLayers": "20",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
      "elk.layered.layering.strategy": "INTERACTIVE",
      "elk.layered.crossingMinimization.strategy": "INTERACTIVE",
      "elk.layered.nodePlacement.strategy": "INTERACTIVE",
      // Bands run through the whole chart, so its unconnected parts need the same columns.
      "elk.separateConnectedComponents": "false",
    },
    children: [
      ...items.map((i) => ({
        id: i.id,
        ...corners.get(i.id)!,
        width: i.box.width,
        height: i.box.height,
        labels: [...roomBeside(i.id)],
        ports: [...portsOf(i.id, "to"), ...portsOf(i.id, "from")],
        layoutOptions: { "elk.portConstraints": "FIXED_ORDER", "elk.spacing.labelNode": "0" },
      })),
      ...[...ways].flatMap(([index, way]) => way.map((r, i) => ({ id: `${index} by ${i}`, ...r }))),
    ],
    edges: edges.flatMap((e) => {
      const stops = [`${e.index} from`, ...(ways.get(e.index) ?? []).map((_, i) => `${e.index} by ${i}`), `${e.index} to`];
      return stops.slice(1).map((stop, i) => ({ id: `e${e.index}.${i}`, sources: [stops[i]!], targets: [stop] }));
    }),
  };
};

/** The outermost composite around each state, or the state itself outside them all. A note goes with its state. */
const topLevelItems = (model: FlowchartModel, beside: ReadonlyMap<string, BesideNode>): ReadonlyMap<string, string> => {
  const holder = new Map([
    ...model.nodes.map((n) => [n.id, beside.get(n.id)?.anchor ?? n.cluster] as const),
    ...model.clusters.map((c) => [c.id, c.parent] as const),
    ...(model.regions ?? []).map((r) => [r.id, r.cluster] as const),
  ]);
  const top = (id: string): string => {
    const up = holder.get(id);
    return up === undefined ? id : top(up);
  };
  return new Map([...holder.keys()].map((id) => [id, top(id)]));
};

const WIDEN_STEP = 12;
const MOST_EXTRA_WIDTH = 48;

/** The notes beside a state with the lines to them, and the room its transitions to itself take. */
const roomsAround = (
  id: string,
  { boxes }: Pick<Chart, "boxes">,
  loops: ReadonlyMap<string, SelfLoopPlan>,
  beside: ReadonlyMap<string, BesideNode>,
): ReadonlyArray<Rect> => {
  const box = boxes.get(id)!;
  const m = loops.get(id)?.margins;
  return [
    ...(m === undefined ? [] : loopRooms(box, m)),
    ...[...beside].flatMap(([other, b]) => {
      if (b.anchor !== id) return [];
      const note = boxes.get(other)!;
      return b.side === "NORTH"
        ? [{ ...note, height: box.y - note.y }]
        : [{ ...note, y: box.y + box.height, height: note.y + note.height - box.y - box.height }];
    }),
  ];
};

const loopRooms = (r: Rect, m: SelfLoopPlan["margins"]): ReadonlyArray<Rect> => {
  const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2];
  return [
    { x: cx - m.north.breadth / 2, y: r.y - m.north.depth, width: m.north.breadth, height: m.north.depth },
    { x: cx - m.south.breadth / 2, y: r.y + r.height, width: m.south.breadth, height: m.south.depth },
    { x: r.x - m.west.depth, y: cy - m.west.breadth / 2, width: m.west.depth, height: m.west.breadth },
    { x: r.x + r.width, y: cy - m.east.breadth / 2, width: m.east.depth, height: m.east.breadth },
  ].filter((room) => room.width > 0 && room.height > 0);
};

const around = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

/** The bands of a chart, from one side of it to the other, and wide enough for their titles. */
const bandsAcross = (plan: BandPlan, drop: number, chart: Chart, rooms: ReadonlyArray<Rect>): ReadonlyArray<PositionedFlowBand> => {
  const xs = [...chart.boxes.values(), ...rooms].flatMap((r) => [r.x, r.x + r.width]).concat([...chart.routes.values()].flat().map((p) => p.x));
  const x = Math.min(...xs) - CLUSTER_PAD;
  const titled = plan.strips.map((strip) => {
    const titleText = hasNonLatinScript(strip.band.title) ? strip.band.title : strip.band.title.toUpperCase();
    const { size, advance, spacing } = CLUSTER_TITLE;
    return { ...strip, titleText, titleWidth: snap4(estimateTextWidth(titleText, size, advance, spacing)) };
  });
  const width = Math.max(Math.max(...xs) + CLUSTER_PAD - x, ...titled.map((t) => t.titleWidth + 2 * TITLE_INSET));
  return titled.map(({ band, y, height, titleText, titleWidth }) => ({
    band,
    x,
    y: y + drop,
    width,
    height,
    titleText,
    titleBox: { x: x + TITLE_INSET, y: y + drop + TITLE_TOP, width: titleWidth, height: CLUSTER_TITLE.height },
  }));
};

/**
 * Where to add width to a chart so that a transition's label gets more: in a gap between
 * columns that it goes through, just past the line if it runs up or down there, else past every
 * line that does.
 */
const gapFor = (items: ReadonlyArray<Rect>, points: ReadonlyArray<Point>, rightToLeft: boolean): number | undefined => {
  const [from, to] = [Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x))];
  const gaps = [...items]
    .map((r) => r.x + r.width)
    .filter((x) => x < to && !items.some((r) => r.x < x + 0.5 && r.x + r.width > x))
    .map((x) => ({ x, end: Math.min(...items.map((r) => r.x).filter((left) => left > x)) }))
    .filter((g) => g.end > from)
    .sort((a, b) => a.x - b.x);
  const runs = points
    .slice(1)
    .map((b, i) => ({ a: points[i]!, b }))
    .filter(({ a, b }) => vertical(a, b) && gaps.some((g) => a.x > g.x && a.x < g.end))
    .sort((p, q) => Math.abs(q.b.y - q.a.y) - Math.abs(p.b.y - p.a.y));
  if (runs.length > 0) return runs[0]!.a.x + (rightToLeft ? -0.5 : 0.5);
  if (gaps.length === 0) return undefined;
  return rightToLeft ? gaps.at(-1)!.x + 0.5 : gaps[0]!.end - 0.5;
};

const widenedAt = (chart: Chart, at: number, by: number): Chart => {
  const moved = <T extends Point>(p: T): T => (p.x < at ? p : { ...p, x: p.x + by });
  const all = (placed: ReadonlyMap<string, Rect>): ReadonlyMap<string, Rect> => new Map([...placed].map(([id, r]) => [id, moved(r)]));
  return { boxes: all(chart.boxes), titleBoxes: all(chart.titleBoxes), routes: new Map([...chart.routes].map(([i, points]) => [i, points.map(moved)])) };
};

const failureIn = (model: FlowchartModel) => (reason: string) =>
  new CuratedRenderUnsupportedError({ diagramType: DIAGRAM_TYPE[model.kind], reason });

/** Where everything ELK arranges goes, in absolute coordinates. */
interface Chart {
  readonly boxes: ReadonlyMap<string, Rect>;
  readonly titleBoxes: ReadonlyMap<string, Rect>;
  readonly routes: ReadonlyMap<number, ReadonlyArray<Point>>;
}

/** The way ELK routed an edge, which it gives from its container's corner. */
export const routeOf = (laidEdge: ElkExtendedEdge | undefined, corner: Point): Array<Point> => {
  const raw: Array<Point> = [];
  for (const section of laidEdge?.sections ?? []) {
    for (const p of [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) {
      const q = { x: p.x + corner.x, y: p.y + corner.y };
      const last = raw[raw.length - 1];
      if (last === undefined || Math.abs(last.x - q.x) > 1e-6 || Math.abs(last.y - q.y) > 1e-6) raw.push(q);
    }
  }
  return raw;
};

const chartFrom = (
  model: FlowchartModel,
  sized: ReadonlyMap<string, SizedNode>,
  titleTexts: ReadonlyMap<string, string>,
  beside: ReadonlyMap<string, BesideNode>,
  backward: ReadonlySet<number>,
  laid: ElkNode,
): Effect.Effect<Chart, CuratedRenderUnsupportedError> => {
  const engineFailure = failureIn(model);
  // ---- absolute positions: ELK places each child relative to its parent's corner
  const origin = new Map<string, Point>([[laid.id, { x: 0, y: 0 }]]);
  const boxes = new Map<string, Rect>();
  const titleBoxes = new Map<string, Rect>();
  const walk = (n: ElkNode, ox: number, oy: number): void => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      origin.set(c.id, { x, y });
      boxes.set(c.id, { x, y, width: c.width ?? 0, height: c.height ?? 0 });
      const title = titleTexts.get(c.id);
      if (title !== undefined) {
        titleBoxes.set(c.id, { x: x + TITLE_INSET, y: y + TITLE_TOP, width: clusterTitleWidth(title, model), height: CLUSTER_TITLE.height });
      }
      walk(c, x, y);
    }
  };
  walk(laid, 0, 0);

  // ---- nodes beside another (a decision's dead end, a state's note) sit on its row (or column)
  const besideRoutes = new Map<number, Array<Point>>();
  for (const [id, b] of beside) {
    const d = boxes.get(b.anchor)!;
    const leaf = sized.get(id)!;
    const cx = d.x + d.width / 2;
    const cy = d.y + d.height / 2;
    const box =
      b.side === "EAST" ? { x: d.x + d.width + b.gap, y: cy - leaf.height / 2 }
      : b.side === "WEST" ? { x: d.x - b.gap - leaf.width, y: cy - leaf.height / 2 }
      : b.side === "SOUTH" ? { x: cx - leaf.width / 2, y: d.y + d.height + b.gap }
      : { x: cx - leaf.width / 2, y: d.y - b.gap - leaf.height };
    boxes.set(id, { ...box, width: leaf.width, height: leaf.height });
    besideRoutes.set(
      b.edge,
      b.side === "EAST" ? [{ x: d.x + d.width, y: cy }, { x: box.x, y: cy }]
      : b.side === "WEST" ? [{ x: d.x, y: cy }, { x: box.x + leaf.width, y: cy }]
      : b.side === "SOUTH" ? [{ x: cx, y: d.y + d.height }, { x: cx, y: box.y }]
      : [{ x: cx, y: d.y }, { x: cx, y: box.y + leaf.height }],
    );
  }

  // ---- every node must sit inside each subgraph that holds it, or the layout is not used
  for (const n of model.nodes) {
    const box = boxes.get(n.id);
    if (box === undefined) return Effect.fail(engineFailure(`the layout engine did not place node "${n.id}"`));
    for (let c = n.cluster; c !== undefined; c = model.clusters.find((k) => k.id === c)?.parent) {
      const outer = boxes.get(c)!;
      const slack = { x: outer.x - 0.01, y: outer.y - 0.01, width: outer.width + 0.02, height: outer.height + 0.02 };
      if (!holds(slack, box)) return Effect.fail(engineFailure(`the layout could not keep node "${n.id}" inside subgraph "${c}"`));
    }
  }

  // ELK's routes, in absolute coordinates.
  const elkEdges = new Map((laid.edges ?? []).map((e) => [e.id, e]));
  const rawRoutes = new Map<number, Array<Point>>();
  for (const e of model.edges) {
    if (e.stroke === "invisible" || e.from === e.to) continue;
    const straight = besideRoutes.get(e.index);
    if (straight !== undefined) {
      rawRoutes.set(e.index, straight);
      continue;
    }
    const laidEdge = elkEdges.get(`e${e.index}`);
    const o = origin.get(laidEdge?.container ?? laid.id) ?? { x: 0, y: 0 };
    const raw = routeOf(laidEdge, o);
    rawRoutes.set(e.index, backward.has(e.index) ? raw.reverse() : raw);
  }
  return Effect.succeed({ boxes, titleBoxes, routes: rawRoutes });
};

const folded = (model: FlowchartModel, loops: ReadonlyMap<string, SelfLoopPlan>, chart: Chart): Chart => {
  const rows = foldRows(model, foldItems(model, chart.boxes, loops), chart.routes);
  if (rows === undefined) return chart;
  const shifted = (placed: ReadonlyMap<string, Rect>): ReadonlyMap<string, Rect> =>
    new Map(
      [...placed].map(([id, r]) => {
        const by = rows.shifts.get(id) ?? { x: 0, y: 0 };
        return [id, { ...r, x: r.x + by.x, y: r.y + by.y }];
      }),
    );
  return { boxes: shifted(chart.boxes), titleBoxes: shifted(chart.titleBoxes), routes: new Map([...chart.routes, ...rows.routes]) };
};

const placeLayout = (
  model: FlowchartModel,
  sized: ReadonlyMap<string, SizedNode>,
  titleTexts: ReadonlyMap<string, string>,
  labels: ReadonlyMap<number, ReturnType<typeof edgeLabelText>>,
  loops: ReadonlyMap<string, SelfLoopPlan>,
  backward: ReadonlySet<number>,
  { boxes, titleBoxes, routes }: Chart,
  unplacedBands: ReadonlyArray<PositionedFlowBand>,
  options: FlowchartLayoutOptions,
): Effect.Effect<
  {
    readonly layout?: FlowchartLayout;
    readonly crowded: ReadonlyMap<string, number>;
    readonly cramped?: number;
  },
  CuratedRenderUnsupportedError
> => {
  const engineFailure = failureIn(model);
  const rawRoutes = new Map([...routes].map(([index, points]) => [index, [...points]]));
  const nodes: Array<PositionedFlowNode> = [];
  for (const s of sized.values()) {
    const b = boxes.get(s.node.id)!;
    const cx = b.x + s.width / 2;
    const cy = b.y + s.height / 2;
    nodes.push({
      node: s.node,
      x: b.x,
      y: b.y,
      width: s.width,
      height: s.height,
      cx,
      cy,
      textBox: {
        x: cx - s.contentWidth / 2,
        y: cy + s.contentDy - s.contentHeight / 2,
        width: s.contentWidth,
        height: s.contentHeight,
      },
      labelLines: s.labelLines,
      sublabelLines: s.sublabelLines,
      ...(s.tagWidth !== undefined ? { tagWidth: s.tagWidth } : {}),
    });
  }
  const nodeById = new Map(nodes.map((n) => [n.node.id, n]));
  // An edge can end on a composite state's frame, which has the outline of a rounded box.
  const ends = new Map(nodeById);
  for (const c of model.clusters) {
    const b = boxes.get(c.id)!;
    ends.set(c.id, {
      ...b,
      node: { id: c.id, label: c.title, shape: "round", role: "backend" },
      cx: b.x + b.width / 2,
      cy: b.y + b.height / 2,
      textBox: titleBoxes.get(c.id)!,
      labelLines: [],
      sublabelLines: [],
    });
  }

  const untitled: Array<PositionedFlowCluster> = [...model.clusters]
    .sort((a, b) => a.depth - b.depth)
    .map((c) => ({ cluster: c, ...boxes.get(c.id)!, titleBox: titleBoxes.get(c.id)!, titleText: titleTexts.get(c.id)! }));

  const loopRoutes = new Map<number, { readonly points: ReadonlyArray<Point>; readonly label?: Rect | undefined }>();
  for (const [id, plan] of loops) {
    for (const route of drawSelfLoops(ends.get(id)!, plan)) loopRoutes.set(route.index, route);
  }

  // Edge labels are placed after straightening, so only self-loop labels are in the way here.
  const loopLabels = [...loopRoutes.values()].flatMap((r) => (r.label !== undefined ? [r.label] : []));
  straightenEndJogs(model, rawRoutes, ends, nodes, model.clusters.map((c) => boxes.get(c.id)!), loopLabels);
  untangleFans(model, rawRoutes);

  const routed: Array<PositionedFlowEdge> = model.edges.map((e) => {
    if (e.stroke === "invisible") return { edge: e, points: [] };
    const loop = loopRoutes.get(e.index);
    if (loop !== undefined) {
      const lbl = labels.get(e.index);
      const label =
        lbl !== undefined && loop.label !== undefined
          ? { ...loop.label, text: lbl.text, uppercase: lbl.uppercase }
          : undefined;
      return { edge: e, points: loop.points, ...(label !== undefined ? { label } : {}) };
    }
    const points = clipToOutlines(rawRoutes.get(e.index) ?? [], ends.get(e.from)!, ends.get(e.to)!);
    const lbl = labels.get(e.index);
    // placeEdgeLabels moves every label beside its own line; this is only where it starts.
    const label =
      lbl !== undefined
        ? { ...edgeLabelSize(lbl), x: 0, y: 0, text: lbl.text, uppercase: lbl.uppercase }
        : undefined;
    return { edge: e, points, ...(label !== undefined ? { label } : {}) };
  });
  const dividers = regionDividers(model, boxes);
  if (dividers === undefined) return Effect.fail(engineFailure("the layout could not set a composite state's regions apart"));
  const { titled: clusters, crowded } = placeTitles(untitled, routed);
  const bands = withTitles(unplacedBands, routed);
  // A number has to be at its end of the line, so the numbers go first and the labels keep off them.
  const numbered = withEndLabels(routed, nodes, clusters.map((c) => c.titleBox));
  if (numbered === undefined) return Effect.fail(engineFailure("a number has no room beside its end of a line"));
  const numbers = numbered.flatMap((e) => [e.startLabel, e.endLabel].filter((r) => r !== undefined));
  const placed = placeEdgeLabels(numbered, nodes, [...clusters, ...bands], dividers, bands.length > 0 ? LINE_ROOM_BANDS : LINE_ROOM, numbers);
  const short = new Map([...crowded].map(([c, by]) => [c.cluster.id, by]));
  if (placed.unplaced !== undefined) return Effect.succeed({ crowded: short, cramped: placed.unplaced });
  // A class's dashes say what kind of relation it is, so one that runs back keeps its own line.
  const edges = placed.edges.map((e) => (backward.has(e.edge.index) && model.kind !== "class" ? { ...e, back: true as const } : e));

  // ---- shift everything so the drawing starts at the margin, then size the canvas
  const rects: Array<Rect> = [
    ...nodes,
    ...clusters,
    ...edges.flatMap((e) => (e.label !== undefined ? [e.label] : [])),
    ...edges.flatMap((e) => [e.startLabel, e.endLabel].filter((l) => l !== undefined)),
    ...bands,
  ];
  const points = edges.flatMap((e) => e.points);
  const minX = Math.min(...rects.map((b) => b.x), ...points.map((p) => p.x));
  const minY = Math.min(...rects.map((b) => b.y), ...points.map((p) => p.y));
  const maxX = Math.max(...rects.map((b) => b.x + b.width), ...points.map((p) => p.x));
  const maxY = Math.max(...rects.map((b) => b.y + b.height), ...points.map((p) => p.y));
  const dx = round4(MARGIN - minX);
  const dy = round4(MARGIN - minY);
  const shiftRect = <R extends Rect>(r: R): R => ({ ...r, x: r.x + dx, y: r.y + dy });
  const shiftPoint = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });

  const finalNodes = nodes.map((n) => ({
    ...shiftRect(n),
    cx: n.cx + dx,
    cy: n.cy + dy,
    textBox: shiftRect(n.textBox),
  }));
  const finalClusters = clusters.map((c) => ({ ...shiftRect(c), titleBox: shiftRect(c.titleBox) }));
  const finalEdges = edges.map((e) => ({
    ...e,
    points: e.points.map(shiftPoint),
    ...(e.label !== undefined ? { label: shiftRect(e.label) } : {}),
    ...(e.startLabel !== undefined ? { startLabel: shiftRect(e.startLabel) } : {}),
    ...(e.endLabel !== undefined ? { endLabel: shiftRect(e.endLabel) } : {}),
  }));

  let width = snap4(maxX + dx + MARGIN);
  let height = snap4(maxY + dy + MARGIN);

  // ---- legend, wrapped to the canvas width
  const legendItems = legendItemsFor(model, edges);
  let legend: FlowLegend | undefined;
  if (options.showLegend !== false && legendItems.length > 0) {
    const rowWidth = Math.max(width, LEGEND_MIN_ROW);
    const separatorY = height - 16;
    const eyebrowY = separatorY + 16;
    let x = MARGIN;
    let y = separatorY + 40;
    const items: Array<FlowLegendItem> = [];
    for (const item of legendItems) {
      const itemWidth = snap4(44 + estimateTextWidth(item.label, 9, 0.62) + 28);
      if (x > MARGIN && x + itemWidth > rowWidth - MARGIN + 28) {
        x = MARGIN;
        y += 28;
      }
      items.push({ ...item, x, y });
      x += itemWidth;
    }
    width = Math.max(width, snap4(Math.max(...items.map((i) => i.x + 44 + estimateTextWidth(i.label, 9, 0.62))) + MARGIN));
    height = snap4(y + 32);
    legend = { separatorY, eyebrowY, items };
  }

  const layout = {
    width,
    height,
    nodes: finalNodes,
    edges: finalEdges,
    clusters: finalClusters,
    ...(dividers.length > 0
      ? { dividers: dividers.map((d) => ({ ...d, from: shiftPoint(d.from), to: shiftPoint(d.to) })) }
      : {}),
    ...(bands.length > 0 ? { bands: bands.map((b) => ({ ...shiftRect(b), titleBox: shiftRect(b.titleBox) })) } : {}),
    legend,
  };
  // A state diagram's labels are packed closer, so there a spot near another line will do.
  const cramped = placed.squeezed ?? (model.kind === "flowchart" ? placed.misread : undefined);
  return Effect.succeed({ layout, crowded: short, ...(cramped !== undefined ? { cramped } : {}) });
};

// ---------------------------------------------------------------- state diagrams

const withRoomForLoops = (r: Rect, m: SelfLoopPlan["margins"]): Rect => {
  const overWidth = Math.max(0, m.north.breadth - r.width, m.south.breadth - r.width) / 2;
  const overHeight = Math.max(0, m.west.breadth - r.height, m.east.breadth - r.height) / 2;
  const [left, right] = [Math.max(m.west.depth, overWidth), Math.max(m.east.depth, overWidth)];
  const [above, below] = [Math.max(m.north.depth, overHeight), Math.max(m.south.depth, overHeight)];
  return { x: r.x - left, y: r.y - above, width: r.width + left + right, height: r.height + above + below };
};

const foldItems = (
  model: FlowchartModel,
  boxes: ReadonlyMap<string, Rect>,
  loops: ReadonlyMap<string, SelfLoopPlan>,
): ReadonlyArray<FoldItem> => {
  const holder = new Map<string, string | undefined>([
    ...model.nodes.map((n) => [n.id, n.cluster] as const),
    ...model.clusters.map((c) => [c.id, c.parent] as const),
    ...(model.regions ?? []).map((r) => [r.id, r.cluster] as const),
  ]);
  const top = (id: string): string => {
    const up = holder.get(id);
    return up === undefined ? id : top(up);
  };
  const groups = new Map<string, Array<string>>();
  for (const id of holder.keys()) groups.set(top(id), [...(groups.get(top(id)) ?? []), id]);
  return [...groups.values()].map((ids) => {
    const rects = ids.map((id) => {
      const r = boxes.get(id)!;
      const m = loops.get(id)?.margins;
      return m === undefined ? r : withRoomForLoops(r, m);
    });
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    const width = Math.max(...rects.map((r) => r.x + r.width)) - x;
    const height = Math.max(...rects.map((r) => r.y + r.height)) - y;
    return { ids, box: { x, y, width, height } };
  });
};

interface FlowOrder {
  /** Where each state, composite and region comes among the ones around it: as the flow meets them. */
  readonly rank: ReadonlyMap<string, number>;
  /** The transitions that close a cycle, by going back to a state on the way to the one they leave. */
  readonly backward: ReadonlySet<number>;
}

/**
 * Follows the transitions from the initial marker, depth first, so a cycle is entered where the
 * machine enters it. Left to itself ELK can break a cycle anywhere, and put the initial state
 * at the bottom, so it is handed the backward transitions turned round, which leaves it no
 * cycle to break.
 */
const flowOrder = (model: FlowchartModel): FlowOrder => {
  const holder = new Map<string, string | undefined>([
    ...model.nodes.map((n) => [n.id, n.region ?? n.cluster] as const),
    ...model.clusters.map((c) => [c.id, c.region ?? c.parent] as const),
    ...(model.regions ?? []).map((r) => [r.id, r.cluster] as const),
  ]);
  const pathTo = (id: string): ReadonlyArray<string> => {
    const up = holder.get(id);
    return up === undefined ? [id] : [...pathTo(up), id];
  };
  // A transition counts between the two things it joins inside the innermost container that holds both.
  const steps = model.edges.flatMap((e) => {
    if (e.note !== undefined || e.from === e.to) return [];
    const from = pathTo(e.from);
    const to = pathTo(e.to);
    const split = from.findIndex((id, i) => id !== to[i]);
    return [{ edge: e.index, from: from[split]!, to: to[split]! }];
  });
  const next = new Map<string, Array<string>>();
  for (const s of steps) next.set(s.from, [...(next.get(s.from) ?? []), s.to]);
  const entered = new Set(steps.map((s) => s.to));
  const starts = new Set(model.nodes.filter((n) => n.shape === "start").map((n) => n.id));
  const all = [...holder.keys()];
  const met = new Map<string, number>();
  const left = new Map<string, number>();
  const visit = (id: string): void => {
    if (met.has(id)) return;
    met.set(id, met.size);
    for (const to of next.get(id) ?? []) visit(to);
    left.set(id, left.size);
  };
  for (const id of all) if (starts.has(id)) visit(id);
  for (const id of all) if (!entered.has(id)) visit(id);
  for (const id of all) visit(id);
  // Only a state still being followed is left after the ones it led to.
  const backward = steps.filter((s) => left.get(s.from)! < left.get(s.to)!).map((s) => s.edge);
  return { rank: met, backward: new Set(backward) };
};

/** The line from a state to a note beside it. */
const NOTE_GAP = 28;

/**
 * Notes, each beside its state on the side it was asked for. In a chart that runs across,
 * where edges take the left and right sides, a right note goes below and a left one above.
 */
const notesBeside = (model: FlowchartModel): ReadonlyMap<string, BesideNode> =>
  new Map(
    model.edges
      .filter((e) => e.note !== undefined)
      .map((e) => [e.to, { anchor: e.from, edge: e.index, side: noteSide(model, e), gap: NOTE_GAP }]),
  );

const noteSide = (model: FlowchartModel, e: FlowEdge): BesideNode["side"] =>
  flowsAcross(model) ? (e.note === "left" ? "NORTH" : "SOUTH") : e.note === "left" ? "WEST" : "EAST";

/** The sides of a node its notes are on. */
const sidesWithNotes = (model: FlowchartModel, id: string): ReadonlySet<BesideNode["side"]> =>
  new Set(model.edges.filter((e) => e.note !== undefined && e.from === id).map((e) => noteSide(model, e)));

/**
 * Space between a region and the line after it. Regions are twice this apart, or further when
 * a labelled transition runs from one to the other, and then its label has the rest of the gap.
 */
const REGION_CLEAR = 20;

/**
 * The lines that part each composite's regions: one across the whole body where every region is
 * on one side of it or the other, then more within each part. A transition from one region to
 * another can put one below the other, so a line may run either way. Undefined if some regions
 * can't be parted.
 */
const regionDividers = (
  model: FlowchartModel,
  boxes: ReadonlyMap<string, Rect>,
): ReadonlyArray<RegionDivider> | undefined => {
  const out: Array<RegionDivider> = [];
  const part = (cluster: string, own: ReadonlyArray<Rect>, body: Rect): boolean => {
    if (own.length < 2) return true;
    const right = body.x + body.width;
    const foot = body.y + body.height;
    const byX = [...own].sort((a, b) => a.x - b.x);
    for (let i = 1; i < byX.length; i += 1) {
      const end = Math.max(...byX.slice(0, i).map((r) => r.x + r.width));
      if (end > byX[i]!.x) continue;
      const x = end + Math.min(REGION_CLEAR, (byX[i]!.x - end) / 2);
      out.push({ cluster, from: { x, y: body.y }, to: { x, y: foot } });
      return (
        part(cluster, byX.slice(0, i), { ...body, width: x - body.x }) &&
        part(cluster, byX.slice(i), { ...body, x, width: right - x })
      );
    }
    const byY = [...own].sort((a, b) => a.y - b.y);
    for (let i = 1; i < byY.length; i += 1) {
      const end = Math.max(...byY.slice(0, i).map((r) => r.y + r.height));
      if (end > byY[i]!.y) continue;
      const y = end + Math.min(REGION_CLEAR, (byY[i]!.y - end) / 2);
      out.push({ cluster, from: { x: body.x, y }, to: { x: right, y } });
      return (
        part(cluster, byY.slice(0, i), { ...body, height: y - body.y }) &&
        part(cluster, byY.slice(i), { ...body, y, height: foot - y })
      );
    }
    return false;
  };
  for (const c of model.clusters) {
    const own = (model.regions ?? []).flatMap((r) => (r.cluster === c.id ? (boxes.get(r.id) ?? []) : []));
    const b = boxes.get(c.id)!;
    const top = TITLE_BAND - 4;
    if (!part(c.id, own, { ...b, y: b.y + top, height: b.height - top })) return undefined;
  }
  return out;
};

// ---------------------------------------------------------------- main path

/**
 * Each node's main exit: the one edge out of it that the chart's main line follows. That is
 * a focal edge, else an edge on the way to a focal node or edge, else the edge that starts the
 * longest chain downstream, else the first in the source that doesn't end a state diagram. A
 * transition that goes back is never the main exit.
 */
const compareScores = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
};

const mainExits = (model: FlowchartModel, backward: ReadonlySet<number>): ReadonlySet<number> => {
  const forward = model.edges.filter(
    (e) => e.stroke !== "invisible" && e.from !== e.to && e.note === undefined && !backward.has(e.index),
  );
  const finals = new Set(model.nodes.filter((n) => n.shape === "end").map((n) => n.id));
  const out = new Map<string, Array<FlowEdge>>();
  for (const e of forward) out.set(e.from, [...(out.get(e.from) ?? []), e]);
  const focalNodes = new Set(model.nodes.filter((n) => n.role === "focal").map((n) => n.id));

  const reaches = new Map<string, boolean>();
  const reachesFocal = (id: string, seen: Set<string>): boolean => {
    const known = reaches.get(id);
    if (known !== undefined) return known;
    if (focalNodes.has(id)) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const result = (out.get(id) ?? []).some((e) => e.focal || reachesFocal(e.to, seen));
    seen.delete(id);
    reaches.set(id, result);
    return result;
  };
  const depths = new Map<string, number>();
  const depth = (id: string, seen: Set<string>): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const result = Math.max(0, ...(out.get(id) ?? []).map((e) => 1 + depth(e.to, seen)));
    seen.delete(id);
    depths.set(id, result);
    return result;
  };

  const main = new Set<number>();
  for (const [, edges] of out) {
    let best: FlowEdge | undefined;
    let bestScore: ReadonlyArray<number> = [];
    for (const e of edges) {
      const score = [e.focal ? 1 : 0, focalNodes.has(e.to) || reachesFocal(e.to, new Set()) ? 1 : 0, depth(e.to, new Set()), finals.has(e.to) ? 0 : 1];
      // Highest score wins; a tie keeps the edge written first.
      if (best === undefined || compareScores(score, bestScore) > 0) {
        best = e;
        bestScore = score;
      }
    }
    if (best !== undefined) main.add(best.index);
  }
  return main;
};

interface DecisionPort {
  readonly id: string;
  readonly edge: number;
  readonly side: "NORTH" | "SOUTH" | "EAST" | "WEST";
}

/**
 * A decision (diamond) with more than one exit sends its main exit out of the vertex that
 * faces along the flow and the others out of the side vertices, right (or below) first.
 */
const decisionPorts = (
  model: FlowchartModel,
  main: ReadonlySet<number>,
  direction: (typeof ELK_DIRECTION)[keyof typeof ELK_DIRECTION],
  loops: ReadonlyMap<string, SelfLoopPlan>,
): ReadonlyMap<string, ReadonlyArray<DecisionPort>> => {
  const ahead = ({ DOWN: "SOUTH", UP: "NORTH", RIGHT: "EAST", LEFT: "WEST" } as const)[direction];
  const sides =
    direction === "DOWN" || direction === "UP" ? (["EAST", "WEST"] as const) : (["SOUTH", "NORTH"] as const);
  const result = new Map<string, ReadonlyArray<DecisionPort>>();
  for (const n of model.nodes) {
    if (n.shape !== "diamond") continue;
    const exits = model.edges.filter(
      (e) => e.from === n.id && e.to !== n.id && e.stroke !== "invisible" && e.note === undefined,
    );
    if (exits.length < 2) continue;
    // A side that holds the node's self-loops or a note is theirs; with both taken, ELK picks the ports.
    const taken = new Set<string>([
      ...(loops.get(n.id)?.loops ?? []).map((l) => l.side.toUpperCase()),
      ...sidesWithNotes(model, n.id),
    ]);
    const free = sides.filter((side) => !taken.has(side));
    if (free.length === 0) continue;
    let k = 0;
    result.set(
      n.id,
      exits.map((e) => ({
        id: `${n.id}\u0000port${e.index}`,
        edge: e.index,
        side: main.has(e.index) ? ahead : free[k++ % free.length]!,
      })),
    );
  }
  // The classes that are kinds of one class share a triangle on it: their lines leave it as one
  // and part further on. So do the classes that implement one interface.
  if (model.kind === "class") {
    for (const fan of fansOf(model)) {
      const { from, stroke } = fan[0]!;
      const ports = fan.map((e): DecisionPort => ({ id: `${from}\u0000fan-${stroke}`, edge: e.index, side: ahead }));
      result.set(from, [...(result.get(from) ?? []), ...ports]);
    }
  }
  return result;
};

interface BesideNode {
  /** What it sits beside: a decision, or the state (or composite state) a note is about. */
  readonly anchor: string;
  readonly edge: number;
  readonly side: DecisionPort["side"];
  /** Length of the straight edge between the two. */
  readonly gap: number;
}

/**
 * Nodes drawn beside a decision, on its row: each one is reached only by a side exit of that
 * decision, leads nowhere and sits in the same subgraph, and no other exit leaves that side.
 * Others stay where ELK puts them. The gap leaves room for the exit's label.
 */
const besideNodes = (
  model: FlowchartModel,
  main: ReadonlySet<number>,
  ports: ReadonlyMap<string, ReadonlyArray<DecisionPort>>,
  labels: ReadonlyMap<number, ReturnType<typeof edgeLabelText>>,
): ReadonlyMap<string, BesideNode> => {
  const result = new Map<string, BesideNode>();
  for (const [decision, own] of ports) {
    const from = model.nodes.find((n) => n.id === decision)!;
    for (const pt of own) {
      if (main.has(pt.edge) || own.some((other) => other !== pt && other.side === pt.side)) continue;
      const e = model.edges.find((k) => k.index === pt.edge)!;
      const across = pt.side === "EAST" || pt.side === "WEST";
      const to = model.nodes.find((n) => n.id === e.to);
      // An edge to a composite state ends on a subgraph, which stays where ELK puts it.
      if (to === undefined) continue;
      const deadEnd =
        e.stroke !== "invisible" &&
        to.shape !== "diamond" &&
        to.cluster === from.cluster &&
        to.region === from.region &&
        model.edges.every((k) => k.index === e.index || (k.from !== to.id && k.to !== to.id));
      if (!deadEnd || result.has(to.id)) continue;
      const lbl = labels.get(e.index);
      const room = lbl === undefined ? 0 : across ? edgeLabelSize(lbl).width : EDGE_LABEL.height;
      result.set(to.id, { anchor: decision, edge: e.index, side: pt.side, gap: Math.max(BESIDE_GAP, snap4(room + 32)) });
    }
  }
  return result;
};

/** The shortest straight edge from a decision to a node beside it. */
const BESIDE_GAP = 64;

// ---------------------------------------------------------------- subgraph titles

interface Titled extends Rect {
  readonly titleBox: Rect;
}

/** Space between a subgraph's title and a line passing it: the view's 4px backing and a gap. */
const TITLE_CLEAR = 6;

/**
 * Moves each subgraph title along its band to where no edge passes behind it: the left corner,
 * else the right one, else the middle of the clear stretch nearest the left. With none, it stays left, its
 * backing covers the line, and `crowded` says how much wider the subgraph must be for the title
 * to fit to the right of every line.
 */
const placeTitles = <T extends Titled>(
  boxes: ReadonlyArray<T>,
  edges: ReadonlyArray<PositionedFlowEdge>,
): { readonly titled: ReadonlyArray<T>; readonly crowded: ReadonlyMap<T, number> } => {
  const crowded = new Map<T, number>();
  const segments = edges.flatMap((e) => e.points.slice(1).map((b, i) => ({ a: e.points[i]!, b })));
  const loopLabels = edges.flatMap((e) => (e.edge.from === e.edge.to && e.label !== undefined ? [e.label] : []));
  const titled = boxes.map((c) => {
    const t = c.titleBox;
    const clearAt = (x: number): boolean => {
      const r = { x: x - TITLE_CLEAR, y: t.y, width: t.width + 2 * TITLE_CLEAR, height: t.height };
      return !segments.some((sg) => crossesRect(sg.a, sg.b, r)) && !loopLabels.some((l) => rectsMeet(r, l));
    };
    const left = t.x;
    const right = c.x + c.width - TITLE_INSET - t.width;
    if (clearAt(left)) return c;
    if (right > left && clearAt(right)) return { ...c, titleBox: { ...t, x: right } };
    // The first clear stretch, with the title in its middle.
    let from: number | undefined;
    let to = left;
    for (let x = left + 4; x < right; x += 4) {
      if (clearAt(x)) {
        from ??= x;
        to = x;
      } else if (from !== undefined) break;
    }
    if (from !== undefined) return { ...c, titleBox: { ...t, x: (from + to) / 2 } };
    const band = { x: c.x, y: t.y, width: c.width, height: t.height };
    const lines = segments.filter((sg) => crossesRect(sg.a, sg.b, band)).map((sg) => Math.max(sg.a.x, sg.b.x));
    const lastLine = Math.min(c.x + c.width, Math.max(...lines, ...loopLabels.filter((l) => rectsMeet(l, band)).map((l) => l.x + l.width)));
    crowded.set(c, Math.max(4, lastLine + TITLE_CLEAR + t.width + TITLE_INSET - (c.x + c.width)));
    return c;
  });
  return { titled, crowded };
};

/** Bands with their titles placed, all made wider when the lines through one leave its title no room. */
const withTitles = (bands: ReadonlyArray<PositionedFlowBand>, edges: ReadonlyArray<PositionedFlowEdge>): ReadonlyArray<PositionedFlowBand> => {
  const { titled, crowded } = placeTitles(bands, edges);
  if (crowded.size === 0) return titled;
  const by = snap4(Math.max(...crowded.values()));
  return placeTitles(bands.map((b) => ({ ...b, width: b.width + by })), edges).titled;
};

// ---------------------------------------------------------------- edge labels

/**
 * Space between an edge label's backing and the line it labels. The backing pads the text by
 * 8px, so the text sits 10px from the line: the 6–10px the house style asks for, with the
 * backing clear of the widest stroke.
 */
const LABEL_GAP = 2;
/** Room around a label that no line may enter, so that its backing hides none of the stroke. */
const LINE_CLEAR = 1.5;

/** Room to leave between a label and another line over or under it, so it doesn't read as that line's. */
const LINE_ROOM = 8;

/** Room to leave over another line in a chart with bands, enough for that line's own label. */
const LINE_ROOM_BANDS = EDGE_LABEL.height + 2 * LABEL_GAP;

/** Space kept between an edge label's backing and a subgraph's border. */
const BORDER_CLEAR = 2;

export const ARROWHEAD = { length: 10, width: 8 };
/** A class diagram's marks: the triangle of "is a" and the diamond of "is part of". */
export const TRIANGLE = { length: 14, width: 12 };
export const DIAMOND = { length: 16, width: 8 };

export const headSize = (head: FlowHead): { readonly length: number; readonly width: number } =>
  head === "triangle" ? TRIANGLE : head === "diamond" || head === "diamondHollow" ? DIAMOND : ARROWHEAD;

const arrowheadBoxes = (e: PositionedFlowEdge): ReadonlyArray<Rect> => {
  const box = (tip: Point, before: Point, head: FlowHead): Rect => {
    const { length, width } = headSize(head);
    return vertical(tip, before)
      ? { x: tip.x - width / 2, y: before.y < tip.y ? tip.y - length : tip.y, width, height: length }
      : { x: before.x < tip.x ? tip.x - length : tip.x, y: tip.y - width / 2, width: length, height: width };
  };
  if (e.points.length < 2) return [];
  return [
    ...(e.edge.headEnd !== "none" ? [box(e.points.at(-1)!, e.points.at(-2)!, e.edge.headEnd)] : []),
    ...(e.edge.headStart !== "none" ? [box(e.points[0]!, e.points[1]!, e.edge.headStart)] : []),
  ];
};

/** How far a number is from the class its end of the line is on, and from the line and its mark. */
const END_LABEL_OFF = { node: 4, mark: 4, line: 4 } as const;
/** A number starts no further than this from the end of the line it is about. */
const END_LABEL_REACH = 24;

/**
 * Puts each number beside its end of the line. It goes next to the mark there, on the right of
 * a line that runs up or down or above one that runs across, or on the other side when that is
 * taken, or just past the mark on either side. Undefined when a number has no free place.
 * The labels on the lines are placed after the numbers, and keep off them.
 */
const withEndLabels = (
  edges: ReadonlyArray<PositionedFlowEdge>,
  nodes: ReadonlyArray<PositionedFlowNode>,
  titles: ReadonlyArray<Rect>,
): ReadonlyArray<PositionedFlowEdge> | undefined => {
  // Only the labels of lines from a class to itself are placed by now.
  const placed: Array<Rect> = edges.flatMap((e) => (e.label !== undefined && e.edge.from === e.edge.to ? [e.label] : []));
  const marks = edges.flatMap(arrowheadBoxes);
  const taken = (r: Rect): boolean =>
    placed.some((other) => rectsMeet(grown(other, LABEL_GAP), r)) ||
    nodes.some((n) => rectsMeet(n, r)) ||
    titles.some((t) => rectsMeet(t, r)) ||
    marks.some((m) => rectsMeet(m, r)) ||
    edges.some((e) => e.points.some((p, i) => i > 0 && crossesRect(e.points[i - 1]!, p, grown(r, LINE_CLEAR))));
  const at = (tip: Point, next: Point, head: FlowHead, text: string): PositionedEndLabel | undefined => {
    const width = Math.ceil(estimateTextWidth(text, END_LABEL.size, END_LABEL.advance));
    const { height } = END_LABEL;
    const mark = head === "none" ? { length: 0, width: 0 } : headSize(head);
    // Beside the mark, then past it and closer to the line, then a line of text further on.
    const past = mark.length + (head === "none" ? END_LABEL_OFF.node : END_LABEL_OFF.mark);
    const places = [
      { along: END_LABEL_OFF.node, aside: mark.width / 2 + END_LABEL_OFF.mark },
      ...(head === "none" ? [] : [{ along: past, aside: END_LABEL_OFF.line }]),
      { along: Math.min(past + height, END_LABEL_REACH - height), aside: END_LABEL_OFF.line },
    ];
    const spots: ReadonlyArray<PositionedEndLabel> = places.flatMap(({ along, aside }) =>
      vertical(tip, next)
        ? [tip.x + aside, tip.x - aside - width].map((x, i) => ({
            text, width, height, x, anchor: i === 0 ? "start" as const : "end" as const,
            y: next.y > tip.y ? tip.y + along : tip.y - along - height,
          }))
        : [tip.y - aside - height, tip.y + aside].map((y) => ({
            text, width, height, y, anchor: next.x > tip.x ? "start" as const : "end" as const,
            x: next.x > tip.x ? tip.x + along : tip.x - along - width,
          })),
    );
    const spot = spots.find((r) => !taken(r));
    if (spot !== undefined) placed.push(spot);
    return spot;
  };
  const out: Array<PositionedFlowEdge> = [];
  for (const e of edges) {
    if (e.points.length < 2 || (e.edge.startLabel === undefined && e.edge.endLabel === undefined)) {
      out.push(e);
      continue;
    }
    const startLabel = e.edge.startLabel !== undefined ? at(e.points[0]!, e.points[1]!, e.edge.headStart, e.edge.startLabel) : undefined;
    const endLabel = e.edge.endLabel !== undefined ? at(e.points.at(-1)!, e.points.at(-2)!, e.edge.headEnd, e.edge.endLabel) : undefined;
    if ((e.edge.startLabel !== undefined && startLabel === undefined) || (e.edge.endLabel !== undefined && endLabel === undefined)) return undefined;
    out.push({ ...e, ...(startLabel !== undefined ? { startLabel } : {}), ...(endLabel !== undefined ? { endLabel } : {}) });
  }
  return out;
};

const CORNER_RADIUS = 8;

export const roundedCorner = (before: Point, bend: Point, after: Point): { readonly from: Point; readonly to: Point } | undefined => {
  const lengthBefore = Math.hypot(before.x - bend.x, before.y - bend.y);
  const lengthAfter = Math.hypot(after.x - bend.x, after.y - bend.y);
  const radius = Math.min(CORNER_RADIUS, lengthBefore / 2, lengthAfter / 2);
  if (radius < 0.5) return undefined;
  const toward = (p: Point, length: number): Point => ({
    x: bend.x + ((p.x - bend.x) / length) * radius,
    y: bend.y + ((p.y - bend.y) / length) * radius,
  });
  return { from: toward(before, lengthBefore), to: toward(after, lengthAfter) };
};

const roundedCornerBoxes = (e: PositionedFlowEdge): ReadonlyArray<Rect> =>
  e.points.slice(1, -1).flatMap((bend, i) => {
    const corner = roundedCorner(e.points[i]!, bend, e.points[i + 2]!);
    if (corner === undefined) return [];
    const { from, to } = corner;
    const curve = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
      return { x: a * from.x + b * bend.x + c * to.x, y: a * from.y + b * bend.y + c * to.y };
    });
    return curve.slice(1).map((q, k) => {
      const p = curve[k]!;
      return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) };
    });
  });

const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

const holds = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

const rectsMeet = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Places each edge label beside its own line, LABEL_GAP away, never on it: next to its
 * longest segment first, as near that segment's middle as it fits (its own middle stays on the
 * segment), to the right of a vertical run or above a horizontal one before the other side. A
 * spot must keep off every node, subgraph title, label already placed and line. Best is one that
 * also hides no part of a line or a subgraph's border, and either sits right over its own line or
 * has no other line just over it or in the `roomUnder` it. Next is one that only hides nothing,
 * then one that hides no border. The lines between a composite state's regions count as lines too.
 * A label left without a good spot by the ones before it is placed first on another try. Names the
 * first edge whose label has no spot at all, if any.
 */
const placeEdgeLabels = (
  edges: ReadonlyArray<PositionedFlowEdge>,
  nodes: ReadonlyArray<PositionedFlowNode>,
  clusters: ReadonlyArray<Titled>,
  dividers: ReadonlyArray<RegionDivider>,
  roomUnder: number,
  numbers: ReadonlyArray<Rect> = [],
): { readonly edges: ReadonlyArray<PositionedFlowEdge>; readonly unplaced?: number; readonly squeezed?: number; readonly misread?: number } => {
  const segments = edges.flatMap((e) => e.points.slice(1).map((b, i) => ({ a: e.points[i]!, b })));
  const isLoop = (e: PositionedFlowEdge): boolean => e.edge.from === e.edge.to;
  // Self-loop labels were placed with their loops.
  const fixed: ReadonlyArray<Rect> = [
    ...nodes,
    ...edges.flatMap(arrowheadBoxes),
    ...clusters.map((c) => c.titleBox),
    ...edges.flatMap((e) => (e.label !== undefined && isLoop(e) ? [e.label] : [])),
    ...numbers.map((r) => grown(r, LABEL_GAP)),
  ];

  const corners = edges.flatMap(roundedCornerBoxes);

  const fits = (r: Rect, placed: ReadonlyArray<Rect>): boolean =>
    !fixed.some((b) => rectsMeet(r, b)) &&
    !placed.some((b) => rectsMeet(r, b)) &&
    !segments.some((sg) => crossesRect(sg.a, sg.b, r)) &&
    !dividers.some((d) => crossesRect(d.from, d.to, r));

  // A label's backing would blank out a border it sat on, or run right up to one.
  const offBorders = (r: Rect): boolean => {
    const clear = grown(r, BORDER_CLEAR);
    return clusters.every((c) => !rectsMeet(clear, c) || holds(c, clear));
  };

  const hidesNoLine = (r: Rect): boolean => {
    const clear = grown(r, LINE_CLEAR);
    return !corners.some((b) => rectsMeet(r, b)) && !segments.some((sg) => crossesRect(sg.a, sg.b, clear));
  };

  const lineIn = (e: PositionedFlowEdge, strip: Rect): boolean =>
    e.points.slice(1).some((b, i) => horizontal(e.points[i]!, b) && crossesRect(e.points[i]!, b, strip));
  const under = (r: Rect, room: number): Rect => ({ ...r, y: r.y + r.height, height: room });
  const above = (r: Rect, room: number): Rect => ({ ...r, y: r.y - room, height: room });
  const middle = (r: Rect): Rect => ({ ...r, x: r.x + r.width / 2 - 1, width: 2 });
  // Just over or just under another line, a label reads as that line's, unless its own runs right
  // under its middle.
  const readsAsAnothers = (e: PositionedFlowEdge, r: Rect): boolean =>
    !lineIn(e, under(middle(r), 2 * LABEL_GAP)) &&
    edges.some((o) => o !== e && (lineIn(o, under(r, roomUnder)) || lineIn(o, above(r, LINE_ROOM))));

  const spotFor = (e: PositionedFlowEdge, accept: (r: Rect) => boolean): Rect | undefined => {
    const { width: w, height: h } = e.label!;
    const own = e.points
      .slice(1)
      .map((b, i) => ({ a: e.points[i]!, b }))
      .sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y));
    for (const { a, b } of own) {
      const along = vertical(a, b);
      const lo = along ? Math.min(a.y, b.y) : Math.min(a.x, b.x);
      const hi = along ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
      const mid = (lo + hi) / 2;
      // A label may slide until its middle reaches either end, so a short run can carry a long label.
      const reach = (hi - lo) / 2;
      for (let step = 0; step <= reach; step += 4) {
        for (const shift of step === 0 ? [0] : [step, -step]) {
          const c = mid + shift;
          const spots: ReadonlyArray<Rect> = along
            ? [
                { x: a.x + LABEL_GAP, y: c - h / 2, width: w, height: h },
                { x: a.x - LABEL_GAP - w, y: c - h / 2, width: w, height: h },
              ]
            : [
                { x: c - w / 2, y: a.y - LABEL_GAP - h, width: w, height: h },
                { x: c - w / 2, y: a.y + LABEL_GAP, width: w, height: h },
              ];
          for (const spot of spots) if (accept(spot)) return spot;
        }
      }
    }
    return undefined;
  };

  interface Try {
    readonly spots: ReadonlyMap<number, Rect>;
    /** The first label with no spot off every border and line, and the first with no spot. */
    readonly squeezed?: number;
    readonly unplaced?: number;
    /** The first label whose only good spots read as another line's. */
    readonly misread?: number;
  }
  const labelled = edges.filter((e) => e.label !== undefined && !isLoop(e));
  const place = (order: ReadonlyArray<PositionedFlowEdge>): Try => {
    const spots = new Map<number, Rect>();
    let squeezed: number | undefined;
    let misread: number | undefined;
    for (const e of order) {
      const placed = [...spots.values()];
      const good = (r: Rect): boolean => offBorders(r) && hidesNoLine(r) && fits(r, placed);
      let spot = spotFor(e, (r) => good(r) && !readsAsAnothers(e, r));
      if (spot === undefined) {
        spot = spotFor(e, good);
        if (spot !== undefined) misread ??= e.edge.index;
      }
      if (spot === undefined) {
        squeezed ??= e.edge.index;
        spot = spotFor(e, (r) => offBorders(r) && fits(r, placed)) ?? spotFor(e, (r) => fits(r, placed));
      }
      if (spot === undefined) return { spots, squeezed: squeezed!, unplaced: e.edge.index };
      spots.set(e.edge.index, spot);
    }
    return { spots, ...(squeezed !== undefined ? { squeezed } : {}), ...(misread !== undefined ? { misread } : {}) };
  };

  let best = place(labelled);
  const first: Array<number> = [];
  // A label with no spot at all is the one to help, over one that only sits on a border. Each
  // label is helped once, so this ends.
  const toHelp = (tried: Try): number | undefined => tried.unplaced ?? tried.squeezed;
  for (let stuck = toHelp(best); stuck !== undefined && !first.includes(stuck); ) {
    first.unshift(stuck);
    const rank = (e: PositionedFlowEdge): number => (first.includes(e.edge.index) ? first.indexOf(e.edge.index) : first.length);
    const next = place([...labelled].sort((a, b) => rank(a) - rank(b)));
    if (toHelp(next) === undefined || (best.unplaced !== undefined && next.unplaced === undefined)) best = next;
    stuck = toHelp(next);
  }
  if (best.unplaced !== undefined) return { edges, unplaced: best.unplaced };
  return {
    edges: edges.map((e) => {
      const spot = best.spots.get(e.edge.index);
      return spot === undefined ? e : { ...e, label: { ...e.label!, x: spot.x, y: spot.y } };
    }),
    ...(best.squeezed !== undefined ? { squeezed: best.squeezed } : {}),
    ...(best.misread !== undefined ? { misread: best.misread } : {}),
  };
};

// ---------------------------------------------------------------- jog straightening

/** A bend next to a node shorter than this is straightened out, when there's room to. */
const JOG = 16;

/**
 * ELK sometimes leaves a route a short sideways step just after it leaves a node, or just
 * before it arrives, where two neighbouring attach points didn't line up. Each such step is
 * removed by sliding that end of the route along the node's side, when the new attach point
 * stays clear of the side's corners and of the node's other attach points, and the straightened
 * line stays clear of other nodes, edges and labels, and out of every subgraph the route was
 * clear of.
 */
const straightenEndJogs = (
  model: FlowchartModel,
  routes: Map<number, Array<Point>>,
  ends: ReadonlyMap<string, PositionedFlowNode>,
  nodes: ReadonlyArray<PositionedFlowNode>,
  frames: ReadonlyArray<Rect>,
  labelRects: ReadonlyArray<Rect>,
): void => {
  const tryStart = (index: number, pts: ReadonlyArray<Point>, n: PositionedFlowNode, other: string): ReadonlyArray<Point> | undefined => {
    if (pts.length < 4) return undefined;
    const [p0, p1, p2, p3] = pts as [Point, Point, Point, Point];
    const alongX = vertical(p0, p1) && horizontal(p1, p2) && vertical(p2, p3);
    const alongY = horizontal(p0, p1) && vertical(p1, p2) && horizontal(p2, p3);
    if (!alongX && !alongY) return undefined;
    const step = alongX ? p2.x - p1.x : p2.y - p1.y;
    if (Math.abs(step) >= JOG || Math.abs(step) < 1e-6) return undefined;
    const moved = alongX ? { x: p0.x + step, y: p0.y } : { x: p0.x, y: p0.y + step };
    // The new attach point stays on the same side, clear of its corners.
    if (alongX ? moved.x < n.x + 6 || moved.x > n.x + n.width - 6 : moved.y < n.y + 6 || moved.y > n.y + n.height - 6) {
      return undefined;
    }
    // ...and 12px from every other edge's end on that side.
    for (const [k, r] of routes) {
      if (k === index || r.length === 0) continue;
      for (const q of [r[0]!, r[r.length - 1]!]) {
        const sameSide = alongX ? Math.abs(q.y - p0.y) < 0.5 : Math.abs(q.x - p0.x) < 0.5;
        if (sameSide && (alongX ? Math.abs(q.x - moved.x) : Math.abs(q.y - moved.y)) < 12) return undefined;
      }
    }
    // The straightened line keeps off other nodes, labels and edges.
    for (const m of nodes) {
      if (m.node.id !== n.node.id && m.node.id !== other && crossesRect(moved, p3, m)) return undefined;
    }
    if (labelRects.some((r) => crossesRect(moved, p3, r))) return undefined;
    if (frames.some((r) => crossesRect(moved, p3, r) && !crossesRect(p0, p1, r) && !crossesRect(p2, p3, r))) return undefined;
    for (const [k, r] of routes) {
      if (k === index) continue;
      for (let i = 1; i < r.length; i += 1) if (runsAlongside(moved, p3, r[i - 1]!, r[i]!, 6)) return undefined;
    }
    return [moved, ...pts.slice(3)];
  };

  // The lines of a fan leave their class at one point, so only their far ends slide.
  const fanned = new Set(fansOf(model).flatMap((fan) => fan.map((e) => e.index)));
  for (const e of model.edges) {
    const pts = routes.get(e.index);
    if (pts === undefined) continue;
    const from = ends.get(e.from)!;
    const to = ends.get(e.to)!;
    const start = fanned.has(e.index) ? undefined : tryStart(e.index, pts, from, e.to);
    if (start !== undefined) routes.set(e.index, [...start]);
    const current = routes.get(e.index)!;
    const end = tryStart(e.index, [...current].reverse(), to, e.from);
    if (end !== undefined) routes.set(e.index, [...end].reverse());
  }
};

// ---------------------------------------------------------------- fans

const along = (points: ReadonlyArray<Point>): ReadonlyArray<{ readonly a: Point; readonly b: Point; readonly from: number; readonly to: number }> => {
  let from = 0;
  return points.slice(1).map((b, i) => {
    const a = points[i]!;
    const to = from + Math.hypot(b.x - a.x, b.y - a.y);
    const run = { a, b, from, to };
    from = to;
    return run;
  });
};

/** How far two routes from one point are the same line. */
const sharedStart = (a: ReadonlyArray<Point>, b: ReadonlyArray<Point>): number => {
  const [runsA, runsB] = [along(a), along(b)];
  let shared = 0;
  for (let i = 0; i < Math.min(runsA.length, runsB.length); i += 1) {
    const [p, q] = [runsA[i]!, runsB[i]!];
    const [lengthP, lengthQ] = [p.to - p.from, q.to - q.from];
    const sameWay = lengthP > 0 && lengthQ > 0 && Math.abs((p.b.x - p.a.x) / lengthP - (q.b.x - q.a.x) / lengthQ) < 1e-6 && Math.abs((p.b.y - p.a.y) / lengthP - (q.b.y - q.a.y) / lengthQ) < 1e-6;
    if (!sameWay) break;
    shared += Math.min(lengthP, lengthQ);
    if (Math.abs(lengthP - lengthQ) > 1e-6) break;
  }
  return shared;
};

/**
 * ELK draws a fan as one line that branches, and now and then two of its branches part and
 * meet again further on. The one that comes back takes the other's way there, so that the fan
 * stays a tree.
 */
const untangleFans = (model: FlowchartModel, routes: Map<number, Array<Point>>): void => {
  /** `b` led along `a` as far as the last place it comes back to `a`, or undefined when it doesn't. */
  const rejoined = (a: ReadonlyArray<Point>, b: ReadonlyArray<Point>): Array<Point> | undefined => {
    const parted = sharedStart(a, b) + 0.5;
    const runsA = along(a).filter((r) => r.to > parted);
    const last = along(b)
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.to > parted)
      .flatMap(({ r, i }) =>
        runsA.flatMap((t) => {
          const axis = vertical(r.a, r.b) && vertical(t.a, t.b) && Math.abs(r.a.x - t.a.x) < 0.5 ? "y" : horizontal(r.a, r.b) && horizontal(t.a, t.b) && Math.abs(r.a.y - t.a.y) < 0.5 ? "x" : undefined;
          if (axis === undefined) return [];
          // Only the part of each after they parted counts.
          const clip = (run: typeof r): readonly [number, number] => {
            const length = run.to - run.from;
            const start = run.a[axis] + ((run.b[axis] - run.a[axis]) * Math.max(0, parted - run.from)) / length;
            return [Math.min(start, run.b[axis]), Math.max(start, run.b[axis])];
          };
          const [low, high] = [Math.max(clip(r)[0], clip(t)[0]), Math.min(clip(r)[1], clip(t)[1])];
          if (high - low <= 1) return [];
          // The end of the shared stretch that `b` reaches last.
          const at = r.b[axis] > r.a[axis] ? high : low;
          return [{ i, t, meet: axis === "x" ? { x: at, y: r.a.y } : { x: r.a.x, y: at } }];
        }),
      )
      .at(-1);
    if (last === undefined) return undefined;
    const led = [...a.slice(0, a.indexOf(last.t.a) + 1), last.meet, ...b.slice(last.i + 1)];
    return [...simplified(led.filter((p, i) => i === 0 || Math.hypot(p.x - led[i - 1]!.x, p.y - led[i - 1]!.y) > 1e-6))];
  };
  for (const fan of fansOf(model)) {
    for (let pass = 0; pass < fan.length; pass += 1) {
      let changed = false;
      for (const b of fan) {
        for (const a of fan) {
          const [routeA, routeB] = [routes.get(a.index), routes.get(b.index)];
          if (a === b || routeA === undefined || routeB === undefined || routeA.length < 2 || routeB.length < 2) continue;
          const led = rejoined(routeA, routeB);
          if (led === undefined) continue;
          routes.set(b.index, led);
          changed = true;
        }
      }
      if (!changed) break;
    }
  }
};

// ---------------------------------------------------------------- self-loops

type LoopSide = "east" | "west" | "south" | "north";

interface PlannedLoop {
  readonly index: number;
  readonly side: LoopSide;
  /** Nesting level on its side: 0 is the innermost loop. */
  readonly level: number;
  readonly label?: { readonly width: number; readonly height: number } | undefined;
}

interface SelfLoopPlan {
  readonly loops: ReadonlyArray<PlannedLoop>;
  /**
   * Room each side's loops and labels need: how far out from the node (depth), and how long a
   * stretch of the side, centered on the node (breadth).
   */
  readonly margins: Readonly<Record<LoopSide, { readonly depth: number; readonly breadth: number }>>;
  /** More loops than the node's side can hold apart. */
  readonly overflow: boolean;
}

/** Half the gap between a loop's two legs, and how far it reaches out from the node, by level. */
const loopSpread = (level: number): number => 8 + 8 * level;
const loopReach = (level: number): number => 24 + 12 * level;
/** A composite state is at least this big: a title band and one marker in its padding. */
const SMALLEST_COMPOSITE = { width: CLUSTER_PAD * 2 + START_SIZE, height: TITLE_BAND + START_SIZE + CLUSTER_PAD } as const;
const LOOP_LABEL_GAP = 6;
const LOOP_LABEL_STEP = EDGE_LABEL.height + 4;

/**
 * Where each node's self-loops go. Loops leave the sides that run along the flow (east, then
 * west, in a top-down chart; south, then north, across), alternating, and nest outward on each
 * side. Labels stack beside the outermost loop on their side.
 */
const planSelfLoops = (
  model: FlowchartModel,
  sized: ReadonlyMap<string, SizedNode>,
  labels: ReadonlyMap<number, ReturnType<typeof edgeLabelText>>,
): ReadonlyMap<string, SelfLoopPlan> => {
  const across = flowsAcross(model);
  const plans = new Map<string, SelfLoopPlan>();
  for (const n of [...model.nodes, ...model.clusters]) {
    const own = model.edges.filter((e) => e.from === n.id && e.to === n.id && e.stroke !== "invisible");
    if (own.length === 0) continue;
    // A side with a note on it is taken; the normalizer turns down a node with none left.
    const noted = sidesWithNotes(model, n.id);
    const sides = (across ? (["south", "north"] as const) : (["east", "west"] as const)).filter(
      (side) => !noted.has(side.toUpperCase() as BesideNode["side"]),
    );
    const s = sized.get(n.id) ?? SMALLEST_COMPOSITE;
    const planned: Array<PlannedLoop> = own.map((e, i) => {
      const lbl = labels.get(e.index);
      return {
        index: e.index,
        side: sides[i % sides.length]!,
        level: Math.floor(i / sides.length),
        ...(lbl !== undefined ? { label: edgeLabelSize(lbl) } : {}),
      };
    });
    const room = (side: LoopSide): { readonly depth: number; readonly breadth: number } => {
      const alongFlow = side === "east" || side === "west";
      const sideLength = alongFlow ? s.height : s.width;
      const onSide = planned.filter((l) => l.side === side);
      if (onSide.length === 0) return { depth: 0, breadth: sideLength };
      const reach = loopReach(Math.max(...onSide.map((l) => l.level)));
      const withLabel = onSide.filter((l) => l.label !== undefined);
      if (withLabel.length === 0) return { depth: reach + 4, breadth: sideLength };
      const stack = withLabel.length * LOOP_LABEL_STEP;
      const widest = Math.max(...withLabel.map((l) => l.label!.width));
      return alongFlow
        ? { depth: reach + LOOP_LABEL_GAP + widest + 4, breadth: Math.max(sideLength, stack) }
        : { depth: reach + LOOP_LABEL_GAP + stack + 4, breadth: Math.max(sideLength, widest) };
    };
    const span = across ? s.width : s.height;
    const deepest = Math.max(...planned.map((l) => l.level));
    plans.set(n.id, {
      loops: planned,
      margins: { north: room("north"), west: room("west"), south: room("south"), east: room("east") },
      overflow: loopSpread(deepest) > span / 2 - 4,
    });
  }
  return plans;
};

/** The routes and label boxes of one node's self-loops, around the node as placed. */
const drawSelfLoops = (
  n: PositionedFlowNode,
  plan: SelfLoopPlan,
): ReadonlyArray<{ readonly index: number; readonly points: ReadonlyArray<Point>; readonly label?: Rect | undefined }> => {
  const out: Array<{ readonly index: number; readonly points: ReadonlyArray<Point>; readonly label?: Rect | undefined }> = [];
  const labelSlot = new Map<LoopSide, number>();
  for (const side of ["east", "west", "south", "north"] as const) {
    const onSide = plan.loops.filter((l) => l.side === side);
    if (onSide.length === 0) continue;
    const outer = loopReach(Math.max(...onSide.map((l) => l.level)));
    const labelled = onSide.filter((l) => l.label !== undefined);
    // Labels stack in a column (east, west) or a row of lines (south, north) past the outermost loop.
    let stackStart: number;
    if (side === "east" || side === "west") {
      stackStart = n.cy - (labelled.length * LOOP_LABEL_STEP - 4) / 2;
    } else {
      stackStart = 0;
    }
    labelSlot.set(side, 0);
    for (const l of onSide) {
      const a = loopSpread(l.level);
      const d = loopReach(l.level);
      let raw: Array<Point>;
      if (side === "east") {
        const x = n.x + n.width;
        raw = [{ x, y: n.cy - a }, { x: x + d, y: n.cy - a }, { x: x + d, y: n.cy + a }, { x, y: n.cy + a }];
      } else if (side === "west") {
        const x = n.x;
        raw = [{ x, y: n.cy + a }, { x: x - d, y: n.cy + a }, { x: x - d, y: n.cy - a }, { x, y: n.cy - a }];
      } else if (side === "south") {
        const y = n.y + n.height;
        raw = [{ x: n.cx + a, y }, { x: n.cx + a, y: y + d }, { x: n.cx - a, y: y + d }, { x: n.cx - a, y }];
      } else {
        const y = n.y;
        raw = [{ x: n.cx - a, y }, { x: n.cx - a, y: y - d }, { x: n.cx + a, y: y - d }, { x: n.cx + a, y }];
      }
      const points = clipToOutlines(raw, n, n);
      let label: Rect | undefined;
      if (l.label !== undefined) {
        const slot = labelSlot.get(side)!;
        labelSlot.set(side, slot + 1);
        const { width, height } = l.label;
        if (side === "east") {
          label = { x: n.x + n.width + outer + LOOP_LABEL_GAP, y: stackStart + slot * LOOP_LABEL_STEP, width, height };
        } else if (side === "west") {
          label = { x: n.x - outer - LOOP_LABEL_GAP - width, y: stackStart + slot * LOOP_LABEL_STEP, width, height };
        } else if (side === "south") {
          label = { x: n.cx - width / 2, y: n.y + n.height + outer + LOOP_LABEL_GAP + slot * LOOP_LABEL_STEP, width, height };
        } else {
          label = { x: n.cx - width / 2, y: n.y - outer - LOOP_LABEL_GAP - height - slot * LOOP_LABEL_STEP, width, height };
        }
      }
      out.push({ index: l.index, points, ...(label !== undefined ? { label } : {}) });
    }
  }
  return out;
};

/**
 * Moves an end of an orthogonal route from ELK's bounding box onto the drawn outline, along
 * the route's own first (or last) segment, so the segment stays horizontal or vertical. The
 * point where that line crosses the node's center line is always inside the shape, so a
 * bisection between it and the box edge finds the outline.
 */
const pushOntoOutline = (end: Point, next: Point, n: PositionedFlowNode): Point => {
  const vertical = Math.abs(end.x - next.x) < 1e-6;
  const inner = vertical
    ? { x: Math.min(n.x + n.width - 0.5, Math.max(n.x + 0.5, end.x)), y: n.cy }
    : { x: n.cx, y: Math.min(n.y + n.height - 0.5, Math.max(n.y + 0.5, end.y)) };
  const outer = vertical ? { x: inner.x, y: end.y } : { x: end.x, y: inner.y };
  if (insideShape(n, outer)) return outer;
  let lo = outer;
  let hi = inner;
  for (let i = 0; i < 40; i += 1) {
    const mid = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2 };
    if (insideShape(n, mid)) hi = mid;
    else lo = mid;
  }
  return hi;
};

/** Puts both ends of a route on the outlines the view draws. */
const clipToOutlines = (
  raw: ReadonlyArray<Point>,
  from: PositionedFlowNode,
  to: PositionedFlowNode,
): ReadonlyArray<Point> => {
  if (raw.length < 2) {
    return [outlinePoint(from, { x: to.cx, y: to.cy }), outlinePoint(to, { x: from.cx, y: from.cy })];
  }
  const out = [...raw];
  out[0] = pushOntoOutline(out[0]!, out[1]!, from);
  out[out.length - 1] = pushOntoOutline(out[out.length - 1]!, out[out.length - 2]!, to);
  return out;
};

/**
 * The kinds of shape a flowchart's legend names, in legend order: the shape each is drawn as,
 * and the shapes that count as that kind.
 */
const SHAPE_KINDS: ReadonlyArray<{ readonly label: string; readonly glyph: FlowShape; readonly shapes: ReadonlyArray<FlowShape> }> = [
  { label: "Start / end", glyph: "stadium", shapes: ["stadium", "circle", "doublecircle"] },
  { label: "Step", glyph: "rect", shapes: ["rect", "round"] },
  { label: "Decision", glyph: "diamond", shapes: ["diamond"] },
  { label: "Data store", glyph: "cylinder", shapes: ["cylinder"] },
  { label: "Subroutine", glyph: "subroutine", shapes: ["subroutine"] },
  { label: "Preparation", glyph: "hexagon", shapes: ["hexagon"] },
];

/** The same for a state diagram. */
const STATE_KINDS: typeof SHAPE_KINDS = [
  { label: "Initial", glyph: "start", shapes: ["start"] },
  { label: "Final", glyph: "end", shapes: ["end"] },
  // A state's corners would make a pill of a glyph this small.
  { label: "State", glyph: "rect", shapes: ["round"] },
  { label: "Choice", glyph: "diamond", shapes: ["diamond"] },
  { label: "Fork / join", glyph: "bar", shapes: ["bar"] },
  { label: "Note", glyph: "note", shapes: ["note"] },
];

/** What each of a class diagram's lines says, by the mark it ends in and whether it is dashed. */
const RELATIONS: ReadonlyArray<{ readonly head: FlowHead; readonly dashed: boolean; readonly label: string }> = [
  { head: "triangle", dashed: false, label: "Inheritance" },
  { head: "triangle", dashed: true, label: "Realization" },
  { head: "diamond", dashed: false, label: "Composition · owns" },
  { head: "diamondHollow", dashed: false, label: "Aggregation · has" },
  { head: "open", dashed: false, label: "Association" },
  { head: "open", dashed: true, label: "Dependency · uses" },
  { head: "none", dashed: false, label: "Link" },
  { head: "none", dashed: true, label: "Dashed link" },
];

const classLegendItems = (model: FlowchartModel): ReadonlyArray<Omit<FlowLegendItem, "x" | "y">> => {
  const lines = model.edges.filter((e) => e.note === undefined);
  const drawn = (r: (typeof RELATIONS)[number]): boolean =>
    lines.some((e) => (e.stroke === "dotted") === r.dashed && [e.headStart, e.headEnd].some((h) => h === r.head) && (r.head !== "none" || e.headStart === e.headEnd));
  const kinds = RELATIONS.filter(drawn);
  return [
    ...(model.nodes.some((n) => n.role === "focal") ? [{ kind: "focal-node" as const, label: "Focal class" }] : []),
    // A plain line needs no telling apart unless there are other kinds beside it.
    ...(kinds.some((k) => k.head !== "none") ? kinds.map((k) => ({ kind: "relation" as const, head: k.head, dashed: k.dashed, label: k.label })) : []),
    ...(lines.some((e) => e.focal) ? [{ kind: "focal-edge" as const, label: "Focal relation" }] : []),
    ...(model.nodes.some((n) => n.shape === "note") ? [{ kind: "shape" as const, shape: "note" as const, label: "Note" }] : []),
  ];
};

const legendItemsFor = (model: FlowchartModel, edges: ReadonlyArray<PositionedFlowEdge>): ReadonlyArray<Omit<FlowLegendItem, "x" | "y">> => {
  if (model.kind === "class") return classLegendItems(model);
  const state = model.kind === "state";
  const visible = model.edges.filter((e) => e.stroke !== "invisible" && e.note === undefined);
  const items: Array<Omit<FlowLegendItem, "x" | "y">> = [];
  // The shape tells the reader what kind of step it is, so the legend names each kind used;
  // with only one kind there is nothing to tell apart.
  const kinds = (state ? STATE_KINDS : SHAPE_KINDS).filter((k) => model.nodes.some((n) => k.shapes.includes(n.shape)));
  if (kinds.length > 1) for (const k of kinds) items.push({ kind: "shape", shape: k.glyph, label: k.label });
  const staged = (stage: FlowNode["stage"]): boolean => model.nodes.some((n) => n.stage === stage && n.role === "backend");
  if (staged("side")) items.push({ kind: "shape", shape: "rect", stage: "side", label: "Side state" });
  if (staged("outcome")) items.push({ kind: "shape", shape: "rect", stage: "outcome", label: "Outcome" });
  const storesNamed = kinds.some((k) => k.glyph === "cylinder") && model.nodes.every((n) => n.role !== "store" || n.shape === "cylinder");
  if (model.nodes.some((n) => n.role === "focal")) items.push({ kind: "focal-node", label: state ? "Focal state" : "Focal step" });
  if (!storesNamed && model.nodes.some((n) => n.role === "store")) items.push({ kind: "store", label: "Data store" });
  const back = new Set(edges.filter((e) => e.back).map((e) => e.edge.index));
  const plain = visible.filter((e) => e.stroke === "normal" && !e.focal && !back.has(e.index));
  if (plain.length > 0 && plain.length < visible.length) items.push({ kind: "link", label: state ? "Transition" : "Flow" });
  if (visible.some((e) => back.has(e.index))) items.push({ kind: "back", label: "Goes back" });
  if (visible.some((e) => e.stroke === "dotted" && !e.focal)) items.push({ kind: "dotted", label: "Dotted link" });
  if (visible.some((e) => e.stroke === "thick" && !e.focal)) items.push({ kind: "thick", label: "Thick link" });
  if (visible.some((e) => e.focal)) items.push({ kind: "focal-edge", label: "Focal path" });
  return items;
};
