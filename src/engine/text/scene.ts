import { displayWidth, opposite, STEP, TextGrid, type Charset, type Dir, type Glyph, type Paint, type Stroke } from "./grid.ts";

/**
 * A diagram described in the pixels of its layout, and drawn in character cells.
 *
 * A layout is made for a proportional font, so its pixels cannot be divided evenly into cells:
 * a name that fits its box in pixels may need more columns than the box would get. Instead every
 * x and every y the diagram uses becomes a stop, and each stop gets the first column or row that
 * is far enough from the stops it has to stay clear of. Two things that are apart in the layout
 * stay apart, in the same order, and two that overlap keep every edge of one on the same side of
 * every edge of the other. So lines that did not cross still do not, and every piece of text has
 * the cells it needs. Things that are side by side do not hold each other's rows apart, which
 * keeps two tables next to each other as compact as each would be alone.
 */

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

export type Head = "none" | "arrow" | "open" | "cross" | "circle" | "triangle" | "diamond" | "diamondHollow";

const HEADS: Readonly<Record<Exclude<Head, "none">, ReadonlyArray<Glyph>>> = {
  arrow: [["▲", "^"], ["►", ">"], ["▼", "v"], ["◄", "<"]],
  open: [["^", "^"], [">", ">"], ["v", "v"], ["<", "<"]],
  cross: [["×", "x"], ["×", "x"], ["×", "x"], ["×", "x"]],
  circle: [["○", "o"], ["○", "o"], ["○", "o"], ["○", "o"]],
  // A class diagram's marks. In plain characters a triangle is the arrow it most looks like.
  triangle: [["△", "^"], ["▷", ">"], ["▽", "v"], ["◁", "<"]],
  diamond: [["◆", "#"], ["◆", "#"], ["◆", "#"], ["◆", "#"]],
  diamondHollow: [["◇", "O"], ["◇", "O"], ["◇", "O"], ["◇", "O"]],
};

export interface TextLine {
  readonly text: string;
  readonly paint?: Paint | undefined;
  readonly align?: "left" | "center" | undefined;
}

export interface BoxSpec {
  /** The border. `none` draws no border and keeps the room for one. */
  readonly stroke?: Stroke | "none" | undefined;
  readonly paint?: Paint | undefined;
  /** Background, when printed in color. */
  readonly fill?: string | undefined;
  /** `round` corners, or the four characters to put there: top left, top right, bottom right, bottom left. */
  readonly corners?: "square" | "round" | readonly [Glyph, Glyph, Glyph, Glyph] | undefined;
  /** Characters for the left and right border beside the text, as a stadium has. */
  readonly sides?: readonly [Glyph, Glyph] | undefined;
  /** Whether the box hides what was drawn before it. A frame around other things does not. */
  readonly opaque?: boolean | undefined;
  /** Whether the border replaces lines it meets, or joins them. Defaults to `opaque`. */
  readonly over?: boolean | undefined;
  /**
   * `wrap` draws the box only as large as its text, around the middle of its place in the layout.
   * `span` draws it from edge to edge of that place, as a frame must be.
   */
  readonly fitX?: "wrap" | "span" | undefined;
  readonly fitY?: "wrap" | "span" | undefined;
  /** Text set into the top border, at its left and at its right. */
  readonly title?: TextLine | undefined;
  readonly titleRight?: TextLine | undefined;
  readonly lines?: ReadonlyArray<TextLine> | undefined;
  /** A line under the top border, as the rim of a cylinder. */
  readonly cap?: boolean | undefined;
  /** A second line inside each side, as a subroutine has. */
  readonly bars?: boolean | undefined;
  /** Least number of columns and rows inside the border. */
  readonly minInner?: { readonly width?: number; readonly height?: number } | undefined;
  /** Least number of cells from the border to what is inside it or crosses it: 2 leaves room for an arrowhead. */
  readonly pad?: number | undefined;
}

export interface BoxHandle {
  readonly id: number;
}

export interface EndSpec {
  readonly head?: Head | undefined;
  /** Characters at the end in place of a head, the first one nearest the end. */
  readonly marks?: ReadonlyArray<Glyph> | undefined;
  /** The box the line ends at. The line stops at its border, wherever the box is drawn. */
  readonly attach?: BoxHandle | undefined;
  /** Set to false to leave the border the line ends at as it is. */
  readonly tee?: boolean | undefined;
}

export interface LineSpec {
  readonly stroke?: Stroke | undefined;
  readonly paint?: Paint | undefined;
  /** `over` passes in front of the lines it crosses. Otherwise it joins them. */
  readonly over?: boolean | undefined;
  /** With `over`, still join the lines at the two ends. */
  readonly joinEnds?: boolean | undefined;
  readonly round?: boolean | undefined;
  /** Whether it crosses the top of a frame beside the frame's title, not behind it. */
  readonly clearTitles?: boolean | undefined;
  readonly start?: EndSpec | undefined;
  readonly end?: EndSpec | undefined;
}

export interface TextAtOptions {
  readonly align?: "left" | "center" | "right" | undefined;
  /** Columns and rows to move from the stop. */
  readonly dx?: number | undefined;
  readonly dy?: number | undefined;
  /** Pixels the layout gives text that starts at the stop. Columns are kept for it up to their end. */
  readonly width?: number | undefined;
}

interface Cells {
  readonly c0: number;
  readonly r0: number;
  readonly c1: number;
  readonly r1: number;
}

const inside = (b: Cells, col: number, row: number): boolean => col >= b.c0 && col <= b.c1 && row >= b.r0 && row <= b.r1;
const distance = (b: Cells, col: number, row: number): number =>
  Math.max(b.c0 - col, 0, col - b.c1) + Math.max(b.r0 - row, 0, row - b.r1);

