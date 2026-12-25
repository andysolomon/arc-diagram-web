import type { ErLayout, PositionedEntity, PositionedRelationship } from "./diagrams/er/layout.ts";
import type { ErModel } from "./diagrams/er/model.ts";
import {
  insideShape,
  outlinePoint,
  type FlowchartLayout,
  type Point,
  type PositionedFlowCluster,
  type PositionedFlowEdge,
  type PositionedFlowNode,
  type Rect,
} from "./diagrams/flowchart/layout.ts";
import type { FlowchartModel } from "./diagrams/flowchart/model.ts";
import { estimateTextWidth, round4, snap4 } from "./diagrams/shared/text.ts";
import { growGroup, NO_PAD, SIDES, type Drawing } from "./group-resize.ts";
import type { PadAnnotation, PinAnnotation } from "./positions.ts";

/**
 * Pinned positions, applied after the automatic layout.
 *
 * The automatic layout (ELK) never sees a pin, so a node nobody moved is drawn exactly where it
 * was before. A pin is the centre of its node in the frame of that layout, whose corner is the
 * corner of everything ELK drew, less the margin. That frame does not depend on where the pinned
 * nodes are, so dragging one out past the top or the left changes no number but its own: the
 * picture is moved back inside the canvas afterwards, and `offset` says by how much.
 *
 * Each pass moves the pinned nodes, moves an unpinned node that a pinned one now covers to the
 * nearest clear spot, redraws the lines that touch a moved node as elbows between facing sides,
 * fits each subgraph around its members again, puts the labels of the redrawn lines beside
 * them, moves the sides of the subgraphs the user has resized (see `group-resize.ts`), and sizes
 * the canvas.
 */

/** How far out the sides of a group are, from where the automatic layout draws them. */
export interface GroupSize {
  /** Where they are now. */
  readonly pad: PadAnnotation;
  /** The furthest in they can go, which is around the contents. */
  readonly least: PadAnnotation;
}

export interface PinnedLayout<L> {
  readonly layout: L;
  /** Add this to a pinned position to get where it is drawn on the canvas. */
  readonly offset: Point;
  /** The pins that were applied, by node or entity id. */
  readonly pins: Readonly<Record<string, PinAnnotation>>;
  /** The pins that were not: for a name nothing has, or for something that is always placed automatically. */
  readonly ignored: ReadonlyArray<{ readonly id: string; readonly reason: "unknown" | "fixed" }>;
  /** The groups that can be resized. Always empty for an entity relationship diagram, which has none. */
  readonly groups: Readonly<Record<string, GroupSize>>;
  /** The group sizes that were not applied. */
  readonly ignoredPads: ReadonlyArray<{ readonly id: string; readonly reason: "unknown" | "fixed" }>;
}

