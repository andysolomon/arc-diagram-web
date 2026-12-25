import type { ElkNode, ElkPort } from "elkjs/lib/elk.bundled.js";
import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import { edgeLabelSize, edgeLabelText, routeOf, type Point, type PositionedEdgeLabel, type Rect } from "../flowchart/layout.ts";
import { elk } from "../shared/elk.ts";
import { boldTextWidth, estimateTextWidth, round4, snap4, wrapWords } from "../shared/text.ts";
import { foldRows, sizeOnPage, WORTH_FOLDING, type Drawing } from "./fold.ts";
import { untangled } from "./untangle.ts";
import { boxed, clustersOf, opened, turnedOf, type Cluster } from "./hub.ts";
import type { Cardinality, ErEntity, ErField, ErModel, ErRelationship } from "./model.ts";

/** A field as drawn: its key marks, name and type on one line, and its comment under them. */
export interface PositionedField {
  readonly field: ErField;
  /** Top of the row. */
  readonly y: number;
  readonly height: number;
  /** Middle of the line with the name, where relationships meet the row. */
  readonly cy: number;
  readonly commentLines: ReadonlyArray<string>;
}

export interface PositionedEntity extends Rect {
  readonly entity: ErEntity;
  readonly headerHeight: number;
  /** Where the names start: past the widest key mark in the card. */
  readonly nameX: number;
  readonly fields: ReadonlyArray<PositionedField>;
}

/** One end of a relationship: the point on the card's side, and which way the line leaves it. */
export interface PositionedErEnd {
  readonly at: Point;
  readonly toward: 1 | -1;
  readonly cardinality: Cardinality;
}

export interface PositionedRelationship {
  readonly relationship: ErRelationship;
  /** From the `from` entity's side to the `to` entity's. */
  readonly points: ReadonlyArray<Point>;
  readonly start: PositionedErEnd;
  readonly end: PositionedErEnd;
  readonly label?: PositionedEdgeLabel | undefined;
}

