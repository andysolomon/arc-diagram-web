import { solidOver } from "../../contrast.ts";
import { displayWidth, type Glyph, type Stroke } from "../../text/grid.ts";
import { TextScene, type BoxHandle } from "../../text/scene.ts";
import { entityTreatment, type ResolvedTheme } from "../../themes.ts";
import { keysText, type ErLayout, type PositionedErEnd } from "./layout.ts";
import type { Cardinality } from "./model.ts";
import { entityLook, keyColor, relationshipColor } from "./view.ts";

const BAR: Glyph = ["┼", "|"];
const RING: Glyph = ["○", "o"];

/**
 * The two characters of a crow's foot, the one at the card first: a bar for one, a ring for none,
 * and a foot that opens toward the card for many.
 */
const marksOf = (end: PositionedErEnd): ReadonlyArray<Glyph> => {
  const foot: Glyph = end.toward === 1 ? [">", ">"] : ["<", "<"];
  const marks: Readonly<Record<Cardinality, ReadonlyArray<Glyph>>> = {
    onlyOne: [BAR, BAR],
    zeroOrOne: [BAR, RING],
    oneOrMore: [foot, BAR],
    zeroOrMore: [foot, RING],
  };
  return marks[end.cardinality];
};

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const widest = (texts: ReadonlyArray<string>): number => Math.max(0, ...texts.map(displayWidth));

/**
 * A laid-out entity relationship diagram as a text scene. Each entity is a table: its name over
 * a rule, then a row per field with its keys, name and type in columns. Relationships follow the
 * layout's routes and end in the two characters of their crow's foot.
 */
export const erTextScene = (layout: ErLayout, theme: ResolvedTheme): TextScene => {
  const t = theme.tokens;
  const on = (color: string): string => solidOver(color, t.paper);
  const [ink, muted] = [on(t.ink), on(t.muted)];
  const scene = new TextScene({ cellWidth: 10, cellHeight: 22, maxGap: { columns: 6, rows: 3 } });
  const handles = new Map<string, BoxHandle>();

  for (const e of layout.entities) {
    const { entity } = e;
    const tr = entityTreatment(theme, entityLook(entity));
    const fill = on(tr.fill);
    const stroke: Stroke = entity.role === "focal" ? "heavy" : tr.strokeDasharray !== undefined ? "dashed" : "light";
    const paint = { fg: on(tr.stroke) };
    const header = [oneLine(entity.label), ...(entity.sublabel !== undefined ? [oneLine(entity.sublabel)] : [])];
    const tag = entity.tag !== undefined ? oneLine(entity.tag) : "";
    const keys = widest(e.fields.map((f) => keysText(f.field)));
    const nameAt = 2 + (keys > 0 ? keys + 1 : 0);
    const names = widest(e.fields.map((f) => f.field.name));
    const types = widest(e.fields.map((f) => f.field.type));
    const comments = widest(e.fields.flatMap((f) => f.commentLines));
    const inner = Math.max(
      displayWidth(header[0]!) + (tag.length > 0 ? displayWidth(tag) + 2 : 0) + 2,
      widest(header.slice(1)) + 2,
      nameAt - 1 + names + (types > 0 ? types + 2 : 0) + 1,
      nameAt - 1 + comments + 1,
    );
    const handle = scene.box(e, { stroke, paint, fill, corners: "round", fitY: "span", minInner: { width: inner } });
    handles.set(entity.id, handle);

    const rule = e.y + e.headerHeight;
    scene.needY(e.y, rule, header.length + 1);
    scene.tightY(e.y, rule);
    if (e.fields[0] !== undefined) {
      scene.needY(rule, e.fields[0].cy, 1);
      scene.tightY(rule, e.fields[0].cy);
    }
    scene.boxText(handle, { row: 1 }, header[0]!, { fg: ink, bold: true });
    if (tag.length > 0) scene.boxText(handle, { row: 1 }, tag, { fg: solidOver(tr.tag, fill) }, { align: "right" });
    header.slice(1).forEach((line, i) => scene.boxText(handle, { row: 2 + i }, line, { fg: muted }));
    if (e.fields.length === 0) continue;
    scene.boxFill(handle, e.y, rule, solidOver(tr.header, fill));
    scene.boxRule(handle, rule, { stroke: stroke === "heavy" ? "heavy" : "light", paint });
    e.fields.forEach((f, i) => {
      const next = e.fields[i + 1];
      // A comment has the rows under its field.
      scene.needY(f.cy, next !== undefined ? next.cy : e.y + e.height, f.commentLines.length + 1);
      if (next !== undefined) scene.tightY(f.cy, next.cy);
      let at = 2;
      for (const key of f.field.keys) {
        scene.boxText(handle, { y: f.cy }, key, { fg: solidOver(keyColor(key, theme), fill) }, { inset: at });
        at += displayWidth(key) + 1;
      }
      scene.boxText(handle, { y: f.cy }, f.field.name, { fg: ink }, { inset: nameAt });
      scene.boxText(handle, { y: f.cy }, f.field.type, { fg: muted }, { align: "right" });
      f.commentLines.forEach((line, k) => scene.boxText(handle, { y: f.cy, dy: k + 1 }, line, { fg: muted }, { inset: nameAt }));
    });
  }

  for (const r of layout.relationships) {
    const rel = r.relationship;
    const from = handles.get(rel.from.entity);
    const to = handles.get(rel.to.entity);
    scene.line(r.points, {
      stroke: rel.focal ? "heavy" : rel.identifying ? "light" : "dashed",
      paint: { fg: on(relationshipColor(rel, theme)) },
      round: true,
      start: { marks: marksOf(r.start), ...(from !== undefined ? { attach: from } : {}) },
      end: { marks: marksOf(r.end), ...(to !== undefined ? { attach: to } : {}) },
    });
  }
  for (const r of layout.relationships) {
    if (r.label !== undefined) scene.label(r.label, oneLine(r.relationship.label ?? r.label.text), { fg: on(relationshipColor(r.relationship, theme)) }, r.points);
  }

  return scene;
};
