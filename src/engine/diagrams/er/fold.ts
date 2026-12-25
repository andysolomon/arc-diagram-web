import type { Point, Rect } from "../flowchart/layout.ts";

/** Everything ELK placed, before the margins and the legend. */
export interface Drawing<Label extends Rect> {
  readonly boxes: ReadonlyMap<string, Rect>;
  readonly routes: ReadonlyMap<number, ReadonlyArray<Point>>;
  readonly labels: ReadonlyMap<number, Label>;
}

/** What a fold must not cut through. */
export interface Whole {
  /** The lines from a card to itself, each with its label. */
  readonly loops: ReadonlySet<number>;
  /** Cards that share a grid. */
  readonly groups: ReadonlyArray<ReadonlyArray<string>>;
}

const FOLD_ABOVE_WIDTH = 1400;
const MAX_ROWS = 6;
/** A drawing is judged by how large it can be on a page of this size. */
const PAGE = { width: 1200, height: 1500 } as const;
/** How much larger a folded drawing has to be there to be worth its turns. */
export const WORTH_FOLDING = 1.2;
/** What each line that turns, and each pair that crosses as it does, takes off that size. */
const TURN_COST = 0.03;
/** What a first row that leaves the top corner empty takes off it, at most. */
const EMPTY_CORNER_COST = 0.15;
const ROW_GAP = 64;
/** From the cards to the first turning line: past the marks, and room for the bend. */
const TURN_GAP = 32;
const LANE_GAP = 14;

interface Cut {
  readonly x: number;
  /** The heights of the lines that cross here. Those that share a trunk count once. */
  readonly lines: ReadonlyArray<number>;
}

interface Row {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface Plan {
  readonly cuts: ReadonlyArray<Cut>;
  readonly rows: ReadonlyArray<Row>;
}

const around = (points: ReadonlyArray<Point>): Rect => {
  const [x, y] = [Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y))];
  return { x, y, width: Math.max(...points.map((p) => p.x)) - x, height: Math.max(...points.map((p) => p.y)) - y };
};

const corners = (r: Rect): ReadonlyArray<Point> => [r, { x: r.x + r.width, y: r.y + r.height }];

/** The places between two columns where every line crosses once, and level. One for each gap, where the fewest do. */
const cutsBetweenColumns = <L extends Rect>({ boxes, routes, labels }: Drawing<L>, { loops, groups }: Whole): ReadonlyArray<Cut> => {
  const cards = [...boxes.values()];
  // The label of a line to the same card is beside it, not on it, and has to stay with it.
  const withLoop = ([index, l]: readonly [number, L]): Rect => (loops.has(index) ? around([...corners(l), ...routes.get(index)!]) : l);
  const grouped = groups.map((ids) => around(ids.flatMap((id) => corners(boxes.get(id)!))));
  const solid = [...cards, ...grouped, ...[...labels].map(withLoop)];
  const stops = [...new Set([...solid.flatMap((r) => [r.x, r.x + r.width]), ...[...routes.values()].flat().map((p) => p.x)])].sort((a, b) => a - b);
  const best = new Map<number, Cut>();
  stops.slice(1).forEach((stop, i) => {
    const x = (stops[i]! + stop) / 2;
    if (stop - stops[i]! < 1 || solid.some((r) => r.x < x && r.x + r.width > x)) return;
    const lines = new Set<number>();
    for (const points of routes.values()) {
      const crossing = points.slice(1).flatMap((b, s) => (points[s]!.x < x !== b.x < x ? [b.y] : []));
      if (crossing.length > 1) return;
      for (const y of crossing) lines.add(Math.round(y * 100) / 100);
    }
    const gap = cards.filter((c) => c.x < x).length;
    if (gap === 0 || gap === cards.length) return;
    const known = best.get(gap);
    if (known === undefined || lines.size < known.lines.length) best.set(gap, { x, lines: [...lines].sort((a, b) => a - b) });
  });
  return [...best.values()].sort((a, b) => a.x - b.x);
};

