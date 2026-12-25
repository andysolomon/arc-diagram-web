import type { Point, Rect } from "../flowchart/layout.ts";
import type { Drawing } from "./fold.ts";

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;
const same = (a: Point, b: Point): boolean => near(a.x, b.x) && near(a.y, b.y);
const lengthOf = (points: ReadonlyArray<Point>): number => points.slice(1).reduce((sum, b, i) => sum + Math.abs(b.x - points[i]!.x) + Math.abs(b.y - points[i]!.y), 0);

/** Leaves out the points where a route doesn't turn. */
export const straightened = (points: ReadonlyArray<Point>): ReadonlyArray<Point> =>
  points.reduce<ReadonlyArray<Point>>((done, p) => {
    const [before, last] = [done.at(-2), done.at(-1)];
    if (last !== undefined && same(last, p)) return done;
    const straight = before !== undefined && last !== undefined && ((near(before.x, last.x) && near(last.x, p.x)) || (near(before.y, last.y) && near(last.y, p.y)));
    return [...(straight ? done.slice(0, -1) : done), p];
  }, []);

/** Where two stretches that go the same way stop running over each other, if they do for more than a pixel. */
const partingOf = (a0: Point, a1: Point, b0: Point, b1: Point): Point | undefined => {
  for (const [along, across] of [["x", "y"], ["y", "x"]] as const) {
    if (!near(a0[across], a1[across]) || !near(b0[across], b1[across]) || !near(a0[across], b0[across])) continue;
    const way = Math.sign(a1[along] - a0[along]);
    // For one that goes the other way, the end comes before the start, and nothing is shared.
    const from = way * Math.max(way * a0[along], way * b0[along]);
    const to = way * Math.min(way * a1[along], way * b1[along]);
    if (way * (to - from) > 1) return along === "x" ? { x: to, y: a0.y } : { x: a0.x, y: to };
  }
  return undefined;
};

/** The last place where one route runs over the other: each as far as that, and the rest of each from there. */
const lastMeeting = (a: ReadonlyArray<Point>, b: ReadonlyArray<Point>) => {
  for (let i = a.length - 2; i >= 0; i -= 1)
    for (let j = b.length - 2; j >= 0; j -= 1) {
      const at = partingOf(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!);
      if (at !== undefined) return { toA: [...a.slice(0, i + 1), at], toB: [...b.slice(0, j + 1), at], restA: a.slice(i + 1), restB: b.slice(j + 1) };
    }
  return undefined;
};

/**
 * ELK draws the lines out of one key as a tree, but now and then lets one leave another and run
 * over it again further on, which draws a loop that leads nowhere. The one that went the long way
 * round then follows the other until they part for good. A label left behind by that moves to
 * its line, where `roomFor` says there is room: without any, the line stays as ELK drew it.
 */
export const untangled = <L extends Rect>(drawing: Drawing<L>, roomFor: (drawing: Drawing<L>, index: number) => (at: Rect) => boolean): Drawing<L> => {
  let now = drawing;
  const kept = new Set<string>();
  // Each line as it leaves either end, with those that leave the same point.
  const ends = [...drawing.routes].flatMap(([index, points]) => [{ index, back: false, at: points[0]! }, { index, back: true, at: points.at(-1)! }]);
  const from = ({ index, back }: (typeof ends)[number]): ReadonlyArray<Point> => (back ? [...now.routes.get(index)!].reverse() : now.routes.get(index)!);
  for (let again = true, rounds = 0; again && rounds < 4 * ends.length; rounds += 1) {
    again = false;
    for (const a of ends)
      for (const b of ends) {
        if (a.index >= b.index || !same(a.at, b.at) || kept.has(`${a.index} ${b.index}`)) continue;
        const [routeA, routeB] = [from(a), from(b)];
        const met = lastMeeting(routeA, routeB);
        if (met === undefined) continue;
        const longer = lengthOf(met.toA) > lengthOf(met.toB) ? a : b;
        const route = straightened(longer === a ? [...met.toB, ...met.restA] : [...met.toA, ...met.restB]);
        const old = straightened(longer === a ? routeA : routeB);
        if (route.length === old.length && route.every((p, i) => same(p, old[i]!))) continue;
        const next = moved(now, longer.index, longer.back ? [...route].reverse() : route, roomFor);
        if (next === undefined) kept.add(`${a.index} ${b.index}`);
        else [now, again] = [next, true];
      }
  }
  return now;
};

/** How near its line a label is kept, and how far from the ends of the stretch it is over. */
const REACH = 8;
const CLEAR_OF_ENDS = 24;
const OVER_LINE = 2;

/** The drawing with a line on a new route, and its label over that route still. */
const moved = <L extends Rect>(drawing: Drawing<L>, index: number, route: ReadonlyArray<Point>, roomFor: (drawing: Drawing<L>, index: number) => (at: Rect) => boolean): Drawing<L> | undefined => {
  const next = { ...drawing, routes: new Map([...drawing.routes, [index, route]]) };
  const label = drawing.labels.get(index);
  const stretches = route.slice(1).map((b, i) => ({ a: route[i]!, b }));
  const over = (l: Rect, { a, b }: (typeof stretches)[number]): boolean =>
    Math.min(a.x, b.x) < l.x + l.width + REACH && Math.max(a.x, b.x) > l.x - REACH && Math.min(a.y, b.y) < l.y + l.height + REACH && Math.max(a.y, b.y) > l.y - REACH;
  if (label === undefined || stretches.some((s) => over(label, s))) return next;
  const free = roomFor(next, index);
  // Over a level stretch of its own, as near the middle of it as there is room.
  for (const { a, b } of [...stretches].reverse()) {
    const [left, right] = [Math.min(a.x, b.x) + CLEAR_OF_ENDS, Math.max(a.x, b.x) - CLEAR_OF_ENDS - label.width];
    if (!near(a.y, b.y) || right < left) continue;
    const middle = (left + right) / 2;
    const spots = Array.from({ length: Math.floor((right - left) / 4) + 1 }, (_, i) => left + 4 * i).sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle));
    const x = spots.find((at) => free({ ...label, x: at, y: a.y - OVER_LINE - label.height }));
    if (x !== undefined) return { ...next, labels: new Map([...drawing.labels, [index, { ...label, x, y: a.y - OVER_LINE - label.height }]]) };
  }
  return undefined;
};
