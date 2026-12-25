import type { Point } from "../flowchart/layout.ts";
import { roundedSteps, stepsPath, type PathStep } from "../flowchart/view.ts";
import type { PositionedErEnd, PositionedRelationship } from "./layout.ts";

/** What is drawn of a relationship: all of it, or what is left once it leaves another's line. */
export interface DrawnLine {
  readonly line: PositionedRelationship;
  readonly path: string;
  /** The ends whose mark this line draws. The mark of a shared key is drawn by the first line. */
  readonly marks: ReadonlyArray<PositionedErEnd>;
}

const same = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** How far along a line is drawn already: past this many of its steps, and up to this point. */
interface Reach {
  readonly steps: number;
  readonly at: Point;
  readonly beyond: number;
}

/** How far a line runs along another that starts at the same point. */
const sharedReach = (start: Point, mine: ReadonlyArray<PathStep>, other: ReadonlyArray<PathStep>): Reach => {
  let at = start;
  let i = 0;
  for (; i < mine.length && i < other.length; i += 1) {
    const [a, b] = [mine[i]!, other[i]!];
    const alike = same(a.to, b.to) && (a.around === undefined ? b.around === undefined : b.around !== undefined && same(a.around, b.around));
    if (!alike) break;
    at = a.to;
  }
  const [a, b] = [mine[i], other[i]];
  if (a === undefined || b === undefined || a.around !== undefined || b.around !== undefined) return { steps: i, at, beyond: 0 };
  const [mineLeft, otherLeft] = [distance(at, a.to), distance(at, b.to)];
  const together = Math.abs(distance(a.to, b.to) - Math.abs(mineLeft - otherLeft)) < 0.01;
  if (!together) return { steps: i, at, beyond: 0 };
  return mineLeft <= otherLeft ? { steps: i + 1, at: a.to, beyond: 0 } : { steps: i, at: b.to, beyond: otherLeft };
};

/**
 * Lines that share a key run over each other until they part. Drawn twice, a stretch looks
 * heavier than the rest, so each line starts where it leaves the ones before it. Accented lines
 * come first and are whole, then solid ones, which a dashed one never stands in for.
 */
export const drawnLines = (lines: ReadonlyArray<PositionedRelationship>): ReadonlyArray<DrawnLine> => {
  const rank = ({ relationship: r }: PositionedRelationship): number => (r.focal ? 0 : 2) + (r.identifying ? 0 : 1);
  const inOrder = [...lines].sort((a, b) => rank(a) - rank(b));
  const from = (l: PositionedRelationship, end: PositionedErEnd): ReadonlyArray<Point> => (end === l.start ? l.points : [...l.points].reverse());
  return inOrder.map((line, k): DrawnLine => {
    const before = inOrder.slice(0, k).filter((o) => o.relationship.identifying || !line.relationship.identifying);
    for (const end of [line.start, line.end]) {
      const sharing = before.flatMap((o) => [o.start, o.end].filter((e) => same(e.at, end.at)).map((e) => from(o, e)));
      if (sharing.length === 0) continue;
      const steps = roundedSteps(from(line, end));
      const reach = sharing
        .map((points) => sharedReach(end.at, steps, roundedSteps(points)))
        .reduce((a, b) => (b.steps > a.steps || (b.steps === a.steps && b.beyond > a.beyond) ? b : a));
      return { line, path: stepsPath(reach.at, steps.slice(reach.steps)), marks: [end === line.start ? line.end : line.start] };
    }
    return { line, path: stepsPath(line.points[0]!, roundedSteps(line.points)), marks: [line.start, line.end] };
  });
};
