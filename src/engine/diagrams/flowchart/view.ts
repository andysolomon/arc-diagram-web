import type { Html } from "effect/ui/html";
import { actorTreatment, entityTreatment, rgba, sideTreatment, terminalTreatment, type ActorRole, type ResolvedTheme } from "../../themes.ts";
import { renderDotOverlay, renderDotPatternDef, type CuratedView } from "../shared/svg.ts";
import { CARD, CARD_NAME, CARD_TAG, MEMBER_NAME, MEMBER_TYPE, cardParts } from "./card.ts";
import {
  ARROWHEAD,
  CLUSTER_TITLE,
  EDGE_LABEL,
  END_LABEL,
  NODE_LABEL,
  NODE_SUB,
  NODE_TAG,
  NOTE_TEXT,
  clusterTitleType,
  cylinderCap,
  headSize,
  roundedCorner,
  shapeCornerRadius,
  shapePolygon,
  type FlowLegendItem,
  type FlowchartLayout,
  type Point,
  type PositionedFlowBand,
  type PositionedFlowCluster,
  type PositionedEndLabel,
  type PositionedFlowEdge,
  type PositionedFlowNode,
  type Rect,
  type RegionDivider,
} from "./layout.ts";
import type { FlowEdge, FlowHead, FlowNode, FlowShape, FlowchartModel } from "./model.ts";

export interface FlowchartSvgProps {
  readonly model: FlowchartModel;
  readonly layout: FlowchartLayout;
  readonly theme: ResolvedTheme;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
  readonly dots: boolean;
}

const ALL_ROLES: ReadonlyArray<ActorRole> = [
  "focal",
  "backend",
  "store",
  "external",
  "input",
  "optional",
  "security",
];

/**
 * How a node is painted: its role, or with none of its own, the start/end tint for a terminal
 * shape or an outcome, or the dashes of a side state.
 */
type NodeLook = ActorRole | "terminal" | "side";
const ALL_LOOKS: ReadonlyArray<NodeLook> = [...ALL_ROLES, "terminal", "side"];
const TERMINAL_SHAPES: ReadonlySet<FlowShape> = new Set(["stadium", "circle", "doublecircle"]);

export const lookOf = (node: FlowNode): NodeLook =>
  node.role !== "backend" ? node.role
  : node.stage === "side" ? "side"
  : node.stage === "outcome" || TERMINAL_SHAPES.has(node.shape) ? "terminal"
  : "backend";

export const treatmentFor = (theme: ResolvedTheme, look: NodeLook) =>
  look === "terminal" ? terminalTreatment(theme) : look === "side" ? sideTreatment(theme) : actorTreatment(theme, look);

type Tone = "muted" | "ink" | "accent";
const TONES: ReadonlyArray<Tone> = ["muted", "ink", "accent"];

export const toneColor = (tone: Tone, theme: ResolvedTheme): string =>
  tone === "accent" ? theme.tokens.accent : tone === "ink" ? theme.tokens.ink : theme.tokens.muted;

export const edgeTone = (e: FlowEdge): Tone => (e.focal ? "accent" : e.stroke === "thick" ? "ink" : "muted");

export const edgeWidth = (e: FlowEdge): number => (e.stroke === "thick" ? 2.2 : e.focal ? 1.6 : 1.2);

const BACK_DASH = "6,4";

export const edgeDash = (e: PositionedFlowEdge): string | undefined =>
  e.edge.note !== undefined ? "2,3" : e.edge.stroke === "dotted" ? "4,4" : e.back ? BACK_DASH : undefined;

/** A subgraph's fill, laid over the paper once per level of nesting. */
export const CLUSTER_ALPHA = (theme: ResolvedTheme): number => (theme.mode === "dark" ? 0.04 : 0.025);

/**
 * A backing for text that sits on `depth` nested subgraphs: paper, then the subgraph tint once
 * per level. Layering the same paints, rather than mixing a color, matches any renderer's
 * blending exactly.
 */
const backing = <M>(h: Html.H<M>, r: Rect, depth: number, theme: ResolvedTheme) => [
  h.rect.attrs({
    class: "arc-text-backing",
    x: String(r.x),
    y: String(r.y),
    width: String(r.width),
    height: String(r.height),
    rx: "2",
    fill: theme.tokens.paper,
  }),
  ...Array.from({ length: depth }, () =>
    h.rect.attrs({
      class: "arc-cluster-tint",
      x: String(r.x),
      y: String(r.y),
      width: String(r.width),
      height: String(r.height),
      rx: "2",
      fill: rgba(theme.tokens.inkRgb, CLUSTER_ALPHA(theme)),
    }),
  ),
];

