import type { PaletteTokens } from "../../themes.ts";
import type { Rect } from "../flowchart/layout.ts";

/**
 * What a drawing is made of, for a tool that builds on it: one that films, animates or links a
 * chart. It has every node and line, where each one is, and how to find it in the SVG. Notes and
 * frames of a sequence diagram, bands and the legend are not parts.
 */
export interface DiagramParts {
  /** `graph`: nodes joined by lines. `sequence`: nodes in a row at the top, and lines down the page in order. */
  readonly layout: "graph" | "sequence";
  readonly nodes: ReadonlyArray<DiagramNode>;
  readonly edges: ReadonlyArray<DiagramEdge>;
}

export interface DiagramNode {
  /** The id the source uses. */
  readonly id: string;
  /** The name drawn, or empty for a mark drawn without text. */
  readonly label: string;
  /** `start` and `end` are a state diagram's marks. A `group` holds other nodes. */
  readonly kind: "node" | "start" | "end" | "note" | "group";
  /** Id of the innermost group that holds it. */
  readonly parent?: string | undefined;
  readonly box: Rect;
  /** Corner radius of the box. */
  readonly radius: number;
  /** CSS selector of every element that draws it. */
  readonly selector: string;
}

export interface DiagramEdge {
  /** Its number in the source, which counts lines that are not drawn. */
  readonly index: number;
  /** Ids of the nodes it joins. */
  readonly from: string;
  readonly to: string;
  readonly label?: string | undefined;
  /** Around the whole line and its labels. */
  readonly box: Rect;
  /**
   * CSS selector of every element that draws it. Entity lines that meet at one key run over each
   * other at first, and that stretch is drawn once, as part of the first of them.
   */
  readonly selector: string;
}

/** A selector for the elements with any of these attributes set to `value`. */
export const selectorOf = (value: string | number, ...attributes: ReadonlyArray<string>): string => {
  // In a CSS string a backslash, a quote and a line break are escaped.
  const quoted = String(value).replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ");
  return attributes.map((a) => `[${a}="${quoted}"]`).join(",");
};

/** The smallest box around some points and boxes. */
export const around = (items: ReadonlyArray<{ readonly x: number; readonly y: number; readonly width?: number; readonly height?: number }>): Rect => {
  const x = Math.min(...items.map((i) => i.x));
  const y = Math.min(...items.map((i) => i.y));
  return {
    x,
    y,
    width: Math.max(...items.map((i) => i.x + (i.width ?? 0))) - x,
    height: Math.max(...items.map((i) => i.y + (i.height ?? 0))) - y,
  };
};

export const boxOf = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

/** The colors to draw beside a chart with. */
export const partColors = (t: PaletteTokens) => ({
  paper: t.paper,
  ink: t.ink,
  muted: t.muted,
  accent: t.accent,
  rule: t.ruleSolid,
  card: t.backendFill,
});
