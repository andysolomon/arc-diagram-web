import type { Point, PositionedEdgeLabel, Rect } from "../flowchart/layout.ts";
import { snap4 } from "../shared/text.ts";
import type { Drawing } from "./fold.ts";
import type { PlannedEdge } from "./layout.ts";
import type { ErRelationship } from "./model.ts";
import { straightened } from "./untangle.ts";

/** Entities whose only relationship is to one hub, all of them ending there in the same way. */
export interface Cluster {
  readonly id: string;
  readonly hub: string;
  /** Which side of the cards the hub is on. */
  readonly hubOn: "left" | "right";
  readonly members: ReadonlyArray<ErRelationship>;
}

/** A card of a cluster, and the label of the line that leads there. */
export interface Hanging {
  readonly index: number;
  readonly entity: string;
  readonly width: number;
  readonly height: number;
  /** Where the line meets the card, from its top. */
  readonly portY: number;
  readonly label?: Omit<PositionedEdgeLabel, "x" | "y"> | undefined;
}

/** A cluster laid out: its lines all come in at its top corner, on the side of the hub. */
export interface Grid {
  readonly width: number;
  readonly height: number;
  readonly cards: ReadonlyMap<string, Rect>;
  /** From where the lines come in to the card. */
  readonly routes: ReadonlyMap<number, ReadonlyArray<Point>>;
  readonly labels: ReadonlyMap<number, PositionedEdgeLabel>;
}

/** Fewer than this many are no crowd. */
const MIN_MEMBERS = 4;
const CARD_GAP = 32;
/** Between the cards of one column and the line down the next. */
const COLUMN_GAP = 36;
/** Under the line along the top. */
const UNDER_BAR = 24;
/** From the line down a column to a label, and from the label to the mark at the card. */
const LABEL_LEAD = 12;
const LABEL_TAIL = 24;
const MIN_LEAD = 60;
const LABEL_OVER_LINE = 2;

/** The lines that are the only one of an entity, each with the end where that entity is. */
const onlyLines = (planned: ReadonlyArray<PlannedEdge>): ReadonlyArray<{ readonly e: PlannedEdge; readonly card: PlannedEdge["tail"] }> => {
  const lines = new Map<string, number>();
  for (const { r } of planned) for (const { entity } of [r.from, r.to]) lines.set(entity, (lines.get(entity) ?? 0) + 1);
  // Twice one entity counts as two lines, so a line to itself is never the only one.
  return planned.flatMap((e) => [e.head, e.tail].filter((p) => lines.get(p.entity) === 1).slice(0, 1).map((card) => ({ e, card })));
};

/** The clusters of a model, in source order. */
export const clustersOf = (planned: ReadonlyArray<PlannedEdge>): ReadonlyArray<Cluster> => {
  const found = new Map<string, Cluster>();
  for (const { e: { r, tail, head }, card } of onlyLines(planned)) {
    const port = card === head ? tail : head;
    const which = r.from.entity === port.entity ? "from" : "to";
    const id = ["cluster", port.entity, port.side, port.field ?? "head", r[which].cardinality].join("|");
    found.set(id, { id, hub: port.entity, hubOn: card.side === "WEST" ? "left" : "right", members: [...(found.get(id)?.members ?? []), r] });
  }
  return [...found.values()].filter((c) => c.members.length >= MIN_MEMBERS);
};

/**
 * The lines to turn round so that a crowd around a hub is on both its sides. These are the lines
 * of entities that lead nowhere else and are in no cluster, such as the tables a fact table has a
 * key to. In source order, each goes to the side with less on it. `heightOf` is that of a card.
 */
export const turnedOf = (planned: ReadonlyArray<PlannedEdge>, clusters: ReadonlyArray<Cluster>, heightOf: (entity: string) => number): ReadonlySet<number> => {
  const hanging = new Set(clusters.flatMap((c) => c.members));
  const free = onlyLines(planned).filter(({ e }) => !hanging.has(e.r));
  const hubOf = ({ e, card }: (typeof free)[number]): string => (card === e.head ? e.tail : e.head).entity;
  const turned = new Set<number>();
  for (const hub of new Set(free.map(hubOf))) {
    const crowd = free.filter((f) => hubOf(f) === hub);
    if (crowd.length < MIN_MEMBERS) continue;
    const among = new Set(crowd.map(({ e }) => e));
    // What is ahead of the hub, and what is behind it, whichever way the crowd goes.
    const settled = (ahead: boolean): number =>
      planned.filter((e) => !among.has(e) && (ahead ? e.tail : e.head).entity === hub && e.tail.entity !== e.head.entity).reduce((sum, e) => sum + heightOf((ahead ? e.head : e.tail).entity), 0);
    const sides = { ahead: settled(true), behind: settled(false) };
    for (const { e, card } of crowd) {
      const own = card === e.head ? "ahead" : "behind";
      const side = sides.ahead === sides.behind ? own : sides.ahead < sides.behind ? "ahead" : "behind";
      sides[side] += heightOf(card.entity);
      if (side !== own) turned.add(e.r.index);
    }
  }
  return turned;
};