/** CSS that repaints every class the view uses in the dark palette, for `--mode auto`. */
export const buildFlowchartDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  const roleRules = ALL_LOOKS.map((role) => {
    const tr = treatmentFor(darkTheme, role);
    return [
      `  .arc-node-box-${role} { fill: ${tr.fill}; stroke: ${tr.stroke}; }`,
      `  .arc-node-line-${role} { stroke: ${tr.stroke}; }`,
      `  .arc-node-tag-box-${role} { stroke: ${tr.tagStroke}; }`,
      `  .arc-node-tag-text-${role} { fill: ${tr.tagFill}; }`,
    ].join("\n");
  }).join("\n");
  const toneRules = TONES.map((tone) => {
    const c = toneColor(tone, darkTheme);
    return [
      `  .arc-edge-${tone} { stroke: ${c}; }`,
      `  .arc-edge-text-${tone} { fill: ${c}; }`,
      `  .arc-marker-fill-${tone} { fill: ${c}; }`,
      `  .arc-marker-stroke-${tone} { stroke: ${c}; }`,
    ].join("\n");
  }).join("\n");
  return `@media (prefers-color-scheme: dark) {
  .arc-bg, .arc-node-paper, .arc-text-backing, .arc-marker-hollow { fill: ${t.paper}; }
  .arc-cluster-tint { fill: ${rgba(t.inkRgb, CLUSTER_ALPHA(darkTheme))}; }
  .arc-dot { fill: ${rgba(t.inkRgb, 0.1)}; }
  .arc-cluster-frame { fill: ${rgba(t.inkRgb, CLUSTER_ALPHA(darkTheme))}; stroke: ${rgba(t.inkRgb, 0.16)}; }
  .arc-cluster-title, .arc-node-sub, .arc-legend-eyebrow, .arc-legend-label { fill: ${t.muted}; }
  .arc-node-name { fill: ${t.ink}; }
  .arc-legend-sep { stroke: ${rgba(t.inkRgb, 0.1)}; }
  .arc-legend-focal-swatch { fill: ${t.accentTint}; stroke: ${t.accent}; }
  .arc-legend-store-swatch { fill: ${rgba(t.inkRgb, 0.05)}; stroke: ${t.muted}; }
${roleRules}
${toneRules}
}`;
};

/** The rules for what only state diagrams draw, on top of the flowchart ones. */
export const buildStateDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  return `${buildFlowchartDarkCss(darkTheme)}
@media (prefers-color-scheme: dark) {
  .arc-composite-frame { fill: ${rgba(t.inkRgb, CLUSTER_ALPHA(darkTheme))}; stroke: ${t.muted}; }
  .arc-composite-title, .arc-state-mark, .arc-note-text { fill: ${t.ink}; }
  .arc-state-ring { fill: ${t.paper}; stroke: ${t.ink}; }
  .arc-region-divider { stroke: ${t.muted}; }
  .arc-note-bg { fill: ${t.paper2}; stroke: ${t.ruleSolid}; }
}`;
};

/** The rules for a class diagram's cards, on top of the flowchart ones. */
export const buildClassDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  const roleRules = ALL_ROLES.map((role) => {
    const tr = entityTreatment(darkTheme, role);
    return [
      `  .arc-card-fill-${role} { fill: ${tr.fill}; }`,
      `  .arc-card-header-${role} { fill: ${tr.header}; }`,
      `  .arc-card-line-${role} { stroke: ${tr.stroke}; }`,
      `  .arc-card-tag-${role} { fill: ${tr.tag}; }`,
    ].join("\n");
  }).join("\n");
  return `${buildStateDarkCss(darkTheme)}
@media (prefers-color-scheme: dark) {
  .arc-card-rule { stroke: ${t.rule}; }
  .arc-member-name { fill: ${t.ink}; }
  .arc-member-type, .arc-member-visibility { fill: ${t.muted}; }
${roleRules}
}`;
};

// ---------------------------------------------------------------- markers

const markerId = (head: Exclude<FlowHead, "none">, tone: Tone, atStart: boolean): string =>
  `arc-fc-${head}-${tone}${atStart ? "-start" : ""}`;

/**
 * Arrow, circle and cross ends in each tone, sized in canvas units so thick edges keep them. A
 * class diagram has its own marks as well.
 */