export interface ErLegendItem {
  readonly kind: "cardinality" | "focal-entity" | "join" | "focal-relationship" | "non-identifying";
  readonly cardinality?: Cardinality | undefined;
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

export interface ErLegend {
  readonly separatorY: number;
  readonly eyebrowY: number;
  readonly items: ReadonlyArray<ErLegendItem>;
}

export interface ErLayout {
  readonly width: number;
  readonly height: number;
  readonly entities: ReadonlyArray<PositionedEntity>;
  readonly relationships: ReadonlyArray<PositionedRelationship>;
  readonly legend?: ErLegend | undefined;
}

export interface ErLayoutOptions {
  readonly showLegend?: boolean | undefined;
}

export const ENTITY_NAME = { size: 12.5 } as const;
export const ENTITY_SUB = { size: 9, advance: 0.62, lineHeight: 13 } as const;
export const ENTITY_TAG = { size: 7.5, advance: 0.62, spacing: 0.1 } as const;
export const FIELD_NAME = { size: 10, advance: 0.62 } as const;
export const FIELD_TYPE = { size: 9, advance: 0.62 } as const;
export const FIELD_KEY = { size: 7.5, advance: 0.62, spacing: 0.04 } as const;
export const FIELD_COMMENT = { size: 9, advance: 0.6, lineHeight: 12 } as const;

export const CARD_PAD = 12;
export const CARD_RADIUS = 8;
/** Space above the first field and below the last. */
const FIELDS_PAD = 6;
const HEADER = 32;
const ROW = 20;
const MIN_CARD = 152;
const COMMENT_CHARS = 40;
/** The least space between a field's name and its type. */
const TYPE_GAP = 20;

/** The most a card is widened to match the others in its column. */
const COLUMN_SLACK = 48;

/** How far a crow's foot reaches from its card, and up or down from its line. */
export const CARDINALITY_MARK = { length: 18, half: 5 } as const;
/** Lines that meet the same row or header are this far apart, so their marks stay apart too. */
const PORT_GAP = 14;
/** Lines run straight out of a card for this long: past the mark and into the bend. */
const STUB = 28;

const NODE_GAP = 40;
/** Between the related entities and the grid of those with no relationship. */
const LONE_GAP = 48;
/** The grid is at least this wide, for four plain cards side by side. */
const LONE_ROW = 4 * MIN_CARD + 3 * NODE_GAP;

/** A drawing this tall has the cards around its busiest entities put in several columns. */
const TOO_TALL = 1800;
const MAX_CLUSTER_COLUMNS = 6;

const MARGIN = 48;
const LEGEND_MIN_ROW = 560;

export const keysText = (f: ErField): string => f.keys.join(" ");

type Side = "EAST" | "WEST";

/**
 * Where a relationship meets a card. Several that point at one key share a port when they end in
 * the same mark, and fan out from there; every other line has a port of its own.
 */
interface Port {
  readonly id: string;
  readonly entity: string;
  readonly side: Side;
  readonly field: number | undefined;
}

export interface PlannedEdge {
  readonly r: ErRelationship;
  /** The way round it is handed to ELK, which reads every edge as going with the direction. */
  readonly tail: Port;
  readonly head: Port;
  readonly flipped: boolean;
}

/**
 * Turns relationships round where needed so that none lead back, in source order, and then
 * those that are `turned`. Those of a cluster share one port at their hub, even at its header.
 */
const planEdges = (model: ErModel, clusters: ReadonlyArray<Cluster>, turned: ReadonlySet<number>): ReadonlyArray<PlannedEdge> => {
  const [ahead, behind]: readonly [Side, Side] = model.direction === "RL" ? ["WEST", "EAST"] : ["EAST", "WEST"];
  const next = new Map<string, Set<string>>();
  const leadsTo = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const queue = [from];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (id === to) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(next.get(id) ?? []));
    }
    return false;
  };
  const flipped = new Map(
    model.relationships.map((r): [number, boolean] => {
      const [a, b] = [r.from.entity, r.to.entity];
      if (a === b) return [r.index, false];
      const flip = leadsTo(b, a) !== turned.has(r.index);
      const [tail, head] = flip ? [b, a] : [a, b];
      next.set(tail, (next.get(tail) ?? new Set()).add(head));
      return [r.index, flip];
    }),
  );
  // A loop goes on the side with fewer other lines, so it crosses as few as it can.
  const busy = (id: string, side: Side): number =>
    model.relationships.filter((r) => {
      if (r.from.entity === r.to.entity) return false;
      const flip = flipped.get(r.index)!;
      return (side === ahead ? (flip ? r.to : r.from) : flip ? r.from : r.to).entity === id;
    }).length;
  return model.relationships.map((r): PlannedEdge => {
    const flip = flipped.get(r.index)!;
    const loop = r.from.entity === r.to.entity;
    const loopSide = busy(r.from.entity, ahead) <= busy(r.from.entity, behind) ? ahead : behind;
    const port = (which: "from" | "to"): Port => {
      const end = r[which];
      const side = loop ? loopSide : (which === "from") !== flip ? ahead : behind;
      // Only at the key pointed at: the foreign key ends stay apart, so shared lines always fan out from one key.
      const keyEnd = !loop && end.field !== undefined && r.foreignKey !== which;
      const cluster = clusters.find((c) => c.hub === end.entity && c.members.includes(r));
      const own = cluster !== undefined || keyEnd ? end.cardinality : `${r.index}${which}`;
      return { id: `${end.entity}|${side}|${end.field ?? "head"}|${own}`, entity: end.entity, side, field: end.field };
    };
    const [from, to] = [port("from"), port("to")];
    return { r, tail: flip ? to : from, head: flip ? from : to, flipped: flip };
  });
};

interface SizedEntity {
  readonly entity: ErEntity;
  readonly width: number;
  readonly height: number;
  readonly headerHeight: number;
  readonly nameX: number;
  readonly rows: ReadonlyArray<{ readonly y: number; readonly height: number; readonly cy: number; readonly commentLines: ReadonlyArray<string> }>;
}

