import type { Point, Rect } from "./layout.ts";
import type { FlowchartModel } from "./model.ts";

const FOLD_ABOVE_WIDTH = 1000;
const FOLD_ABOVE_ASPECT_RATIO = 2.5;
const ROW_WIDTH_GOAL = 860;
const MAX_ROWS = 4;
const MAX_SHARE_OF_UNFOLDED_WIDTH = 0.75;
const MIN_ROW_WIDTH = 90;
const TURN_GAP = 24;
const ROW_GAP = 72;

type Routes = ReadonlyMap<number, ReadonlyArray<Point>>;

export interface FoldItem {
  readonly box: Rect;
  readonly ids: ReadonlyArray<string>;
}

export interface Fold {
  readonly shifts: ReadonlyMap<string, Point>;
  readonly routes: Routes;
}

interface Cut {
  readonly x: number;
  readonly edge: number;
  readonly segment: number;
}

interface Extent {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface Rows {
  readonly cuts: ReadonlyArray<Cut>;
  readonly extents: ReadonlyArray<Extent>;
  readonly widest: number;
}

const extentBetween = (items: ReadonlyArray<FoldItem>, routes: Routes, from: number, to: number): Extent => {
  const boxes = items.map((i) => i.box).filter((b) => b.x > from && b.x < to);
  const points = [...routes.values()].flat().filter((p) => p.x > from && p.x < to);
  return {
    left: Math.min(...boxes.map((b) => b.x), ...points.map((p) => p.x)),
    right: Math.max(...boxes.map((b) => b.x + b.width), ...points.map((p) => p.x)),
    top: Math.min(...boxes.map((b) => b.y), ...points.map((p) => p.y)),
    bottom: Math.max(...boxes.map((b) => b.y + b.height), ...points.map((p) => p.y)),
  };
};

const edgesAtMarkers = (model: FlowchartModel): ReadonlySet<number> => {
  const shapes = new Map(model.nodes.map((n) => [n.id, n.shape]));
  return new Set(model.edges.filter((e) => shapes.get(e.from) === "start" || shapes.get(e.to) === "end").map((e) => e.index));
};

const cutsWhereOneEdgeCrosses = (model: FlowchartModel, items: ReadonlyArray<FoldItem>, routes: Routes): ReadonlyArray<Cut> => {
  const uncuttable = edgesAtMarkers(model);
  const sides = items.flatMap((i) => [i.box.x, i.box.x + i.box.width]);
  const bends = [...routes.values()].flat().map((p) => p.x);
  const stops = [...new Set([...sides, ...bends])].sort((a, b) => a - b);
  const cuts: Array<Cut> = [];
  for (const [i, stop] of stops.slice(1).entries()) {
    const x = (stops[i]! + stop) / 2;
    if (stop - stops[i]! < 1 || items.some((k) => k.box.x < x && k.box.x + k.box.width > x)) continue;
    const crossing = [...routes].flatMap(([edge, points]) =>
      points.slice(1).flatMap((b, s) => ((points[s]!.x < x) !== (b.x < x) ? [{ edge, segment: s }] : [])),
    );
    const only = crossing[0];
    if (crossing.length !== 1 || only === undefined || uncuttable.has(only.edge)) continue;
    if (cuts.at(-1)?.edge !== only.edge) cuts.push({ x, ...only });
  }
  return cuts;
};

const narrowestRows = (cuts: ReadonlyArray<Cut>, extentOf: (from: number, to: number) => Extent): Rows | undefined => {
  const bounds = [-Infinity, ...cuts.map((c) => c.x), Infinity];
  const last = bounds.length - 1;
  const extentsFrom = bounds.map((from, i) => bounds.map((to, k) => (k > i ? extentOf(from, to) : undefined)));
  let best: Rows | undefined;
  const addRow = (chosen: ReadonlyArray<Cut>, extents: ReadonlyArray<Extent>, from: number, rowsLeft: number, widest: number): void => {
    for (let to = rowsLeft === 1 ? last : from + 1; to <= last - rowsLeft + 1; to += 1) {
      const row = extentsFrom[from]![to]!;
      const turns = (from > 0 ? TURN_GAP : 0) + (to < last ? TURN_GAP : 0);
      const wide = Math.max(widest, row.right - row.left + turns);
      if (row.right - row.left < MIN_ROW_WIDTH || (best !== undefined && wide >= best.widest)) continue;
      if (to === last) best = { cuts: chosen, extents: [...extents, row], widest: wide };
      else addRow([...chosen, cuts[to - 1]!], [...extents, row], to, rowsLeft - 1, wide);
    }
  };
  for (let count = 2; count <= MAX_ROWS && (best === undefined || best.widest > ROW_WIDTH_GOAL); count += 1) addRow([], [], 0, count, 0);
  return best;
};

const stackRows = (items: ReadonlyArray<FoldItem>, routes: Routes, { cuts, extents }: Rows, start: number): Fold => {
  const moves: Array<Point> = [];
  for (const [i, r] of extents.entries()) {
    const above = extents[i - 1];
    moves.push(above === undefined ? { x: 0, y: 0 } : { x: start + TURN_GAP - r.left, y: above.bottom + moves[i - 1]!.y + ROW_GAP - r.top });
  }
  const rowAt = (x: number): number => cuts.filter((c) => c.x < x).length;
  const moved = (p: Point, row: number): Point => ({ x: p.x + moves[row]!.x, y: p.y + moves[row]!.y });

  const rerouted = (points: ReadonlyArray<Point>, row: number): ReadonlyArray<Point> => {
    const { segment } = cuts[row]!;
    const before = points.slice(0, segment + 1).map((p) => moved(p, row));
    const after = points.slice(segment + 1).map((p) => moved(p, row + 1));
    const turnX = extents[row]!.right + moves[row]!.x + TURN_GAP;
    const returnY = extents[row]!.bottom + moves[row]!.y + ROW_GAP / 2;
    return [
      ...before,
      { x: turnX, y: before.at(-1)!.y },
      { x: turnX, y: returnY },
      { x: start, y: returnY },
      { x: start, y: after[0]!.y },
      ...after,
    ];
  };

  return {
    shifts: new Map(items.flatMap((i) => i.ids.map((id) => [id, moves[rowAt(i.box.x)]!] as const))),
    routes: new Map(
      [...routes].map(([edge, points]) => {
        const cutRow = cuts.findIndex((c) => c.edge === edge);
        return [edge, cutRow >= 0 ? rerouted(points, cutRow) : points.map((p) => moved(p, rowAt(p.x)))] as const;
      }),
    ),
  };
};

const mirrored = (p: Point): Point => ({ x: -p.x, y: p.y });
const mirroredRoutes = (routes: Routes): Routes => new Map([...routes].map(([edge, points]) => [edge, points.map(mirrored)]));

export const foldRows = (model: FlowchartModel, items: ReadonlyArray<FoldItem>, routes: Routes): Fold | undefined => {
  if (model.direction === "RL") {
    const mirroredItems = items.map((i) => ({ ...i, box: { ...i.box, x: -i.box.x - i.box.width } }));
    const folded = foldRows({ ...model, direction: "LR" }, mirroredItems, mirroredRoutes(routes));
    return folded === undefined
      ? undefined
      : { shifts: new Map([...folded.shifts].map(([id, by]) => [id, mirrored(by)])), routes: mirroredRoutes(folded.routes) };
  }
  const extentOf = (from: number, to: number): Extent => extentBetween(items, routes, from, to);
  const whole = extentOf(-Infinity, Infinity);
  const width = whole.right - whole.left;
  if (width <= FOLD_ABOVE_WIDTH || width < FOLD_ABOVE_ASPECT_RATIO * (whole.bottom - whole.top)) return undefined;
  const rows = narrowestRows(cutsWhereOneEdgeCrosses(model, items, routes), extentOf);
  if (rows === undefined || rows.widest > MAX_SHARE_OF_UNFOLDED_WIDTH * width) return undefined;
  return stackRows(items, routes, rows, whole.left);
};
