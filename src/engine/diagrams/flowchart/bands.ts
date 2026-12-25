import { crossesRect, horizontal, runsAlongside, simplified, vertical } from "./geometry.ts";
import type { Point, Rect } from "./layout.ts";
import type { FlowBand } from "./model.ts";

const STACK_GAP = 40;
const CHANNEL_CLEAR = 28;
const LABELLED_TRACK = 24;
const BARE_TRACK = 14;
const GAP_BETWEEN_BANDS = 24;

export interface BandItem {
  readonly id: string;
  readonly box: Rect;
  /** The box with the room its notes and transitions to itself take. */
  readonly room: Rect;
  /** Where the flow meets it. The first one met in a column sits on its row's centre line. */
  readonly rank: number;
}

export interface BandEdge {
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly labelled: boolean;
}

export interface BandStrip {
  readonly band: FlowBand;
  readonly y: number;
  readonly height: number;
}

export interface BandPlan {
  readonly corners: ReadonlyMap<string, Point>;
  /** For each transition that passes over a column on its way, the flat boxes it goes through, one a column. */
  readonly ways: ReadonlyMap<number, ReadonlyArray<Rect>>;
  readonly strips: ReadonlyArray<BandStrip>;
}

interface Slot {
  readonly item: BandItem;
  readonly column: number;
  /** The middle of its box, from its lane's centre line. */
  readonly middle: number;
}

interface Lane {
  readonly band?: FlowBand | undefined;
  readonly slots: ReadonlyArray<Slot>;
  readonly top: number;
  readonly bottom: number;
}

const middleOf = (r: Rect): number => r.y + r.height / 2;

/** The items ELK put in one layer overlap along the flow, and those of different layers don't. */
const columnsOf = (items: ReadonlyArray<BandItem>): ReadonlyArray<ReadonlyArray<BandItem>> => {
  const columns: Array<Array<BandItem>> = [];
  let right = -Infinity;
  for (const item of [...items].sort((a, b) => a.box.x - b.box.x)) {
    if (item.box.x >= right) columns.push([]);
    columns.at(-1)!.push(item);
    right = Math.max(right, item.box.x + item.box.width);
  }
  return columns;
};

const stacked = (column: ReadonlyArray<BandItem>, index: number): ReadonlyArray<Slot> => {
  const order = [...column].sort((a, b) => middleOf(a.box) - middleOf(b.box));
  const first = order.reduce((a, b) => (b.rank < a.rank ? b : a));
  const above = (i: BandItem): number => middleOf(i.box) - i.room.y;
  const below = (i: BandItem): number => i.room.y + i.room.height - middleOf(i.box);
  const at = order.indexOf(first);
  const middles = order.map(() => 0);
  for (let i = at - 1; i >= 0; i -= 1) middles[i] = middles[i + 1]! - above(order[i + 1]!) - STACK_GAP - below(order[i]!);
  for (let i = at + 1; i < order.length; i += 1) middles[i] = middles[i - 1]! + below(order[i - 1]!) + STACK_GAP + above(order[i]!);
  return order.map((item, i) => ({ item, column: index, middle: middles[i]! }));
};

/**
 * Where a chart with bands, running left to right, puts its states: in the columns they have
 * without the bands, each in its band's row or the main one. A transition past other states runs
 * in the channel beside the main row, so it goes through no band further out than its ends.
 */
