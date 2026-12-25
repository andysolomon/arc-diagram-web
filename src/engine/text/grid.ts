/**
 * A grid of character cells that lines, boxes and text are drawn on, and the string it makes.
 *
 * A line is not a character: each cell records which of its four sides a line leaves by, and how
 * heavy that line is. The character is chosen when the grid is printed, so two lines that meet
 * make a corner, a tee or a crossing without either knowing of the other.
 */

/** `unicode` draws with box-drawing characters, `ascii` with `+`, `-` and `|` only. */
export type Charset = "unicode" | "ascii";

export type Stroke = "dashed" | "light" | "heavy";

/** Colors are `#rrggbb`. They are used only when the grid is printed with color. */
export interface Paint {
  readonly fg?: string | undefined;
  readonly bold?: boolean | undefined;
}

/** A character that has a plain ASCII stand-in. */
export type Glyph = readonly [unicode: string, ascii: string];

/** Up, right, down, left. */
export type Dir = 0 | 1 | 2 | 3;
export const STEP: ReadonlyArray<readonly [dc: number, dr: number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const opposite = (d: Dir): Dir => ((d + 2) % 4) as Dir;

/** Heavier wins where two lines share a side of a cell. */
const WEIGHT: Readonly<Record<Stroke, number>> = { dashed: 1, light: 2, heavy: 3 };

interface Cell {
  /** Weight of the line through each side, 0 for none. */
  arms: [number, number, number, number];
  round: boolean;
  glyph: Glyph | undefined;
  /** Part of a piece of text, which lines never draw over. */
  text: boolean;
  /** The right half of a wide character. */
  continuation: boolean;
  fg: string | undefined;
  bg: string | undefined;
  bold: boolean;
}

// prettier-ignore
const BOX =
  "0101─0202━0102╾0201╼1010│2020┃1020╽2010╿0110┌0210┍0120┎0220┏0011┐0012┑0021┒0022┓" +
  "1100└1200┕2100┖2200┗1001┘1002┙2001┚2002┛1110├1210┝2110┞1120┟2120┠2210┡1220┢2220┣" +
  "1011┤1012┥2011┦1021┧2021┨2012┩1022┪2022┫0111┬0112┭0211┮0212┯0121┰0122┱0221┲0222┳" +
  "1101┴1102┵1201┶1202┷2101┸2102┹2201┺2202┻1111┼1112┽1211┾1212┿2111╀1121╁2121╂2112╃" +
  "2211╄1122╅1221╆2212╇1222╈2122╉2221╊2222╋";

/** Box-drawing characters by the weight (1 light, 2 heavy) of their up, right, down and left arms. */
const BOX_CHARS: ReadonlyMap<string, string> = new Map(
  Array.from({ length: BOX.length / 5 }, (_, i) => [BOX.slice(i * 5, i * 5 + 4), BOX[i * 5 + 4]!] as const),
);

const ROUND: Readonly<Record<string, string>> = { "0110": "╭", "0011": "╮", "1001": "╯", "1100": "╰" };

const isZeroWidth = (cp: number): boolean =>
  (cp >= 0x0300 && cp <= 0x036f) ||
  (cp >= 0x200b && cp <= 0x200f) ||
  (cp >= 0x20d0 && cp <= 0x20ff) ||
  (cp >= 0xfe00 && cp <= 0xfe0f) ||
  cp === 0xfeff;

const isWide = (cp: number): boolean =>
  (cp >= 0x1100 && cp <= 0x115f) ||
  (cp >= 0x2e80 && cp <= 0xa4cf) ||
  (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xfe10 && cp <= 0xfe6f) ||
  (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffe6) ||
  (cp >= 0x1f000 && cp <= 0x1faff) ||
  (cp >= 0x20000 && cp <= 0x3fffd);

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** What a terminal draws in one or two cells: a character with the marks that combine with it. */
interface Cluster {
  readonly text: string;
  readonly width: 1 | 2;
}

const clusters = (text: string): ReadonlyArray<Cluster> => {
  const out: Array<Cluster> = [];
  for (const { segment } of segmenter.segment(text)) {
    let wide = false;
    let visible = false;
    for (const ch of segment) {
      const cp = ch.codePointAt(0)!;
      if (isWide(cp)) wide = true;
      // A control character would move the cursor, so it is left out like a mark with no letter.
      if (!isZeroWidth(cp) && cp >= 0x20 && cp !== 0x7f) visible = true;
    }
    if (visible) out.push({ text: segment, width: wide ? 2 : 1 });
  }
  return out;
};

/** How many cells a terminal gives the text: two for a CJK character or an emoji, none for a combining mark. */
export const displayWidth = (text: string): number => clusters(text).reduce((sum, c) => sum + c.width, 0);

const hex = (color: string): readonly [number, number, number] => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
];

