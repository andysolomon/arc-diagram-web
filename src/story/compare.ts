import { Effect } from "effect";
import { layoutErDiagram, type ErLayout } from "../engine/diagrams/er/layout.ts";
import type { ErEntity, ErField, ErModel, ErRelationship } from "../engine/diagrams/er/model.ts";
import {
  layoutFlowchart,
  type FlowchartLayout,
  type PositionedFlowEdge,
  type PositionedFlowNode,
} from "../engine/diagrams/flowchart/layout.ts";
import type { FlowCard, FlowchartModel, FlowCluster, FlowEdge, FlowNode } from "../engine/diagrams/flowchart/model.ts";
import { layoutSequenceDiagram } from "../engine/diagrams/sequence/layout.ts";
import type {
  SequenceActor,
  SequenceDiagramModel,
  SequenceFragmentStatement,
  SequenceMessageStatement,
  SequenceStatement,
} from "../engine/diagrams/sequence/model.ts";
import { estimateTextWidth } from "../engine/diagrams/shared/text.ts";
import type { ArcDiagramError } from "../engine/errors.ts";
import { pinErLayout, pinFlowchartLayout } from "../engine/pinned-layout.ts";
import type { PinState } from "../engine/pipeline.ts";
import { drawPlaced, type Placed } from "./draw.ts";
import {
  actorName,
  entityName,
  flowNamer,
  keyOf,
  oneLine,
  rowKey,
  type CuratedDiagram,
  type ElementKey,
} from "./elements.ts";

export type Mark = "added" | "removed" | "changed";

/** One part that differs, with a plain sentence for it. */
export interface PartChange {
  readonly key: ElementKey;
  readonly mark: Mark;
  /** What a reader would call the part: `Orders API`, or `Orders API → Stripe`. */
  readonly name: string;
  /** What is different about a changed part. */
  readonly detail?: string | undefined;
  /** The ids in the source that the part goes by, for matching a change to its lines. */
  readonly ids: ReadonlyArray<string>;
}

/**
 * Two versions of a diagram in one drawing. Both are drawn on the layout of everything either
 * holds, so switching between them moves nothing.
 */
export interface Comparison {
  readonly beforeSvg: string;
  readonly afterSvg: string;
  readonly width: number;
  readonly height: number;
  readonly parts: ReadonlyArray<PartChange>;
}

type Pair<T> = { readonly before?: T | undefined; readonly after?: T | undefined };

/**
 * Lines up two lists that are in order: what is equal first, then what `alike` says is another
 * version of the same thing, between the equal ones.
 */
export const align = <T>(
  before: ReadonlyArray<T>,
  after: ReadonlyArray<T>,
  same: (a: T, b: T) => boolean,
  alike: (a: T, b: T) => boolean = () => false,
): ReadonlyArray<Pair<T>> => {
  const n = before.length;
  const m = after.length;
  // len[i][j]: the most that can be matched from i and j on
  const len = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      len[i]![j] = same(before[i]!, after[j]!) ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
    }
  }
  const out: Array<Pair<T>> = [];
  const flush = (gone: ReadonlyArray<T>, come: ReadonlyArray<T>): void => {
    let from = 0;
    for (const a of gone) {
      const at = come.findIndex((b, k) => k >= from && alike(a, b));
      if (at < 0) {
        out.push({ before: a });
        continue;
      }
      for (const b of come.slice(from, at)) out.push({ after: b });
      out.push({ before: a, after: come[at]! });
      from = at + 1;
    }
    for (const b of come.slice(from)) out.push({ after: b });
  };
  let i = 0;
  let j = 0;
  let gone: Array<T> = [];
  let come: Array<T> = [];
  while (i < n || j < m) {
    if (i < n && j < m && same(before[i]!, after[j]!)) {
      flush(gone, come);
      gone = [];
      come = [];
      out.push({ before: before[i]!, after: after[j]! });
      i += 1;
      j += 1;
    } else if (j >= m || (i < n && len[i + 1]![j]! >= len[i]![j + 1]!)) {
      gone.push(before[i]!);
      i += 1;
    } else {
      come.push(after[j]!);
      j += 1;
    }
  }
  flush(gone, come);
  return out;
};