const renderMarkers = <M>(h: Html.H<M>, theme: ResolvedTheme, forClasses: boolean) =>
  TONES.flatMap((tone) => {
    const c = toneColor(tone, theme);
    const base = { markerUnits: "userSpaceOnUse", orient: "auto" } as const;
    const { length, width } = ARROWHEAD;
    const size = { markerWidth: String(length), markerHeight: String(width) };
    const refY = String(width / 2);
    return [
      h.marker
        .attrs({ ...base, id: markerId("arrow", tone, false), ...size, refX: String(length), refY })
        .children(h.polygon.attrs({ class: `arc-marker-fill-${tone}`, points: `0 0, ${length} ${width / 2}, 0 ${width}`, fill: c })),
      h.marker
        .attrs({ ...base, id: markerId("arrow", tone, true), ...size, refX: "0", refY })
        .children(h.polygon.attrs({ class: `arc-marker-fill-${tone}`, points: `${length} 0, 0 ${width / 2}, ${length} ${width}`, fill: c })),
      ...(forClasses ? [false, true] : []).map((atStart) =>
        h.marker
          .attrs({ ...base, id: markerId("open", tone, atStart), ...size, refX: atStart ? "0.6" : String(length - 0.6), refY })
          .children(
            h.polyline.attrs({
              class: `arc-marker-stroke-${tone}`,
              points: atStart ? `${length} 0.6, 0.6 ${width / 2}, ${length} ${width - 0.6}` : `0 0.6, ${length - 0.6} ${width / 2}, 0 ${width - 0.6}`,
              fill: "none",
              stroke: c,
              "stroke-width": "1.2",
              "stroke-linejoin": "round",
              "stroke-linecap": "round",
            }),
          ),
      ),
      // The marks of a class diagram, each with its point on the class it is about.
      ...(forClasses ? (["triangle", "diamond", "diamondHollow"] as const) : []).flatMap((head) =>
        [false, true].map((atStart) => {
          const { length: l, width: w } = headSize(head);
          const tip = atStart ? 0 : l;
          const far = atStart ? l : 0;
          const points =
            head === "triangle"
              ? `${far} 0.6, ${tip} ${w / 2}, ${far} ${w - 0.6}`
              : `${far} ${w / 2}, ${l / 2} 0.6, ${tip} ${w / 2}, ${l / 2} ${w - 0.6}`;
          const hollow = head !== "diamond";
          return h.marker
            .attrs({ ...base, id: markerId(head, tone, atStart), markerWidth: String(l), markerHeight: String(w), refX: String(tip), refY: String(w / 2) })
            .children(
              h.polygon.attrs({
                class: hollow ? `arc-marker-hollow arc-marker-stroke-${tone}` : `arc-marker-fill-${tone} arc-marker-stroke-${tone}`,
                points,
                fill: hollow ? theme.tokens.paper : c,
                stroke: c,
                "stroke-width": "1.2",
                "stroke-linejoin": "round",
              }),
            );
        }),
      ),
      // A circle or cross sits wholly outside its node at either end of a line.
      ...[false, true].flatMap((atStart) => [
        h.marker
          .attrs({ ...base, id: markerId("circle", tone, atStart), markerWidth: "10", markerHeight: "10", refX: atStart ? "1" : "9", refY: "5" })
          .children(
            h.circle.attrs({
              class: `arc-marker-hollow arc-marker-stroke-${tone}`,
              cx: "5",
              cy: "5",
              r: "3.6",
              fill: theme.tokens.paper,
              stroke: c,
              "stroke-width": "1.4",
            }),
          ),
        h.marker
          .attrs({ ...base, id: markerId("cross", tone, atStart), markerWidth: "10", markerHeight: "10", refX: atStart ? "0" : "10", refY: "5" })
          .children(
            h.path.attrs({
              class: `arc-marker-stroke-${tone}`,
              d: "M 1.5 1.5 L 8.5 8.5 M 8.5 1.5 L 1.5 8.5",
              fill: "none",
              stroke: c,
              "stroke-width": "1.4",
            }),
          ),
      ]),
    ];
  });

// ---------------------------------------------------------------- pieces

/** One piece of a rounded line: straight to a point, or a curve to it around a bend. */
export interface PathStep {
  readonly to: Point;
  readonly around?: Point | undefined;
}

/** The pieces of a polyline with its bends rounded by quadratic curves, after its first point. */
export const roundedSteps = (points: ReadonlyArray<Point>): ReadonlyArray<PathStep> => {
  if (points.length === 0) return [];
  const steps: Array<PathStep> = [];
  for (let i = 1; i < points.length - 1; i += 1) {
    const bend = points[i]!;
    const corner = roundedCorner(points[i - 1]!, bend, points[i + 1]!);
    if (corner === undefined) steps.push({ to: bend });
    else steps.push({ to: corner.from }, { to: corner.to, around: bend });
  }
  return [...steps, { to: points[points.length - 1]! }];
};

export const stepsPath = (start: Point, steps: ReadonlyArray<PathStep>): string => {
  const f = ({ x, y }: Point) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
  return [`M ${f(start)}`, ...steps.map(({ to, around }) => (around === undefined ? `L ${f(to)}` : `Q ${f(around)} ${f(to)}`))].join(" ");
};

/** A polyline with its bends rounded by quadratic curves. */
export const roundedPath = (points: ReadonlyArray<Point>): string =>
  points.length === 0 ? "" : stepsPath(points[0]!, roundedSteps(points));

/** How a group that no edge ends on is outlined: a flowchart's subgraph, or a band. */
export const groupStroke = (theme: ResolvedTheme): string => rgba(theme.tokens.inkRgb, 0.16);
export const GROUP_RADIUS = 8;

/** The stroke of a subgraph's frame. A composite state's is as strong as a line, for edges end on it. */
export const clusterStroke = (model: FlowchartModel, theme: ResolvedTheme): string =>
  model.kind === "state" ? theme.tokens.muted : groupStroke(theme);

/** Corner radius of a subgraph's frame. A composite state's matches the other states'. */
export const clusterRadius = (model: FlowchartModel): number =>
  model.kind === "state" ? shapeCornerRadius("round", 0, 0) : GROUP_RADIUS;