/** What to tell the user about the positions and sizes that were not applied. */
export const pinWarnings = (pinned: PinnedLayout<unknown>): ReadonlyArray<string> => [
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

export interface PinOptions<L> {
  /**
   * Draw in the frame of a layout that is already on screen, without moving the picture or
   * resizing the canvas: what a drag in progress needs, so nothing shifts under the pointer.
   */
  readonly hold?: { readonly offset: Point; readonly layout: L } | undefined;
  /** The node being dragged. Nothing steps out of its way until it is dropped. */
  readonly floating?: string | undefined;
  /** The groups the user has resized, by subgraph or composite id. */
  readonly pads?: Readonly<Record<string, PadAnnotation>> | undefined;
}

// These repeat the values the automatic layouts use, which they do not export.
const MARGIN = 48;
const CLUSTER_PAD = 16;
const TITLE_TOP = 8;
const TITLE_BAND = 36;
const TITLE_INSET = 12;
const LABEL_GAP = 2;
const ER_STUB = 28;
const ER_PORT_GAP = 14;

/** The least room between two facing sides for a line with a bend and an arrowhead. */
const ELBOW_ROOM = 24;
/** The least a line runs straight out of a node before it bends: an arrowhead and a rounded corner. */
const ARROW_ROOM = 12;
/** Lines that share a side of a node are this far apart at most. */
const SLOT_STEP = 16;
/** Room left around a node that has stepped out of a pinned one's way. */
const YIELD_GAP = 16;

const NO_OFFSET: Point = { x: 0, y: 0 };

// ---------------------------------------------------------------- geometry

const moved = <R extends Rect>(r: R, by: Point | undefined): R => (by === undefined ? r : { ...r, x: r.x + by.x, y: r.y + by.y });

const movedPoint = (p: Point, by: Point): Point => ({ x: p.x + by.x, y: p.y + by.y });

const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

const meet = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const sameRect = (a: Rect, b: Rect): boolean =>
  Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01;

const around = (rects: ReadonlyArray<Rect>, points: ReadonlyArray<Point> = []): Rect => {
  const minX = Math.min(...rects.map((r) => r.x), ...points.map((p) => p.x));
  const minY = Math.min(...rects.map((r) => r.y), ...points.map((p) => p.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.width), ...points.map((p) => p.x));
  const maxY = Math.max(...rects.map((r) => r.y + r.height), ...points.map((p) => p.y));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};

const centreOf = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

/**
 * The spot nearest `box` that keeps `gap` clear of every one of `others`, looking along the
 * eight compass directions. Gives `box` back when it is clear already, or when nothing near is.
 */
export const clearSpot = <R extends Rect>(box: R, others: ReadonlyArray<Rect>, gap: number): R => {
  const walls = others.map((o) => grown(o, gap));
  const clear = (r: Rect): boolean => !walls.some((w) => meet(w, r));
  if (!others.some((o) => meet(o, box))) return box;
  for (let step = 1; step <= 400; step += 1) {
    for (const [ux, uy] of DIRECTIONS) {
      const spot = { ...box, x: box.x + ux * step * 4, y: box.y + uy * step * 4 };
      if (clear(spot)) return spot;
    }
  }
  return box;
};

// ---------------------------------------------------------------- canvas and legend

interface LegendLike {
  readonly separatorY: number;
  readonly eyebrowY: number;
  readonly items: ReadonlyArray<{ readonly x: number; readonly y: number; readonly label: string }>;
}

interface Frame<G> {
  readonly offset: Point;
  readonly width: number;
  readonly height: number;
  readonly legend: G | undefined;
}

/** Where the drawing goes on the canvas, how large the canvas is, and the legend under it. */
const frameFor = <G extends LegendLike>(rects: ReadonlyArray<Rect>, points: ReadonlyArray<Point>, legend: G | undefined): Frame<G> => {
  const extent = around(rects, points);
  const offset = { x: round4(MARGIN - extent.x), y: round4(MARGIN - extent.y) };
  const width = snap4(extent.x + extent.width + offset.x + MARGIN);
  const height = snap4(extent.y + extent.height + offset.y + MARGIN);
  if (legend === undefined || legend.items.length === 0) return { offset, width, height, legend };
  // The legend keeps its rows and moves down (or up) with the bottom of the drawing.
  const dy = height - 16 - legend.separatorY;
  const items = legend.items.map((i) => ({ ...i, y: i.y + dy }));
  return {
    offset,
    width: Math.max(width, snap4(Math.max(...items.map((i) => i.x + 44 + estimateTextWidth(i.label, 9, 0.62))) + MARGIN)),
    height: snap4(Math.max(...items.map((i) => i.y)) + 32),
    legend: { ...legend, separatorY: legend.separatorY + dy, eyebrowY: legend.eyebrowY + dy, items },
  };
};

// ---------------------------------------------------------------- edge labels

interface Segment {
  readonly a: Point;
  readonly b: Point;
}

const segmentsOf = (points: ReadonlyArray<Point>): ReadonlyArray<Segment> => points.slice(1).map((b, i) => ({ a: points[i]!, b }));

const segmentMeets = (s: Segment, r: Rect): boolean =>
  Math.max(s.a.x, s.b.x) > r.x + 0.5 &&
  Math.min(s.a.x, s.b.x) < r.x + r.width - 0.5 &&
  Math.max(s.a.y, s.b.y) > r.y + 0.5 &&
  Math.min(s.a.y, s.b.y) < r.y + r.height - 0.5;

const upright = (s: Segment): boolean => Math.abs(s.a.x - s.b.x) < 1e-6;
const level = (s: Segment): boolean => Math.abs(s.a.y - s.b.y) < 1e-6;

/** Whether two runs lie on top of each other for some of their length. */
const runsOver = (p: Segment, q: Segment): boolean => {
  if (upright(p) && upright(q) && Math.abs(p.a.x - q.a.x) < 6) {
    return Math.min(Math.max(p.a.y, p.b.y), Math.max(q.a.y, q.b.y)) - Math.max(Math.min(p.a.y, p.b.y), Math.min(q.a.y, q.b.y)) > 1;
  }
  if (level(p) && level(q) && Math.abs(p.a.y - q.a.y) < 6) {
    return Math.min(Math.max(p.a.x, p.b.x), Math.max(q.a.x, q.b.x)) - Math.max(Math.min(p.a.x, p.b.x), Math.min(q.a.x, q.b.x)) > 1;
  }
  return false;
};

/** Whether a run across and a run down cross each other. */
const crosses = (p: Segment, q: Segment): boolean => {
  const [v, h] = upright(p) && level(q) ? [p, q] : upright(q) && level(p) ? [q, p] : [undefined, undefined];
  if (v === undefined || h === undefined) return false;
  return (
    v.a.x > Math.min(h.a.x, h.b.x) + 0.5 && v.a.x < Math.max(h.a.x, h.b.x) - 0.5 &&
    h.a.y > Math.min(v.a.y, v.b.y) + 0.5 && h.a.y < Math.max(v.a.y, v.b.y) - 0.5
  );
};

/** How bad a route is: through a box is worst, then along another line, then across one. */
const routeCost = (points: ReadonlyArray<Point>, blocks: ReadonlyArray<Rect>, lines: ReadonlyArray<Segment>): number => {
  let cost = 0;
  for (const s of segmentsOf(points)) {
    cost += blocks.filter((b) => segmentMeets(s, b)).length * 100;
    for (const l of lines) cost += runsOver(s, l) ? 20 : crosses(s, l) ? 2 : 0;
  }
  return cost;
};

/** The cheapest of some routes, the first of them when several cost the same. */
const cheapest = <T extends { readonly points: ReadonlyArray<Point> }>(candidates: ReadonlyArray<T>, blocks: ReadonlyArray<Rect>, lines: ReadonlyArray<Segment>): T => {
  let best = candidates[0]!;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const cost = routeCost(c.points, blocks, lines);
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
    }
    if (cost === 0) break;
  }
  return best;
};

/** Places for the middle run of an elbow between two sides: the middle of the gap first, then further from it. */
const channelsBetween = (from: number, to: number, clear: number): ReadonlyArray<number> => {
  const lo = Math.min(from, to) + clear;
  const hi = Math.max(from, to) - clear;
  const mid = (from + to) / 2;
  const out = [mid];
  for (let d = 8; d <= 320 && (mid + d <= hi || mid - d >= lo); d += 8) {
    if (mid + d <= hi) out.push(mid + d);
    if (mid - d >= lo) out.push(mid - d);
  }
  return out;
};

/**
 * A place for a label beside its own line: next to one of the line's three longest runs, above
 * a run across or to the right of a run down before the other side, at its middle before either
 * end, and failing those further along any of its runs. The best place is clear of every node, title and other label and has no other line
 * through it. With no such place it takes the one that covers least, moved off what it covers.
 */