/** What `after` lists, with what only `before` lists put back after its old neighbour. */
const unite = <T extends { readonly id: string }>(before: ReadonlyArray<T>, after: ReadonlyArray<T>): ReadonlyArray<T> => {
  const out = [...after];
  before.forEach((item, i) => {
    if (out.some((x) => x.id === item.id)) return;
    const previous = before[i - 1];
    out.splice(previous === undefined ? 0 : out.findIndex((x) => x.id === previous.id) + 1, 0, item);
  });
  return out;
};

const quoted = (text: string | undefined): string => (text === undefined || text === "" ? "nothing" : `“${oneLine(text)}”`);

const textChange = (what: string, a: string | undefined, b: string | undefined): string | undefined =>
  (a ?? "") === (b ?? "") ? undefined : a === undefined || a === "" ? `${what} ${quoted(b)} added` : b === undefined || b === "" ? `${what} ${quoted(a)} removed` : `${quoted(a)} is now ${quoted(b)}`;

const joined = (parts: ReadonlyArray<string | undefined>): string | undefined => {
  const said = parts.filter((p) => p !== undefined);
  return said.length > 0 ? said.join("; ") : undefined;
};

/**
 * What the source calls a node. A state diagram's markers have made-up ids, `[*]` in the source,
 * and a note goes by the state it is on.
 */
const sourceId = (model: FlowchartModel, id: string): string => {
  const node = model.nodes.find((n) => n.id === id);
  if (node?.shape === "start" || (node?.shape === "end" && model.kind === "state")) return "[*]";
  if (node?.shape !== "note") return id;
  const line = model.edges.find((e) => e.note !== undefined && (e.from === id || e.to === id));
  return line === undefined ? id : `note:${line.from === id ? line.to : line.from}`;
};

const longer = (a: string | undefined, b: string | undefined): string | undefined =>
  a === undefined ? b : b === undefined ? a : estimateTextWidth(a, 10, 0.62) >= estimateTextWidth(b, 10, 0.62) ? a : b;

/* ---------------------------------------------------------------- flowchart, state, class */

/** Edges are the same edge when they join the same two nodes, the one with the same label first. */
const pairEdges = (before: ReadonlyArray<FlowEdge>, after: ReadonlyArray<FlowEdge>): ReadonlyArray<Pair<FlowEdge>> => {
  const left = [...before];
  const take = (e: FlowEdge, exact: boolean): FlowEdge | undefined => {
    const at = left.findIndex((b) => b.from === e.from && b.to === e.to && (!exact || (b.label ?? "") === (e.label ?? "")));
    return at < 0 ? undefined : left.splice(at, 1)[0];
  };
  const exact = after.map((e) => take(e, true));
  const pairs = after.map((e, i): Pair<FlowEdge> => ({ before: exact[i] ?? take(e, false), after: e }));
  return [...pairs, ...left.map((e) => ({ before: e }))];
};

const SHAPE_NAMES: Readonly<Partial<Record<FlowNode["shape"], string>>> = {
  rect: "a box",
  round: "a rounded box",
  stadium: "a pill",
  diamond: "a decision",
  circle: "a circle",
  doublecircle: "a double circle",
  cylinder: "a database",
  subroutine: "a queue shape",
  hexagon: "a hexagon",
};

const nodeDifference = (a: FlowNode, b: FlowNode, clusterName: (id: string) => string): string | undefined =>
  joined([
    textChange("name", a.label, b.label),
    textChange("caption", a.sublabel, b.sublabel),
    a.shape !== b.shape ? `now drawn as ${SHAPE_NAMES[b.shape] ?? b.shape}` : undefined,
    a.cluster !== b.cluster
      ? b.cluster === undefined
        ? `moved out of ${clusterName(a.cluster!)}`
        : `moved into ${clusterName(b.cluster)}`
      : undefined,
    a.role !== b.role ? (b.role === "focal" ? "now highlighted" : a.role === "focal" ? "no longer highlighted" : `role is now ${b.role}`) : undefined,
    a.role === b.role ? textChange("tag", a.tag, b.tag) : undefined,
    a.link !== b.link ? "link changed" : undefined,
  ]);

const edgeDifference = (a: FlowEdge, b: FlowEdge): string | undefined =>
  joined([
    textChange("label", a.label, b.label),
    a.stroke !== b.stroke || a.headStart !== b.headStart || a.headEnd !== b.headEnd ? "line style changed" : undefined,
    a.startLabel !== b.startLabel || a.endLabel !== b.endLabel ? "numbers changed" : undefined,
    a.focal !== b.focal ? (b.focal ? "now highlighted" : "no longer highlighted") : undefined,
  ]);

