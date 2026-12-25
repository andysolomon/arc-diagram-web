import { solidOver as solid } from "../../contrast.ts";
import { entityTreatment, type ResolvedTheme } from "../../themes.ts";
import { EDGE_LABEL } from "../flowchart/layout.ts";
import { escapeXml, midpoint, MONO, mxFile, mxPoint, num, SANS } from "../shared/drawio.ts";
import {
  CARD_PAD,
  CARD_RADIUS,
  ENTITY_NAME,
  ENTITY_SUB,
  ENTITY_TAG,
  FIELD_COMMENT,
  FIELD_KEY,
  FIELD_NAME,
  FIELD_TYPE,
  type ErLayout,
  type PositionedEntity,
  type PositionedErEnd,
  type PositionedRelationship,
} from "./layout.ts";
import type { Cardinality, ErModel } from "./model.ts";
import { NON_IDENTIFYING_DASH, entityLook, keyColor, relationshipColor, relationshipWidth } from "./view.ts";

/** draw.io's own crow's foot ends. */
const ENDS: Record<Cardinality, string> = {
  onlyOne: "ERmandOne",
  zeroOrOne: "ERzeroToOne",
  oneOrMore: "ERoneToMany",
  zeroOrMore: "ERzeroToMany",
};

/**
 * Generates an editable draw.io `<mxfile>` of a laid-out entity relationship diagram: a list
 * container per entity, a row in it per field, and a connector per relationship with draw.io's
 * crow's foot ends, attached to the rows the drawing attaches it to.
 */