export const planBands = (
  bands: ReadonlyArray<FlowBand>,
  items: ReadonlyArray<BandItem>,
  edges: ReadonlyArray<BandEdge>,
  titleHeight: number,
  padding: number,
): BandPlan => {
  const columns = columnsOf(items);
  const bandOf = new Map(bands.flatMap((b) => b.nodes.map((id) => [id, b] as const)));
  const laneFor = (band: FlowBand | undefined): Lane => {
    const slots = columns.flatMap((column, i) => {
      const own = column.filter((item) => bandOf.get(item.id) === band);
      return own.length === 0 ? [] : stacked(own, i);
    });
    const edgeOf = (s: Slot, side: "top" | "bottom"): number =>
      s.middle - middleOf(s.item.box) + s.item.room.y + (side === "top" ? 0 : s.item.room.height);
    return {
      band,
      slots,
      top: Math.min(0, ...slots.map((s) => edgeOf(s, "top"))),
      bottom: Math.max(0, ...slots.map((s) => edgeOf(s, "bottom"))),
    };
  };
  const main = laneFor(undefined);
  const above = bands.filter((b) => b.side === "above").map(laneFor);
  const below = bands.filter((b) => b.side === "below").map(laneFor);
  const placeOf = new Map(
    [main, ...above, ...below].flatMap((lane) => lane.slots.map((s) => [s.item.id, { ...s, lane }] as const)),
  );

  // ---- a track for each transition that has to go around something
  interface Passing extends BandEdge {
    /** The channel it runs in. None when it goes straight on along its row. */
    readonly side?: "above" | "below" | undefined;
    readonly first: number;
    readonly last: number;
  }
  const passing: Array<Passing> = [];
  for (const e of edges) {
    const from = placeOf.get(e.from)!;
    const to = placeOf.get(e.to)!;
    const [first, last] = [from.column, to.column];
    if (last - first < 2) continue;
    const nothingBetween = !from.lane.slots.some((s) => s.column > first && s.column < last);
    if (from.lane === to.lane && from.middle === to.middle && nothingBetween) {
      passing.push({ ...e, first, last });
      continue;
    }
    const sides = [from, to].flatMap((s) => s.lane.band?.side ?? []);
    const freeSide = above.length > 0 && below.length === 0 ? "below" : "above";
    passing.push({ ...e, side: sides[0] ?? freeSide, first, last });
  }
  const levels = new Map<number, number>();
  const heights = { above: [] as Array<number>, below: [] as Array<number> };
  // Shorter ones run closer to the main row, inside the longer ones.
  for (const e of [...passing].sort((a, b) => a.last - a.first - (b.last - b.first))) {
    if (e.side === undefined) continue;
    const taken = passing.filter((o) => o.side === e.side && levels.has(o.index) && o.first < e.last && e.first < o.last);
    let level = 0;
    while (taken.some((o) => levels.get(o.index) === level)) level += 1;
    levels.set(e.index, level);
    heights[e.side][level] = Math.max(heights[e.side][level] ?? 0, e.labelled ? LABELLED_TRACK : BARE_TRACK);
  }
  // A label sits over its line, so above the main row a track's height is the room beyond it.
  const depthOf = (side: "above" | "below", level: number): number =>
    CHANNEL_CLEAR + (side === "above" ? heights.above.slice(0, level) : heights.below.slice(1, level + 1)).reduce((a, b) => a + b, 0);
  const channel = (side: "above" | "below"): number =>
    heights[side].length === 0 ? CHANNEL_CLEAR : depthOf(side, heights[side].length - 1) + CHANNEL_CLEAR;

  // ---- the rows, out from the main one
  const strips: Array<BandStrip> = [];
  const centres = new Map<Lane, number>([[main, 0]]);
  let y = main.top - channel("above");
  for (const lane of [...above].reverse()) {
    const height = titleHeight + (lane.bottom - lane.top) + padding;
    strips.unshift({ band: lane.band!, y: y - height, height });
    centres.set(lane, y - padding - lane.bottom);
    y -= height + GAP_BETWEEN_BANDS;
  }
  y = main.bottom + channel("below");
  for (const lane of below) {
    const height = titleHeight + (lane.bottom - lane.top) + padding;
    strips.push({ band: lane.band!, y, height });
    centres.set(lane, y + titleHeight - lane.top);
    y += height + GAP_BETWEEN_BANDS;
  }

  const corners = new Map(
    [...placeOf].map(([id, s]) => [id, { x: s.item.box.x, y: centres.get(s.lane)! + s.middle - s.item.box.height / 2 }]),
  );
  const ways = new Map(
    passing.map((e) => {
      const from = placeOf.get(e.from)!;
      const depth = e.side === undefined ? 0 : depthOf(e.side, levels.get(e.index)!);
      const y =
        e.side === undefined ? centres.get(from.lane)! + from.middle
        : e.side === "above" ? main.top - depth
        : main.bottom + depth;
      const passed = columns.slice(e.first + 1, e.last).map((column) => {
        const x = Math.min(...column.map((i) => i.box.x));
        return { x, y, width: Math.max(...column.map((i) => i.box.x + i.box.width)) - x, height: 0 };
      });
      return [e.index, passed];
    }),
  );
  return { corners, ways, strips };
};