const memberText = (m: FlowCard["attributes"][number]): string =>
  `${m.visibility ?? ""}${m.name}${m.type !== undefined ? `: ${m.type}` : ""}${m.isStatic ? "$" : ""}${m.isAbstract ? "*" : ""}`;

/** A class with the members of both versions, and which row holds which. */
const uniteCards = (id: string, a: FlowCard | undefined, b: FlowCard | undefined, parts: Array<PartChange>): FlowCard | undefined => {
  if (a === undefined || b === undefined) return b ?? a;
  const row = { at: 0 };
  const section = (x: FlowCard["attributes"], y: FlowCard["attributes"]): FlowCard["attributes"] =>
    align(x, y, (m, n) => memberText(m) === memberText(n)).map(({ before, after }) => {
      const member = (after ?? before)!;
      if (before === undefined || after === undefined) {
        parts.push({
          key: rowKey("member", id, row.at),
          mark: before === undefined ? "added" : "removed",
          name: memberText(member),
          ids: [id],
        });
      }
      row.at += 1;
      return member;
    });
  return { attributes: section(a.attributes, b.attributes), methods: section(a.methods, b.methods), isAbstract: b.isAbstract };
};

const endsOf = (model: FlowchartModel, e: FlowEdge): ReadonlyArray<string> => [sourceId(model, e.from), sourceId(model, e.to)];

interface Union<P extends Placed> {
  readonly before: P;
  readonly after: P;
  readonly parts: ReadonlyArray<PartChange>;
}

/** Puts one version's own text in a box sized for the longer of the two. */
const reworded = (room: PositionedFlowNode, node: FlowNode, own: PositionedFlowNode | undefined): PositionedFlowNode => {
  if (own === undefined) return { ...room, node };
  const drop = (room.textBox.height - own.textBox.height) / 2;
  return {
    ...room,
    node,
    labelLines: own.labelLines,
    sublabelLines: own.sublabelLines,
    tagWidth: own.tagWidth,
    textBox: { ...room.textBox, y: room.textBox.y + drop, height: own.textBox.height },
  };
};

/** One version as it was drawn. A class diagram has nothing pinned. */
interface Drawn<M, L> {
  readonly model: M;
  readonly layout: L;
  readonly pinned?: Pick<PinState<L>, "pins" | "pads"> | undefined;
}