/** The columns, filled one after the other, when none may be taller than `most`. */
const columnsWithin = (members: ReadonlyArray<Hanging>, most: number): ReadonlyArray<ReadonlyArray<Hanging>> => {
  const columns: Array<Array<Hanging>> = [];
  let height = Infinity;
  for (const m of members) {
    if (height + CARD_GAP + m.height > most) {
      columns.push([]);
      height = -CARD_GAP;
    }
    columns.at(-1)!.push(m);
    height += CARD_GAP + m.height;
  }
  return columns;
};

/** The least height at which the cards fit in so many columns. */
const heightIn = (members: ReadonlyArray<Hanging>, columns: number): number => {
  // One of these is the height of some run of cards, and the answer is always such a height.
  const heights = members.flatMap((_, i) => members.slice(i).map((_, k) => members.slice(i, i + k + 1).reduce((sum, m) => sum + m.height + CARD_GAP, -CARD_GAP)));
  const tallest = Math.max(...members.map((m) => m.height));
  return heights.filter((h) => h >= tallest).sort((a, b) => a - b).find((h) => columnsWithin(members, h).length <= columns)!;
};

/**
 * Hangs the cards of a cluster in even columns, in source order. One line runs along the top and
 * down the near side of each column, and a branch leads to each card. Drawn for a hub on the
 * left, and mirrored for one on the right.
 */
const gridOf = (members: ReadonlyArray<Hanging>, most: number, hubOn: "left" | "right"): Grid => {
  const cards = new Map<string, Rect>();
  const routes = new Map<number, ReadonlyArray<Point>>();
  const labels = new Map<number, PositionedEdgeLabel>();
  let x = 0;
  let bottom = 0;
  let right = 0;
  for (const column of columnsWithin(members, most)) {
    const lead = Math.max(MIN_LEAD, ...column.map((m) => (m.label !== undefined ? LABEL_LEAD + m.label.width + LABEL_TAIL : 0)));
    const left = x + snap4(lead);
    let y = UNDER_BAR;
    for (const m of column) {
      const line = y + m.portY;
      cards.set(m.entity, { x: left, y, width: m.width, height: m.height });
      routes.set(m.index, [{ x: 0, y: 0 }, ...(x > 0 ? [{ x, y: 0 }] : []), { x, y: line }, { x: left, y: line }]);
      if (m.label !== undefined) labels.set(m.index, { ...m.label, x: x + LABEL_LEAD, y: line - LABEL_OVER_LINE - m.label.height });
      y += m.height + CARD_GAP;
    }
    bottom = Math.max(bottom, y - CARD_GAP);
    right = left + Math.max(...column.map((m) => m.width));
    x = right + COLUMN_GAP;
  }
  if (hubOn === "left") return { width: right, height: bottom, cards, routes, labels };
  const flip = <R extends Rect>(r: R): R => ({ ...r, x: right - r.x - r.width });
  return {
    width: right,
    height: bottom,
    cards: new Map([...cards].map(([id, r]) => [id, flip(r)])),
    routes: new Map([...routes].map(([index, points]) => [index, points.map((p) => ({ x: right - p.x, y: p.y }))])),
    labels: new Map([...labels].map(([index, l]) => [index, flip(l)])),
  };
};

/** A cluster that is drawn as one box, and the grid that goes in it. */
export interface Boxed {
  readonly cluster: Cluster;
  readonly grid: Grid;
}

/** Makes the grid of each cluster: the largest in so many columns, and the others no taller. */
export const boxed = (clusters: ReadonlyArray<Cluster>, hanging: (r: ErRelationship, entity: string) => Hanging, columns: number): ReadonlyArray<Boxed> => {
  const cards = clusters.map(({ hub, members }) => members.map((r) => hanging(r, r.from.entity === hub ? r.to.entity : r.from.entity)));
  const most = clusters.length === 0 ? 0 : heightIn(cards.reduce((a, b) => (b.length > a.length ? b : a)), columns);
  return clusters.map((cluster, i) => ({ cluster, grid: gridOf(cards[i]!, most, cluster.hubOn) }));
};

/** Puts the cards of each cluster where its box is. The first member's line leads to that box. */
export const opened = (drawing: Drawing<PositionedEdgeLabel>, boxed: ReadonlyArray<Boxed>): Drawing<PositionedEdgeLabel> => {
  const boxes = new Map(drawing.boxes);
  const routes = new Map(drawing.routes);
  const labels = new Map(drawing.labels);
  for (const { cluster, grid } of boxed) {
    const corner = boxes.get(cluster.id)!;
    boxes.delete(cluster.id);
    const at = <P extends Point>(p: P): P => ({ ...p, x: p.x + corner.x, y: p.y + corner.y });
    for (const [id, card] of grid.cards) boxes.set(id, at(card));
    for (const [index, label] of grid.labels) labels.set(index, at(label));
    const fromHub = (m: ErRelationship, route: ReadonlyArray<Point>): ReadonlyArray<Point> => (m.from.entity === cluster.hub ? route : [...route].reverse());
    const trunk = fromHub(cluster.members[0]!, drawing.routes.get(cluster.members[0]!.index)!);
    for (const m of cluster.members) routes.set(m.index, fromHub(m, straightened([...trunk, ...grid.routes.get(m.index)!.map(at)])));
  }
  return { boxes, routes, labels };
};