export interface PrintOptions {
  readonly charset: Charset;
  /** Set to print ANSI 24-bit color: every cell gets a background, `paper` where nothing is filled. */
  readonly color?: { readonly paper: string; readonly ink: string } | undefined;
}

export class TextGrid {
  private readonly cells = new Map<number, Map<number, Cell>>();
  /** Text that was written over other text, or cleared by a box: `[row, col]` of each cell lost. */
  readonly conflicts: Array<readonly [row: number, col: number]> = [];

  private cell(col: number, row: number): Cell {
    let line = this.cells.get(row);
    if (line === undefined) this.cells.set(row, (line = new Map()));
    let c = line.get(col);
    if (c === undefined) {
      c = { arms: [0, 0, 0, 0], round: false, glyph: undefined, text: false, continuation: false, fg: undefined, bg: undefined, bold: false };
      line.set(col, c);
    }
    return c;
  }

  peek(col: number, row: number): Cell | undefined {
    return this.cells.get(row)?.get(col);
  }

  /** Whether the cell holds text, which a line or a mark must leave alone. */
  isText(col: number, row: number): boolean {
    return this.peek(col, row)?.text === true;
  }

  /** Whether a line or a box border runs through the cell. */
  hasLine(col: number, row: number): boolean {
    const c = this.peek(col, row);
    return c !== undefined && !c.text && c.glyph === undefined && c.arms.some((a) => a > 0);
  }

  /**
   * Draws a line out of the cell by the given sides. `over` first takes away the lines already
   * there, so this one passes in front of them. A cell that holds text is left as it is.
   */
  arms(col: number, row: number, dirs: ReadonlyArray<Dir>, stroke: Stroke, paint: Paint, opts: { readonly over?: boolean; readonly round?: boolean } = {}): void {
    if (dirs.length === 0) return;
    const c = this.cell(col, row);
    if (c.text) return;
    if (opts.over === true || c.glyph !== undefined) {
      c.arms = [0, 0, 0, 0];
      c.glyph = undefined;
      c.round = false;
    }
    const w = WEIGHT[stroke];
    let strongest = Math.max(...c.arms);
    for (const d of dirs) c.arms[d] = Math.max(c.arms[d], w);
    if (opts.round === true) c.round = true;
    // The color follows the heaviest line through the cell.
    if (w >= strongest) {
      strongest = w;
      c.fg = paint.fg;
      c.bold = paint.bold === true;
    }
  }

  /** Puts one character in a cell, in place of the lines there. It does not replace text. */
  mark(col: number, row: number, glyph: Glyph, paint: Paint): void {
    const c = this.cell(col, row);
    if (c.text) return;
    c.glyph = glyph;
    c.arms = [0, 0, 0, 0];
    c.fg = paint.fg;
    c.bold = paint.bold === true;
  }

  /** Writes text from `col` rightwards and returns the column after it. */
  write(col: number, row: number, text: string, paint: Paint): number {
    let at = col;
    for (const cl of clusters(text)) {
      for (let k = 0; k < cl.width; k += 1) {
        const c = this.cell(at + k, row);
        if (c.text && (c.continuation || (c.glyph !== undefined && c.glyph[0] !== " "))) this.conflicts.push([row, at + k]);
        c.arms = [0, 0, 0, 0];
        c.round = false;
        c.text = true;
        c.continuation = k === 1;
        c.glyph = k === 0 ? [cl.text, cl.text] : undefined;
        c.fg = paint.fg;
        c.bold = paint.bold === true;
      }
      at += cl.width;
    }
    return at;
  }

  /** Empties a cell of lines, so a line does not run into the text beside it. */
  blank(col: number, row: number): void {
    const c = this.peek(col, row);
    if (c === undefined || c.text) return;
    c.arms = [0, 0, 0, 0];
    c.glyph = undefined;
  }

  /** Empties the cells of a rectangle, as a box that hides what is behind it does. */
  clear(c0: number, r0: number, c1: number, r1: number): void {
    for (let r = r0; r <= r1; r += 1) {
      const line = this.cells.get(r);
      if (line === undefined) continue;
      for (let c = c0; c <= c1; c += 1) {
        const cell = line.get(c);
        if (cell === undefined) continue;
        if (cell.text && (cell.continuation || (cell.glyph !== undefined && cell.glyph[0] !== " "))) this.conflicts.push([r, c]);
        line.set(c, { arms: [0, 0, 0, 0], round: false, glyph: undefined, text: false, continuation: false, fg: undefined, bg: cell.bg, bold: false });
      }
    }
  }