const flowUnion = (
  a: Drawn<FlowchartModel, FlowchartLayout>,
  b: Drawn<FlowchartModel, FlowchartLayout>,
  kind: "flowchart" | "class",
): Effect.Effect<Union<Extract<Placed, { kind: "flowchart" | "class" }>>, ArcDiagramError> =>
  Effect.gen(function* () {
    const parts: Array<PartChange> = [];
    const nameIn = { before: flowNamer(a.model), after: flowNamer(b.model) };
    const oldNodes = new Map(a.model.nodes.map((n) => [n.id, n]));
    const newNodes = new Map(b.model.nodes.map((n) => [n.id, n]));
    const clusters: ReadonlyArray<FlowCluster> = [
      ...b.model.clusters,
      ...a.model.clusters.filter((c) => !b.model.clusters.some((x) => x.id === c.id)),
    ];
    for (const c of clusters) {
      const was = a.model.clusters.find((x) => x.id === c.id);
      const is = b.model.clusters.find((x) => x.id === c.id);
      if (was !== undefined && is !== undefined && was.title === is.title) continue;
      parts.push({
        key: keyOf("cluster", c.id),
        mark: was === undefined ? "added" : is === undefined ? "removed" : "changed",
        name: oneLine(c.title),
        // A subgraph without an id of its own goes by its title.
        ...(was !== undefined && is !== undefined ? { detail: textChange("title", was.title, is.title) } : {}),
        ids: [c.id, c.title],
      });
    }

    const regions = new Set((b.model.regions ?? []).map((r) => r.id));
    const nodes = unite(a.model.nodes, b.model.nodes).map((n): FlowNode => {
      const was = oldNodes.get(n.id);
      const is = newNodes.get(n.id);
      const name = (is !== undefined ? nameIn.after : nameIn.before)(n.id);
      if (was === undefined || is === undefined) {
        parts.push({ key: keyOf("node", n.id), mark: was === undefined ? "added" : "removed", name, ids: [sourceId(is === undefined ? a.model : b.model, n.id)] });
        return n.region === undefined || regions.has(n.region) ? n : { ...n, region: undefined };
      }
      const before = parts.length;
      const card = uniteCards(n.id, was.card, is.card, parts);
      const rows = parts.length - before;
      const detail = joined([
        nodeDifference(was, is, (id) => (b.model.clusters.some((c) => c.id === id) ? nameIn.after : nameIn.before)(id)),
        rows > 0 ? `${rows} ${rows === 1 ? "member" : "members"} changed` : undefined,
      ]);
      if (detail !== undefined) parts.push({ key: keyOf("node", n.id), mark: "changed", name, detail, ids: [sourceId(b.model, n.id)] });
      return {
        ...is,
        card,
        label: longer(was.label, is.label)!,
        sublabel: longer(was.sublabel, is.sublabel),
        tag: longer(was.tag, is.tag),
      };
    });

    const pairs = pairEdges(a.model.edges, b.model.edges);
    const edges = pairs.map(({ before, after }, index): FlowEdge => {
      const e = (after ?? before)!;
      const say = after !== undefined ? nameIn.after : nameIn.before;
      const detail = before !== undefined && after !== undefined ? edgeDifference(before, after) : undefined;
      const mark: Mark | undefined = before === undefined ? "added" : after === undefined ? "removed" : detail !== undefined ? "changed" : undefined;
      // The line to a note comes and goes with the note.
      if (mark !== undefined && e.note === undefined && e.stroke !== "invisible") {
        parts.push({ key: keyOf("edge", index), mark, name: `${say(e.from)} → ${say(e.to)}`, detail, ids: endsOf(after !== undefined ? b.model : a.model, e) });
      }
      return {
        ...e,
        index,
        label: longer(before?.label, after?.label),
        startLabel: longer(before?.startLabel, after?.startLabel),
        endLabel: longer(before?.endLabel, after?.endLabel),
      };
    });
    // The line to a removed or added note still has to be shown and hidden with it.
    pairs.forEach(({ before, after }, index) => {
      const e = (after ?? before)!;
      if (e.note !== undefined && (before === undefined || after === undefined)) {
        parts.push({ key: keyOf("edge", index), mark: before === undefined ? "added" : "removed", name: "", ids: [endsOf(after !== undefined ? b.model : a.model, e).find((id) => id.startsWith("note:")) ?? e.from] });
      }
    });

    const union: FlowchartModel = { ...b.model, nodes, edges, clusters };
    const automatic = yield* layoutFlowchart(union, { showLegend: false }).pipe(
      Effect.catch((cause) =>
        union.bands === undefined ? Effect.fail(cause) : layoutFlowchart({ ...union, bands: undefined }, { showLegend: false }),
      ),
    );
    // What the newer version has put by hand is there in both drawings. The rest makes way.
    const layout =
      b.pinned === undefined ? automatic : pinFlowchartLayout(union, automatic, b.pinned.pins, { pads: b.pinned.pads }).layout;

    const version = (side: "before" | "after"): Extract<Placed, { kind: "flowchart" | "class" }> => {
      const own = side === "before" ? a : b;
      const other = side === "before" ? b : a;
      const nodeOf = new Map([...other.model.nodes, ...own.model.nodes].map((n) => [n.id, n]));
      const ownPlace = new Map([...other.layout.nodes, ...own.layout.nodes].map((n) => [n.node.id, n]));
      const titles = new Map([...other.layout.clusters, ...own.layout.clusters].map((c) => [c.cluster.id, c]));
      const placeOfEdge = (e: FlowEdge | undefined, from: FlowchartLayout): PositionedFlowEdge | undefined =>
        e === undefined ? undefined : from.edges.find((p) => p.edge.index === e.index);
      return {
        kind,
        model: union,
        layout: {
          ...layout,
          nodes: layout.nodes.map((p) => {
            const node = nodeOf.get(p.node.id) ?? p.node;
            // A card keeps the rows of both, which are marked one by one.
            return p.node.card !== undefined
              ? { ...p, node: { ...node, card: { ...p.node.card, isAbstract: node.card?.isAbstract ?? p.node.card.isAbstract } } }
              : reworded(p, node, ownPlace.get(p.node.id));
          }),
          clusters: layout.clusters.map((c) => ({ ...c, titleText: titles.get(c.cluster.id)?.titleText ?? c.titleText })),
          edges: layout.edges.map((p) => {
            const pair = pairs[p.edge.index]!;
            const mine = pair[side];
            const e = mine ?? (pair.after ?? pair.before)!;
            const drawn = mine !== undefined ? placeOfEdge(mine, own.layout) : placeOfEdge(e, other.layout);
            const label = (room: typeof p.label, text: typeof p.label) =>
              room === undefined || text === undefined
                ? undefined
                : { ...room, text: text.text, uppercase: text.uppercase, x: room.x + (room.width - text.width) / 2, width: text.width };
            const end = (room: typeof p.startLabel, text: typeof p.startLabel) =>
              room === undefined || text === undefined ? undefined : { ...room, text: text.text };
            return {
              ...p,
              edge: { ...e, index: p.edge.index },
              label: label(p.label, drawn?.label),
              startLabel: end(p.startLabel, drawn?.startLabel),
              endLabel: end(p.endLabel, drawn?.endLabel),
            };
          }),
        },
      };
    };
    return { before: version("before"), after: version("after"), parts };
  });