const renderCluster = <M>(h: Html.H<M>, c: PositionedFlowCluster, model: FlowchartModel, theme: ResolvedTheme) => {
  const t = theme.tokens;
  return h.g.attrs({ "data-cluster-id": c.cluster.id }).children(
    h.rect.attrs({
      class: model.kind === "state" ? "arc-composite-frame" : "arc-cluster-frame",
      x: String(c.x),
      y: String(c.y),
      width: String(c.width),
      height: String(c.height),
      rx: String(clusterRadius(model)),
      fill: rgba(t.inkRgb, CLUSTER_ALPHA(theme)),
      stroke: clusterStroke(model, theme),
      "stroke-width": "1",
    }),
  );
};

/** A subgraph's title, drawn over the edges that cross its band, on a backing that hides them. */
const renderClusterTitle = <M>(h: Html.H<M>, c: PositionedFlowCluster, model: FlowchartModel, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const type = clusterTitleType(model);
  const state = model.kind === "state";
  const pad = { x: c.titleBox.x - 4, y: c.titleBox.y, width: c.titleBox.width + 8, height: c.titleBox.height };
  return h.g.attrs({ "data-cluster-title": c.cluster.id }).children(
    ...backing(h, pad, c.cluster.depth, theme),
    h.svgText
      .attrs({
        class: state ? "arc-composite-title" : "arc-cluster-title",
        x: String(c.titleBox.x),
        y: String(c.titleBox.y + (state ? 12 : 11)),
        fill: state ? t.ink : t.soft,
        "font-size": String(type.size),
        ...(state
          ? { "font-weight": "600", "font-family": theme.fonts.sans }
          : { "font-family": theme.fonts.mono, "letter-spacing": `${type.spacing}em` }),
      })
      .children(c.titleText),
  );
};

const renderBand = <M>(h: Html.H<M>, b: PositionedFlowBand, theme: ResolvedTheme) =>
  h.rect.attrs({
    class: "arc-cluster-frame",
    "data-band": b.band.title,
    x: String(b.x),
    y: String(b.y),
    width: String(b.width),
    height: String(b.height),
    rx: String(GROUP_RADIUS),
    fill: rgba(theme.tokens.inkRgb, CLUSTER_ALPHA(theme)),
    stroke: groupStroke(theme),
    "stroke-width": "1",
  });

const renderBandTitle = <M>(h: Html.H<M>, b: PositionedFlowBand, theme: ResolvedTheme) =>
  h.g.attrs({ "data-band-title": b.band.title }).children(
    ...backing(h, { ...b.titleBox, x: b.titleBox.x - 4, width: b.titleBox.width + 8 }, 1, theme),
    h.svgText
      .attrs({
        class: "arc-cluster-title",
        x: String(b.titleBox.x),
        y: String(b.titleBox.y + 11),
        fill: theme.tokens.soft,
        "font-size": String(CLUSTER_TITLE.size),
        "font-family": theme.fonts.mono,
        "letter-spacing": `${CLUSTER_TITLE.spacing}em`,
      })
      .children(b.titleText),
  );

const renderDivider = <M>(h: Html.H<M>, d: RegionDivider, theme: ResolvedTheme) =>
  h.line.attrs({
    class: "arc-region-divider",
    "data-region-divider": d.cluster,
    x1: String(d.from.x),
    y1: String(d.from.y),
    x2: String(d.to.x),
    y2: String(d.to.y),
    stroke: theme.tokens.muted,
    "stroke-width": "1",
    "stroke-dasharray": "6,5",
  });

const renderEdge = <M>(h: Html.H<M>, e: PositionedFlowEdge, theme: ResolvedTheme) => {
  const tone = edgeTone(e.edge);
  const attrs: Record<string, string> = {
    class: `arc-edge-${tone}`,
    d: roundedPath(e.points),
    fill: "none",
    stroke: toneColor(tone, theme),
    "stroke-width": String(edgeWidth(e.edge)),
    "stroke-linejoin": "round",
  };
  const dash = edgeDash(e);
  if (dash !== undefined) attrs["stroke-dasharray"] = dash;
  if (e.edge.headEnd !== "none") attrs["marker-end"] = `url(#${markerId(e.edge.headEnd, tone, false)})`;
  if (e.edge.headStart !== "none") attrs["marker-start"] = `url(#${markerId(e.edge.headStart, tone, true)})`;
  return h.path.attrs({ ...attrs, "data-edge-index": String(e.edge.index) });
};

const clusterDepthAt = (layout: FlowchartLayout, r: Rect): number => {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  return Math.min(
    2,
    [...layout.clusters, ...(layout.bands ?? [])].filter((c) => cx >= c.x && cx <= c.x + c.width && cy >= c.y && cy <= c.y + c.height).length,
  );
};

const renderEdgeLabel = <M>(h: Html.H<M>, e: PositionedFlowEdge, layout: FlowchartLayout, theme: ResolvedTheme) => {
  const label = e.label!;
  const tone = edgeTone(e.edge);
  const depth = clusterDepthAt(layout, label);
  return h.g.attrs({ "data-edge-label": String(e.edge.index) }).children(
    ...backing(h, label, depth, theme),
    h.svgText
      .attrs({
        class: `arc-edge-text-${tone}`,
        x: String(label.x + label.width / 2),
        y: String(label.y + 11),
        fill: toneColor(tone, theme),
        "font-size": String(label.uppercase ? EDGE_LABEL.size : EDGE_LABEL.sizeNonLatin),
        "font-family": label.uppercase ? theme.fonts.mono : theme.fonts.sans,
        "text-anchor": "middle",
        "letter-spacing": label.uppercase ? `${EDGE_LABEL.spacing}em` : "0",
      })
      .children(label.text),
  );
};