const sizeEntity = (entity: ErEntity, ports: ReadonlyArray<Port>): SizedEntity => {
  /** Room for the lines on the busier side of a row, or of the header. */
  const roomFor = (field: number | undefined): number =>
    PORT_GAP * Math.max(...(["EAST", "WEST"] as const).map((side) => ports.filter((p) => p.side === side && p.field === field).length));
  const keyWidth = Math.max(0, ...entity.fields.map((f) => (f.keys.length > 0 ? estimateTextWidth(keysText(f), FIELD_KEY.size, FIELD_KEY.advance, FIELD_KEY.spacing) + 8 : 0)));
  const nameX = CARD_PAD + keyWidth;
  const headerHeight = Math.max(HEADER + (entity.sublabel !== undefined ? ENTITY_SUB.lineHeight : 0), roomFor(undefined) + 8);
  let y = headerHeight + FIELDS_PAD;
  const rows = entity.fields.map((f, i) => {
    const line = Math.max(ROW, roomFor(i));
    const commentLines = f.comment !== undefined ? wrapWords(f.comment, COMMENT_CHARS) : [];
    const height = line + (commentLines.length > 0 ? commentLines.length * FIELD_COMMENT.lineHeight + 2 : 0);
    const row = { y, height, cy: y + line / 2, commentLines };
    y += height;
    return row;
  });
  const tag = entity.tag !== undefined ? 16 + estimateTextWidth(entity.tag, ENTITY_TAG.size, ENTITY_TAG.advance, ENTITY_TAG.spacing) : 0;
  const width = Math.max(
    MIN_CARD,
    CARD_PAD * 2 + boldTextWidth(entity.label, ENTITY_NAME.size) + tag,
    CARD_PAD * 2 + (entity.sublabel !== undefined ? estimateTextWidth(entity.sublabel, ENTITY_SUB.size, ENTITY_SUB.advance) : 0),
    ...entity.fields.map(
      (f) => nameX + CARD_PAD + estimateTextWidth(f.name, FIELD_NAME.size, FIELD_NAME.advance) + (f.type.length > 0 ? TYPE_GAP + estimateTextWidth(f.type, FIELD_TYPE.size, FIELD_TYPE.advance) : 0),
    ),
    ...rows.flatMap((r) => r.commentLines.map((l) => nameX + CARD_PAD + estimateTextWidth(l, FIELD_COMMENT.size, FIELD_COMMENT.advance))),
  );
  return { entity, width: snap4(width), height: entity.fields.length > 0 ? y + FIELDS_PAD : headerHeight, headerHeight, nameX, rows };
};

/** Cards in one column that are nearly as wide as each other are made just as wide. */
const evenColumns = (sized: ReadonlyMap<string, SizedEntity>, boxes: ReadonlyMap<string, Rect>): Map<string, SizedEntity> =>
  new Map(
    [...sized].map(([id, s]) => {
      const box = boxes.get(id);
      if (box === undefined) return [id, s];
      const beside = [...sized.values()].filter((o) => {
        const b = boxes.get(o.entity.id);
        return b !== undefined && b.x < box.x + box.width && box.x < b.x + b.width && o.width - s.width <= COLUMN_SLACK;
      });
      return [id, { ...s, width: Math.max(...beside.map((o) => o.width)) }];
    }),
  );

const failure = (reason: string) => new CuratedRenderUnsupportedError({ diagramType: "er", reason });

type Drawn = Drawing<PositionedEdgeLabel>;

/** Puts the entities with no relationship in even rows under the others. */
const withLoneGrid = (lone: ReadonlyArray<SizedEntity>, { boxes, routes, labels }: Drawn): Drawn => {
  if (lone.length === 0) return { boxes, routes, labels };
  const related = [...boxes.values()];
  const left = Math.min(...related.map((b) => b.x), ...(related.length === 0 ? [0] : []));
  const right = Math.max(left + LONE_ROW, ...related.map((b) => b.x + b.width));
  const under = [...related.map((b) => b.y + b.height), ...[...routes.values()].flat().map((p) => p.y), ...[...labels.values()].map((l) => l.y + l.height)];
  const step = Math.max(...lone.map((s) => s.width)) + NODE_GAP;
  const columns = Math.max(1, Math.floor((right - left + NODE_GAP) / step));
  const placedLone = new Map<string, Rect>();
  let y = under.length > 0 ? Math.max(...under) + LONE_GAP : 0;
  for (let i = 0; i < lone.length; i += columns) {
    const row = lone.slice(i, i + columns);
    row.forEach((s, k) => placedLone.set(s.entity.id, { x: left + k * step, y, width: s.width, height: s.height }));
    y += Math.max(...row.map((s) => s.height)) + NODE_GAP;
  }
  return { boxes: new Map([...boxes, ...placedLone]), routes, labels };
};