  /** Sets the background of a rectangle. */
  fill(c0: number, r0: number, c1: number, r1: number, bg: string | undefined): void {
    if (bg === undefined) return;
    for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) this.cell(c, r).bg = bg;
  }

  private static lineChar(c: Cell, col: number, charset: Charset): string {
    const [n, e, s, w] = c.arms;
    const count = c.arms.filter((a) => a > 0).length;
    if (count === 0) return " ";
    const upDown = e === 0 && w === 0;
    const across = n === 0 && s === 0;
    const heaviest = Math.max(n, e, s, w);
    if (charset === "ascii") {
      if (across) return heaviest === 3 ? "=" : heaviest === 1 ? (col % 2 === 0 ? "-" : " ") : "-";
      if (upDown) return heaviest === 3 ? "#" : heaviest === 1 ? ":" : "|";
      if (c.round && count === 2) return n > 0 ? "'" : ".";
      return "+";
    }
    if (upDown || across) {
      if (heaviest === 1) return across ? "┄" : "┆";
      // One arm, or two of one weight, is a whole line; a line that changes weight has a character of its own.
      const only = (a: number, b: number): number | undefined => (a === 0 ? b : b === 0 || a === b ? a : undefined);
      const one = across ? only(e, w) : only(n, s);
      if (one !== undefined) return one === 3 ? (across ? "━" : "┃") : across ? "─" : "│";
    }
    const level = (a: number): string => (a === 0 ? "0" : a === 3 ? "2" : "1");
    const key = `${level(n)}${level(e)}${level(s)}${level(w)}`;
    if (c.round && heaviest < 3) {
      const corner = ROUND[key];
      if (corner !== undefined) return corner;
    }
    return BOX_CHARS.get(key) ?? "┼";
  }

  /** The cells that were drawn in, which is what `print` crops to. */
  bounds(): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } | undefined {
    const rows = [...this.cells.keys()];
    if (rows.length === 0) return undefined;
    let [left, right] = [Infinity, -Infinity];
    for (const line of this.cells.values()) {
      for (const col of line.keys()) {
        left = Math.min(left, col);
        right = Math.max(right, col);
      }
    }
    return { left, right, top: Math.min(...rows), bottom: Math.max(...rows) };
  }

  /** The grid as lines of text, cropped to what was drawn. */
  print(options: PrintOptions): string {
    const bounds = this.bounds();
    if (bounds === undefined) return "";
    const { left, right, top, bottom } = bounds;
    const { charset, color } = options;
    const lines: Array<string> = [];
    // With color, a margin of paper frames the drawing.
    const [padX, padY] = color !== undefined ? [2, 1] : [0, 0];
    for (let r = top - padY; r <= bottom + padY; r += 1) {
      const line = this.cells.get(r);
      let out = "";
      // What the terminal is set to, from the reset that ends the line before: only what changes is sent.
      let [bold, fg, bg] = [false, "", ""];
      for (let col = left - padX; col <= right + padX; col += 1) {
        const c = line?.get(col);
        if (c?.continuation === true) continue;
        const ch = c === undefined ? " " : c.glyph !== undefined ? c.glyph[charset === "ascii" ? 1 : 0] : TextGrid.lineChar(c, col, charset);
        if (color !== undefined) {
          const codes: Array<string> = [];
          // A space shows its background alone, so it keeps the weight and color of the cell before it.
          const [nextBold, nextFg] = ch === " " ? [bold, fg] : [c?.bold === true, c?.fg ?? color.ink];
          const nextBg = c?.bg ?? color.paper;
          if (nextBold !== bold) codes.push(nextBold ? "1" : "22");
          if (nextFg !== fg) codes.push(`38;2;${hex(nextFg).join(";")}`);
          if (nextBg !== bg) codes.push(`48;2;${hex(nextBg).join(";")}`);
          if (codes.length > 0) out += `\u001b[${codes.join(";")}m`;
          [bold, fg, bg] = [nextBold, nextFg, nextBg];
        }
        out += ch;
      }
      lines.push(color !== undefined ? `${out}\u001b[0m` : out.trimEnd());
    }
    return `${lines.join("\n")}\n`;
  }
}