/* ---------------------------------------------------------------- entity relationship */

const fieldText = (f: ErField): string => `${f.name}: ${f.type}${f.keys.length > 0 ? ` ${f.keys.join(", ")}` : ""}`;
const sameField = (a: ErField, b: ErField): boolean => fieldText(a) === fieldText(b) && (a.comment ?? "") === (b.comment ?? "");

const pairRelationships = (before: ReadonlyArray<ErRelationship>, after: ReadonlyArray<ErRelationship>): ReadonlyArray<Pair<ErRelationship>> => {
  const left = [...before];
  const joins = (x: ErRelationship, y: ErRelationship): boolean => x.from.entity === y.from.entity && x.to.entity === y.to.entity;
  const pairs = after.map((r): Pair<ErRelationship> => {
    const same = left.findIndex((b) => joins(b, r) && (b.label ?? "") === (r.label ?? ""));
    const at = same >= 0 ? same : left.findIndex((b) => joins(b, r));
    return at < 0 ? { after: r } : { before: left.splice(at, 1)[0]!, after: r };
  });
  return [...pairs, ...left.map((r) => ({ before: r }))];
};

const erUnion = (
  a: Drawn<ErModel, ErLayout>,
  b: Drawn<ErModel, ErLayout>,
): Effect.Effect<Union<Extract<Placed, { kind: "er" }>>, ArcDiagramError> =>
  Effect.gen(function* () {
    const parts: Array<PartChange> = [];
    const name = (id: string): string =>
      entityName(b.model.entities.some((e) => e.id === id) ? b.model.entities : a.model.entities, id);
    /** Where each version's nth field went, by entity. */
    const moved = { before: new Map<string, Array<number>>(), after: new Map<string, Array<number>>() };

    const entities = unite(a.model.entities, b.model.entities).map((e): ErEntity => {
      const was = a.model.entities.find((x) => x.id === e.id);
      const is = b.model.entities.find((x) => x.id === e.id);
      if (was === undefined || is === undefined) {
        const all = e.fields.map((_, i) => i);
        moved.before.set(e.id, all);
        moved.after.set(e.id, all);
        parts.push({ key: keyOf("entity", e.id), mark: was === undefined ? "added" : "removed", name: name(e.id), ids: [e.id] });
        return e;
      }
      const rows = align(was.fields, is.fields, sameField);
      moved.before.set(e.id, rows.flatMap((r, i) => (r.before !== undefined ? [i] : [])));
      moved.after.set(e.id, rows.flatMap((r, i) => (r.after !== undefined ? [i] : [])));
      const changed = rows.flatMap((r, i): ReadonlyArray<PartChange> =>
        r.before !== undefined && r.after !== undefined
          ? []
          : [{ key: rowKey("field", e.id, i), mark: r.before === undefined ? "added" : "removed", name: fieldText((r.after ?? r.before)!), ids: [e.id] }],
      );
      parts.push(...changed);
      const detail = joined([
        textChange("name", was.label, is.label),
        textChange("caption", was.sublabel, is.sublabel),
        was.role !== is.role ? (is.role === "focal" ? "now highlighted" : was.role === "focal" ? "no longer highlighted" : `role is now ${is.role}`) : undefined,
        changed.length > 0 ? `${changed.length} ${changed.length === 1 ? "field" : "fields"} changed` : undefined,
      ]);
      if (detail !== undefined) parts.push({ key: keyOf("entity", e.id), mark: "changed", name: name(e.id), detail, ids: [e.id] });
      return {
        ...is,
        fields: rows.map((r) => (r.after ?? r.before)!),
        label: longer(was.label, is.label)!,
        sublabel: longer(was.sublabel, is.sublabel),
        tag: longer(was.tag, is.tag),
      };
    });

    const pairs = pairRelationships(a.model.relationships, b.model.relationships);
    const relationships = pairs.map(({ before, after }, index): ErRelationship => {
      const r = (after ?? before)!;
      const at = moved[after !== undefined ? "after" : "before"];
      const detail =
        before !== undefined && after !== undefined
          ? joined([
              textChange("label", before.label, after.label),
              before.from.cardinality !== after.from.cardinality || before.to.cardinality !== after.to.cardinality ? "how many go together changed" : undefined,
              before.identifying !== after.identifying ? "line style changed" : undefined,
              before.focal !== after.focal ? (after.focal ? "now highlighted" : "no longer highlighted") : undefined,
            ])
          : undefined;
      const mark: Mark | undefined = before === undefined ? "added" : after === undefined ? "removed" : detail !== undefined ? "changed" : undefined;
      if (mark !== undefined) {
        parts.push({
          key: keyOf("relationship", index),
          mark,
          name: `${name(r.from.entity)} → ${name(r.to.entity)}`,
          detail,
          ids: [r.from.entity, r.to.entity],
        });
      }
      const end = (x: ErRelationship["from"]): ErRelationship["from"] => {
        const field = x.field === undefined ? undefined : at.get(x.entity)?.[x.field];
        return { entity: x.entity, cardinality: x.cardinality, ...(field !== undefined ? { field } : {}) };
      };
      return { ...r, index, from: end(r.from), to: end(r.to), label: longer(before?.label, after?.label) };
    });

    const union: ErModel = { ...b.model, entities, relationships };
    const layout = pinErLayout(union, yield* layoutErDiagram(union, { showLegend: false }), b.pinned?.pins ?? {}).layout;
    const version = (side: "before" | "after"): Extract<Placed, { kind: "er" }> => {
      const own = side === "before" ? a : b;
      const other = side === "before" ? b : a;
      const words = new Map([...other.model.entities, ...own.model.entities].map((e) => [e.id, e]));
      return {
        kind: "er",
        model: union,
        layout: {
          ...layout,
          entities: layout.entities.map((p) => ({ ...p, entity: { ...(words.get(p.entity.id) ?? p.entity), fields: p.entity.fields } })),
          relationships: layout.relationships.map((p) => {
            const pair = pairs[p.relationship.index]!;
            const r = pair[side] ?? (pair.after ?? pair.before)!;
            const from = pair[side] !== undefined ? own.layout : other.layout;
            const text = from.relationships.find((x) => x.relationship.index === r.index)?.label;
            return {
              ...p,
              relationship: { ...p.relationship, focal: r.focal, identifying: r.identifying },
              start: { ...p.start, cardinality: r.from.cardinality },
              end: { ...p.end, cardinality: r.to.cardinality },
              label:
                p.label === undefined || text === undefined
                  ? undefined
                  : { ...p.label, text: text.text, uppercase: text.uppercase, x: p.label.x + (p.label.width - text.width) / 2, width: text.width },
            };
          }),
        },
      };
    };
    return { before: version("before"), after: version("after"), parts };
  });