/** What is between two cuts, and the lines that pass through from one to the other. */
const rowBetween = <L extends Rect>({ boxes, routes, labels }: Drawing<L>, from: number, to: number, passing: ReadonlyArray<number>): Row => {
  const rects = [...boxes.values(), ...labels.values()].filter((r) => r.x > from && r.x < to);
  const points = [...routes.values()].flat().filter((p) => p.x > from && p.x < to);
  return {
    left: Math.min(...rects.map((r) => r.x), ...points.map((p) => p.x)),
    right: Math.max(...rects.map((r) => r.x + r.width), ...points.map((p) => p.x)),
    top: Math.min(...rects.map((r) => r.y), ...points.map((p) => p.y), ...passing),
    bottom: Math.max(...rects.map((r) => r.y + r.height), ...points.map((p) => p.y), ...passing),
  };
};

export const sizeOnPage = (width: number, height: number): number => Math.min(1, PAGE.width / width, PAGE.height / height);

const lanesWidth = (cuts: ReadonlyArray<Cut>): number =>
  cuts.length === 0 ? 0 : TURN_GAP + LANE_GAP * (Math.max(...cuts.map((c) => c.lines.length)) - 1);

const scoreOf = ({ cuts, rows }: Plan): number => {
  const right = cuts.filter((_, i) => i % 2 === 0);
  const left = cuts.filter((_, i) => i % 2 === 1);
  const widest = Math.max(...rows.map((r) => r.right - r.left));
  const width = widest + lanesWidth(right) + lanesWidth(left);
  const height = rows.reduce((sum, r) => sum + r.bottom - r.top, 0) + ROW_GAP * cuts.length;
  const turns = cuts.reduce((sum, { lines: { length: n } }) => sum + n + (n * (n - 1)) / 2, 0);
  const emptyCorner = 1 - (rows[0]!.right - rows[0]!.left) / widest;
  return (sizeOnPage(width, height) * (1 - EMPTY_CORNER_COST * emptyCorner)) / (1 + TURN_COST * turns);
};

const bestPlan = <L extends Rect>(drawing: Drawing<L>, whole: Whole): Plan | undefined => {
  const cuts = cutsBetweenColumns(drawing, whole);
  const bounds = [-Infinity, ...cuts.map((c) => c.x), Infinity];
  const last = bounds.length - 1;
  const rows = bounds.map((from, i) => bounds.map((to, k) => (k > i ? rowBetween(drawing, from, to, [...(cuts[i - 1]?.lines ?? []), ...(cuts[k - 1]?.lines ?? [])]) : undefined)));
  const all = rows[0]![last]!;
  if (all.right - all.left <= FOLD_ABOVE_WIDTH) return undefined;
  let best: { readonly plan: Plan; readonly score: number } | undefined;
  const extend = (plan: Plan, from: number): void => {
    // The rows so far already take up this much, whatever comes under them.
    const widest = Math.max(1, ...plan.rows.map((r) => r.right - r.left));
    const height = Math.max(1, plan.rows.reduce((sum, r) => sum + r.bottom - r.top, 0));
    if (best !== undefined && sizeOnPage(widest, height) <= best.score) return;
    const full: Plan = { ...plan, rows: [...plan.rows, rows[from]![last]!] };
    const score = scoreOf(full);
    if (full.cuts.length > 0 && (best === undefined || score > best.score)) best = { plan: full, score };
    if (full.rows.length === MAX_ROWS) return;
    for (let to = from + 1; to < last; to += 1) extend({ cuts: [...plan.cuts, cuts[to - 1]!], rows: [...plan.rows, rows[from]![to]!] }, to);
  };
  extend({ cuts: [], rows: [] }, 0);
  return best !== undefined && best.score >= WORTH_FOLDING * sizeOnPage(all.right - all.left, all.bottom - all.top) ? best.plan : undefined;
};