interface Arranged {
  readonly planned: ReadonlyArray<PlannedEdge>;
  readonly sized: ReadonlyMap<string, SizedEntity>;
  readonly drawn: Drawn;
}

/** How large a drawing is on its own, before the margins. */
const extentOf = ({ boxes, routes, labels }: Drawn): Rect => {
  const rects = [...boxes.values(), ...labels.values()];
  const points = [...routes.values()].flat();
  const x = Math.min(...rects.map((r) => r.x), ...points.map((p) => p.x));
  const y = Math.min(...rects.map((r) => r.y), ...points.map((p) => p.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width), ...points.map((p) => p.x)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height), ...points.map((p) => p.y)) - y,
  };
};

/**
 * Lays out a curated entity relationship diagram with ELK's layered algorithm: entities in
 * columns, orthogonal lines between them, each meeting the field that holds the key at the side
 * of its row. Labels sit over their line, in room ELK keeps for them. Entities with no
 * relationship go under the rest. A wide diagram is folded into rows. A tall one has the
 * entities that lead only to one other put in several columns, or on both its sides.
 */
export const layoutErDiagram = (
  model: ErModel,
  options: ErLayoutOptions = {},
): Effect.Effect<ErLayout, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    const none: ReadonlySet<number> = new Set();
    let best = yield* arranged(model, [], 0, none);
    const extent = extentOf(best.drawn);
    if (extent.height > TOO_TALL) {
      const clusters = clustersOf(best.planned);
      const turned = turnedOf(best.planned, clusters, (id) => best.sized.get(id)!.height + NODE_GAP);
      let toBeat = WORTH_FOLDING * sizeOnPage(extent.width, extent.height);
      /** Lays it out another way, and keeps that if it does better. */
      const take = (columns: number, turn: ReadonlySet<number>) =>
        toBeat > 1
          ? Effect.succeed(false)
          : arranged(model, columns > 0 ? clusters : [], columns, turn).pipe(
              Effect.map((next) => {
                const { width, height } = extentOf(next.drawn);
                const size = sizeOnPage(width, height);
                if (size < toBeat) return false;
                [best, toBeat] = [next, size + 0.01];
                return true;
              }),
            );
      /** Tries more and more columns. They make it less tall and wider, so once one more does no better, no more will. */
      const inColumns = (from: number, to: number, turn: ReadonlySet<number>) =>
        Effect.gen(function* () {
          let columns = 0;
          for (let n = from; clusters.length > 0 && n <= to; n += 1) {
            if (yield* take(n, turn)) columns = n;
            else if (columns > 0) break;
          }
          return columns;
        });
      // The plainest first: both sides of a hub, then columns, then columns with what is left on both sides.
      const sides = turned.size > 0 && (yield* take(0, turned)) ? turned : none;
      const columns = yield* inColumns(1, MAX_CLUSTER_COLUMNS, sides);
      if (sides !== turned && turned.size > 0) yield* inColumns(columns || 1, columns || MAX_CLUSTER_COLUMNS, turned);
    }
    return placed(model, best.sized, best.drawn, best.planned, options);
  });

/**
 * Lays the diagram out with each cluster in a grid, the largest in so many columns and the others
 * as tall, and with the `turned` relationships the other way round.
 */