/* ---------------------------------------------------------------- sequence */

const messageText = (m: SequenceMessageStatement): string =>
  [m.from, m.to, m.text, m.dashed, m.headStart, m.headEnd, m.styleKind].join("\u0000");

const sameStatement = (a: SequenceStatement, b: SequenceStatement): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind === "message" && b.kind === "message") return messageText(a) === messageText(b);
  if (a.kind === "note" && b.kind === "note") {
    return a.text === b.text && a.placement === b.placement && a.participants.join() === b.participants.join();
  }
  if (a.kind === "activation" && b.kind === "activation") return a.participant === b.participant && a.active === b.active;
  if (a.kind === "fragment" && b.kind === "fragment") {
    return (
      a.operator === b.operator &&
      a.sections.length === b.sections.length &&
      a.sections.every((s, i) => {
        const t = b.sections[i]!;
        return s.label === t.label && s.statements.length === t.statements.length && s.statements.every((x, k) => sameStatement(x, t.statements[k]!));
      })
    );
  }
  return false;
};

/** Two versions of one block: `alt` for `alt`, when either its first condition or some of what it holds is the same. */
const sameBlock = (a: SequenceStatement, b: SequenceStatement): boolean =>
  a.kind === "fragment" &&
  b.kind === "fragment" &&
  a.operator === b.operator &&
  (a.sections[0]?.label === b.sections[0]?.label ||
    a.sections.some((s) => s.statements.some((x) => b.sections.some((t) => t.statements.some((y) => sameStatement(x, y))))));