// ---------------------------------------------------------------- where on its state a transition ends

const MIN_TURN = 16;
const SIDE_CORNER = 12;
const CORNER_CURVE = 10;
const TOP_CORNER = 6;
const LEAST_STEP = 12;
/** Lines this far apart have room for a label between them. */
const LABEL_STEP = 20;
const MOST_STEP = 24;
const LINE_GAP = 10;
const BOX_GAP = 8;

export interface EndItem {
  readonly id: string;
  readonly box: Rect;
  /** Its notes, and the room for its transitions to itself. */
  readonly around: ReadonlyArray<Rect>;
  readonly inMainRow: boolean;
  /** Whether a line may end on its top or bottom. A fork or join bar is too thin. */
  readonly turns: boolean;
  /** Whether it has so many transitions to itself that they meet it within 8px of its corners. */
  readonly loopsToCorners: boolean;
}

type Route = ReadonlyArray<Point>;
type Routes = ReadonlyMap<number, Route>;

interface End {
  readonly edge: number;
  readonly atStart: boolean;
  readonly item: EndItem;
}

/** An end to move from its state's left or right to its top or bottom. */
interface Turn extends End {
  readonly side: "top" | "bottom";
  /** The height at which the line goes across, before or after the state. */
  readonly level: number;
  readonly toRight: boolean;
  /** The other end, to turn if this one can't be. */
  readonly otherwise?: Turn | undefined;
}

const outward = (end: End, routes: Routes): Route => {
  const route = routes.get(end.edge)!;
  return end.atStart ? route : [...route].reverse();
};

const segmentsOf = (route: Route): ReadonlyArray<readonly [Point, Point]> => route.slice(1).map((b, i) => [route[i]!, b] as const);

const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

const turnFor = (end: End, routes: Routes): Turn | undefined => {
  const [p0, p1, p2, p3] = outward(end, routes);
  if (p0 === undefined || p1 === undefined || p2 === undefined || p3 === undefined || !end.item.turns) return undefined;
  if (!horizontal(p0, p1) || !vertical(p1, p2) || !horizontal(p2, p3) || p1.x > p0.x !== p3.x > p2.x) return undefined;
  const { box } = end.item;
  const side = p2.y <= box.y - MIN_TURN ? "top" : p2.y >= box.y + box.height + MIN_TURN ? "bottom" : undefined;
  return side === undefined ? undefined : { ...end, side, level: p2.y, toRight: p3.x > p2.x };
};

/** Left to right: lines from the left, nearest first, then lines to the right, furthest first, so none cross. */
const alongTheTop = (a: Turn, b: Turn): number => {
  if (a.toRight !== b.toRight) return a.toRight ? 1 : -1;
  const reach = (t: Turn): number => Math.abs(t.level - middleOf(t.item.box));
  return (a.toRight ? reach(b) - reach(a) : reach(a) - reach(b)) || a.edge - b.edge;
};

const sameSide = (turns: ReadonlyArray<Turn>, t: Turn): ReadonlyArray<Turn> =>
  turns.filter((o) => o.item === t.item && o.side === t.side).sort(alongTheTop);

const stepAlong = (length: number, corner: number, count: number): number =>
  count < 2 ? MOST_STEP : Math.min(MOST_STEP, (length - 2 * corner) / (count - 1));

const withTurns = (routes: Routes, turns: ReadonlyArray<Turn>): Routes => {
  const legs = new Map(
    turns.map((t) => {
      const { box } = t.item;
      const together = sameSide(turns, t);
      const x = box.x + box.width / 2 + (together.indexOf(t) - (together.length - 1) / 2) * stepAlong(box.width, SIDE_CORNER, together.length);
      return [`${t.edge} ${t.atStart}`, [{ x, y: t.side === "top" ? box.y : box.y + box.height }, { x, y: t.level }]] as const;
    }),
  );
  return new Map(
    [...routes].map(([index, route]) => {
      const [start, end] = [legs.get(`${index} true`), legs.get(`${index} false`)];
      return [index, [...(start ?? []), ...route.slice(start ? 3 : 0, end ? -3 : undefined), ...(end ? [...end].reverse() : [])]];
    }),
  );
};