const arranged = (model: ErModel, clusters: ReadonlyArray<Cluster>, columns: number, turned: ReadonlySet<number>): Effect.Effect<Arranged, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    const planned = planEdges(model, clusters, turned);
    /** A hub is level with what is around it only with ELK's other way to place nodes. */
    const simplex = clusters.length > 0 || turned.size > 0;
    const ports = new Map<string, Port>();
    for (const e of planned) for (const p of [e.tail, e.head]) ports.set(p.id, p);
    let sized = new Map(model.entities.map((e) => [e.id, sizeEntity(e, [...ports.values()].filter((p) => p.entity === e.id))]));
    const related = new Set(model.relationships.flatMap((r) => [r.from.entity, r.to.entity]));
    const lone = [...sized.values()].filter((s) => !related.has(s.entity.id));
    const loneWidth = Math.max(0, ...lone.map((s) => s.width));
    for (const s of lone) if (loneWidth - s.width <= COLUMN_SLACK) sized.set(s.entity.id, { ...s, width: loneWidth });
    const labels = new Map(
      model.relationships.flatMap((r) => (r.label !== undefined ? [[r.index, edgeLabelText(r.label)] as const] : [])),
    );

    /** Top to bottom among the ports of one row or header. Starts in source order. */
    let order = new Map([...ports.keys()].map((id, i) => [id, i]));
    const portY = (p: Port): number => {
      const s = sized.get(p.entity)!;
      const together = [...ports.values()]
        .filter((o) => o.entity === p.entity && o.side === p.side && o.field === p.field)
        .sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      const cy = p.field === undefined ? s.headerHeight / 2 : s.rows[p.field]!.cy;
      // Placed like this, entities are at whole pixels, and a line to the same one would be left behind.
      const middle = simplex ? Math.round(cy) : cy;
      return middle + (together.indexOf(p) - (together.length - 1) / 2) * PORT_GAP;
    };

    for (const { hub, members } of clusters) {
      const cards = members.map((r) => sized.get(r.from.entity === hub ? r.to.entity : r.from.entity)!);
      const widest = Math.max(...cards.map((s) => s.width));
      for (const s of cards) if (widest - s.width <= COLUMN_SLACK) sized.set(s.entity.id, { ...s, width: widest });
    }
    const boxes = boxed(
      clusters,
      (r, entity) => {
        const label = labels.get(r.index);
        const port = [...ports.values()].find((p) => p.entity === entity)!;
        const { width, height } = sized.get(entity)!;
        return { index: r.index, entity, width, height, portY: portY(port), ...(label !== undefined ? { label: { ...label, ...edgeLabelSize(label) } } : {}) };
      },
      columns,
    );
    // ELK places a cluster as one box, and the line of its first member leads there.
    const boxOf = new Map(boxes.flatMap((b) => [...b.grid.cards.keys()].map((id) => [id, b] as const)));
    const lines = planned.flatMap((e): ReadonlyArray<PlannedEdge> => {
      const box = boxOf.get(e.tail.entity) ?? boxOf.get(e.head.entity);
      if (box === undefined) return [e];
      if (box.cluster.members[0] !== e.r) return [];
      const at = (p: Port): Port => (boxOf.has(p.entity) ? { id: box.cluster.id, entity: box.cluster.id, side: p.side, field: undefined } : p);
      return [{ ...e, tail: at(e.tail), head: at(e.head) }];
    });
    const toBox = ({ r }: PlannedEdge): boolean => boxOf.has(r.from.entity) || boxOf.has(r.to.entity);

    /** ELK gives labels a layer, so a grid without one would end up before the cards beside it. */
    const besideLabels = ({ tail, head }: PlannedEdge): boolean =>
      lines.some((o) => labels.has(o.r.index) && !toBox(o) && (o.tail.entity === tail.entity || o.head.entity === head.entity));
    // Beside a grid, a card with lines on one side only stays near what they lead to.
    const alignment = (s: SizedEntity): Record<string, string> => {
      const sides = new Set([...ports.values()].filter((p) => p.entity === s.entity.id).map((p) => p.side));
      return boxes.length > 0 && sides.size === 1 ? { "elk.alignment": sides.has("WEST") ? "LEFT" : "RIGHT" } : {};
    };
    const card = (s: SizedEntity): ElkNode => ({
      id: s.entity.id,
      width: s.width,
      height: s.height,
      layoutOptions: { "elk.portConstraints": "FIXED_POS", ...alignment(s) },
      ports: [...ports.values()]
        .filter((p) => p.entity === s.entity.id)
        .map(
          (p): ElkPort => ({
            id: p.id,
            width: 0,
            height: 0,
            x: p.side === "EAST" ? s.width : 0,
            y: portY(p),
            layoutOptions: { "elk.port.side": p.side },
          }),
        ),
    });
    const graph = (): ElkNode => ({
      id: "root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": model.direction === "RL" ? "LEFT" : "RIGHT",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.padding": "[top=0,left=0,bottom=0,right=0]",
        // Entities that nothing joins still share columns.
        "elk.separateConnectedComponents": "false",
        "elk.spacing.nodeNode": String(NODE_GAP),
        "elk.layered.spacing.nodeNodeBetweenLayers": "44",
        "elk.spacing.edgeNode": "20",
        "elk.layered.spacing.edgeNodeBetweenLayers": String(STUB),
        "elk.spacing.edgeEdge": "14",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "14",
        "elk.spacing.edgeLabel": "2",
        "elk.spacing.nodeSelfLoop": String(STUB),
        "elk.layered.edgeLabels.sideSelection": "ALWAYS_UP",
        "elk.layered.nodePlacement.strategy": simplex ? "NETWORK_SIMPLEX" : "BRANDES_KOEPF",
        "elk.layered.nodePlacement.favorStraightEdges": "true",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.layered.thoroughness": "20",
      },
      children: [...sized.values()].filter((s) => related.has(s.entity.id)).flatMap((s): ReadonlyArray<ElkNode> => {
        const box = boxOf.get(s.entity.id);
        if (box === undefined) return [card(s)];
        const { cluster: { id, hubOn }, grid: { width, height, cards } } = box;
        if ([...cards.keys()][0] !== s.entity.id) return [];
        const port: ElkPort = { id, width: 0, height: 0, x: hubOn === "left" ? 0 : width, y: 0, layoutOptions: { "elk.port.side": hubOn === "left" ? "WEST" : "EAST" } };
        return [{ id, width, height, layoutOptions: { "elk.portConstraints": "FIXED_POS" }, ports: [port] }];
      }),
      edges: lines.map((e) => {
        const label = toBox(e) ? undefined : labels.get(e.r.index);
        return {
          id: String(e.r.index),
          sources: [e.tail.id],
          targets: [e.head.id],
          // An entity is level with the line along the top of its grid.
          ...(toBox(e) ? { layoutOptions: { "elk.layered.priority.straightness": "10" } } : {}),
          labels:
            label !== undefined
              ? [{ text: label.text, ...edgeLabelSize(label), layoutOptions: { "elk.edgeLabels.placement": "CENTER" } }]
              : toBox(e) && besideLabels(e)
                ? [{ text: "-", width: 1, height: 1, layoutOptions: { "elk.edgeLabels.placement": "CENTER" } }]
                : [],
        };
      }),
    });

    const run = Effect.tryPromise({
      try: () => elk.layout(graph()),
      catch: (cause) => failure(`ELK could not lay out the diagram: ${String(cause)}`),
    }).pipe(
      Effect.map((laid): Drawn => {
        const laidEdges = new Map((laid.edges ?? []).map((e) => [e.id, e]));
        return {
          boxes: new Map((laid.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }])),
          routes: new Map(
            lines.map((e) => {
              const route = routeOf(laidEdges.get(String(e.r.index)), { x: 0, y: 0 });
              return [e.r.index, e.flipped ? [...route].reverse() : route];
            }),
          ),
          labels: new Map(
            lines.flatMap((e) => {
              const l = laidEdges.get(String(e.r.index))?.labels?.[0];
              const text = labels.get(e.r.index);
              return text !== undefined && l?.x !== undefined && l.y !== undefined
                ? [[e.r.index, { x: l.x, y: l.y, ...edgeLabelSize(text), ...text }] as const]
                : [];
            }),
          ),
        };
      }),
    );

    // ELK keeps each port where it is put, so lines that share a row or a header may leave it in
    // the wrong order and cross. Put them in the order of where they lead, and lay it out again.
    let drawn = yield* run;
    sized = evenColumns(sized, drawn.boxes);
    for (let i = 0; i < 3; i += 1) {
      const leadsTo = (id: string): number => {
        const ys = lines.flatMap((e) => {
          const route = drawn.routes.get(e.r.index)!;
          const forward = e.flipped ? [...route].reverse() : route;
          return [...(e.tail.id === id ? [forward.at(-1)!.y] : []), ...(e.head.id === id ? [forward[0]!.y] : [])];
        });
        return ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length);
      };
      const wanted = new Map([...ports.keys()].map((id) => [id, leadsTo(id)]));
      const next = new Map(
        [...ports.keys()].sort((a, b) => wanted.get(a)! - wanted.get(b)! || order.get(a)! - order.get(b)!).map((id, k) => [id, k]),
      );
      const before = [...ports.values()].map(portY);
      order = next;
      if (i > 0 && [...ports.values()].every((p, k) => portY(p) === before[k])) break;
      drawn = yield* run;
    }

    const loops = new Set(model.relationships.flatMap((r) => (r.from.entity === r.to.entity ? [r.index] : [])));
    const alone = [...sized.values()].filter((s) => !related.has(s.entity.id));
    const folded = related.size > 0 ? foldRows(settleLoopLabels(untangled(opened(drawn, boxes), roomFor), planned), { loops, groups: boxes.map((b) => [...b.grid.cards.keys()]) }, model.direction === "RL" ? "right" : "left") : drawn;
    return { planned, sized, drawn: withLoneGrid(alone, folded) };
  });