const mirrored = <L extends Rect>({ boxes, routes, labels }: Drawing<L>): Drawing<L> => {
  const flip = <R extends Rect>(r: R): R => ({ ...r, x: -r.x - r.width });
  return {
    boxes: new Map([...boxes].map(([id, b]) => [id, flip(b)])),
    routes: new Map([...routes].map(([index, points]) => [index, points.map((p) => ({ x: -p.x, y: p.y }))])),
    labels: new Map([...labels].map(([index, l]) => [index, flip(l)])),
  };
};

/**
 * Folds a drawing that is too wide to read into rows that run to and fro, like a path down a
 * hillside: each row starts under the end of the one before it, so a line between them only has
 * to turn the corner. Relationships have no direction to read them in, so a row can run back.
 * The first row starts at the left, or at the right of a drawing that runs from there.
 */
export const foldRows = <L extends Rect>(drawing: Drawing<L>, whole: Whole, from: "left" | "right"): Drawing<L> =>
  from === "right" ? mirrored(foldedFromLeft(mirrored(drawing), whole)) : foldedFromLeft(drawing, whole);

const foldedFromLeft = <L extends Rect>(drawing: Drawing<L>, whole: Whole): Drawing<L> => {
  const plan = bestPlan(drawing, whole);
  if (plan === undefined) return drawing;
  const { cuts, rows } = plan;

  // Every other row is a mirror image. Each lines up with those above it on the side of the turn.
  const placed: Array<{ readonly at: (x: number) => number; readonly down: number; readonly left: number; readonly right: number }> = [];
  rows.forEach((row, i) => {
    const width = row.right - row.left;
    const above = placed[i - 1];
    const edge = { left: Math.min(...placed.map((p) => p.left)), right: Math.max(...placed.map((p) => p.right)) };
    const back = i % 2 === 1;
    const left = above === undefined ? row.left : back ? edge.right - width : edge.left;
    placed.push({
      at: back ? (x) => left + row.right - x : (x) => left + x - row.left,
      down: above === undefined ? 0 : rows[i - 1]!.bottom + above.down + ROW_GAP - row.top,
      left,
      right: left + width,
    });
  });
  const rowAt = (x: number): number => cuts.filter((c) => c.x < x).length;
  const movedPoint = (p: Point, row: number): Point => ({ x: placed[row]!.at(p.x), y: p.y + placed[row]!.down });
  const movedRect = <R extends Rect>(r: R): R => {
    const row = placed[rowAt(r.x)]!;
    return { ...r, x: Math.min(row.at(r.x), row.at(r.x + r.width)), y: r.y + row.down };
  };

  /** Where a line that crosses a cut goes down, or up, between the rows at its two sides. */
  const laneX = (cut: number, y: number): number => {
    const beside = [placed[cut]!, placed[cut + 1]!];
    const lane = cuts[cut]!.lines.findIndex((l) => Math.abs(l - y) < 0.02);
    const out = TURN_GAP + LANE_GAP * lane;
    return cut % 2 === 0 ? Math.max(...beside.map((p) => p.right)) + out : Math.min(...beside.map((p) => p.left)) - out;
  };
  const rerouted = (points: ReadonlyArray<Point>): ReadonlyArray<Point> =>
    points.flatMap((p, i) => {
      const before = points[i - 1];
      if (before === undefined) return [movedPoint(p, rowAt(p.x))];
      const turns: Array<Point> = [];
      const [from, to] = [rowAt(before.x), rowAt(p.x)];
      const step = Math.sign(to - from);
      for (let row = from; row !== to; row += step) {
        const x = laneX(Math.min(row, row + step), p.y);
        turns.push({ x, y: p.y + placed[row]!.down }, { x, y: p.y + placed[row + step]!.down });
      }
      return [...turns, movedPoint(p, to)];
    });

  return {
    boxes: new Map([...drawing.boxes].map(([id, b]) => [id, movedRect(b)])),
    routes: new Map([...drawing.routes].map(([index, points]) => [index, rerouted(points)])),
    labels: new Map([...drawing.labels].map(([index, l]) => [index, movedRect(l)])),
  };
};