const placeLabel = (
  route: ReadonlyArray<Point>,
  size: { readonly width: number; readonly height: number },
  solid: ReadonlyArray<Rect>,
  labels: ReadonlyArray<Rect>,
  lines: ReadonlyArray<Segment>,
): Rect => {
  const runs = [...segmentsOf(route)].sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y));
  const candidates: Array<Rect> = [];
  for (const [some, along] of [[runs.slice(0, 3), [0.5, 0.3, 0.7]], [runs, [0.4, 0.6, 0.2, 0.8, 0.1, 0.9]]] as const) for (const { a, b } of some) {
    for (const t of along) {
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (Math.abs(a.x - b.x) < 1e-6) {
        candidates.push({ ...size, x: at.x + LABEL_GAP, y: at.y - size.height / 2 });
        candidates.push({ ...size, x: at.x - LABEL_GAP - size.width, y: at.y - size.height / 2 });
      } else {
        // A slanted run is cleared by the height it climbs under the label.
        const rise = Math.abs(a.y - b.y) < 1e-6 ? 0 : (Math.abs((b.y - a.y) / (b.x - a.x)) * size.width) / 2;
        candidates.push({ ...size, x: at.x - size.width / 2, y: at.y - LABEL_GAP - rise - size.height });
        candidates.push({ ...size, x: at.x - size.width / 2, y: at.y + LABEL_GAP + rise });
      }
    }
  }
  let best: Rect | undefined;
  let bestCost = Number.POSITIVE_INFINITY;
  candidates.forEach((c, order) => {
    const room = grown(c, 2);
    const cost =
      solid.filter((r) => meet(r, room)).length * 10000 +
      labels.filter((r) => meet(r, room)).length * 5000 +
      lines.filter((s) => segmentMeets(s, room)).length * 1000 +
      order;
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
    }
  });
  const middle = route[Math.floor(route.length / 2)] ?? { x: 0, y: 0 };
  return clearSpot(best ?? { ...size, x: middle.x - size.width / 2, y: middle.y - size.height / 2 }, [...solid, ...labels], 2);
};

interface Labelled {
  readonly points: ReadonlyArray<Point>;
  readonly label?: Rect | undefined;
}

/**
 * Places the labels of the lines that were drawn again, and any that a box or one of those lines
 * has been put on, each clear of the labels already there. A node being dragged (`floating`)
 * covers labels until it is dropped. `ends` are the marks at the ends of a line that its label
 * has to keep off.
 */
const withLabels = <L extends Labelled>(
  lines: ReadonlyArray<L>,
  redrawn: (line: L) => boolean,
  solid: ReadonlyArray<Rect>,
  floating?: Rect | undefined,
  ends: (line: L) => ReadonlyArray<Rect> = () => [],
): ReadonlyArray<L> => {
  const drawnAgain = lines.filter(redrawn);
  const goes = (l: L, label: Rect): boolean =>
    redrawn(l) ||
    solid.some((r) => r !== floating && meet(r, label)) ||
    drawnAgain.some((o) => segmentsOf(o.points).some((s) => segmentMeets(s, label)));
  const going = new Set(lines.filter((l) => l.label !== undefined && goes(l, l.label)));
  const placed: Array<Rect> = lines.flatMap((l) => (l.label !== undefined && !going.has(l) ? [l.label] : []));
  return lines.map((l) => {
    if (l.label === undefined || !going.has(l)) return l;
    const others = lines.flatMap((o) => (o === l ? [] : segmentsOf(o.points)));
    const at = placeLabel(l.points, l.label, [...solid, ...ends(l)], placed, others);
    placed.push(at);
    return { ...l, label: { ...l.label, x: at.x, y: at.y } };
  });
};

// ---------------------------------------------------------------- flowcharts and state diagrams

/**
 * The nodes a user may place by hand. Everything else is always placed automatically: a note
 * (it goes with its state), the states of a composite with parallel regions, and every state of
 * a diagram with bands, since a band is a strip across the whole chart.
 */
export const pinnableFlowNodes = (model: FlowchartModel): ReadonlySet<string> => {
  if ((model.bands?.length ?? 0) > 0) return new Set();
  const split = new Set((model.regions ?? []).map((r) => r.cluster));
  const parent = new Map(model.clusters.map((c) => [c.id, c.parent]));
  const inRegions = (cluster: string | undefined): boolean => {
    for (let c = cluster; c !== undefined; c = parent.get(c)) if (split.has(c)) return true;
    return false;
  };
  return new Set(
    model.nodes.filter((n) => n.shape !== "note" && n.region === undefined && !inRegions(n.cluster)).map((n) => n.id),
  );
};

/** The groups a user may resize: none in a diagram with bands, nor one whose name cannot be written in an annotation. */
export const resizableGroups = (model: FlowchartModel): ReadonlySet<string> =>
  new Set((model.bands?.length ?? 0) > 0 ? [] : model.clusters.map((c) => c.id).filter((id) => /^\S+$/.test(id)));

type Side = "N" | "E" | "S" | "W";

/** The sides of two boxes that face each other, or none when the boxes overlap. */
const facingSides = (a: Rect, b: Rect, across: boolean): readonly [Side, Side] | undefined => {
  const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  const sideways: readonly [Side, Side] = b.x >= a.x + a.width ? ["E", "W"] : ["W", "E"];
  const upright: readonly [Side, Side] = b.y >= a.y + a.height ? ["S", "N"] : ["N", "S"];
  // A line leaves the way the chart flows when there is room for it to.
  if (across && gapX >= ELBOW_ROOM) return sideways;
  if (!across && gapY >= ELBOW_ROOM) return upright;
  if (gapX >= ELBOW_ROOM) return sideways;
  if (gapY >= ELBOW_ROOM) return upright;
  if (Math.max(gapX, gapY) <= 0) return undefined;
  return gapX >= gapY ? sideways : upright;
};