/** Whether a route, as it leaves one of its ends, keeps off every state, note and other line. */
const isClear = (end: End, routes: Routes, items: ReadonlyArray<EndItem>, other: string): boolean => {
  const all = segmentsOf(outward(end, routes));
  return all.slice(0, 2).every(([a, b], i) => {
    const meets = (item: EndItem): boolean => {
      const endsHere = (i === 0 && item.id === end.item.id) || (i === all.length - 1 && item.id === other);
      return crossesRect(a, b, endsHere ? item.box : grown(item.box, BOX_GAP)) || item.around.some((r) => crossesRect(a, b, r));
    };
    const alongside = ([index, points]: readonly [number, Route]): boolean =>
      index !== end.edge && segmentsOf(points).some(([c, d]) => runsAlongside(a, b, c, d, LINE_GAP));
    return !items.some(meets) && ![...routes].some(alongside);
  });
};

const turnedWhereClear = (routes: Routes, ends: ReadonlyArray<End>, items: ReadonlyArray<EndItem>, across: (end: End) => string): Routes => {
  let turns = [...new Set(ends.map((e) => e.edge))].flatMap((edge): ReadonlyArray<Turn> => {
    const both = ends.filter((e) => e.edge === edge).flatMap((end) => turnFor(end, routes) ?? []);
    if (routes.get(edge)!.length >= 6 || both.length < 2) return both;
    // A short route goes up or down once, and only one end can take that over.
    const [first, second] = both[1]!.item.inMainRow && !both[0]!.item.inMainRow ? [both[1]!, both[0]!] : [both[0]!, both[1]!];
    return [{ ...first, otherwise: second }];
  });
  for (;;) {
    const drawn = withTurns(routes, turns);
    const blocked = turns.findLast(
      (t) => stepAlong(t.item.box.width, SIDE_CORNER, sameSide(turns, t).length) < LEAST_STEP || !isClear(t, drawn, items, across(t)),
    );
    if (blocked === undefined) return drawn;
    turns = turns.flatMap((t) => (t !== blocked ? [t] : t.otherwise !== undefined ? [t.otherwise] : []));
  }
};

/**
 * Spreads the ends left on each state's left and right around the middle of that side. The
 * ones that can run straight to a state on the same row get the middle, so they line up.
 */
