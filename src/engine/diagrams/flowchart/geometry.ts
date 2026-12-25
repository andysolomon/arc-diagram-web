import type { Point, Rect } from "./layout.ts";

export const vertical = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < 1e-6;
export const horizontal = (a: Point, b: Point): boolean => Math.abs(a.y - b.y) < 1e-6;

/** Whether an axis-aligned segment passes through the inside of `r`. */
export const crossesRect = (a: Point, b: Point, r: Rect): boolean =>
  Math.max(a.x, b.x) > r.x + 0.5 &&
  Math.min(a.x, b.x) < r.x + r.width - 0.5 &&
  Math.max(a.y, b.y) > r.y + 0.5 &&
  Math.min(a.y, b.y) < r.y + r.height - 0.5;

/** Whether two axis-aligned segments run side by side closer than `gap` over a shared span. */
export const runsAlongside = (a: Point, b: Point, c: Point, d: Point, gap: number): boolean => {
  if (vertical(a, b) && vertical(c, d) && Math.abs(a.x - c.x) < gap) {
    return Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) > 0.5;
  }
  if (horizontal(a, b) && horizontal(c, d) && Math.abs(a.y - c.y) < gap) {
    return Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) > 0.5;
  }
  return false;
};

/** A route without the points it goes straight through. */
export const simplified = (route: ReadonlyArray<Point>): ReadonlyArray<Point> =>
  route.filter((p, i) => {
    const [before, after] = [route[i - 1], route[i + 1]];
    return before === undefined || after === undefined || !((vertical(before, p) && vertical(p, after)) || (horizontal(before, p) && horizontal(p, after)));
  });