const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

const meet = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Tells whether the label of a line would be clear of the cards, the other labels, and every line and mark. */
const roomFor = (drawn: Drawn, index: number): ((at: Rect) => boolean) => {
  const lines = [...drawn.routes.values()].flatMap((route) =>
    route.slice(1).map((b, i): Rect => {
      const a = route[i]!;
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
    }),
  );
  const marks = [...drawn.routes.values()].flatMap((route) =>
    [[route[0]!, route[1]!], [route.at(-1)!, route.at(-2)!]].map(([end, next]): Rect => {
      const out = Math.sign(next!.x - end!.x) * CARDINALITY_MARK.length;
      return { x: Math.min(end!.x, end!.x + out), y: end!.y - CARDINALITY_MARK.half, width: CARDINALITY_MARK.length, height: 2 * CARDINALITY_MARK.half };
    }),
  );
  const others = [...drawn.labels].flatMap(([of, box]) => (of === index ? [] : [box]));
  const inTheWay = [...[...drawn.boxes.values(), ...others].map((r) => grown(r, 2)), ...[...lines, ...marks].map((r) => grown(r, 1))];
  return (at) => !inTheWay.some((r) => meet(at, r));
};

/**
 * ELK keeps room for the label of a line between two entities, but not always for that of an
 * entity's line to itself, where other lines may pass. One that something is in the way of moves
 * to the nearest free place beside its loop.
 */