/** The stops along one axis and the least distances asked for between them. */
class Axis {
  private readonly keys = new Set<number>();
  private readonly needs: Array<readonly [a: number, b: number, min: number]> = [];
  private readonly tights: Array<readonly [a: number, b: number]> = [];
  private readonly floats = new Set<number>();
  private readonly lates = new Set<number>();
  private sorted: ReadonlyArray<number> = [];
  private readonly position = new Map<number, number>();
  private readonly unit: number;
  /** Whether every stop comes after the one before it, whatever is drawn there. */
  private readonly inOrder: boolean;
  /** The most cells kept between two stops only because the layout has them far apart. */
  private readonly most: number;

  constructor(unit: number, most: number, inOrder = false) {
    this.unit = unit;
    this.most = most;
    this.inOrder = inOrder;
  }

  private static key(v: number): number {
    return Math.round(v * 100);
  }

  stop(v: number): void {
    this.keys.add(Axis.key(v));
  }

  /** Asks for at least `min` cells from `a` to `b`, where `a` comes first in the layout. */
  need(a: number, b: number, min: number): void {
    const [ka, kb] = [Axis.key(a), Axis.key(b)];
    this.keys.add(ka);
    this.keys.add(kb);
    if (ka < kb && min > 0) this.needs.push([ka, kb, Math.ceil(min)]);
  }

  /** Asks for as many cells between two values as the layout has room for there, and at least one. */
  apart(a: number, b: number, least = 1): void {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    this.need(lo, hi, Math.max(least, Math.min(this.most, Math.round((hi - lo) / this.unit))));
  }

  /** Asks that `a` be no further from `b` than it needs to be, when `b` is pushed away from it. */
  tight(a: number, b: number): void {
    this.tights.push([Axis.key(a), Axis.key(b)]);
  }

  /** Lets a stop go with whichever of its neighbours the layout has it nearer to. */
  float(v: number): void {
    this.floats.add(Axis.key(v));
  }

  /** Puts a stop as near the stops after it as it may be, as the near side of a frame around them. */
  late(v: number): void {
    this.lates.add(Axis.key(v));
  }

  /**
   * Gives each stop the first cell that keeps every distance asked for. A stop then moves back
   * toward one it should be tight against, as far as the stops after it allow, so a table whose
   * one row is pushed down by its neighbour moves down whole and does not come apart, and a label
   * stays by the line it names.
   */
  solve(): void {
    const keys = [...this.keys].sort((a, b) => a - b);
    this.sorted = keys;
    if (this.inOrder) keys.slice(1).forEach((k, i) => this.apart(keys[i]! / 100, k / 100));
    const index = new Map(keys.map((k, i) => [k, i]));
    const n = keys.length;
    const into: Array<Array<readonly [number, number]>> = keys.map(() => []);
    const outOf: Array<Array<readonly [number, number]>> = keys.map(() => []);
    for (const [a, b, min] of this.needs) {
      into[index.get(b)!]!.push([index.get(a)!, min]);
      outOf[index.get(a)!]!.push([index.get(b)!, min]);
    }
    const at = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i += 1) {
      for (const [a, min] of into[i]!) at[i] = Math.max(at[i]!, at[a]! + min);
    }
    const tightTo: Array<Array<number>> = keys.map(() => []);
    for (const [a, b] of this.tights) {
      const [ia, ib] = [index.get(a), index.get(b)];
      if (ia !== undefined && ib !== undefined && ia < ib) tightTo[ia]!.push(ib);
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      if (outOf[i]!.length === 0) continue;
      const limit = Math.min(...outOf[i]!.map(([to, min]) => at[to]! - min));
      if (tightTo[i]!.length > 0) {
        const wanted = Math.min(
          ...tightTo[i]!.map((b) => at[b]! - Math.max(1, ...outOf[i]!.filter(([to]) => to === b).map(([, min]) => min))),
        );
        at[i] = Math.max(at[i]!, Math.min(limit, wanted));
      } else if (this.lates.has(keys[i]!)) {
        at[i] = Math.max(at[i]!, limit);
      } else if (this.floats.has(keys[i]!)) {
        // Nearer in the layout to what comes after it than to what comes before: it goes with that.
        const after = Math.min(...outOf[i]!.map(([to]) => keys[to]! - keys[i]!));
        const before = Math.min(Infinity, ...into[i]!.map(([from]) => keys[i]! - keys[from]!));
        if (after < before) at[i] = Math.max(at[i]!, limit);
      }
    }
    keys.forEach((k, i) => this.position.set(k, at[i]!));
  }

  /** The cell of a stop. A value that is not a stop gets the cell of the stop nearest to it. */
  at(v: number): number {
    const k = Axis.key(v);
    const exact = this.position.get(k);
    if (exact !== undefined) return exact;
    let best = 0;
    let off = Infinity;
    for (const stop of this.sorted) {
      if (Math.abs(stop - k) < off) {
        off = Math.abs(stop - k);
        best = this.position.get(stop)!;
      }
    }
    return best;
  }
}

/** Something drawn, as the layout places it: the area it takes up and the stops it uses. */
interface Item {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly xs: Array<number>;
  readonly ys: Array<number>;
  /** Least cells from its stops to those of what it overlaps, and to another thing that has such a pad. */
  pad: number;
  /** Columns from its left side that the title in its top border takes. */
  titleRoom: number;
  /** Whether it is a line that keeps clear of titles. */
  clearTitles: boolean;
  /** A box with a border, or a stretch of a line: side by side, the two are told apart by a column between them. */
  kind?: "box" | "line";
}