/** The stretch of a side that lines may meet: the flat part of it, clear of the corners. */
const sideSpan = (n: PositionedFlowNode, side: Side): { readonly lo: number; readonly hi: number } => {
  const upright = side === "E" || side === "W";
  const start = upright ? n.y : n.x;
  const size = upright ? n.height : n.width;
  const shape = n.node.shape;
  const narrows =
    shape === "diamond" || shape === "circle" || shape === "doublecircle" || shape === "start" || shape === "end" ||
    (upright && (shape === "stadium" || shape === "hexagon"));
  const inset = narrows ? size * 0.36 : Math.min(12, size * 0.25);
  return { lo: start + inset, hi: start + size - inset };
};

const sidePoint = (n: PositionedFlowNode, side: Side, along: number): Point =>
  side === "E" ? { x: n.x + n.width, y: along }
  : side === "W" ? { x: n.x, y: along }
  : side === "S" ? { x: along, y: n.y + n.height }
  : { x: along, y: n.y };

/** Moves the end of a route from its node's box onto the outline the view draws, along the route's own first run. */
const ontoOutline = (end: Point, next: Point, n: PositionedFlowNode): Point => {
  const upright = Math.abs(end.x - next.x) < 1e-6;
  const inner = upright
    ? { x: Math.min(n.x + n.width - 0.5, Math.max(n.x + 0.5, end.x)), y: n.cy }
    : { x: n.cx, y: Math.min(n.y + n.height - 0.5, Math.max(n.y + 0.5, end.y)) };
  const outer = upright ? { x: inner.x, y: end.y } : { x: end.x, y: inner.y };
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

interface Leg {
  readonly index: number;
  readonly from: PositionedFlowNode;
  readonly to: PositionedFlowNode;
  readonly sides: readonly [Side, Side] | undefined;
}

/**
 * Routes each leg as an elbow between the sides that face each other: straight when the two
 * sides overlap, else out into the gap, along it and in. The run along the gap is in the middle
 * unless that takes it through a node or along another line, when it is moved to where it is
 * clear. Lines that share a side are spread along it in the order of where they lead, so they do
 * not cross on the way out.
 */
const routeLegs = (
  legs: ReadonlyArray<Leg>,
  boxes: ReadonlyArray<Rect>,
  fixed: ReadonlyArray<Segment>,
): ReadonlyMap<number, ReadonlyArray<Point>> => {
  interface End {
    readonly leg: Leg;
    readonly end: 0 | 1;
    readonly node: PositionedFlowNode;
    readonly side: Side;
    readonly leadsTo: number;
  }
  const groups = new Map<string, Array<End>>();
  for (const leg of legs) {
    if (leg.sides === undefined) continue;
    for (const end of [0, 1] as const) {
      const node = end === 0 ? leg.from : leg.to;
      const other = end === 0 ? leg.to : leg.from;
      const side = leg.sides[end];
      const key = `${node.node.id}\u0000${side}`;
      const leadsTo = side === "E" || side === "W" ? other.cy : other.cx;
      groups.set(key, [...(groups.get(key) ?? []), { leg, end, node, side, leadsTo }]);
    }
  }
  const along = new Map<string, number>();
  const alone = new Set<string>();
  for (const ends of groups.values()) {
    ends.sort((p, q) => p.leadsTo - q.leadsTo || p.leg.index - q.leg.index);
    const { lo, hi } = sideSpan(ends[0]!.node, ends[0]!.side);
    const step = Math.min(SLOT_STEP, (hi - lo) / Math.max(1, ends.length - 1));
    ends.forEach((e, i) => {
      along.set(`${e.leg.index}:${e.end}`, (lo + hi) / 2 + (i - (ends.length - 1) / 2) * step);
      if (ends.length === 1) alone.add(`${e.leg.index}:${e.end}`);
    });
  }

  const routes = new Map<number, ReadonlyArray<Point>>();
  const lines = [...fixed];
  for (const leg of legs) {
    const { from, to, sides } = leg;
    if (sides === undefined) {
      // One is on top of the other: the shortest line between their outlines.
      routes.set(leg.index, [outlinePoint(from, { x: to.cx, y: to.cy }), outlinePoint(to, { x: from.cx, y: from.cy })]);
      continue;
    }
    let a = along.get(`${leg.index}:0`)!;
    let b = along.get(`${leg.index}:1`)!;
    if (alone.has(`${leg.index}:0`) && alone.has(`${leg.index}:1`)) {
      const spanA = sideSpan(from, sides[0]);
      const spanB = sideSpan(to, sides[1]);
      const lo = Math.max(spanA.lo, spanB.lo);
      const hi = Math.min(spanA.hi, spanB.hi);
      if (lo <= hi) a = b = Math.min(hi, Math.max(lo, (a + b) / 2));
    }
    const start = sidePoint(from, sides[0], a);
    const end = sidePoint(to, sides[1], b);
    const sideways = sides[0] === "E" || sides[0] === "W";
    const candidates: ReadonlyArray<{ readonly points: Array<Point> }> =
      Math.abs(a - b) < 0.5
        ? [{ points: [start, sideways ? { x: end.x, y: start.y } : { x: start.x, y: end.y }] }]
        : sideways
          ? channelsBetween(start.x, end.x, ARROW_ROOM).map((x) => ({ points: [start, { x, y: start.y }, { x, y: end.y }, end] }))
          : channelsBetween(start.y, end.y, ARROW_ROOM).map((y) => ({ points: [start, { x: start.x, y }, { x: end.x, y }, end] }));
    // What the line joins is not in its way, and neither is anything inside a subgraph it ends on.
    const blocks = boxes.filter((r) => !meet(r, from) && !meet(r, to)).map((r) => grown(r, 6));
    const points = cheapest(candidates, blocks, lines).points;
    points[0] = ontoOutline(points[0]!, points[1]!, from);
    points[points.length - 1] = ontoOutline(points[points.length - 1]!, points[points.length - 2]!, to);
    routes.set(leg.index, points);
    lines.push(...segmentsOf(points));
  }
  return routes;
};

/** A subgraph or composite state as something a line can end on: a rounded box. */
const clusterAsEnd = (c: PositionedFlowCluster): PositionedFlowNode => ({
  node: { id: c.cluster.id, label: c.cluster.title, shape: "round", role: "backend" },
  x: c.x,
  y: c.y,
  width: c.width,
  height: c.height,
  cx: c.x + c.width / 2,
  cy: c.y + c.height / 2,
  textBox: c.titleBox,
  labelLines: [],
  sublabelLines: [],
});

const moveNode = (n: PositionedFlowNode, by: Point | undefined): PositionedFlowNode =>
  by === undefined ? n : { ...moved(n, by), cx: n.cx + by.x, cy: n.cy + by.y, textBox: moved(n.textBox, by) };

const moveEdge = <E extends { readonly points: ReadonlyArray<Point>; readonly label?: (Rect & { readonly text: string; readonly uppercase: boolean }) | undefined }>(
  e: E,
  by: Point | undefined,
): E =>
  by === undefined
    ? e
    : { ...e, points: e.points.map((p) => movedPoint(p, by)), ...(e.label !== undefined ? { label: moved(e.label, by) } : {}) };

const cents = (value: number): number => Math.round(value * 100) / 100;

/** How far out each side of `box` is from the same side of `base`. */
const padBetween = (base: Rect, box: Rect): PadAnnotation => ({
  top: cents(base.y - box.y),
  right: cents(box.x + box.width - base.x - base.width),
  bottom: cents(box.y + box.height - base.y - base.height),
  left: cents(base.x - box.x),
});

/**
 * Applies pinned positions to a flowchart or state diagram that the automatic layout has drawn.
 * `base` must be that layout as it came, since a pin is a place in its frame.
 */
export const pinFlowchartLayout = (
  model: FlowchartModel,
  base: FlowchartLayout,
  pins: Readonly<Record<string, PinAnnotation>>,
  options: PinOptions<FlowchartLayout> = {},
): PinnedLayout<FlowchartLayout> => {
  const movable = pinnableFlowNodes(model);
  const baseNodes = new Map(base.nodes.map((n) => [n.node.id, n]));
  const applied: Record<string, PinAnnotation> = {};
  const ignored: Array<{ readonly id: string; readonly reason: "unknown" | "fixed" }> = [];
  /** How far each node that moves is from where the automatic layout put it. */
  const delta = new Map<string, Point>();
  for (const [id, pin] of Object.entries(pins)) {
    const n = baseNodes.get(id);
    if (n === undefined || !movable.has(id)) {
      ignored.push({ id, reason: n === undefined ? "unknown" : "fixed" });
      continue;
    }
    applied[id] = pin;
    const by = { x: pin.x - n.cx, y: pin.y - n.cy };
    if (Math.abs(by.x) > 0.01 || Math.abs(by.y) > 0.01) delta.set(id, by);
  }

  // ---- an unpinned node that a pinned one now covers steps aside
  const obstacles = Object.keys(applied)
    .filter((id) => id !== options.floating)
    .map((id) => moved(baseNodes.get(id)!, delta.get(id)));
  for (const n of base.nodes) {
    const id = n.node.id;
    if (id in applied || !movable.has(id) || !obstacles.some((o) => meet(o, n))) continue;
    const others = base.nodes
      .filter((o) => o.node.id !== id && o.node.id !== options.floating)
      .map((o) => moved(o, delta.get(o.node.id)));
    const spot = clearSpot(n, others, YIELD_GAP);
    if (spot !== n) delta.set(id, { x: spot.x - n.x, y: spot.y - n.y });
  }
  // ---- a note goes where its state goes
  for (const e of model.edges) {
    const by = e.note !== undefined ? delta.get(e.from) : undefined;
    if (by !== undefined) delta.set(e.to, by);
  }

  // ---- the groups the user has resized
  const resizable = resizableGroups(model);
  const pads = new Map<string, PadAnnotation>();
  const ignoredPads: Array<{ readonly id: string; readonly reason: "unknown" | "fixed" }> = [];
  for (const [id, pad] of Object.entries(options.pads ?? {})) {
    if (resizable.has(id)) pads.set(id, pad);
    else ignoredPads.push({ id, reason: model.clusters.some((c) => c.id === id) ? "fixed" : "unknown" });
  }

  if (delta.size === 0 && pads.size === 0 && options.hold === undefined) {
    const groups = Object.fromEntries([...resizable].map((id) => [id, { pad: NO_PAD, least: NO_PAD }]));
    return { layout: base, offset: NO_OFFSET, pins: applied, ignored, groups, ignoredPads };
  }

  const nodes = base.nodes.map((n) => moveNode(n, delta.get(n.node.id)));
  const nodeById = new Map(nodes.map((n) => [n.node.id, n]));

  // ---- subgraphs: one with a member that moved is fitted around its members again
  const clusterOfNode = new Map(model.nodes.map((n) => [n.id, n.cluster]));
  const parentOf = new Map(model.clusters.map((c) => [c.id, c.parent]));
  const inside = (id: string, cluster: string): boolean => {
    for (let c = clusterOfNode.has(id) ? clusterOfNode.get(id) : parentOf.get(id); c !== undefined; c = parentOf.get(c)) {
      if (c === cluster) return true;
    }
    return false;
  };
  const clusters = new Map(base.clusters.map((c) => [c.cluster.id, c]));
  const reshaped = new Set<string>();
  const endMoved = (id: string): boolean => delta.has(id) || reshaped.has(id);
  const shiftOfEnd = (id: string): Point | undefined => {
    const by = delta.get(id);
    if (by !== undefined || !reshaped.has(id)) return by;
    const was = centreOf(base.clusters.find((c) => c.cluster.id === id)!);
    const is = centreOf(clusters.get(id)!);
    return { x: is.x - was.x, y: is.y - was.y };
  };
  /** A line that goes with its node as it is: a loop back to the same node, or the line to a note. */
  const carried = (e: PositionedFlowEdge): boolean => e.edge.from === e.edge.to || e.edge.note !== undefined;
  const carry = (e: PositionedFlowEdge): PositionedFlowEdge =>
    moveEdge(e, e.edge.note !== undefined ? delta.get(e.edge.to) : shiftOfEnd(e.edge.from));

  for (const c of [...base.clusters].sort((p, q) => q.cluster.depth - p.cluster.depth)) {
    const id = c.cluster.id;
    const members = nodes.filter((n) => clusterOfNode.get(n.node.id) === id);
    const children = model.clusters.filter((k) => k.parent === id).map((k) => clusters.get(k.id)!);
    if (members.length + children.length === 0) continue;
    if (!members.some((n) => delta.has(n.node.id)) && !children.some((k) => reshaped.has(k.cluster.id))) continue;
    const padded = [...members, ...children].map((r) => ({
      x: r.x - CLUSTER_PAD,
      y: r.y - TITLE_BAND,
      width: r.width + 2 * CLUSTER_PAD,
      height: r.height + TITLE_BAND + CLUSTER_PAD,
    }));
    // Lines inside it that are not redrawn keep the room they run through.
    const kept = base.edges
      .filter((e) => e.points.length > 0 && inside(e.edge.from, id) && inside(e.edge.to, id))
      .filter((e) => carried(e) || (!endMoved(e.edge.from) && !endMoved(e.edge.to)))
      .map((e) => (carried(e) ? carry(e) : e));
    const room = kept.flatMap((e) => [grown(around([], e.points), 8), ...(e.label !== undefined ? [grown(e.label, 4)] : [])]);
    const fitted = around([...padded, ...room]);
    const box = { ...fitted, width: Math.max(fitted.width, c.titleBox.width + 2 * TITLE_INSET) };
    if (sameRect(box, c)) continue;
    clusters.set(id, { ...c, ...box, titleBox: { ...c.titleBox, x: box.x + TITLE_INSET, y: box.y + TITLE_TOP } });
    reshaped.add(id);
  }

  // ---- lines: those that touch something that moved are drawn again
  const endOf = (id: string): PositionedFlowNode => nodeById.get(id) ?? clusterAsEnd(clusters.get(id)!);
  const across = model.direction === "LR" || model.direction === "RL";
  const redrawn = base.edges.filter((e) => e.points.length >= 2 && !carried(e) && (endMoved(e.edge.from) || endMoved(e.edge.to)));
  const redrawnIndexes = new Set(redrawn.map((e) => e.edge.index));
  const routes = routeLegs(
    redrawn.map((e) => {
      const from = endOf(e.edge.from);
      const to = endOf(e.edge.to);
      return { index: e.edge.index, from, to, sides: facingSides(from, to, across) };
    }),
    nodes,
    base.edges.flatMap((e) => (redrawnIndexes.has(e.edge.index) ? [] : segmentsOf((carried(e) ? carry(e) : e).points))),
  );
  const routed = base.edges.map((e): PositionedFlowEdge => {
    if (e.points.length === 0) return e;
    if (carried(e)) return carry(e);
    const points = routes.get(e.edge.index);
    return points === undefined ? e : { ...e, points };
  });

  // ---- labels of the redrawn lines
  const labelled = withLabels(routed, (e) => routes.has(e.edge.index), [...nodes, ...[...clusters.values()].map((c) => c.titleBox)], nodeById.get(options.floating ?? ""));

  // ---- groups the user has made larger than they need to be, the outer ones first
  let drawing: Drawing = { nodes, clusters: base.clusters.map((c) => clusters.get(c.cluster.id)!), edges: labelled, dividers: base.dividers };
  const groups: Record<string, GroupSize> = {};
  const stale = new Set<number>();
  const pinned = new Set(Object.keys(applied));
  const noteOf = new Map(model.edges.flatMap((e) => (e.note !== undefined ? [[e.to, e.from] as const] : [])));
  for (const c of [...base.clusters].sort((p, q) => p.cluster.depth - q.cluster.depth)) {
    const id = c.cluster.id;
    if (!resizable.has(id)) continue;
    const least = padBetween(c, clusters.get(id)!);
    const wanted = pads.get(id);
    const pad = { ...least };
    for (const side of wanted === undefined ? [] : SIDES) {
      const grownBy = growGroup(drawing, id, side, wanted![side] - least[side], { inside, pinned, noteOf, floating: options.floating });
      drawing = grownBy.drawing;
      pad[side] = cents(least[side] + grownBy.by);
      for (const index of grownBy.stale) stale.add(index);
    }
    groups[id] = { pad, least };
  }

  // ---- a node that made way for a group may have been moved onto a pinned one
  const homeless = (n: PositionedFlowNode): boolean => clusterOfNode.get(n.node.id) === undefined && !pinned.has(n.node.id) && movable.has(n.node.id);
  if (pads.size > 0 && options.floating === undefined) {
    for (const n of drawing.nodes) {
      const id = n.node.id;
      if (!homeless(n) || !drawing.nodes.some((o) => pinned.has(o.node.id) && meet(o, n))) continue;
      const others: ReadonlyArray<Rect> = [...drawing.nodes.filter((o) => o.node.id !== id), ...drawing.clusters];
      const spot = clearSpot(n, others, YIELD_GAP);
      const by = { x: spot.x - n.x, y: spot.y - n.y };
      const going = new Set([id, ...[...noteOf].flatMap(([note, state]) => (state === id ? [note] : []))]);
      drawing = {
        ...drawing,
        nodes: drawing.nodes.map((o) => (going.has(o.node.id) ? moveNode(o, by) : o)),
        edges: drawing.edges.map((e) => (carried(e) && e.edge.from === id ? moveEdge(e, by) : e)),
      };
      for (const e of drawing.edges) if (!carried(e) && (e.edge.from === id || e.edge.to === id)) stale.add(e.edge.index);
    }
  }
  if (stale.size > 0) {
    const nodeNow = new Map(drawing.nodes.map((n) => [n.node.id, n]));
    const groupNow = new Map(drawing.clusters.map((c) => [c.cluster.id, c]));
    const endNow = (id: string): PositionedFlowNode => nodeNow.get(id) ?? clusterAsEnd(groupNow.get(id)!);
    const again = drawing.edges.filter((e) => stale.has(e.edge.index) && e.points.length >= 2);
    const rerouted = routeLegs(
      again.map((e) => {
        const from = endNow(e.edge.from);
        const to = endNow(e.edge.to);
        return { index: e.edge.index, from, to, sides: facingSides(from, to, across) };
      }),
      [...drawing.nodes, ...drawing.clusters],
      drawing.edges.flatMap((e) => (stale.has(e.edge.index) ? [] : segmentsOf(e.points))),
    );
    drawing = { ...drawing, edges: drawing.edges.map((e) => ({ ...e, points: rerouted.get(e.edge.index) ?? e.points })) };
  }
  if (pads.size > 0) {
    const solid = [...drawing.nodes, ...drawing.clusters.map((c) => c.titleBox)];
    drawing = { ...drawing, edges: withLabels(drawing.edges, (e) => stale.has(e.edge.index), solid, drawing.nodes.find((n) => n.node.id === options.floating)) };
  }

  // ---- the canvas
  const frame: Frame<NonNullable<FlowchartLayout["legend"]>> =
    options.hold !== undefined
      ? { offset: options.hold.offset, width: options.hold.layout.width, height: options.hold.layout.height, legend: options.hold.layout.legend }
      : frameFor(
          [...drawing.nodes, ...drawing.clusters, ...drawing.edges.flatMap((e) => (e.label !== undefined ? [e.label] : [])), ...(base.bands ?? [])],
          drawing.edges.flatMap((e) => e.points),
          base.legend,
        );
  const by = frame.offset;
  return {
    layout: {
      width: frame.width,
      height: frame.height,
      nodes: drawing.nodes.map((n) => moveNode(n, by)),
      edges: drawing.edges.map((e) => moveEdge(e, by)),
      clusters: drawing.clusters.map((c) => ({ ...moved(c, by), titleBox: moved(c.titleBox, by) })),
      ...(drawing.dividers !== undefined
        ? { dividers: drawing.dividers.map((d) => ({ ...d, from: movedPoint(d.from, by), to: movedPoint(d.to, by) })) }
        : {}),
      ...(base.bands !== undefined ? { bands: base.bands.map((b) => ({ ...moved(b, by), titleBox: moved(b.titleBox, by) })) } : {}),
      legend: frame.legend,
    },
    offset: by,
    pins: applied,
    ignored,
    groups,
    ignoredPads,
  };
};

// ---------------------------------------------------------------- entity relationship diagrams

const moveEntity = (e: PositionedEntity, by: Point | undefined): PositionedEntity =>
  by === undefined
    ? e
    : {
        ...moved(e, by),
        nameX: e.nameX + by.x,
        fields: e.fields.map((f) => ({ ...f, y: f.y + by.y, cy: f.cy + by.y })),
      };

const moveRelationship = (r: PositionedRelationship, by: Point | undefined): PositionedRelationship =>
  by === undefined
    ? r
    : { ...moveEdge(r, by), start: { ...r.start, at: movedPoint(r.start.at, by) }, end: { ...r.end, at: movedPoint(r.end.at, by) } };

/**
 * Applies pinned positions to an entity relationship diagram. A relationship still meets the
 * same row of each card, at the height the automatic layout gave it there, on whichever side
 * now faces the other card: out of the card for a short way, along and in.
 */
export const pinErLayout = (
  _model: ErModel,
  base: ErLayout,
  pins: Readonly<Record<string, PinAnnotation>>,
  options: PinOptions<ErLayout> = {},
): PinnedLayout<ErLayout> => {
  const baseEntities = new Map(base.entities.map((e) => [e.entity.id, e]));
  const applied: Record<string, PinAnnotation> = {};
  const ignored: Array<{ readonly id: string; readonly reason: "unknown" | "fixed" }> = [];
  const delta = new Map<string, Point>();
  for (const [id, pin] of Object.entries(pins)) {
    const e = baseEntities.get(id);
    if (e === undefined) {
      ignored.push({ id, reason: "unknown" });
      continue;
    }
    applied[id] = pin;
    const c = centreOf(e);
    const by = { x: pin.x - c.x, y: pin.y - c.y };
    if (Math.abs(by.x) > 0.01 || Math.abs(by.y) > 0.01) delta.set(id, by);
  }
  const obstacles = Object.keys(applied)
    .filter((id) => id !== options.floating)
    .map((id) => moved(baseEntities.get(id)!, delta.get(id)));
  for (const e of base.entities) {
    const id = e.entity.id;
    if (id in applied || !obstacles.some((o) => meet(o, e))) continue;
    const others = base.entities
      .filter((o) => o.entity.id !== id && o.entity.id !== options.floating)
      .map((o) => moved(o, delta.get(o.entity.id)));
    const spot = clearSpot(e, others, ER_STUB);
    if (spot !== e) delta.set(id, { x: spot.x - e.x, y: spot.y - e.y });
  }
  if (delta.size === 0 && options.hold === undefined) return { layout: base, offset: NO_OFFSET, pins: applied, ignored, groups: {}, ignoredPads: [] };

  const entities = base.entities.map((e) => moveEntity(e, delta.get(e.entity.id)));
  const entityById = new Map(entities.map((e) => [e.entity.id, e]));

  // ---- relationships: those that touch a card that moved are drawn again
  const redraw = (r: PositionedRelationship): boolean =>
    r.relationship.from.entity !== r.relationship.to.entity &&
    (delta.has(r.relationship.from.entity) || delta.has(r.relationship.to.entity));
  /** The heights already taken on each side of each card, by the lines that stay as they are. */
  const taken = new Map<string, Array<number>>();
  const take = (entity: string, toward: 1 | -1, y: number): void => {
    const key = `${entity}\u0000${toward}`;
    taken.set(key, [...(taken.get(key) ?? []), y]);
  };
  for (const r of base.relationships) {
    if (redraw(r)) continue;
    const by = r.relationship.from.entity === r.relationship.to.entity ? delta.get(r.relationship.from.entity) : undefined;
    take(r.relationship.from.entity, r.start.toward, r.start.at.y + (by?.y ?? 0));
    take(r.relationship.to.entity, r.end.toward, r.end.at.y + (by?.y ?? 0));
  }
  /** The nearest free height on that side of the card, so two crow's feet never share a spot. */
  const portAt = (card: PositionedEntity, toward: 1 | -1, wanted: number): number => {
    const used = taken.get(`${card.entity.id}\u0000${toward}`) ?? [];
    const free = (y: number): boolean => y >= card.y + 6 && y <= card.y + card.height - 6 && !used.some((u) => Math.abs(u - y) < ER_PORT_GAP - 1);
    const y = [0, 1, -1, 2, -2, 3, -3].map((k) => wanted + k * ER_PORT_GAP).find(free) ?? wanted;
    take(card.entity.id, toward, y);
    return y;
  };
  const lines: Array<Segment> = base.relationships
    .filter((r) => !redraw(r))
    .flatMap((r) => segmentsOf(moveRelationship(r, r.relationship.from.entity === r.relationship.to.entity ? delta.get(r.relationship.from.entity) : undefined).points));
  const right = (e: Rect): number => e.x + e.width;
  const relationships = base.relationships.map((r): PositionedRelationship => {
    const { from, to } = r.relationship;
    if (!redraw(r)) return from.entity === to.entity ? moveRelationship(r, delta.get(from.entity)) : r;
    const a = entityById.get(from.entity)!;
    const b = entityById.get(to.entity)!;
    const wantedA = a.y + (r.start.at.y - baseEntities.get(from.entity)!.y);
    const wantedB = b.y + (r.end.at.y - baseEntities.get(to.entity)!.y);
    const blocks = entities.filter((e) => e !== a && e !== b).map((e) => grown(e, 8));
    /** The route out of one side of each card, at the given heights, by way of a run down at `x`. */
    const by = (towards: readonly [1 | -1, 1 | -1], ya: number, yb: number, x: number): Array<Point> => {
      const xa = towards[0] === 1 ? right(a) : a.x;
      const xb = towards[1] === 1 ? right(b) : b.x;
      return Math.abs(ya - yb) < 0.5 && towards[0] !== towards[1] ? [{ x: xa, y: ya }, { x: xb, y: ya }] : [{ x: xa, y: ya }, { x, y: ya }, { x, y: yb }, { x: xb, y: yb }];
    };
    const facing = b.x - right(a) >= 2 * ER_STUB ? ([1, -1] as const) : a.x - right(b) >= 2 * ER_STUB ? ([-1, 1] as const) : undefined;
    // Cards side by side are joined across the gap. One over the other: out of the same side of both, and round.
    const ways: ReadonlyArray<{ readonly towards: readonly [1 | -1, 1 | -1]; readonly x: number }> =
      facing !== undefined
        ? channelsBetween(facing[0] === 1 ? right(a) : a.x, facing[1] === 1 ? right(b) : b.x, ER_STUB - 4).map((x) => ({ towards: facing, x }))
        : [0, 12, 24, 36, 48, 60, 72].flatMap((out) => [
            { towards: [1, 1] as const, x: Math.max(right(a), right(b)) + ER_STUB + out },
            { towards: [-1, -1] as const, x: Math.min(a.x, b.x) - ER_STUB - out },
          ]);
    const way = cheapest(ways.map((w) => ({ ...w, points: by(w.towards, wantedA, wantedB, w.x) })), blocks, lines);
    const points = by(way.towards, portAt(a, way.towards[0], wantedA), portAt(b, way.towards[1], wantedB), way.x);
    lines.push(...segmentsOf(points));
    return {
      ...r,
      points,
      start: { ...r.start, at: points[0]!, toward: way.towards[0] },
      end: { ...r.end, at: points[points.length - 1]!, toward: way.towards[1] },
    };
  });

  // ---- labels of the redrawn lines
  const redrawnIndexes = new Set(base.relationships.filter(redraw).map((r) => r.relationship.index));
  // The crow's feet at both ends are part of the line: its label keeps off them.
  const feet = (r: PositionedRelationship): ReadonlyArray<Rect> =>
    [r.start, r.end].map((end) => ({ x: Math.min(end.at.x, end.at.x + end.toward * 18), y: end.at.y - 6, width: 18, height: 12 }));
  const labelled = withLabels(relationships, (r) => redrawnIndexes.has(r.relationship.index), entities, entityById.get(options.floating ?? ""), feet);

  const frame: Frame<NonNullable<ErLayout["legend"]>> =
    options.hold !== undefined
      ? { offset: options.hold.offset, width: options.hold.layout.width, height: options.hold.layout.height, legend: options.hold.layout.legend }
      : frameFor(
          [...entities, ...labelled.flatMap((r) => (r.label !== undefined ? [r.label] : []))],
          labelled.flatMap((r) => r.points),
          base.legend,
        );
  const by = frame.offset;
  return {
    layout: {
      width: frame.width,
      height: frame.height,
      entities: entities.map((e) => moveEntity(e, by)),
      relationships: labelled.map((r) => moveRelationship(r, by)),
      legend: frame.legend,
    },
    offset: by,
    pins: applied,
    ignored,
    groups: {},
    ignoredPads: [],
  };
};