/** The number at one end of a class's relation. */
const renderEndLabel = <M>(h: Html.H<M>, e: PositionedFlowEdge, label: PositionedEndLabel, end: "start" | "end", theme: ResolvedTheme) => {
  const tone = edgeTone(e.edge);
  return h.svgText
    .attrs({
      class: `arc-edge-text-${tone}`,
      "data-edge-end": `${e.edge.index}-${end}`,
      x: String(label.anchor === "start" ? label.x : label.x + label.width),
      y: String(label.y + 9),
      fill: toneColor(tone, theme),
      "font-size": String(END_LABEL.size),
      "font-family": theme.fonts.mono,
      "text-anchor": label.anchor,
    })
    .children(label.text);
};

/** Text set at a slant, as an abstract class or method is. No italic is embedded, so it is drawn. */
const SLANT = 12;
const slanted = (x: number, y: number): Record<string, string> => ({ transform: `translate(${x} ${y}) skewX(-${SLANT})`, x: "0", y: "0" });

/** The shape outline, as SVG elements with the given class and paint. */
const shapeElements = <M>(
  h: Html.H<M>,
  n: PositionedFlowNode,
  cls: string,
  paint: Record<string, string>,
) => {
  const { x, y, width: w, height: hgt } = n;
  const polygon = shapePolygon(n.node.shape, n);
  if (polygon !== undefined) {
    return [h.polygon.attrs({ class: cls, points: polygon.map((p) => `${p.x},${p.y}`).join(" "), ...paint })];
  }
  switch (n.node.shape) {
    case "circle":
      return [h.circle.attrs({ class: cls, cx: String(n.cx), cy: String(n.cy), r: String(w / 2), ...paint })];
    case "doublecircle":
      return [h.circle.attrs({ class: cls, cx: String(n.cx), cy: String(n.cy), r: String(w / 2), ...paint })];
    case "cylinder": {
      const ry = cylinderCap(hgt);
      const rx = w / 2;
      const d =
        `M ${x} ${y + ry} A ${rx} ${ry} 0 0 1 ${x + w} ${y + ry} L ${x + w} ${y + hgt - ry} ` +
        `A ${rx} ${ry} 0 0 1 ${x} ${y + hgt - ry} Z`;
      return [h.path.attrs({ class: cls, d, ...paint })];
    }
    default:
      return [
        h.rect.attrs({
          class: cls,
          x: String(x),
          y: String(y),
          width: String(w),
          height: String(hgt),
          rx: String(shapeCornerRadius(n.node.shape, w, hgt)),
          ...paint,
        }),
      ];
  }
};

/** Lines drawn on top of the fill: a cylinder's rim, a subroutine's bars, a double circle's ring. */
const shapeDetails = <M>(h: Html.H<M>, n: PositionedFlowNode, cls: string, stroke: string) => {
  const { x, y, width: w, height: hgt } = n;
  const paint = { fill: "none", stroke, "stroke-width": "1" };
  switch (n.node.shape) {
    case "cylinder": {
      const ry = cylinderCap(hgt);
      return [h.path.attrs({ class: cls, d: `M ${x} ${y + ry} A ${w / 2} ${ry} 0 0 0 ${x + w} ${y + ry}`, ...paint })];
    }
    case "subroutine":
      return [
        h.line.attrs({ class: cls, x1: String(x + 8), y1: String(y), x2: String(x + 8), y2: String(y + hgt), ...paint }),
        h.line.attrs({ class: cls, x1: String(x + w - 8), y1: String(y), x2: String(x + w - 8), y2: String(y + hgt), ...paint }),
      ];
    case "doublecircle":
      return [h.circle.attrs({ class: cls, cx: String(n.cx), cy: String(n.cy), r: String(w / 2 - 5), ...paint })];
    default:
      return [];
  }
};

/** The shapes only a state diagram has: its markers, fork and join bars, and note boxes. */
const stateMark = <M>(h: Html.H<M>, n: PositionedFlowNode, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const center = { cx: String(n.cx), cy: String(n.cy) };
  const box = { x: String(n.x), y: String(n.y), width: String(n.width), height: String(n.height) };
  const rx = String(shapeCornerRadius(n.node.shape, n.width, n.height));
  const mark = "arc-state-mark";
  switch (n.node.shape) {
    case "start":
      return [h.circle.attrs({ class: mark, ...center, r: String(n.width / 2), fill: t.ink })];
    case "end":
      return [
        h.circle.attrs({ class: "arc-state-ring", ...center, r: String(n.width / 2), fill: t.paper, stroke: t.ink, "stroke-width": "1.2" }),
        h.circle.attrs({ class: mark, ...center, r: String(n.width / 2 - 4), fill: t.ink }),
      ];
    case "bar":
      return [h.rect.attrs({ class: mark, ...box, rx, fill: t.ink })];
    case "note":
      return [h.rect.attrs({ class: "arc-note-bg", ...box, rx, fill: t.paper2, stroke: t.ruleSolid, "stroke-width": "0.9" })];
    default:
      return undefined;
  }
};