const settleLoopLabels = (drawn: Drawn, planned: ReadonlyArray<PlannedEdge>): Drawn => {
  const boxes = new Map(drawn.labels);
  for (const e of planned) {
    const label = boxes.get(e.r.index);
    if (label === undefined || e.r.from.entity !== e.r.to.entity) continue;
    const room = roomFor({ ...drawn, labels: boxes }, e.r.index);
    const free = (at: Point): boolean => room({ ...label, ...at });
    if (free(label)) continue;
    const route = drawn.routes.get(e.r.index)!;
    const card = drawn.boxes.get(e.r.from.entity)!;
    const right = route[1]!.x > route[0]!.x;
    const far = right ? Math.max(...route.map((p) => p.x)) : Math.min(...route.map((p) => p.x));
    const [top, bottom] = [Math.min(...route.map((p) => p.y)), Math.max(...route.map((p) => p.y))];
    const middle = (top + bottom) / 2 - label.height / 2;
    // Past the loop at any height the card has, or between the loop and the card's side.
    const columns = [far + (right ? 6 : -6 - label.width), right ? card.x + card.width + 4 : card.x - 4 - label.width];
    const heights = Array.from({ length: Math.ceil((card.height + 2 * label.height + 80) / 4) }, (_, i) => card.y - label.height - 40 + 4 * i);
    const spots = columns.flatMap((x, column) => heights.map((y) => ({ x, y, cost: Math.abs(y - middle) + 8 * column })));
    const best = spots.sort((a, b) => a.cost - b.cost).find(free);
    if (best !== undefined) boxes.set(e.r.index, { ...label, x: best.x, y: best.y });
  }
  return { ...drawn, labels: boxes };
};

