import type {
  Point,
  PositionedFlowCluster,
  PositionedFlowEdge,
  PositionedFlowNode,
  Rect,
  RegionDivider,
} from "./diagrams/flowchart/layout.ts";
import type { PadAnnotation } from "./positions.ts";

/**
 * Making a subgraph or composite state larger than its contents need.
 *
 * One side of the box is moved out at a time. What is inside stays put. What is outside is only
 * moved when the box reaches it, and then everything past that side moves out by the same amount,
 * so the rest of the drawing keeps its shape: lines stay square, and nothing new overlaps. A node
 * placed by hand does not move for this, so the box stops short of it instead.
 */

export type Side = "top" | "right" | "bottom" | "left";

export const SIDES: ReadonlyArray<Side> = ["right", "bottom", "left", "top"];

export const NO_PAD: PadAnnotation = { top: 0, right: 0, bottom: 0, left: 0 };

export interface Drawing {
  readonly nodes: ReadonlyArray<PositionedFlowNode>;
  readonly clusters: ReadonlyArray<PositionedFlowCluster>;
  readonly edges: ReadonlyArray<PositionedFlowEdge>;
  readonly dividers: ReadonlyArray<RegionDivider> | undefined;
}

export interface GrowContext {
  /** Whether a node or subgraph is somewhere inside a subgraph. */
  readonly inside: (id: string, cluster: string) => boolean;
  /** The nodes that keep their place whatever happens around them. */
  readonly pinned: ReadonlySet<string>;
  /** The state each note goes with. */
  readonly noteOf: ReadonlyMap<string, string>;
  /** The node being dragged, which nothing makes room for until it is dropped. */
  readonly floating: string | undefined;
}

export interface Grown {
  readonly drawing: Drawing;
  /** How far the side went, which is less than asked for when a pinned node is in the way. */
  readonly by: number;
  /** The lines that no longer meet their nodes and have to be drawn again. */
  readonly stale: ReadonlySet<number>;
}

/** The room between the box and a node or another group, and between it and a line or a label. */
const BOX_GAP = 24;
const LINE_GAP = 12;
/** The room it keeps from what the user has placed: no more than a node that is dropped beside a group gets. */
const PIN_GAP = 8;
/** What the automatic layout keeps clear inside a group: its title above, and a margin elsewhere. */
const INNER_GAP = 16;
const INNER_TOP = 36;
const EPS = 0.5;