/** A class: its name over its attributes and methods, drawn as an entity's card is. */
const renderCard = <M>(h: Html.H<M>, n: PositionedFlowNode, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const { node } = n;
  const role = node.role;
  const tr = entityTreatment(theme, role);
  const parts = cardParts(node, n);
  const r = CARD.radius;
  const right = n.x + n.width;
  const under = parts.headerBottom;
  const box = { x: String(n.x), y: String(n.y), width: String(n.width), height: String(n.height), rx: String(r) };
  const nameY = n.y + CARD.header / 2 + 4.5;
  const memberText = (cls: string, x: number, cy: number, size: number, fill: string, text: string, extra: Record<string, string> = {}) =>
    h.svgText.attrs({ class: cls, x: String(x), y: String(cy + 3.5), fill, "font-size": String(size), "font-family": theme.fonts.mono, ...extra }).children(text);
  const group = h.g
    .attrs({
      "data-node-id": node.id,
      "data-node-role": role,
      "data-node-shape": node.shape,
      ...(node.tooltip !== undefined ? { "aria-label": node.tooltip } : {}),
    })
    .children(
      h.rect.attrs({ class: "arc-node-paper", ...box, fill: t.paper }),
      h.rect.attrs({ class: `arc-card-fill-${role}`, ...box, fill: tr.fill }),
      // Only the top corners are round when there are rows under the name.
      parts.sections.length === 0
        ? h.rect.attrs({ class: `arc-card-header-${role}`, ...box, fill: tr.header })
        : h.path.attrs({
            class: `arc-card-header-${role}`,
            d: `M ${n.x} ${under} L ${n.x} ${n.y + r} A ${r} ${r} 0 0 1 ${n.x + r} ${n.y} L ${right - r} ${n.y} A ${r} ${r} 0 0 1 ${right} ${n.y + r} L ${right} ${under} Z`,
            fill: tr.header,
          }),
      ...parts.sections.map((s) =>
        h.line.attrs({ class: "arc-card-rule", x1: String(n.x), y1: String(s.top), x2: String(right), y2: String(s.top), stroke: t.rule, "stroke-width": "1" }),
      ),
      h.rect.attrs({
        class: `arc-card-line-${role}`,
        ...box,
        fill: "none",
        stroke: tr.stroke,
        "stroke-width": role === "focal" ? "1.4" : "1",
        ...(tr.strokeDasharray !== undefined ? { "stroke-dasharray": tr.strokeDasharray } : {}),
      }),
      h.svgText
        .attrs({
          class: "arc-node-name",
          x: String(n.x + CARD.pad),
          y: String(nameY),
          fill: t.ink,
          "font-size": String(CARD_NAME.size),
          "font-weight": "600",
          "font-family": theme.fonts.sans,
          ...(node.card?.isAbstract === true ? slanted(n.x + CARD.pad, nameY) : {}),
        })
        .children(node.label),
      ...(node.tag !== undefined
        ? [
            h.svgText
              .attrs({
                class: `arc-card-tag-${role}`,
                x: String(right - CARD.pad),
                y: String(nameY - 1),
                fill: tr.tag,
                "font-size": String(CARD_TAG.size),
                "font-family": theme.fonts.mono,
                "text-anchor": "end",
                "letter-spacing": `${CARD_TAG.spacing}em`,
              })
              .children(node.tag),
          ]
        : []),
      ...parts.sections.flatMap((s) =>
        s.rows.map(({ member, cy }) =>
          h.g.attrs({ "data-member": member.name }).children(
            ...(member.visibility !== undefined
              ? [memberText("arc-member-visibility", n.x + CARD.pad, cy, MEMBER_NAME.size, t.muted, member.visibility)]
              : []),
            memberText("arc-member-name", parts.nameX, cy, MEMBER_NAME.size, t.ink, member.name, {
              ...(member.isStatic ? { "text-decoration": "underline" } : {}),
              ...(member.isAbstract ? slanted(parts.nameX, cy + 3.5) : {}),
            }),
            ...(member.type !== undefined
              ? [memberText("arc-member-type", right - CARD.pad, cy, MEMBER_TYPE.size, t.muted, member.type, { "text-anchor": "end" })]
              : []),
          ),
        ),
      ),
    );
  return node.link !== undefined ? h.a.attrs({ href: node.link }).children(group) : group;
};

