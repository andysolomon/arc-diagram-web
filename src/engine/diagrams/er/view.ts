import type { Html } from "effect/ui/html";
import { entityTreatment, rgba, type ActorRole, type ResolvedTheme } from "../../themes.ts";
import { EDGE_LABEL, type Point } from "../flowchart/layout.ts";
import { renderDotOverlay, renderDotPatternDef, type CuratedView } from "../shared/svg.ts";
import {
  CARDINALITY_MARK,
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
  type ErLegendItem,
  type PositionedEntity,
  type PositionedErEnd,
  type PositionedRelationship,
} from "./layout.ts";
import { drawnLines, type DrawnLine } from "./lines.ts";
import type { Cardinality, ErEntity, ErModel, ErRelationship, FieldKey } from "./model.ts";

export interface ErSvgProps {
  readonly model: ErModel;
  readonly layout: ErLayout;
  readonly theme: ResolvedTheme;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
  readonly dots: boolean;
}

export type EntityLook = ActorRole | "join";
const ALL_LOOKS: ReadonlyArray<EntityLook> = ["focal", "backend", "store", "external", "input", "optional", "security", "join"];

export const entityLook = (e: ErEntity): EntityLook => (e.role === "backend" && e.join ? "join" : e.role);

type Tone = "muted" | "accent";
export const relationshipTone = (r: ErRelationship): Tone => (r.focal ? "accent" : "muted");
export const relationshipColor = (r: ErRelationship, theme: ResolvedTheme): string => theme.tokens[relationshipTone(r)];
export const relationshipWidth = (r: ErRelationship): number => (r.focal ? 1.6 : 1.2);
export const NON_IDENTIFYING_DASH = "5,4";

/** A primary key is the strongest mark in its card, then a foreign key, then a unique one. */
export const keyColor = (key: FieldKey, theme: ResolvedTheme): string =>
  key === "PK" ? theme.tokens.ink : key === "FK" ? theme.tokens.muted : theme.tokens.soft;

/** CSS that repaints every class the view uses in the dark palette, for `--mode auto`. */
export const buildErDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  const lookRules = ALL_LOOKS.map((look) => {
    const tr = entityTreatment(darkTheme, look);
    return [
      `  .arc-entity-card-${look} { fill: ${tr.fill}; }`,
      `  .arc-entity-header-${look} { fill: ${tr.header}; }`,
      `  .arc-entity-line-${look} { stroke: ${tr.stroke}; }`,
      `  .arc-entity-tag-${look} { fill: ${tr.tag}; }`,
    ].join("\n");
  }).join("\n");
  const toneRules = (["muted", "accent"] as const)
    .map((tone) => `  .arc-edge-${tone} { stroke: ${t[tone]}; }\n  .arc-edge-text-${tone} { fill: ${t[tone]}; }`)
    .join("\n");
  return `@media (prefers-color-scheme: dark) {
  .arc-bg, .arc-text-backing, .arc-mark-hollow { fill: ${t.paper}; }
  .arc-dot { fill: ${rgba(t.inkRgb, 0.1)}; }
  .arc-entity-name, .arc-field-name { fill: ${t.ink}; }
  .arc-entity-sub, .arc-field-type, .arc-field-comment, .arc-legend-eyebrow, .arc-legend-label { fill: ${t.muted}; }
  .arc-entity-rule { stroke: ${t.rule}; }
  .arc-key-PK { fill: ${keyColor("PK", darkTheme)}; }
  .arc-key-FK { fill: ${keyColor("FK", darkTheme)}; }
  .arc-key-UK { fill: ${keyColor("UK", darkTheme)}; }
  .arc-legend-sep { stroke: ${rgba(t.inkRgb, 0.1)}; }
${lookRules}
${toneRules}
}`;
};

/** The strokes a mark is made of, going out from the card, and the circle for "zero". */
const markShape = (end: PositionedErEnd): { readonly d: string; readonly circle: Point | undefined } => {
  const { x, y } = end.at;
  const out = (by: number): number => Math.round((x + end.toward * by) * 100) / 100;
  const bar = (by: number): string => `M ${out(by)} ${y - 5} L ${out(by)} ${y + 5}`;
  const foot = `M ${x} ${y - 5} L ${out(10)} ${y} L ${x} ${y + 5}`;
  const marks: Record<Cardinality, { readonly d: string; readonly circle: Point | undefined }> = {
    onlyOne: { d: `${bar(6)} ${bar(10)}`, circle: undefined },
    zeroOrOne: { d: bar(6), circle: { x: out(13), y } },
    oneOrMore: { d: `${foot} ${bar(13)}`, circle: undefined },
    zeroOrMore: { d: foot, circle: { x: out(14), y } },
  };
  return marks[end.cardinality];
};