interface BoxDef {
  readonly rect: Rect;
  readonly spec: BoxSpec;
  /** Columns and rows from border to border that the text needs. */
  readonly spanX: number;
  readonly spanY: number;
  /** Where lines that come from above or below, and from the sides, meet the box. */
  readonly portCols: Array<number>;
  readonly portRows: Array<number>;
  readonly item: Item;
  cells?: Cells;
}

interface LineDef {
  readonly points: ReadonlyArray<Point>;
  readonly spec: LineSpec;
  path?: Array<readonly [col: number, row: number]>;
}

export interface WrittenText {
  readonly text: string;
  readonly col: number;
  readonly row: number;
}

export interface SceneOptions {
  /** Pixels of the layout to a column and to a row, where nothing asks for more. */
  readonly cellWidth: number;
  readonly cellHeight: number;
  /** Keeps every y of the layout above every later one, as time in a sequence diagram needs. */
  readonly rowsInOrder?: boolean | undefined;
  /**
   * The most columns and rows of empty space kept between two things because the layout has them
   * far apart. Text takes less room than the layout gives it, so a long gap is only in the way.
   */
  readonly maxGap?: { readonly columns: number; readonly rows: number } | undefined;
}

export interface RenderTextOptions {
  readonly charset: Charset;
  readonly color?: { readonly paper: string; readonly ink: string } | undefined;
  /** A line above the drawing. */
  readonly title?: string | undefined;
}

/** Pixels a label's place is narrowed by on each side, so it never shares a stop with what it touches. */
const INSET = 0.25;
/** Two things nearer than this in the layout touch. */
const GAP = 0.01;
/** Coordinates of one line this close are the same coordinate: the line is straight, not a step. */
const STRAIGHT = 0.75;

export class TextScene {
  private readonly cellWidth: number;
  private readonly cellHeight: number;
  private readonly xs: Axis;
  private readonly ys: Axis;
  private readonly items: Array<Item> = [];
  private readonly boxes: Array<BoxDef> = [];
  private readonly lines: Array<LineDef> = [];
  private readonly ops: Array<(grid: TextGrid) => void> = [];
  private readonly late: Array<(grid: TextGrid) => void> = [];
  private solved = false;
  private readonly texts: Array<WrittenText> = [];
  /** Every piece of text drawn, and where in the printed drawing (under any title), once `render` has run. */
  written: ReadonlyArray<WrittenText> = [];
  /** Cells of the printed drawing where one piece of text was drawn over another, once `render` has run. */
  conflicts: ReadonlyArray<readonly [row: number, col: number]> = [];

  constructor(options: SceneOptions) {
    this.cellWidth = options.cellWidth;
    this.cellHeight = options.cellHeight;
    this.xs = new Axis(options.cellWidth, options.maxGap?.columns ?? Infinity);
    this.ys = new Axis(options.cellHeight, options.maxGap?.rows ?? Infinity, options.rowsInOrder === true);
  }

  /** Asks for at least `min` columns between two x of the layout. */
  needX(a: number, b: number, min: number): void {
    this.xs.need(a, b, min);
  }

  /** Asks for at least `min` rows between two y of the layout. */
  needY(a: number, b: number, min: number): void {
    this.ys.need(a, b, min);
  }

  /** Keeps the row of `a` as near the row of `b` below it as it may be. */
  tightY(a: number, b: number): void {
    this.ys.tight(a, b);
  }

  /** Keeps a column, or a row, as near what comes after it as it may be: the start of a bar, by its first line. */
  lateX(x: number): void {
    this.xs.late(x);
  }

  lateY(y: number): void {
    this.ys.late(y);
  }

  private item(rect: Rect, xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): Item {
    const item: Item = { x0: rect.x, x1: rect.x + rect.width, y0: rect.y, y1: rect.y + rect.height, xs: [...xs], ys: [...ys], pad: 1, titleRoom: 0, clearTitles: false };
    for (const x of xs) this.xs.stop(x);
    for (const y of ys) this.ys.stop(y);
    this.items.push(item);
    return item;
  }

  /**
   * Keeps every two things as the layout has them. Apart along an axis, they stay apart along it
   * and in that order. Overlapping, each stop of one stays on its side of each stop of the other.
   */
  private relate(): void {
    const items = this.items;
    for (let i = 0; i < items.length; i += 1) {
      const a = items[i]!;
      for (let j = i + 1; j < items.length; j += 1) {
        const b = items[j]!;
        const leftOf = a.x1 < b.x0 - GAP ? 1 : b.x1 < a.x0 - GAP ? -1 : 0;
        const above = a.y1 < b.y0 - GAP ? 1 : b.y1 < a.y0 - GAP ? -1 : 0;
        if (leftOf !== 0 || above !== 0) {
          const gapX = leftOf === 1 ? b.x0 - a.x1 : a.x0 - b.x1;
          const gapY = above === 1 ? b.y0 - a.y1 : a.y0 - b.y1;
          // Apart both ways, they are kept apart the way they are further apart, and are free the other.
          const across = above === 0 || (leftOf !== 0 && gapX / this.cellWidth >= gapY / this.cellHeight);
          const between = Math.min(a.pad, b.pad);
          const beside = a.kind !== undefined && b.kind !== undefined && a.kind !== b.kind ? 2 : 1;
          if (across) this.xs.apart(leftOf === 1 ? a.x1 : b.x1, leftOf === 1 ? b.x0 : a.x0, Math.max(between, beside));
          else this.ys.apart(above === 1 ? a.y1 : b.y1, above === 1 ? b.y0 : a.y0, between);
          continue;
        }
        for (const [frame, line] of [[a, b], [b, a]] as const) {
          // A line up or down through the top of a frame passes after the title there.
          const through = line.clearTitles && line.x1 - line.x0 < GAP && line.y0 < frame.y0 - GAP && line.y1 > frame.y0 + GAP;
          if (through && frame.titleRoom > 0) this.xs.need(frame.x0, line.x0, frame.titleRoom);
        }
        const pad = Math.max(a.pad, b.pad);
        for (const u of a.xs) for (const v of b.xs) if (Math.abs(u - v) > GAP) this.xs.apart(u, v, pad);
        for (const u of a.ys) for (const v of b.ys) if (Math.abs(u - v) > GAP) this.ys.apart(u, v, pad);
      }
    }
  }