const spreadWhereClear = (routes: Routes, ends: ReadonlyArray<End>, items: ReadonlyArray<EndItem>, across: (end: End) => string): Routes => {
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const sideOf = (end: End): string | undefined => {
    const [p0, p1] = outward(end, routes);
    return horizontal(p0!, p1!) ? `${end.item.id} ${p1!.x > p0!.x ? "right" : "left"}` : undefined;
  };
  const heightOf = (end: End): number => outward(end, routes)[0]!.y;
  /** Whether the other end of its line, if that is on a top or bottom, still has a leg to turn on. */
  const turnsAcross = (end: End, drawn: Routes): boolean => {
    const other = { ...end, atStart: !end.atStart };
    const [tip, bend] = outward(other, drawn);
    return sideOf(other) !== undefined || (vertical(tip!, bend!) && Math.abs(bend!.y - tip!.y) >= MIN_TURN);
  };
  const runsStraight = (end: End): boolean => {
    const [from, to] = [end.item, itemOf.get(across(end))!];
    const y = middleOf(from.box);
    const [a, b] = [{ x: from.box.x, y }, { x: to.box.x, y }];
    return (
      Math.abs(middleOf(to.box) - y) < 0.5 &&
      ends.every((e) => e.edge !== end.edge || sideOf(e) !== undefined) &&
      !items.some((i) => i !== from && i !== to && crossesRect(a, b, grown(i.box, BOX_GAP)))
    );
  };
  const sides = new Map<string, ReadonlyArray<End>>();
  for (const end of ends) {
    const side = sideOf(end);
    if (side !== undefined) sides.set(side, [...(sides.get(side) ?? []), end].sort((a, b) => heightOf(a) - heightOf(b)));
  }
  const level = new Set(ends.filter((e) => e.atStart && runsStraight(e)).map((e) => e.edge));
  const heights = new Map<string, { readonly side: string; readonly end: End; readonly y: number }>();
  /** The place along a side, counted from its first line, that goes in the middle of it. */
  const middleAmong = (own: ReadonlyArray<End>): number => {
    const straight = own.flatMap((e, i) => (level.has(e.edge) ? [i] : []));
    const [first, last] = [straight[0], straight.at(-1)];
    return first === undefined || last === undefined || last - first >= straight.length ? (own.length - 1) / 2 : (first + last) / 2;
  };
  const stepOn = (own: ReadonlyArray<End>): number => {
    const furthest = Math.max(middleAmong(own), own.length - 1 - middleAmong(own));
    if (furthest === 0) return MOST_STEP;
    const keepingOff = (corner: number): number => (own[0]!.item.box.height / 2 - corner) / furthest;
    const step = Math.max(Math.min(MOST_STEP, keepingOff(CORNER_CURVE)), Math.min(LABEL_STEP, keepingOff(own[0]!.item.loopsToCorners ? CORNER_CURVE : TOP_CORNER)));
    return step < LEAST_STEP ? 0 : step;
  };
  for (const [side, own] of sides) {
    // Lines that run straight across need the same step at both ends.
    const facing = ends.filter((e) => level.has(e.edge) && own.some((o) => o.edge === e.edge && o !== e)).map((e) => sides.get(sideOf(e)!)!);
    const step = Math.min(...[own, ...facing].map(stepOn));
    if (step === 0) continue;
    own.forEach((end, i) => heights.set(`${end.edge} ${end.atStart}`, { side, end, y: middleOf(end.item.box) + (i - middleAmong(own)) * step }));
  }
  for (;;) {
    const drawn = new Map(
      [...routes].map(([index, route]) => {
        const [start, end] = [heights.get(`${index} true`)?.y, heights.get(`${index} false`)?.y];
        const [a, z] = [route[0]!, route.at(-1)!];
        if (start !== undefined && start === end && level.has(index)) return [index, [{ ...a, y: start }, { ...z, y: start }]] as const;
        const halfway = (a.x + z.x) / 2;
        const points = route.length > 2 ? [...route] : [a, { x: halfway, y: a.y }, { x: halfway, y: z.y }, z];
        if (start !== undefined) points.splice(0, 2, { ...points[0]!, y: start }, { ...points[1]!, y: start });
        if (end !== undefined) points.splice(-2, 2, { ...points.at(-2)!, y: end }, { ...points.at(-1)!, y: end });
        return [index, simplified(points)] as const;
      }),
    );
    const blocked = [...heights.values()].find(({ end }) => !isClear(end, drawn, items, across(end)) || !turnsAcross(end, drawn));
    if (blocked === undefined) return drawn;
    // Both sides of a straight line go back together, or it would get a step in it.
    const straight = new Set(sides.get(blocked.side)!.map((e) => e.edge).filter((index) => level.has(index)));
    const back = new Set([blocked.side, ...ends.flatMap((e) => (straight.has(e.edge) ? (sideOf(e) ?? []) : []))]);
    for (const [key, { side }] of heights) if (back.has(side)) heights.delete(key);
  }
};

/**
 * Lets the transitions that go up or down from a state leave through its top or bottom, and
 * those that come to one arrive there, which keeps the left and right of the main row for the
 * main path. ELK only uses the left and right, and a line stays as it drew it where the way
 * from the top or bottom isn't clear.
 */
export const settleEnds = (routes: Routes, edges: ReadonlyArray<BandEdge>, items: ReadonlyArray<EndItem>): Routes => {
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const edgeOf = new Map(edges.map((e) => [e.index, e]));
  const ends = edges.flatMap((e): ReadonlyArray<End> => [
    { edge: e.index, atStart: true, item: itemOf.get(e.from)! },
    { edge: e.index, atStart: false, item: itemOf.get(e.to)! },
  ]);
  const across = ({ edge, atStart }: End): string => (atStart ? edgeOf.get(edge)!.to : edgeOf.get(edge)!.from);
  return spreadWhereClear(turnedWhereClear(routes, ends, items, across), ends, items, across);
};

/** Whether any two routes lie on top of each other, as many lines between two small markers can. */
export const anyOverlap = (routes: Routes): boolean => {
  const lines = [...routes.values()].map(segmentsOf);
  return lines.some((one, i) =>
    lines.slice(i + 1).some((other) => one.some(([a, b]) => other.some(([c, d]) => runsAlongside(a, b, c, d, 1)))),
  );
};
