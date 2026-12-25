/** What the draw.io exporters share: escaping, fonts, numbers, points and the file around the cells. */

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Escapes text for XML. A label is HTML inside an attribute, so its text needs this twice. */
export const escapeXml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("\n", "&#10;");

// Without a list, draw.io falls back to a serif where Geist isn't installed.
export const SANS = "Geist,Helvetica,Arial,sans-serif";
export const MONO = "Geist Mono,Menlo,Consolas,monospace";

export const num = (n: number): string => String(Math.round(n * 1000) / 1000);

export const mxPoint = (p: Point, as?: string): string =>
  `<mxPoint x="${num(p.x)}" y="${num(p.y)}"${as !== undefined ? ` as="${as}"` : ""}/>`;

/** The point halfway along a route, where draw.io anchors an edge's label. */
export const midpoint = (points: ReadonlyArray<Point>): Point => {
  const lengths = points.slice(1).map((b, i) => Math.hypot(b.x - points[i]!.x, b.y - points[i]!.y));
  let left = lengths.reduce((a, b) => a + b, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    if (left <= length && length > 0) {
      const a = points[i]!;
      const b = points[i + 1]!;
      return { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length };
    }
    left -= length;
  }
  return points[points.length - 1]!;
};

/** The `<mxfile>` around a page of cells. */
export const mxFile = (page: {
  readonly title: string;
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly background: string;
  readonly cells: ReadonlyArray<string>;
}): string =>
  `<mxfile host="arc-diagram" agent="arc-diagram/0.1.0" version="24.0.0">` +
  `<diagram name="${escapeXml(page.title)}" id="${page.id}">` +
  `<mxGraphModel dx="0" dy="0" grid="1" gridSize="4" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${num(page.width)}" pageHeight="${num(page.height)}" background="${page.background}">` +
  `<root><mxCell id="0"/><mxCell id="1" parent="0"/>${page.cells.join("")}</root>` +
  `</mxGraphModel></diagram></mxfile>`;