  private write(grid: TextGrid, col: number, row: number, text: string, paint: Paint | undefined): void {
    grid.write(col, row, text, paint ?? {});
    this.texts.push({ text, col, row });
  }

  /** Text on a line: the cells beside it are emptied, so the line stops short of it. */
  private writeOnLine(grid: TextGrid, col: number, row: number, text: string, paint: Paint | undefined): void {
    grid.blank(col - 1, row);
    grid.blank(col + displayWidth(text), row);
    this.write(grid, col, row, text, paint);
  }

  /** A box with text in it. Returns a handle that lines attach to. */
  box(rect: Rect, spec: BoxSpec = {}): BoxHandle {
    const lines = spec.lines ?? [];
    const pad = spec.bars === true ? 2 : 1;
    const titles = [spec.title, spec.titleRight].filter((t): t is TextLine => t !== undefined);
    const innerWidth = Math.max(
      spec.minInner?.width ?? 0,
      ...lines.map((l) => displayWidth(l.text) + 2 * pad),
      titles.length > 0 ? titles.reduce((sum, t) => sum + displayWidth(t.text) + 3, 1) : 0,
    );
    const innerHeight = Math.max(spec.minInner?.height ?? 0, lines.length + (spec.cap === true ? 1 : 0));
    const [x0, x1, y0, y1] = [rect.x, rect.x + rect.width, rect.y, rect.y + rect.height];
    const [cx, cy] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
    const item = this.item(rect, spec.fitX === "span" ? [x0, x1] : [x0, cx, x1], spec.fitY === "span" ? [y0, y1] : [y0, cy, y1]);
    item.pad = spec.pad ?? 1;
    if (spec.stroke !== "none") item.kind = "box";
    if (spec.title !== undefined && displayWidth(spec.title.text) > 0) item.titleRoom = displayWidth(spec.title.text) + 5;
    const def: BoxDef = { rect, spec, spanX: innerWidth + 1, spanY: innerHeight + 1, portCols: [], portRows: [], item };
    // A frame's near sides are drawn close around what is in it, as its far sides are.
    if (spec.fitX === "span") {
      this.xs.need(x0, x1, def.spanX);
      this.xs.late(x0);
    } else {
      this.xs.need(x0, cx, Math.ceil(def.spanX / 2));
      this.xs.need(cx, x1, Math.floor(def.spanX / 2));
    }
    if (spec.fitY === "span") {
      this.ys.need(y0, y1, def.spanY);
      this.ys.late(y0);
    } else {
      this.ys.need(y0, cy, Math.ceil(def.spanY / 2));
      this.ys.need(cy, y1, Math.floor(def.spanY / 2));
    }
    this.boxes.push(def);
    this.ops.push((grid) => this.paintBox(grid, def));
    return { id: this.boxes.length - 1 };
  }

  /** A y of the layout that a box has a row of its own at. */
  private inBox(box: BoxHandle, y: number): void {
    const { item } = this.boxes[box.id]!;
    this.ys.stop(y);
    if (!item.ys.includes(y)) item.ys.push(y);
  }

  /**
   * Text inside a box, on the row of a y of the layout or on a row counted from the box's top,
   * `inset` columns in from its left or right border.
   */
  boxText(
    box: BoxHandle,
    at: { readonly y?: number; readonly row?: number; readonly dy?: number },
    text: string,
    paint?: Paint,
    options: { readonly align?: "left" | "right"; readonly inset?: number } = {},
  ): void {
    const w = displayWidth(text);
    if (w === 0) return;
    if (at.y !== undefined) this.inBox(box, at.y);
    this.ops.push((grid) => {
      const cells = this.boxes[box.id]!.cells!;
      const row = (at.y !== undefined ? this.ys.at(at.y) : cells.r0 + (at.row ?? 0)) + (at.dy ?? 0);
      const inset = options.inset ?? 2;
      this.write(grid, options.align === "right" ? cells.c1 - inset - w + 1 : cells.c0 + inset, row, text, paint);
    });
  }

  /** A line across a box from border to border, at a y of the layout. */
  boxRule(box: BoxHandle, y: number, spec: { readonly stroke?: Stroke; readonly paint?: Paint } = {}): void {
    this.inBox(box, y);
    this.ops.push((grid) => {
      const { c0, c1 } = this.boxes[box.id]!.cells!;
      const row = this.ys.at(y);
      for (let c = c0; c <= c1; c += 1) {
        grid.arms(c, row, [...(c > c0 ? [3 as const] : []), ...(c < c1 ? [1 as const] : [])], spec.stroke ?? "light", spec.paint ?? {});
      }
    });
  }