export const growGroup = (d: Drawing, id: string, side: Side, wanted: number, ctx: GrowContext): Grown => {
  const box = d.clusters.find((c) => c.cluster.id === id);
  if (box === undefined || wanted <= 0) return { drawing: d, by: 0, stale: new Set() };

  // `u` is how far out something is on the side that moves, whichever side that is.
  const axis = side === "left" || side === "right" ? "x" : "y";
  const sign = side === "right" || side === "bottom" ? 1 : -1;
  const u = (p: Point): number => p[axis] * sign;
  const span = (r: Rect): { readonly near: number; readonly far: number } => {
    const a = r[axis] * sign;
    const b = (r[axis] + (axis === "x" ? r.width : r.height)) * sign;
    return { near: Math.min(a, b), far: Math.max(a, b) };
  };
  const across = (r: Rect): readonly [number, number] => (axis === "x" ? [r.y, r.y + r.height] : [r.x, r.x + r.width]);
  const shiftPoint = (p: Point, by: number): Point => (by === 0 ? p : { ...p, [axis]: p[axis] + by * sign });
  const shiftRect = <R extends Rect>(r: R, by: number): R => (by === 0 ? r : { ...r, [axis]: r[axis] + by * sign });
  const stretch = <R extends Rect>(r: R, by: number): R => {
    const size = axis === "x" ? { width: r.width + by } : { height: r.height + by };
    return { ...(sign === 1 ? r : shiftRect(r, by)), ...size };
  };

  const cut = span(box).far;
  const [lo, hi] = across(box);
  const inLane = (r: Rect, gap: number): boolean => across(r)[0] < hi + gap && across(r)[1] > lo - gap;
  const isOutside = (other: string): boolean => other !== id && !ctx.inside(other, id);
  const holdsBox = (cluster: string): boolean => ctx.inside(id, cluster);
  const holdsPinned = (cluster: string): boolean => [...ctx.pinned].some((n) => ctx.inside(n, cluster));

  // ---- how far the side can go: up to a node the user has placed
  let by = wanted;
  const walls: ReadonlyArray<Rect> = [
    ...d.nodes.filter((n) => ctx.pinned.has(n.node.id) && n.node.id !== ctx.floating && isOutside(n.node.id)),
    ...d.clusters.filter((c) => isOutside(c.cluster.id) && !holdsBox(c.cluster.id) && holdsPinned(c.cluster.id)),
  ];
  for (const w of walls) {
    if (inLane(w, PIN_GAP) && span(w).near >= cut - EPS) by = Math.min(by, Math.max(0, span(w).near - cut - PIN_GAP));
  }
  if (by <= 0) return { drawing: d, by: 0, stale: new Set() };

  // ---- how much of that is free already
  const isOwn = (e: PositionedFlowEdge): boolean => !isOutside(e.edge.from) && !isOutside(e.edge.to);
  let room = Number.POSITIVE_INFINITY;
  const reach = (r: Rect, gap: number): void => {
    const { near } = span(r);
    if (near >= cut - EPS && inLane(r, gap)) room = Math.min(room, Math.max(0, near - cut - gap));
  };
  for (const n of d.nodes) if (isOutside(n.node.id) && !ctx.pinned.has(n.node.id)) reach(n, BOX_GAP);
  for (const c of d.clusters) {
    if (holdsBox(c.cluster.id)) room = Math.min(room, Math.max(0, span(c).far - (side === "top" ? INNER_TOP : INNER_GAP) - cut));
    else if (isOutside(c.cluster.id)) reach(c, BOX_GAP);
  }
  const runs = (points: ReadonlyArray<Point>): ReadonlyArray<Rect> =>
    points.slice(1).map((b, i) => {
      const a = points[i]!;
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
    });
  for (const e of d.edges) {
    if (isOwn(e)) continue;
    // The run that comes out of the box itself only gets shorter; it is not in the way.
    for (const r of runs(e.points)) if (span(r).near > cut + EPS) reach(r, LINE_GAP);
    if (e.label !== undefined) reach(e.label, LINE_GAP);
  }
  for (const v of d.dividers ?? []) if (holdsBox(v.cluster)) for (const r of runs([v.from, v.to])) if (span(r).near > cut + EPS) reach(r, LINE_GAP);
  const push = Math.max(0, by - room);

  // ---- nodes and groups past the side move out by what is missing
  const past = (r: Rect): boolean => span(r).near >= cut - EPS || (span(r).near + span(r).far) / 2 >= cut;
  const nodeById = new Map(d.nodes.map((n) => [n.node.id, n]));
  const shifts = new Map<string, number>();
  for (const n of d.nodes) {
    const nid = n.node.id;
    const lead = nodeById.get(ctx.noteOf.get(nid) ?? nid) ?? n;
    shifts.set(nid, isOutside(nid) && !ctx.pinned.has(lead.node.id) && past(lead) ? push : 0);
  }
  const nodes = d.nodes.map((n) => {
    const s = shifts.get(n.node.id)!;
    if (s === 0) return n;
    const moved = shiftRect(n, s);
    const centre = shiftPoint({ x: n.cx, y: n.cy }, s);
    return { ...moved, cx: centre.x, cy: centre.y, textBox: shiftRect(n.textBox, s) };
  });

  /** `stretched` for a group that has the cut running through it, so only its far part moves. */
  const how = new Map<string, "still" | "moved" | "stretched">();
  for (const c of d.clusters) {
    const cid = c.cluster.id;
    if (!isOutside(cid)) how.set(cid, "still");
    else if (holdsBox(cid)) how.set(cid, "stretched");
    else {
      const members = d.nodes.filter((n) => ctx.inside(n.node.id, cid));
      const going = members.filter((n) => shifts.get(n.node.id)! > 0 || push === 0).length;
      how.set(cid, members.length === 0 ? (past(c) ? "moved" : "still") : going === 0 ? "still" : going === members.length && span(c).near >= cut - EPS ? "moved" : "stretched");
    }
  }
  const clusters = d.clusters.map((c) => {
    const cid = c.cluster.id;
    const next = cid === id ? stretch(c, by) : how.get(cid) === "moved" ? shiftRect(c, push) : how.get(cid) === "stretched" ? stretch(c, push) : c;
    // The title stays in the top left corner of its box.
    return next === c ? c : { ...next, titleBox: { ...c.titleBox, x: c.titleBox.x + next.x - c.x, y: c.titleBox.y + next.y - c.y } };
  });

  // ---- lines and their labels
  const stale = new Set<number>();
  const pointShift = (p: Point): number => (u(p) >= cut - EPS ? push : 0);
  /** Whether an end of a line still meets what it joins once it has moved by `s`. */
  const meets = (end: string, p: Point, s: number): boolean => {
    if (push === 0) return true;
    const node = shifts.get(end);
    if (node !== undefined) return node === s;
    const group = how.get(end);
    return group === "stretched" ? pointShift(p) === s : (group === "moved" ? push : 0) === s;
  };
  const moveAll = (e: PositionedFlowEdge, s: number): PositionedFlowEdge =>
    s === 0 ? e : { ...e, points: e.points.map((p) => shiftPoint(p, s)), ...(e.label !== undefined ? { label: shiftRect(e.label, s) } : {}) };

  const edges = d.edges.map((e): PositionedFlowEdge => {
    if (e.points.length === 0) return e;
    const { from, to, index } = e.edge;
    if (from === id && to === id) return e.points.every((p) => u(p) >= cut - EPS) ? moveAll(e, by) : e;
    if (isOwn(e)) return e;
    // A loop back to the same node keeps its shape, whatever it reaches.
    if (from === to && shifts.has(from)) return moveAll(e, shifts.get(from)!);
    const first = e.points[0]!;
    const last = e.points[e.points.length - 1]!;
    const onSide = (end: string, p: Point): boolean => end === id && Math.abs(u(p) - cut) <= 1;
    const outFirst = onSide(from, first);
    const outLast = onSide(to, last);
    if ((outFirst || meets(from, first, pointShift(first))) && (outLast || meets(to, last, pointShift(last)))) {
      const points = e.points.map((p, i) =>
        (i === 0 && outFirst) || (i === e.points.length - 1 && outLast) ? shiftPoint(p, by) : shiftPoint(p, pointShift(p)),
      );
      return { ...e, points, ...(e.label !== undefined ? { label: shiftRect(e.label, past(e.label) ? push : 0) } : {}) };
    }
    for (const s of [0, push]) {
      if (!meets(from, first, s) || !meets(to, last, s) || outFirst || outLast) continue;
      const kept = moveAll(e, s);
      const hits = [...runs(kept.points), ...(kept.label !== undefined ? [kept.label] : [])].some(
        (r) => inLane(r, 0) && span(r).far > cut && span(r).near < cut + by + EPS,
      );
      if (!hits) return kept;
    }
    stale.add(index);
    return e;
  });

  const dividers = d.dividers?.map((v): RegionDivider => {
    if (v.cluster === id) {
      // A line between regions ends on the border of the box, or under its title.
      const edge = cut - (side === "top" ? INNER_TOP : EPS);
      const end = (p: Point): Point => (u(p) >= edge ? shiftPoint(p, by) : p);
      return { ...v, from: end(v.from), to: end(v.to) };
    }
    const state = how.get(v.cluster);
    if (state === undefined || state === "still") return v;
    const s = (p: Point): number => (state === "moved" ? push : pointShift(p));
    return { ...v, from: shiftPoint(v.from, s(v.from)), to: shiftPoint(v.to, s(v.to)) };
  });

  return { drawing: { nodes, clusters, edges, dividers }, by, stale };
};