/** An actor put back in its old place, but never inside a box it isn't part of. */
const uniteActors = (a: SequenceDiagramModel, b: SequenceDiagramModel): ReadonlyArray<SequenceActor> => {
  const out: Array<SequenceActor> = [...b.actors];
  a.actors.forEach((actor, i) => {
    if (out.some((x) => x.id === actor.id)) return;
    const title = actor.boxIndex === undefined ? undefined : a.boxes[actor.boxIndex]?.label;
    const box = title === undefined ? -1 : b.boxes.findIndex((x) => x.label === title);
    const previous = a.actors[i - 1];
    let at = previous === undefined ? 0 : out.findIndex((x) => x.id === previous.id) + 1;
    const mine = box < 0 ? undefined : box;
    const inside = out.findLastIndex((x) => x.boxIndex !== undefined && x.boxIndex === mine);
    if (mine !== undefined && inside >= 0) at = inside + 1;
    while (at > 0 && at < out.length && out[at]!.boxIndex !== undefined && out[at]!.boxIndex === out[at - 1]!.boxIndex && out[at]!.boxIndex !== mine) at += 1;
    out.splice(at, 0, { ...actor, boxIndex: mine });
  });
  return out;
};

const sequenceUnion = (a: SequenceDiagramModel, b: SequenceDiagramModel): Union<Extract<Placed, { kind: "sequence" }>> => {
  const parts: Array<PartChange> = [];
  const name = (id: string): string => actorName(b.actors.some((x) => x.id === id) ? b : a, id);
  let messages = 0;
  let notes = 0;
  let fragments = 0;

  /** Copies statements into the union, numbering what is drawn as the renderer will. */
  const place = (s: SequenceStatement, mark: "added" | "removed" | undefined): ReadonlyArray<SequenceStatement> => {
    if (s.kind === "message") {
      messages += 1;
      if (mark !== undefined) {
        parts.push({ key: keyOf("message", messages), mark, name: s.text.length > 0 ? oneLine(s.text) : `${name(s.from)} → ${name(s.to)}`, detail: `${name(s.from)} → ${name(s.to)}`, ids: [s.from, s.to] });
      }
      // Bars come from the version that is kept: a removed message can't open or close one.
      return [{ ...s, index: messages, ...(mark === "removed" ? { activation: undefined, autonumber: undefined } : {}) }];
    }
    if (s.kind === "note") {
      if (mark !== undefined) parts.push({ key: keyOf("note", notes), mark, name: `Note: ${oneLine(s.text)}`, ids: s.participants });
      notes += 1;
      return [s];
    }
    if (s.kind === "activation") return mark === "removed" ? [] : [s];
    const sections = s.sections.map((x) => ({ label: x.label, statements: x.statements.flatMap((y) => place(y, mark)) }));
    // The renderer lists a block once what is in it is done.
    if (mark !== undefined) parts.push({ key: keyOf("fragment", fragments), mark, name: blockName(s), ids: [] });
    fragments += 1;
    return [{ ...s, sections }];
  };

  const merge = (x: ReadonlyArray<SequenceStatement>, y: ReadonlyArray<SequenceStatement>): ReadonlyArray<SequenceStatement> =>
    align(x, y, sameStatement, sameBlock).flatMap(({ before, after }) => {
      if (before === undefined) return place(after!, "added");
      if (after === undefined) return place(before, "removed");
      if (before.kind !== "fragment" || after.kind !== "fragment" || sameStatement(before, after)) return place(after, undefined);
      const count = Math.max(before.sections.length, after.sections.length);
      const relabelled = Array.from({ length: Math.min(before.sections.length, after.sections.length) }, (_, i) =>
        textChange("condition", before.sections[i]!.label, after.sections[i]!.label),
      );
      const sections = Array.from({ length: count }, (_, i) => ({
        label: (after.sections[i] ?? before.sections[i])!.label,
        statements: merge(before.sections[i]?.statements ?? [], after.sections[i]?.statements ?? []),
      }));
      const detail = joined([...relabelled, before.sections.length !== after.sections.length ? "its branches changed" : undefined]);
      if (detail !== undefined) parts.push({ key: keyOf("fragment", fragments), mark: "changed", name: blockName(after), detail, ids: [] });
      fragments += 1;
      return [{ ...after, sections }];
    });

  const actors = uniteActors(a, b);
  for (const actor of actors) {
    const was = a.actors.find((x) => x.id === actor.id);
    const is = b.actors.find((x) => x.id === actor.id);
    const detail =
      was !== undefined && is !== undefined
        ? joined([
            textChange("name", was.label, is.label),
            textChange("caption", was.sublabel, is.sublabel),
            was.role !== is.role ? (is.role === "focal" ? "now highlighted" : was.role === "focal" ? "no longer highlighted" : `role is now ${is.role}`) : undefined,
          ])
        : undefined;
    if (was !== undefined && is !== undefined && detail === undefined) continue;
    parts.push({ key: keyOf("actor", actor.id), mark: was === undefined ? "added" : is === undefined ? "removed" : "changed", name: name(actor.id), detail, ids: [actor.id] });
  }

  const statements = merge(a.statements, b.statements);
  const room = actors.map((actor): SequenceActor => {
    const was = a.actors.find((x) => x.id === actor.id);
    return was === undefined ? actor : { ...actor, label: longer(was.label, actor.label)!, sublabel: longer(was.sublabel, actor.sublabel), tag: longer(was.tag, actor.tag)! };
  });
  const model: SequenceDiagramModel = { ...b, actors: room, statements };
  const layout = layoutSequenceDiagram(model, { showLegend: false });
  const version = (own: SequenceDiagramModel): Extract<Placed, { kind: "sequence" }> => ({
    kind: "sequence",
    model,
    layout: {
      ...layout,
      actors: layout.actors.map((p) => {
        const mine = own.actors.find((x) => x.id === p.actor.id) ?? actors.find((x) => x.id === p.actor.id)!;
        return { ...p, actor: mine };
      }),
    },
  });
  return { before: version(a), after: version(b), parts };
};