export const buildErMxFile = (model: ErModel, layout: ErLayout, theme: ResolvedTheme): string => {
  const t = theme.tokens;
  const cells: Array<string> = [];
  const at = new Map(layout.entities.map((p, i) => [p.entity.id, { p, i }]));
  // By position, as Mermaid's names may hold anything.
  const entityCell = (i: number): string => `n-${i}`;
  const rowCell = (i: number, field: number): string => `f-${i}-${field}`;
  const mono = (text: string, size: number, color: string): string =>
    `<font face="${MONO}" color="${color}" style="font-size: ${size}px;">${escapeXml(text)}</font>`;
  const text = (id: string, parent: string, box: string, html: string, style: string): string =>
    `<mxCell id="${id}" value="${escapeXml(html)}" style="text;html=1;verticalAlign=middle;spacing=0;overflow=hidden;fillColor=none;strokeColor=none;${style}" vertex="1" parent="${parent}"><mxGeometry ${box} as="geometry"/></mxCell>`;

  const renderEntity = (p: PositionedEntity, i: number): void => {
    const e = p.entity;
    const look = entityTreatment(theme, entityLook(e));
    const card = solid(look.fill, t.paper);
    const header = solid(look.header, card);
    const name = `<b>${escapeXml(e.label)}</b>${e.sublabel !== undefined ? `<br>${mono(e.sublabel, ENTITY_SUB.size, solid(t.muted, header))}` : ""}`;
    cells.push(
      `<mxCell id="${entityCell(i)}" value="${escapeXml(name)}" style="swimlane;html=1;align=left;verticalAlign=middle;spacing=0;spacingLeft=${CARD_PAD};fontStyle=0;` +
        `startSize=${num(p.headerHeight)};horizontal=1;container=1;collapsible=0;childLayout=stackLayout;horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;` +
        `rounded=1;absoluteArcSize=1;arcSize=${2 * CARD_RADIUS};fillColor=${header};swimlaneFillColor=${card};strokeColor=${solid(look.stroke, t.paper)};` +
        `strokeWidth=${e.role === "focal" ? "1.4" : "1"};${look.strokeDasharray !== undefined ? `dashed=1;dashPattern=${look.strokeDasharray.replaceAll(",", " ")};` : ""}` +
        `fontColor=${solid(t.ink, header)};fontSize=${ENTITY_NAME.size};fontFamily=${SANS};" vertex="1" parent="1">` +
        `<mxGeometry x="${num(p.x)}" y="${num(p.y)}" width="${num(p.width)}" height="${num(p.height)}" as="geometry"/></mxCell>`,
    );
    const half = p.width / 2 - CARD_PAD;
    if (e.tag !== undefined) {
      // Placed against the right side, so it stays there when the card is made wider.
      cells.push(
        `<mxCell id="t-${i}" value="${escapeXml(mono(e.tag, ENTITY_TAG.size, solid(look.tag, header)))}" style="text;html=1;align=right;verticalAlign=middle;spacing=0;fillColor=none;strokeColor=none;movable=0;" vertex="1" connectable="0" parent="${entityCell(i)}">` +
          `<mxGeometry x="1" width="${num(half)}" height="${num(p.headerHeight)}" relative="1" as="geometry">${mxPoint({ x: -half - CARD_PAD, y: 0 }, "offset")}</mxGeometry></mxCell>`,
      );
    }
    p.fields.forEach((f, k) => {
      const line = 2 * (f.cy - f.y);
      const named = [
        mono(f.field.name, FIELD_NAME.size, solid(t.ink, card)),
        ...f.commentLines.map((l) => `<font color="${solid(t.muted, card)}" style="font-size: ${FIELD_COMMENT.size}px;">${escapeXml(l)}</font>`),
      ].join("<br>");
      const row = rowCell(i, k);
      cells.push(
        text(
          row,
          entityCell(i),
          `y="${num(f.y - p.y)}" width="${num(p.width)}" height="${num(f.height)}"`,
          named,
          `align=left;spacingLeft=${num(p.nameX - p.x)};container=1;collapsible=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;fontFamily=${SANS};`,
        ),
      );
      if (f.field.keys.length > 0) {
        cells.push(
          text(
            `${row}-k`,
            row,
            `x="${CARD_PAD}" width="${num(p.nameX - p.x - CARD_PAD)}" height="${num(line)}"`,
            f.field.keys.map((key) => mono(key, FIELD_KEY.size, solid(keyColor(key, theme), card))).join(" "),
            "align=left;connectable=0;",
          ),
        );
      }
      if (f.field.type.length > 0) {
        cells.push(
          text(
            `${row}-t`,
            row,
            `x="${num(p.width / 2)}" width="${num(half)}" height="${num(line)}"`,
            mono(f.field.type, FIELD_TYPE.size, solid(t.muted, card)),
            "align=right;connectable=0;",
          ),
        );
      }
    });
  };
  layout.entities.forEach(renderEntity);

  const renderRelationship = (r: PositionedRelationship): string => {
    const { from, to } = r.relationship;
    const attach = (kind: "exit" | "entry", end: PositionedErEnd, entity: string, field: number | undefined) => {
      const { p, i } = at.get(entity)!;
      const box = field !== undefined ? p.fields[field]! : p;
      return {
        cell: field !== undefined ? rowCell(i, field) : entityCell(i),
        style: `${kind}X=${end.toward === 1 ? 1 : 0};${kind}Y=${num((end.at.y - box.y) / box.height)};${kind}Dx=0;${kind}Dy=0;${kind}Perimeter=0;`,
      };
    };
    const source = attach("exit", r.start, from.entity, from.field);
    const target = attach("entry", r.end, to.entity, to.field);
    const color = solid(relationshipColor(r.relationship, theme), t.paper);
    const label = r.label;
    const style =
      `edgeStyle=orthogonalEdgeStyle;rounded=1;arcSize=16;html=1;${source.style}${target.style}` +
      `startArrow=${ENDS[from.cardinality]};startFill=0;startSize=10;endArrow=${ENDS[to.cardinality]};endFill=0;endSize=10;` +
      (r.relationship.identifying ? "" : `dashed=1;dashPattern=${NON_IDENTIFYING_DASH.replaceAll(",", " ")};`) +
      `strokeColor=${color};strokeWidth=${relationshipWidth(r.relationship)};fontColor=${color};` +
      `fontSize=${label?.uppercase === false ? EDGE_LABEL.sizeNonLatin : EDGE_LABEL.size};` +
      `fontFamily=${label?.uppercase === false ? SANS : MONO};labelBackgroundColor=none;`;
    const bends = r.points.slice(1, -1);
    const mid = midpoint(r.points);
    return (
      `<mxCell id="e-${r.relationship.index}" value="${label !== undefined ? escapeXml(escapeXml(label.text)) : ""}" style="${style}" edge="1" parent="1" source="${source.cell}" target="${target.cell}">` +
      `<mxGeometry relative="1" as="geometry">` +
      (bends.length > 0 ? `<Array as="points">${bends.map((p) => mxPoint(p)).join("")}</Array>` : "") +
      (label !== undefined ? mxPoint({ x: label.x + label.width / 2 - mid.x, y: label.y + label.height / 2 - mid.y }, "offset") : "") +
      `</mxGeometry></mxCell>`
    );
  };
  for (const r of layout.relationships) cells.push(renderRelationship(r));

  return mxFile({ title: model.title, id: "arc-er-1", width: layout.width, height: layout.height, background: t.paper, cells });
};