/** Moves what ELK drew inside the margins, and adds the legend and the canvas around it. */
const placed = (
  model: ErModel,
  sized: ReadonlyMap<string, SizedEntity>,
  drawn: Drawn,
  planned: ReadonlyArray<PlannedEdge>,
  options: ErLayoutOptions,
): ErLayout => {
  const labelBoxes = drawn.labels;
  const rects: ReadonlyArray<Rect> = [...drawn.boxes.values(), ...labelBoxes.values()];
  const points = [...drawn.routes.values()].flat();
  const minX = Math.min(...rects.map((r) => r.x), ...points.map((p) => p.x));
  const minY = Math.min(...rects.map((r) => r.y), ...points.map((p) => p.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.width), ...points.map((p) => p.x));
  const maxY = Math.max(...rects.map((r) => r.y + r.height), ...points.map((p) => p.y));
  const dx = round4(MARGIN - minX);
  const dy = round4(MARGIN - minY);
  const shift = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });

  const entities = [...sized.values()].map((s): PositionedEntity => {
    const box = shift(drawn.boxes.get(s.entity.id)!);
    return {
      ...box,
      entity: s.entity,
      headerHeight: s.headerHeight,
      nameX: box.x + s.nameX,
      fields: s.rows.map((r, i) => ({ field: s.entity.fields[i]!, y: box.y + r.y, height: r.height, cy: box.y + r.cy, commentLines: r.commentLines })),
    };
  });
  const relationships = planned.map((e): PositionedRelationship => {
    const route = drawn.routes.get(e.r.index)!.map((p) => shift(p));
    const leaving = (at: Point, next: Point): 1 | -1 => (next.x > at.x ? 1 : -1);
    const label = labelBoxes.get(e.r.index);
    return {
      relationship: e.r,
      points: route,
      start: { at: route[0]!, toward: leaving(route[0]!, route[1]!), cardinality: e.r.from.cardinality },
      end: { at: route.at(-1)!, toward: leaving(route.at(-1)!, route.at(-2)!), cardinality: e.r.to.cardinality },
      ...(label !== undefined ? { label: shift(label) } : {}),
    };
  });

  let width = snap4(maxX + dx + MARGIN);
  let height = snap4(maxY + dy + MARGIN);

  // ---- legend, wrapped to the canvas width
  const legendItems = legendItemsFor(model);
  let legend: ErLegend | undefined;
  if (options.showLegend !== false && legendItems.length > 0) {
    const rowWidth = Math.max(width, LEGEND_MIN_ROW);
    const separatorY = height - 16;
    let x = MARGIN;
    let y = separatorY + 40;
    const items: Array<ErLegendItem> = [];
    for (const item of legendItems) {
      const itemWidth = snap4(44 + estimateTextWidth(item.label, 9, 0.62) + 28);
      if (x > MARGIN && x + itemWidth > rowWidth - MARGIN + 28) {
        x = MARGIN;
        y += 28;
      }
      items.push({ ...item, x, y });
      x += itemWidth;
    }
    width = Math.max(width, snap4(Math.max(...items.map((i) => i.x + 44 + estimateTextWidth(i.label, 9, 0.62))) + MARGIN));
    height = snap4(y + 32);
    legend = { separatorY, eyebrowY: separatorY + 16, items };
  }
  return { width, height, entities, relationships, legend };
};

const CARDINALITY_NAMES: ReadonlyArray<readonly [Cardinality, string]> = [
  ["onlyOne", "Exactly one"],
  ["zeroOrOne", "Zero or one"],
  ["oneOrMore", "One or more"],
  ["zeroOrMore", "Zero or more"],
];

const legendItemsFor = (model: ErModel): ReadonlyArray<Omit<ErLegendItem, "x" | "y">> => {
  const used = new Set(model.relationships.flatMap((r) => [r.from.cardinality, r.to.cardinality]));
  return [
    ...CARDINALITY_NAMES.flatMap(([cardinality, label]) => (used.has(cardinality) ? [{ kind: "cardinality" as const, cardinality, label }] : [])),
    ...(model.relationships.some((r) => !r.identifying) ? [{ kind: "non-identifying" as const, label: "Non-identifying" }] : []),
    ...(model.entities.some((e) => e.role === "focal") ? [{ kind: "focal-entity" as const, label: "Focal entity" }] : []),
    ...(model.entities.some((e) => e.join && e.role === "backend") ? [{ kind: "join" as const, label: "Join table" }] : []),
    ...(model.relationships.some((r) => r.focal) ? [{ kind: "focal-relationship" as const, label: "Focal relationship" }] : []),
  ];
};