const renderMark = <M>(h: Html.H<M>, end: PositionedErEnd, tone: Tone, theme: ResolvedTheme, dashed = false) => {
  const { d, circle } = markShape(end);
  const paint = { stroke: theme.tokens[tone], "stroke-width": "1.2" };
  const { x, y } = end.at;
  return h.g.attrs({ "data-cardinality": end.cardinality }).children(
    // A dashed line is solid under its marks, so no dash muddles them.
    ...(dashed ? [h.path.attrs({ class: `arc-edge-${tone}`, d: `M ${x} ${y} L ${x + end.toward * CARDINALITY_MARK.length} ${y}`, fill: "none", ...paint })] : []),
    h.path.attrs({ class: `arc-edge-${tone}`, d, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", ...paint }),
    ...(circle !== undefined
      ? [h.circle.attrs({ class: `arc-mark-hollow arc-edge-${tone}`, cx: String(circle.x), cy: String(circle.y), r: "3.4", fill: theme.tokens.paper, ...paint })]
      : []),
  );
};

const renderRelationship = <M>(h: Html.H<M>, { line, path, marks }: DrawnLine, theme: ResolvedTheme) => {
  const r = line.relationship;
  const tone = relationshipTone(r);
  return h.g.attrs({ "data-relationship-index": String(r.index) }).children(
    h.path.attrs({
      class: `arc-edge-${tone}`,
      d: path,
      fill: "none",
      stroke: relationshipColor(r, theme),
      "stroke-width": String(relationshipWidth(r)),
      "stroke-linejoin": "round",
      ...(r.identifying ? {} : { "stroke-dasharray": NON_IDENTIFYING_DASH }),
    }),
    ...marks.map((end) => renderMark(h, end, tone, theme, !r.identifying)),
  );
};

const renderLabel = <M>(h: Html.H<M>, p: PositionedRelationship, theme: ResolvedTheme) => {
  const label = p.label!;
  const tone = relationshipTone(p.relationship);
  return h.g.attrs({ "data-relationship-label": String(p.relationship.index) }).children(
    h.rect.attrs({
      class: "arc-text-backing",
      x: String(label.x),
      y: String(label.y),
      width: String(label.width),
      height: String(label.height),
      rx: "2",
      fill: theme.tokens.paper,
    }),
    h.svgText
      .attrs({
        class: `arc-edge-text-${tone}`,
        x: String(label.x + label.width / 2),
        y: String(label.y + 11),
        fill: relationshipColor(p.relationship, theme),
        "font-size": String(label.uppercase ? EDGE_LABEL.size : EDGE_LABEL.sizeNonLatin),
        "font-family": label.uppercase ? theme.fonts.mono : theme.fonts.sans,
        "text-anchor": "middle",
        "letter-spacing": label.uppercase ? `${EDGE_LABEL.spacing}em` : "0",
      })
      .children(label.text),
  );
};

const renderEntity = <M>(h: Html.H<M>, p: PositionedEntity, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const e = p.entity;
  const look = entityLook(e);
  const tr = entityTreatment(theme, look);
  const box = { x: String(p.x), y: String(p.y), width: String(p.width), height: String(p.height), rx: String(CARD_RADIUS) };
  const right = p.x + p.width;
  const under = p.y + p.headerHeight;
  const r = CARD_RADIUS;
  // Only the top corners are round when there are fields under the header.
  const header =
    p.fields.length === 0
      ? h.rect.attrs({ class: `arc-entity-header-${look}`, ...box, fill: tr.header })
      : h.path.attrs({
          class: `arc-entity-header-${look}`,
          d: `M ${p.x} ${under} L ${p.x} ${p.y + r} A ${r} ${r} 0 0 1 ${p.x + r} ${p.y} L ${right - r} ${p.y} A ${r} ${r} 0 0 1 ${right} ${p.y + r} L ${right} ${under} Z`,
          fill: tr.header,
        });
  const nameY = p.y + p.headerHeight / 2 + 4.5 - (e.sublabel !== undefined ? ENTITY_SUB.lineHeight / 2 : 0);
  return h.g.attrs({ "data-entity-id": e.id, "data-entity-look": look }).children(
    h.rect.attrs({ class: `arc-entity-card-${look}`, ...box, fill: tr.fill }),
    header,
    ...(p.fields.length > 0
      ? [h.line.attrs({ class: "arc-entity-rule", x1: String(p.x), y1: String(under), x2: String(right), y2: String(under), stroke: t.rule, "stroke-width": "1" })]
      : []),
    h.rect.attrs({
      class: `arc-entity-line-${look}`,
      ...box,
      fill: "none",
      stroke: tr.stroke,
      "stroke-width": look === "focal" ? "1.4" : "1",
      ...(tr.strokeDasharray !== undefined ? { "stroke-dasharray": tr.strokeDasharray } : {}),
    }),
    h.svgText
      .attrs({
        class: "arc-entity-name",
        x: String(p.x + CARD_PAD),
        y: String(nameY),
        fill: t.ink,
        "font-size": String(ENTITY_NAME.size),
        "font-weight": "600",
        "font-family": theme.fonts.sans,
      })
      .children(e.label),
    ...(e.sublabel !== undefined
      ? [
          h.svgText
            .attrs({ class: "arc-entity-sub", x: String(p.x + CARD_PAD), y: String(nameY + ENTITY_SUB.lineHeight), fill: t.muted, "font-size": String(ENTITY_SUB.size), "font-family": theme.fonts.mono })
            .children(e.sublabel),
        ]
      : []),
    ...(e.tag !== undefined
      ? [
          h.svgText
            .attrs({
              class: `arc-entity-tag-${look}`,
              x: String(right - CARD_PAD),
              y: String(nameY - 1),
              fill: tr.tag,
              "font-size": String(ENTITY_TAG.size),
              "font-family": theme.fonts.mono,
              "text-anchor": "end",
              "letter-spacing": `${ENTITY_TAG.spacing}em`,
            })
            .children(e.tag),
        ]
      : []),
    ...p.fields.map(({ field, cy, commentLines }) =>
      h.g.attrs({ "data-field": field.name }).children(
        ...(field.keys.length > 0
          ? [
              h.svgText
                .attrs({
                  x: String(p.x + CARD_PAD),
                  y: String(cy + 2.8),
                  "font-size": String(FIELD_KEY.size),
                  "font-family": theme.fonts.mono,
                  "letter-spacing": `${FIELD_KEY.spacing}em`,
                })
                .children(
                  ...field.keys.map((key, i) => h.tspan.attrs({ class: `arc-key-${key}`, fill: keyColor(key, theme), ...(i > 0 ? { dx: "3" } : {}) }).children(key)),
                ),
            ]
          : []),
        h.svgText
          .attrs({ class: "arc-field-name", x: String(p.nameX), y: String(cy + 3.5), fill: t.ink, "font-size": String(FIELD_NAME.size), "font-family": theme.fonts.mono })
          .children(field.name),
        ...(field.type.length > 0
          ? [
              h.svgText
                .attrs({
                  class: "arc-field-type",
                  x: String(right - CARD_PAD),
                  y: String(cy + 3.5),
                  fill: t.muted,
                  "font-size": String(FIELD_TYPE.size),
                  "font-family": theme.fonts.mono,
                  "text-anchor": "end",
                })
                .children(field.type),
            ]
          : []),
        ...commentLines.map((line, i) =>
          h.svgText
            .attrs({
              class: "arc-field-comment",
              x: String(p.nameX),
              y: String(cy + 16 + i * FIELD_COMMENT.lineHeight),
              fill: t.muted,
              "font-size": String(FIELD_COMMENT.size),
              "font-family": theme.fonts.sans,
            })
            .children(line),
        ),
      ),
    ),
  );
};

const renderLegendItem = <M>(h: Html.H<M>, item: ErLegendItem, theme: ResolvedTheme) => {
  const label = h.svgText
    .attrs({ class: "arc-legend-label", x: String(item.x + 44), y: String(item.y + 3), fill: theme.tokens.muted, "font-size": "9", "font-family": theme.fonts.sans })
    .children(item.label);
  const line = (tone: Tone, dash?: string) =>
    h.line.attrs({
      class: `arc-edge-${tone}`,
      x1: String(item.x),
      y1: String(item.y),
      x2: String(item.x + 32),
      y2: String(item.y),
      stroke: theme.tokens[tone],
      "stroke-width": tone === "accent" ? "1.6" : "1.2",
      ...(dash !== undefined ? { "stroke-dasharray": dash } : {}),
    });
  const swatch = (look: EntityLook) => {
    const tr = entityTreatment(theme, look);
    const box = { x: String(item.x + 6), y: String(item.y - 6), width: "20", height: "12", rx: "3" };
    return [
      h.rect.attrs({ class: `arc-entity-card-${look}`, ...box, fill: tr.fill }),
      h.rect.attrs({ class: `arc-entity-header-${look}`, ...box, fill: tr.header }),
      h.rect.attrs({
        class: `arc-entity-line-${look}`, ...box, fill: "none", stroke: tr.stroke, "stroke-width": "1",
        ...(tr.strokeDasharray !== undefined ? { "stroke-dasharray": "3,2" } : {}),
      }),
    ];
  };
  switch (item.kind) {
    case "cardinality": {
      // The mark as it meets a card, whose side is the short upright line.
      const edge = item.x + 32;
      return h.g(
        line("muted"),
        renderMark(h, { at: { x: edge, y: item.y }, toward: -1, cardinality: item.cardinality! }, "muted", theme),
        h.line.attrs({ class: "arc-edge-muted", x1: String(edge), y1: String(item.y - 7), x2: String(edge), y2: String(item.y + 7), stroke: theme.tokens.muted, "stroke-width": "1" }),
        label,
      );
    }
    case "non-identifying":
      return h.g(line("muted", NON_IDENTIFYING_DASH), label);
    case "focal-relationship":
      return h.g(line("accent"), label);
    case "focal-entity":
      return h.g(...swatch("focal"), label);
    case "join":
      return h.g(...swatch("join"), label);
  }
};

/** Draws a laid-out entity relationship diagram as one `<svg>`: lines, labels, cards and legend. */
export const renderErSvgView = <M>(h: Html.H<M>, props: ErSvgProps) => {
  const { layout, model, theme, adaptiveDarkTheme, dots } = props;
  const t = theme.tokens;
  const lines = drawnLines(layout.relationships);
  return h.svg
    .attrs({
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      width: String(layout.width),
      height: String(layout.height),
      role: "img",
      "aria-label": model.title,
      "data-arc-diagram": "er",
      "data-arc-theme": theme.name,
      "data-arc-mode": adaptiveDarkTheme !== undefined ? "auto" : theme.mode,
    })
    .children(
      ...(dots ? [h.defs(renderDotPatternDef(h, theme))] : []),
      h.rect.attrs({ class: "arc-bg", width: String(layout.width), height: String(layout.height), fill: t.paper }),
      ...(dots ? [renderDotOverlay(h, layout.width, layout.height)] : []),
      // Accented lines last, over any they cross.
      ...[...lines].reverse().map((l) => renderRelationship(h, l, theme)),
      ...layout.relationships.filter((r) => r.label !== undefined).map((r) => renderLabel(h, r, theme)),
      ...layout.entities.map((e) => renderEntity(h, e, theme)),
      ...(layout.legend !== undefined
        ? [
            h.g.attrs({ "data-legend": "true" }).children(
              h.line.attrs({
                class: "arc-legend-sep",
                x1: "48",
                y1: String(layout.legend.separatorY),
                x2: String(layout.width - 48),
                y2: String(layout.legend.separatorY),
                stroke: rgba(t.inkRgb, 0.1),
                "stroke-width": "1",
              }),
              h.svgText
                .attrs({
                  class: "arc-legend-eyebrow",
                  x: "48",
                  y: String(layout.legend.eyebrowY),
                  fill: t.muted,
                  "font-size": "8",
                  "font-family": theme.fonts.mono,
                  "letter-spacing": "0.18em",
                })
                .children("LEGEND"),
              ...layout.legend.items.map((item) => renderLegendItem(h, item, theme)),
            ),
          ]
        : []),
    );
};

/** The diagram as a `CuratedView`, for the SVG and HTML exporters. */
export const erCuratedView = (props: ErSvgProps): CuratedView => ({
  componentName: "ArcErSvg",
  render: (h) => renderErSvgView(h, props),
  darkCss: buildErDarkCss,
});