const renderNode = <M>(h: Html.H<M>, n: PositionedFlowNode, theme: ResolvedTheme) => {
  const t = theme.tokens;
  if (n.node.shape === "card") return renderCard(h, n, theme);
  const mark = stateMark(h, n, theme);
  if (mark !== undefined) {
    return h.g.attrs({ "data-node-id": n.node.id, "data-node-shape": n.node.shape }).children(
      ...mark,
      ...n.labelLines.map((line, i) =>
        h.svgText
          .attrs({
            class: "arc-note-text",
            x: String(n.cx),
            y: String(n.textBox.y + 10 + i * NOTE_TEXT.lineHeight),
            fill: t.ink,
            "font-size": String(NOTE_TEXT.size),
            "font-family": theme.fonts.sans,
            "text-anchor": "middle",
          })
          .children(line),
      ),
    );
  }
  const role = n.node.role;
  const look = lookOf(n.node);
  const tr = treatmentFor(theme, look);
  const paint: Record<string, string> = { fill: tr.fill, stroke: tr.stroke, "stroke-width": role === "focal" ? "1.4" : "1" };
  if (tr.strokeDasharray !== undefined) paint["stroke-dasharray"] = tr.strokeDasharray;

  const text: Array<ReturnType<typeof h.svgText.attrs>> = [];
  const extras: Array<ReturnType<typeof h.rect.attrs>> = [];
  let cursor = n.textBox.y;
  if (n.node.tag !== undefined && n.tagWidth !== undefined) {
    extras.push(
      h.rect.attrs({
        class: `arc-node-tag-box-${look}`,
        x: String(n.cx - n.tagWidth / 2),
        y: String(cursor),
        width: String(n.tagWidth),
        height: String(NODE_TAG.height),
        rx: "2",
        fill: "none",
        stroke: tr.tagStroke,
        "stroke-width": "0.8",
      }),
    );
    text.push(
      h.svgText
        .attrs({
          class: `arc-node-tag-text-${look}`,
          x: String(n.cx),
          y: String(cursor + 9),
          fill: tr.tagFill,
          "font-size": String(NODE_TAG.size),
          "font-family": theme.fonts.mono,
          "text-anchor": "middle",
          "letter-spacing": `${NODE_TAG.spacing}em`,
        })
        .children(n.node.tag),
    );
    cursor += NODE_TAG.height + NODE_TAG.gap;
  }
  n.labelLines.forEach((line, i) => {
    text.push(
      h.svgText
        .attrs({
          class: "arc-node-name",
          x: String(n.cx),
          y: String(cursor + 12 + i * NODE_LABEL.lineHeight),
          fill: t.ink,
          "font-size": String(NODE_LABEL.size),
          "font-weight": "600",
          "font-family": theme.fonts.sans,
          "text-anchor": "middle",
        })
        .children(line),
    );
  });
  cursor += n.labelLines.length * NODE_LABEL.lineHeight;
  if (n.sublabelLines.length > 0) cursor += 4;
  n.sublabelLines.forEach((line, i) => {
    text.push(
      h.svgText
        .attrs({
          class: "arc-node-sub",
          x: String(n.cx),
          y: String(cursor + 10 + i * NODE_SUB.lineHeight),
          fill: t.muted,
          "font-size": String(NODE_SUB.size),
          "font-family": theme.fonts.mono,
          "text-anchor": "middle",
        })
        .children(line),
    );
  });

  const group = h.g
    .attrs({
      "data-node-id": n.node.id,
      "data-node-role": role,
      "data-node-shape": n.node.shape,
      ...(n.node.tooltip !== undefined ? { "aria-label": n.node.tooltip } : {}),
    })
    .children(
      // Solid paper under translucent fills, so edges never show through a node.
      ...shapeElements(h, n, "arc-node-paper", { fill: t.paper }),
      ...shapeElements(h, n, `arc-node-box-${look}`, paint),
      ...shapeDetails(h, n, `arc-node-line-${look}`, tr.stroke),
      ...extras,
      ...text,
    );
  return n.node.link !== undefined ? h.a.attrs({ href: n.node.link }).children(group) : group;
};