const BLOCK_NAMES: Readonly<Record<SequenceFragmentStatement["operator"], string>> = {
  alt: "Either/or",
  opt: "Optional",
  loop: "Loop",
  par: "In parallel",
  critical: "Critical",
  break: "Stops here",
  rect: "Highlight",
};

const blockName = (s: SequenceFragmentStatement): string => {
  const label = s.sections[0]?.label ?? "";
  return label.length > 0 ? `${BLOCK_NAMES[s.operator]}: ${oneLine(label)}` : BLOCK_NAMES[s.operator];
};

/* ---------------------------------------------------------------- */

/** Why two versions can't share a drawing. */
export const cannotCompare = (before: { readonly kind: string }, after: { readonly kind: string }): string | undefined => {
  if (before.kind === "fallback" || after.kind === "fallback") return "This type of diagram can only be compared as Mermaid.";
  if (before.kind !== after.kind) return "The two versions are different types of diagram.";
  return undefined;
};

/** Draws two versions of a diagram on one layout and lists what is different. */
export const compareDiagrams = (before: CuratedDiagram, after: CuratedDiagram, source: string): Effect.Effect<Comparison, ArcDiagramError> =>
  Effect.gen(function* () {
    const union = yield* before.kind === "sequence" && after.kind === "sequence"
      ? Effect.sync(() => sequenceUnion(before.model, after.model))
      : before.kind === "er" && after.kind === "er"
        ? erUnion(before, after)
        : (before.kind === "flowchart" || before.kind === "class") && (after.kind === "flowchart" || after.kind === "class")
          ? flowUnion(before, after, after.kind)
          : Effect.die(new Error("compareDiagrams needs two diagrams of one kind"));
    const beforeSvg = yield* drawPlaced(union.before, after.engine, after.theme, source);
    const afterSvg = yield* drawPlaced(union.after, after.engine, after.theme, source);
    return {
      beforeSvg,
      afterSvg,
      width: union.after.layout.width,
      height: union.after.layout.height,
      parts: union.parts,
    };
  });