  /** A background for the rows of a box between two y of the layout. */
  boxFill(box: BoxHandle, y0: number, y1: number, fill: string): void {
    this.inBox(box, y0);
    this.inBox(box, y1);
    this.ops.push((grid) => {
      const { c0, c1 } = this.boxes[box.id]!.cells!;
      grid.fill(c0, this.ys.at(y0), c1, this.ys.at(y1), fill);
    });
  }

  /** A place lines can end at that draws nothing itself: a point, a stretch of a line, or an area. */
  anchor(rect: Rect): BoxHandle {
    const item = this.item(rect, [rect.x, rect.x + rect.width], [rect.y, rect.y + rect.height]);
    const def: BoxDef = { rect, spec: { stroke: "none", opaque: false, fitX: "span", fitY: "span" }, spanX: 0, spanY: 0, portCols: [], portRows: [], item };
    this.boxes.push(def);
    return { id: this.boxes.length - 1 };
  }

  /** A line through the points, each straight up, down or across from the one before. */
  line(points: ReadonlyArray<Point>, spec: LineSpec = {}): void {
    if (points.length < 2) return;
    const straight: Array<Point> = [points[0]!];
    for (const p of points.slice(1)) {
      const before = straight[straight.length - 1]!;
      straight.push({
        x: Math.abs(p.x - before.x) < STRAIGHT ? before.x : p.x,
        y: Math.abs(p.y - before.y) < STRAIGHT ? before.y : p.y,
      });
    }
    straight.slice(1).forEach((p, i) => {
      const q = straight[i]!;
      const stretch = this.item(
        { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) },
        [q.x, p.x],
        [q.y, p.y],
      );
      stretch.kind = "line";
      stretch.clearTitles = spec.clearTitles === true;
      if (Math.abs(p.x - q.x) > GAP) this.xs.apart(p.x, q.x);
      if (Math.abs(p.y - q.y) > GAP) this.ys.apart(p.y, q.y);
    });
    // Room at each end for its head or marks, and for a cell of line before the first bend.
    const own = (end: EndSpec | undefined): number =>
      end === undefined ? 0 : end.marks !== undefined ? end.marks.length : end.head !== undefined && end.head !== "none" ? 1 : 0;
    const upDown = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < 1e-6;
    /** Where a line going from `from` to `to` meets what it ends at: the near border of its box, or `to`. */
    const reach = (end: EndSpec | undefined, from: Point, to: Point): number => {
      const r = end?.attach !== undefined ? this.boxes[end.attach.id]!.rect : undefined;
      if (upDown(from, to)) return r === undefined ? to.y : to.y > from.y ? r.y : r.y + r.height;
      return r === undefined ? to.x : to.x > from.x ? r.x : r.x + r.width;
    };
    const apart = (from: Point, to: Point, a: number, b: number, min: number): void => {
      if (upDown(from, to)) this.ys.need(Math.min(a, b), Math.max(a, b), min);
      else this.xs.need(Math.min(a, b), Math.max(a, b), min);
    };
    const decorated = (end: EndSpec | undefined): boolean => end !== undefined && (own(end) > 0 || end.attach !== undefined);
    const n = straight.length;
    const [p0, p1, q1, q0] = [straight[0]!, straight[1]!, straight[n - 2]!, straight[n - 1]!];
    if (n === 2) {
      if (decorated(spec.start) || decorated(spec.end)) {
        apart(p0, p1, reach(spec.start, p1, p0), reach(spec.end, p0, p1), own(spec.start) + own(spec.end) + 2);
      }
    } else {
      if (decorated(spec.start)) apart(p0, p1, reach(spec.start, p1, p0), upDown(p0, p1) ? p1.y : p1.x, own(spec.start) + 2);
      if (decorated(spec.end)) apart(q1, q0, upDown(q1, q0) ? q1.y : q1.x, reach(spec.end, q1, q0), own(spec.end) + 2);
    }
    const def: LineDef = { points: straight, spec };
    this.lines.push(def);
    this.ops.push((grid) => this.paintLine(grid, def));
  }

  /**
   * Text in the middle of a place in the layout, such as an edge's label. It gets the columns it
   * needs. Given the line it names (`along`), it stays by the stretch of it that the layout has it
   * nearest: on it, in the row over or under it, or beside it between its two ends.
   */
  label(rect: Rect, text: string, paint?: Paint, along: ReadonlyArray<Point> = []): void {
    const w = displayWidth(text);
    if (w === 0) return;
    const middle = rect.y + rect.height / 2;
    const [x0, x1] = [rect.x + INSET, Math.max(rect.x + rect.width - INSET, rect.x + 2 * INSET)];
    const stretches = along.slice(1).map((b, i) => {
      const a = along[i]!;
      const [left, right, top, bottom] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
      const away = Math.hypot(Math.max(left - x1, x0 - right, 0), Math.max(top - (rect.y + rect.height), rect.y - bottom, 0));
      // A stretch the label is over, under or beside counts before one it is only near the end of.
      const facing = bottom - top < STRAIGHT ? left < x1 && right > x0 : top <= middle && bottom >= middle;
      return { left, right, top, bottom, rank: away + (facing ? 0 : 1e6) };
    });
    const near = stretches.reduce<(typeof stretches)[number] | undefined>((best, s) => (best === undefined || s.rank < best.rank ? s : best), undefined);
    const across = near !== undefined && near.bottom - near.top < STRAIGHT;
    // On its line, it has the line's row. Off it, it has a row of its own, not that of a box whose side is level with it.
    const toward = near === undefined ? 0 : Math.sign((near.top + near.bottom) / 2 - middle) * INSET;
    // A stretch that goes across and is longer than the text carries it, so no other line can seem to own it.
    const carried = across && near.left < x0 - GAP && near.right > x1 + GAP;
    const y = across && (carried || Math.abs(near.top - middle) < STRAIGHT) ? near.top : middle + toward;
    // Its stops are its own, so nothing that only touches its place shares a column with it.
    const placed = this.item({ x: x0, y, width: x1 - x0, height: 0 }, [x0, x1], [y]);
    // As part of its line, it stands off a box or frame beside it as the line does.
    if (carried) placed.kind = "line";
    this.xs.need(x0, x1, w + 1);
    this.xs.float(x1);
    this.xs.tight(x0, x1);
    if (near === undefined) this.ys.float(y);
    else if (across) {
      if (y < near.top - GAP) {
        this.ys.need(y, near.top, 1);
        this.ys.tight(y, near.top);
      } else if (y > near.top + GAP) this.ys.need(near.top, y, 1);
      // Carried by its line, it leaves the line showing at each end, before an arrowhead too.
      const shown = carried ? 3 : 1;
      if (near.left < x0 - GAP) this.xs.apart(near.left, x0, shown);
      if (near.right > x1 + GAP) this.xs.apart(x1, near.right, shown);
    } else {
      if (near.top < y - GAP) this.ys.apart(near.top, y);
      if (near.bottom > y + GAP) this.ys.apart(y, near.bottom);
    }
    this.ops.push((grid) => {
      const [c0, c1] = [this.xs.at(x0), this.xs.at(x1)];
      this.writeOnLine(grid, c0 + Math.floor((c1 - c0 + 1 - w) / 2), this.ys.at(y), text, paint);
    });
  }

  /** Text midway between two x of the layout, which are kept far enough apart for it. */
  textBetween(xa: number, xb: number, y: number, text: string, paint?: Paint): void {
    const w = displayWidth(text);
    if (w === 0) return;
    this.item({ x: xa, y, width: xb - xa, height: 0 }, [xa, xb], [y]);
    this.xs.need(xa, xb, w + 3);
    this.ops.push((grid) => {
      const [c0, c1] = [this.xs.at(xa), this.xs.at(xb)];
      this.writeOnLine(grid, c0 + 1 + Math.floor((c1 - c0 - 1 - w) / 2), this.ys.at(y), text, paint);
    });
  }

  /** Text at a point of the layout, moved by whole cells. */
  textAt(x: number, y: number, text: string, paint?: Paint, options: TextAtOptions = {}): void {
    const w = displayWidth(text);
    if (w === 0) return;
    const width = options.width ?? 0;
    this.item({ x, y, width, height: 0 }, width > 0 ? [x, x + width] : [x], [y]);
    // Room to the end of the place the layout gives the text, for what lies beyond it.
    if (width > 0 && options.align === undefined) this.xs.need(x, x + width, (options.dx ?? 0) + w + 1);
    this.ops.push((grid) => {
      const at = this.xs.at(x) + (options.dx ?? 0);
      const col = options.align === "right" ? at - w + 1 : options.align === "center" ? at - Math.floor(w / 2) : at;
      this.writeOnLine(grid, col, this.ys.at(y) + (options.dy ?? 0), text, paint);
    });
  }

  /** One character at a point of the layout, drawn after every line. */
  mark(at: Point, glyph: Glyph, paint?: Paint): void {
    this.item({ x: at.x, y: at.y, width: 0, height: 0 }, [at.x], [at.y]);
    this.late.push((grid) => grid.mark(this.xs.at(at.x), this.ys.at(at.y), glyph, paint ?? {}));
  }

  private place(def: BoxDef): Cells {
    const { rect, spec } = def;
    const outer: Cells = {
      c0: this.xs.at(rect.x),
      r0: this.ys.at(rect.y),
      c1: this.xs.at(rect.x + rect.width),
      r1: this.ys.at(rect.y + rect.height),
    };
    /** As large as the text, around the middle, and wide enough to take the lines that end on it. */
    const wrap = (lo: number, hi: number, mid: number, span: number, ports: ReadonlyArray<number>, clear: number): readonly [number, number] => {
      let a = Math.max(lo, mid - Math.ceil(span / 2));
      let b = Math.min(hi, a + span);
      a = Math.max(lo, b - span);
      for (const p of ports) {
        a = Math.max(lo, Math.min(a, p - clear));
        b = Math.min(hi, Math.max(b, p + clear));
      }
      return [a, b];
    };
    const [c0, c1] =
      spec.fitX === "span" ? [outer.c0, outer.c1] : wrap(outer.c0, outer.c1, this.xs.at(rect.x + rect.width / 2), def.spanX, def.portCols, 2);
    const [r0, r1] =
      spec.fitY === "span" ? [outer.r0, outer.r1] : wrap(outer.r0, outer.r1, this.ys.at(rect.y + rect.height / 2), def.spanY, def.portRows, 1);
    return { c0, r0, c1, r1 };
  }

  private paintBox(grid: TextGrid, def: BoxDef): void {
    const { spec } = def;
    const { c0, r0, c1, r1 } = def.cells!;
    const opaque = spec.opaque !== false;
    const over = spec.over ?? opaque;
    const paint = spec.paint ?? {};
    if (opaque) grid.clear(c0, r0, c1, r1);
    grid.fill(c0, r0, c1, r1, spec.fill);
    const stroke = spec.stroke ?? "light";
    if (stroke !== "none") {
      const round = spec.corners === "round";
      const draw = (col: number, row: number, dirs: ReadonlyArray<Dir>): void => grid.arms(col, row, dirs, stroke, paint, { over, round });
      if (r0 === r1) {
        for (let c = c0; c <= c1; c += 1) draw(c, r0, [...(c > c0 ? [3 as const] : []), ...(c < c1 ? [1 as const] : [])]);
      } else if (c0 === c1) {
        for (let r = r0; r <= r1; r += 1) draw(c0, r, [...(r > r0 ? [0 as const] : []), ...(r < r1 ? [2 as const] : [])]);
      } else {
        for (let c = c0; c <= c1; c += 1) {
          draw(c, r0, c === c0 ? [1, 2] : c === c1 ? [3, 2] : [1, 3]);
          draw(c, r1, c === c0 ? [1, 0] : c === c1 ? [3, 0] : [1, 3]);
        }
        for (let r = r0 + 1; r < r1; r += 1) {
          draw(c0, r, [0, 2]);
          draw(c1, r, [0, 2]);
        }
      }
      if (spec.bars === true && c1 - c0 >= 4) {
        for (const c of [c0 + 1, c1 - 1]) {
          for (let r = r0; r <= r1; r += 1) grid.arms(c, r, [...(r > r0 ? [0 as const] : []), ...(r < r1 ? [2 as const] : [])], stroke, paint);
        }
      }
      if (spec.cap === true && r1 - r0 >= 2) {
        for (let c = c0; c <= c1; c += 1) grid.arms(c, r0 + 1, [...(c > c0 ? [3 as const] : []), ...(c < c1 ? [1 as const] : [])], stroke, paint);
      }
      if (typeof spec.corners === "object" && c1 > c0 && r1 > r0) {
        const [tl, tr, br, bl] = spec.corners;
        grid.mark(c0, r0, tl, paint);
        grid.mark(c1, r0, tr, paint);
        grid.mark(c1, r1, br, paint);
        grid.mark(c0, r1, bl, paint);
      }
    }
    const lines = spec.lines ?? [];
    const firstRow = r0 + 1 + (spec.cap === true ? 1 : 0);
    const top = firstRow + Math.max(0, Math.floor((r1 - firstRow - lines.length) / 2));
    const inner = c1 - c0 - 1;
    const pad = spec.bars === true ? 2 : 1;
    lines.forEach((l, i) => {
      const w = displayWidth(l.text);
      const col = l.align === "left" ? c0 + 1 + pad : c0 + 1 + Math.max(0, Math.floor((inner - w) / 2));
      if (w > 0) this.write(grid, col, top + i, l.text, l.paint);
      if (spec.sides !== undefined && stroke !== "none") {
        grid.mark(c0, top + i, spec.sides[0], paint);
        grid.mark(c1, top + i, spec.sides[1], paint);
      }
    });
    if (spec.title !== undefined && displayWidth(spec.title.text) > 0) {
      this.write(grid, c0 + 2, r0, ` ${spec.title.text} `, spec.title.paint);
    }
    if (spec.titleRight !== undefined && displayWidth(spec.titleRight.text) > 0) {
      const text = ` ${spec.titleRight.text} `;
      this.write(grid, c1 - 1 - displayWidth(text), r0, text, spec.titleRight.paint);
    }
  }

  /** The cells a line runs through, from the cells of its points. */
  private pathOf(def: LineDef): Array<readonly [number, number]> {
    const path: Array<readonly [number, number]> = [];
    const push = (col: number, row: number): void => {
      const last = path[path.length - 1];
      if (last === undefined || last[0] !== col || last[1] !== row) path.push([col, row]);
    };
    const cells = def.points.map((p) => [this.xs.at(p.x), this.ys.at(p.y)] as const);
    let [col, row] = cells[0]!;
    push(col, row);
    for (const [tc, tr] of cells.slice(1)) {
      // A step that is not straight goes across first, then up or down.
      while (col !== tc) push((col += Math.sign(tc - col)), row);
      while (row !== tr) push(col, (row += Math.sign(tr - row)));
    }
    return path;
  }

  private static direction(from: readonly [number, number], to: readonly [number, number]): Dir {
    const [dc, dr] = [to[0] - from[0], to[1] - from[1]];
    return Math.abs(dc) >= Math.abs(dr) ? (dc >= 0 ? 1 : 3) : dr >= 0 ? 2 : 0;
  }

  /**
   * Makes the last cell of the path the one just outside the box it ends at: the path is cut
   * back where the layout's line reaches into the box, and carried on where the box is drawn
   * smaller than its place. Returns the way from that cell into the box.
   */
  private static meet(path: Array<readonly [number, number]>, box: Cells): Dir | undefined {
    let into: Dir | undefined;
    while (path.length > 0 && inside(box, ...path[path.length - 1]!)) {
      const cut = path.pop()!;
      const before = path[path.length - 1];
      if (before !== undefined) into = TextScene.direction(before, cut);
    }
    if (path.length === 0 || into !== undefined) return into;
    const heading = (): Dir => {
      const last = path[path.length - 1]!;
      const before = path[path.length - 2];
      const mid: readonly [number, number] = [Math.round((box.c0 + box.c1) / 2), Math.round((box.r0 + box.r1) / 2)];
      const straight = before !== undefined ? TextScene.direction(before, last) : undefined;
      const [dc, dr] = straight !== undefined ? STEP[straight]! : [0, 0];
      if (straight !== undefined && distance(box, last[0] + dc, last[1] + dr) < distance(box, ...last)) return straight;
      // Straight on leads away: turn toward the box along whichever axis it is off by.
      const offCol = last[0] < box.c0 || last[0] > box.c1;
      return offCol ? (mid[0] > last[0] ? 1 : 3) : mid[1] > last[1] ? 2 : 0;
    };
    for (let guard = 0; guard < 2000; guard += 1) {
      const last = path[path.length - 1]!;
      const dir = heading();
      const next: readonly [number, number] = [last[0] + STEP[dir]![0], last[1] + STEP[dir]![1]];
      if (inside(box, ...next)) return dir;
      if (distance(box, ...next) >= distance(box, ...last)) return undefined;
      path.push(next);
    }
    return undefined;
  }

  private paintLine(grid: TextGrid, def: LineDef): void {
    const { spec } = def;
    const path = def.path!.slice();
    const stroke = spec.stroke ?? "light";
    const paint = spec.paint ?? {};
    const boxOf = (end: EndSpec | undefined): Cells | undefined => (end?.attach !== undefined ? this.boxes[end.attach.id]!.cells : undefined);
    const startBox = boxOf(spec.start);
    const endBox = boxOf(spec.end);
    let intoStart: Dir | undefined;
    let intoEnd: Dir | undefined;
    if (endBox !== undefined) intoEnd = TextScene.meet(path, endBox);
    if (startBox !== undefined) {
      path.reverse();
      intoStart = TextScene.meet(path, startBox);
      path.reverse();
    }
    if (path.length === 0) return;
    const over = spec.over === true;
    path.forEach((cell, i) => {
      const dirs: Array<Dir> = [];
      if (i > 0) dirs.push(TextScene.direction(cell, path[i - 1]!));
      else if (intoStart !== undefined) dirs.push(intoStart);
      if (i < path.length - 1) dirs.push(TextScene.direction(cell, path[i + 1]!));
      else if (intoEnd !== undefined) dirs.push(intoEnd);
      const atEnd = i === 0 || i === path.length - 1;
      grid.arms(cell[0], cell[1], dirs, stroke, paint, { over: over && !(atEnd && spec.joinEnds === true), round: spec.round === true && dirs.length === 2 });
    });
    const finish = (end: EndSpec | undefined, into: Dir | undefined, cells: ReadonlyArray<readonly [number, number]>): void => {
      if (end === undefined) return;
      const last = cells[cells.length - 1]!;
      const before = cells[cells.length - 2];
      const dir = into ?? (before !== undefined ? TextScene.direction(before, last) : 1);
      if (end.marks !== undefined) {
        end.marks.forEach((glyph, k) => {
          const cell = cells[cells.length - 1 - k];
          if (cell !== undefined) this.late.push((g) => g.mark(cell[0], cell[1], glyph, paint));
        });
      } else if (end.head !== undefined && end.head !== "none") {
        const glyph = HEADS[end.head][dir]!;
        this.late.push((g) => g.mark(last[0], last[1], glyph, paint));
      } else if (into !== undefined && end.tee !== false) {
        const [col, row] = [last[0] + STEP[into]![0], last[1] + STEP[into]![1]];
        // The border the line leaves from turns to meet it.
        this.late.unshift((g) => {
          if (g.hasLine(col, row)) g.arms(col, row, [opposite(into)], stroke, paint);
        });
      }
    };
    finish(spec.end, intoEnd, path);
    finish(spec.start, intoStart, [...path].reverse());
  }

  /** Draws the scene and returns it as text. */
  render(options: RenderTextOptions): string {
    if (!this.solved) {
      this.relate();
      this.xs.solve();
      this.ys.solve();
      this.solved = true;
    }
    this.texts.length = 0;
    const late = this.late.slice();
    for (const line of this.lines) {
      line.path = this.pathOf(line);
      // A box drawn smaller than its place still has to reach the lines that end on it.
      const ports = (end: EndSpec | undefined, cells: ReadonlyArray<readonly [number, number]>): void => {
        if (end?.attach === undefined || cells.length < 2) return;
        const box = this.boxes[end.attach.id]!;
        const last = cells[cells.length - 1]!;
        const dir = TextScene.direction(cells[cells.length - 2]!, last);
        if (dir === 0 || dir === 2) box.portCols.push(last[0]);
        else box.portRows.push(last[1]);
      };
      ports(line.spec.end, line.path);
      ports(line.spec.start, [...line.path].reverse());
    }
    for (const box of this.boxes) box.cells = this.place(box);
    const grid = new TextGrid();
    for (const op of this.ops) op(grid);
    for (const op of this.late) op(grid);
    this.late.length = 0;
    this.late.push(...late);
    for (const box of this.boxes) {
      box.portCols.length = 0;
      box.portRows.length = 0;
    }
    // Counted from the top left of the printed drawing, as a reader of the text would.
    const { left = 0, top = 0 } = grid.bounds() ?? {};
    this.conflicts = grid.conflicts.map(([row, col]) => [row - top, col - left] as const);
    this.written = this.texts.map((w) => ({ text: w.text, col: w.col - left, row: w.row - top }));
    const text = grid.print({ charset: options.charset, color: options.color });
    if (options.title === undefined || options.title.length === 0) return text;
    if (options.color === undefined) return `${options.title}\n\n${text}`;
    const [fr, fg, fb] = [1, 3, 5].map((i) => Number.parseInt(options.color!.ink.slice(i, i + 2), 16));
    const [br, bg, bb] = [1, 3, 5].map((i) => Number.parseInt(options.color!.paper.slice(i, i + 2), 16));
    const width = Math.max(...text.split("\n").map((l) => displayWidth(l.replace(/\u001b\[[0-9;]*m/g, ""))));
    const row = (content: string): string =>
      `\u001b[1;38;2;${fr};${fg};${fb};48;2;${br};${bg};${bb}m${content}${" ".repeat(Math.max(0, width - displayWidth(content)))}\u001b[0m\n`;
    return `${row("")}${row(`  ${options.title}`)}${text}`;
  }
}