const renderLegendItem = <M>(h: Html.H<M>, item: FlowLegendItem, theme: ResolvedTheme) => {
  const t = theme.tokens;
  const label = h.svgText
    .attrs({
      class: "arc-legend-label",
      x: String(item.x + 44),
      y: String(item.y + 3),
      fill: t.muted,
      "font-size": "9",
      "font-family": theme.fonts.sans,
    })
    .children(item.label);
  const line = (tone: Tone, width: number, dash?: string) => {
    const attrs: Record<string, string> = {
      class: `arc-edge-${tone}`,
      x1: String(item.x),
      y1: String(item.y),
      x2: String(item.x + 32),
      y2: String(item.y),
      stroke: toneColor(tone, theme),
      "stroke-width": String(width),
      "marker-end": `url(#${markerId("arrow", tone, false)})`,
    };
    if (dash !== undefined) attrs["stroke-dasharray"] = dash;
    return h.line.attrs(attrs);
  };
  const swatch = (cls: string, fill: string, stroke: string) =>
    h.rect.attrs({ class: cls, x: String(item.x + 8), y: String(item.y - 6), width: "18", height: "12", rx: "2", fill, stroke, "stroke-width": "1" });
  // A shape item's glyph is the shape itself, small, painted as that kind of node is.
  const glyph = (shape: FlowShape, stage?: FlowNode["stage"]) => {
    const node: FlowNode = { id: "", label: "", shape, role: shape === "cylinder" ? "store" : "backend", stage };
    const x = item.x + 6;
    const y = item.y - 7;
    const g: PositionedFlowNode = {
      node, x, y, width: 24, height: 14, cx: x + 12, cy: y + 7,
      textBox: { x, y, width: 0, height: 0 }, labelLines: [], sublabelLines: [],
    };
    const small = shape === "start" ? 10 : 14;
    const mark = stateMark(
      h,
      shape === "bar" ? { ...g, height: 4, y: g.cy - 2 }
      : shape === "note" ? g
      : { ...g, width: small, height: small, x: g.cx - small / 2, y: g.cy - small / 2 },
      theme,
    );
    if (mark !== undefined) return mark;
    const look = lookOf(node);
    const tr = treatmentFor(theme, look);
    return [
      ...shapeElements(h, g, `arc-node-box-${look}`, {
        fill: tr.fill,
        stroke: tr.stroke,
        "stroke-width": "1",
        ...(tr.strokeDasharray !== undefined ? { "stroke-dasharray": "3,2" } : {}),
      }),
      ...shapeDetails(h, g, `arc-node-line-${look}`, tr.stroke),
    ];
  };
  switch (item.kind) {
    case "relation": {
      const attrs: Record<string, string> = {
        class: "arc-edge-muted",
        x1: String(item.x),
        y1: String(item.y),
        x2: String(item.x + 32),
        y2: String(item.y),
        stroke: toneColor("muted", theme),
        "stroke-width": "1.2",
      };
      if (item.dashed === true) attrs["stroke-dasharray"] = "4,4";
      if (item.head !== undefined && item.head !== "none") attrs["marker-end"] = `url(#${markerId(item.head, "muted", false)})`;
      return h.g(h.line.attrs(attrs), label);
    }
    case "shape":
      return h.g(...glyph(item.shape!, item.stage), label);
    case "focal-node":
      return h.g(swatch("arc-legend-focal-swatch", t.accentTint, t.accent), label);
    case "store":
      return h.g(swatch("arc-legend-store-swatch", rgba(t.inkRgb, 0.05), t.muted), label);
    case "link":
      return h.g(line("muted", 1.2), label);
    case "back":
      return h.g(line("muted", 1.2, BACK_DASH), label);
    case "dotted":
      return h.g(line("muted", 1.2, "4,4"), label);
    case "thick":
      return h.g(line("ink", 2.2), label);
    case "focal-edge":
      return h.g(line("accent", 1.6), label);
  }
};

/** Draws a laid-out flowchart or state diagram as one `<svg>`: subgraphs, then edges, labels, nodes and legend. */
export const renderFlowchartSvgView = <M>(h: Html.H<M>, props: FlowchartSvgProps) => {
  const { layout, model, theme, adaptiveDarkTheme, dots } = props;
  const t = theme.tokens;
  const visible = layout.edges.filter((e) => e.edge.stroke !== "invisible");
  return h.svg
    .attrs({
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      width: String(layout.width),
      height: String(layout.height),
      role: "img",
      "aria-label": model.title,
      "data-arc-diagram": model.kind,
      "data-arc-theme": theme.name,
      "data-arc-mode": adaptiveDarkTheme !== undefined ? "auto" : theme.mode,
    })
    .children(
      h.defs(...(dots ? [renderDotPatternDef(h, theme)] : []), ...renderMarkers(h, theme, model.kind === "class")),
      h.rect.attrs({ class: "arc-bg", width: String(layout.width), height: String(layout.height), fill: t.paper }),
      ...(dots ? [renderDotOverlay(h, layout.width, layout.height)] : []),
      ...(layout.bands ?? []).map((b) => renderBand(h, b, theme)),
      ...layout.clusters.map((c) => renderCluster(h, c, model, theme)),
      ...(layout.dividers ?? []).map((d) => renderDivider(h, d, theme)),
      ...visible.map((e) => renderEdge(h, e, theme)),
      ...visible.filter((e) => e.label !== undefined).map((e) => renderEdgeLabel(h, e, layout, theme)),
      ...visible.flatMap((e) => [
        ...(e.startLabel !== undefined ? [renderEndLabel(h, e, e.startLabel, "start", theme)] : []),
        ...(e.endLabel !== undefined ? [renderEndLabel(h, e, e.endLabel, "end", theme)] : []),
      ]),
      ...(layout.bands ?? []).map((b) => renderBandTitle(h, b, theme)),
      ...layout.clusters.map((c) => renderClusterTitle(h, c, model, theme)),
      ...layout.nodes.map((n) => renderNode(h, n, theme)),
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

/** The flowchart or state diagram as a `CuratedView`, for the SVG and HTML exporters. */
export const flowchartCuratedView = (props: FlowchartSvgProps): CuratedView => ({
  componentName: { flowchart: "ArcFlowchartSvg", state: "ArcStateSvg", class: "ArcClassSvg" }[props.model.kind],
  render: (h) => renderFlowchartSvgView(h, props),
  darkCss: { flowchart: buildFlowchartDarkCss, state: buildStateDarkCss, class: buildClassDarkCss }[props.model.kind],
});
