import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import type { ArcAnnotations } from "../../parser/annotations.ts";
import {
  MAX_CURATED_NODES,
  type FlowCluster,
  type FlowEdge,
  type FlowHead,
  type FlowMember,
  type FlowNode,
  type FlowchartModel,
} from "../flowchart/model.ts";
import {
  DIRECTIONS,
  focalEdgesFrom,
  labelLines,
  withFocalNodes,
  type NormalizeFlowchartOptions,
} from "../flowchart/normalize.ts";

interface RawMember {
  readonly visibility?: string;
  readonly name?: string;
  readonly parameters?: string;
  readonly returnType?: string;
  readonly classifier?: string;
}

interface RawClass {
  readonly id: string;
  readonly label?: string;
  /** The generic type in `Name~T~`. */
  readonly type?: string;
  readonly classes?: ReadonlyArray<string>;
  readonly styles?: ReadonlyArray<string>;
  readonly annotations?: ReadonlyArray<string>;
  readonly attributes?: ReadonlyArray<RawMember>;
  readonly methods?: ReadonlyArray<RawMember>;
  /** Id of the namespace that holds the class. */
  readonly parent?: string;
  readonly link?: string;
  readonly tooltip?: string;
}

interface RawEnd {
  readonly id: string;
  readonly type?: string;
  readonly multiplicity?: string;
}

interface RawClassModel {
  readonly direction?: string;
  readonly classes?: ReadonlyArray<RawClass>;
  readonly relations?: ReadonlyArray<{ readonly start: RawEnd; readonly end: RawEnd; readonly line?: string; readonly label?: string }>;
  readonly namespaces?: ReadonlyArray<{ readonly id: string; readonly label?: string; readonly children?: ReadonlyArray<string> }>;
  readonly notes?: ReadonlyArray<{ readonly text: string; readonly class?: string }>;
  readonly interfaces?: ReadonlyArray<{ readonly label: string; readonly classId: string }>;
  readonly styleClasses?: ReadonlyArray<unknown>;
  readonly title?: string;
  readonly accTitle?: string;
  readonly accDescr?: string;
}

const unsupported = (reason: string) =>
  Effect.fail(new CuratedRenderUnsupportedError({ diagramType: "classDiagram", reason }));

const given = (text: string | undefined): string | undefined => {
  const trimmed = text?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * Mermaid writes a generic type between tildes: `List~int~` is `List<int>`. A tilde after a name
 * and before a type opens one, and any other closes the one that is open, so they nest:
 * `Map~String, List~int~~` is `Map<String, List<int>>`.
 */
const generic = (text: string): string => {
  let open = 0;
  return [...text]
    .map((c, i, all) => {
      if (c !== "~") return c;
      const opens = /[\p{L}\p{N}_]/u.test(all[i - 1] ?? "") && /[^\s~,)>]/u.test(all[i + 1] ?? "");
      if (opens) {
        open += 1;
        return "<";
      }
      if (open === 0) return c;
      open -= 1;
      return ">";
    })
    .join("");
};

const plain = (text: string | undefined): string => generic(labelLines(text ?? "").join(" "));

const VISIBILITY: ReadonlySet<string> = new Set(["+", "-", "#", "~"]);

const member = (raw: RawMember, type: string | undefined, name: string): FlowMember => ({
  ...(VISIBILITY.has(raw.visibility ?? "") ? { visibility: raw.visibility as NonNullable<FlowMember["visibility"]> } : {}),
  name,
  ...(type !== undefined && type.length > 0 ? { type } : {}),
  isStatic: raw.classifier === "$",
  isAbstract: raw.classifier === "*",
});

/** An attribute is written `name: Type` or `Type name`. Either way the type goes on the right. */
const attribute = (raw: RawMember): FlowMember => {
  const text = plain(raw.name);
  const colon = /^([^:]+):\s*(.+)$/.exec(text);
  if (colon !== null) return member(raw, colon[2]!.trim(), colon[1]!.trim());
  const space = text.lastIndexOf(" ");
  return space > 0 ? member(raw, text.slice(0, space).trim(), text.slice(space + 1)) : member(raw, undefined, text);
};

const method = (raw: RawMember): FlowMember =>
  member(raw, given(plain(raw.returnType)), `${plain(raw.name)}(${plain(raw.parameters)})`);

/** The mark Mermaid's relation type is drawn as. */
const HEADS: Readonly<Record<string, FlowHead>> = {
  extension: "triangle",
  composition: "diamond",
  aggregation: "diamondHollow",
  dependency: "open",
  none: "none",
};

/** The marks of the class that the other one is a kind of or a part of. It is drawn first. */
const OWNING: ReadonlySet<FlowHead> = new Set(["triangle", "diamond", "diamondHollow"]);

/**
 * Converts Mermaid's class diagram model and the `%% @arc` comments into a `FlowchartModel` of
 * cards, so the flowchart layout, view and exports draw it. Fails with
 * `CuratedRenderUnsupportedError` for what they don't draw, and the pipeline falls back.
 */
export const normalizeClassModel = (
  rawModel: unknown,
  annotations: ArcAnnotations,
  options: NormalizeFlowchartOptions = {},
): Effect.Effect<FlowchartModel, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    if (rawModel === null || typeof rawModel !== "object") {
      return yield* unsupported("Mermaid parser did not return a class diagram model object");
    }
    const raw = rawModel as RawClassModel;
    const warnings: Array<string> = [];

    const direction = DIRECTIONS[(raw.direction ?? "TB").toUpperCase()];
    if (direction === undefined) return yield* unsupported(`class diagram direction "${raw.direction}" is not drawn curated`);

    // ---- namespaces
    const namespaces = raw.namespaces ?? [];
    const outer = new Map(namespaces.flatMap((n) => (n.children ?? []).map((child) => [child, n.id] as const)));
    const clusters: Array<FlowCluster> = [];
    for (const n of namespaces) {
      const parent = outer.get(n.id);
      if (parent !== undefined && outer.has(parent)) return yield* unsupported(`namespace "${n.id}" is nested 3 levels deep (2 at most)`);
      clusters.push({ id: n.id, title: plain(n.label ?? n.id) || n.id, ...(parent !== undefined ? { parent } : {}), depth: parent !== undefined ? 2 : 1 });
    }
    clusters.sort((a, b) => a.depth - b.depth);
    const clusterIds = new Set(clusters.map((c) => c.id));

    if ((raw.interfaces ?? []).length > 0) {
      return yield* unsupported(`class "${raw.interfaces![0]!.classId}" has a lollipop interface`);
    }

    // ---- styling the source sets itself
    const styled: Array<string> = [];
    if ((raw.styleClasses ?? []).length > 0) styled.push("classDef");

    // ---- classes
    const nodes: Array<FlowNode> = [];
    for (const c of raw.classes ?? []) {
      if ((c.styles ?? []).length > 0) styled.push(`style ${c.id}`);
      if ((c.classes ?? []).some((name) => name !== "default" && name !== "clickable")) styled.push(`cssClass on ${c.id}`);
      const hint = annotations.nodes[c.id];
      const stereotype = (c.annotations ?? []).map((a) => a.trim()).find((a) => a.length > 0);
      const tag = hint?.tag ?? stereotype;
      const name = plain(c.label ?? c.id) || c.id;
      nodes.push({
        id: c.id,
        label: given(c.type) !== undefined ? `${name}<${plain(c.type)}>` : name,
        shape: "card",
        role: hint?.role ?? "backend",
        ...(tag !== undefined ? { tag: tag.toUpperCase() } : {}),
        ...(c.parent !== undefined && clusterIds.has(c.parent) ? { cluster: c.parent } : {}),
        ...(given(c.link) !== undefined ? { link: c.link } : {}),
        ...(given(c.tooltip) !== undefined ? { tooltip: c.tooltip } : {}),
        card: {
          attributes: (c.attributes ?? []).map(attribute),
          methods: (c.methods ?? []).map(method),
          isAbstract: stereotype?.toLowerCase() === "abstract" || stereotype?.toLowerCase() === "interface",
        },
      });
    }
    if (nodes.length === 0) return yield* unsupported("class diagram has no classes");
    if (nodes.length > MAX_CURATED_NODES) {
      return yield* unsupported(`class diagram has ${nodes.length} classes (${MAX_CURATED_NODES} at most); split it`);
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));

    // ---- relations: the class the other is a kind of, or a part of, comes first
    const focalEdges = focalEdgesFrom(annotations, warnings);
    const edges: Array<FlowEdge> = [];
    for (const [index, r] of (raw.relations ?? []).entries()) {
      if (!byId.has(r.start.id) || !byId.has(r.end.id)) {
        return yield* unsupported(`relation ${r.start.id} -- ${r.end.id} names an unknown class`);
      }
      const headStart = HEADS[r.start.type ?? "none"];
      const headEnd = HEADS[r.end.type ?? "none"];
      if (headStart === undefined || headEnd === undefined) {
        return yield* unsupported(`relation ${r.start.id} -- ${r.end.id} uses the "${headStart === undefined ? r.start.type : r.end.type}" end`);
      }
      const turned = OWNING.has(headEnd) ? !OWNING.has(headStart) : headStart === "open" && headEnd === "none";
      const [first, last] = turned ? [r.end, r.start] : [r.start, r.end];
      const label = labelLines(r.label ?? "").join(" · ");
      const startLabel = given(plain(first.multiplicity));
      const endLabel = given(plain(last.multiplicity));
      edges.push({
        index,
        from: first.id,
        to: last.id,
        ...(label.length > 0 ? { label } : {}),
        headStart: turned ? headEnd : headStart,
        headEnd: turned ? headStart : headEnd,
        stroke: r.line === "dotted" ? "dotted" : "normal",
        minlen: 1,
        // Which end comes first is a matter of how the relation was written, so either order names it.
        focal: focalEdges.some((f) => (f.from === first.id && f.to === last.id) || (f.from === last.id && f.to === first.id)),
        ...(startLabel !== undefined ? { startLabel } : {}),
        ...(endLabel !== undefined ? { endLabel } : {}),
      });
    }

    if (styled.length > 0) {
      const what = [...new Set(styled)].join(", ");
      if (options.forced !== true) {
        return yield* unsupported(`the source sets its own styles (${what}); pass --engine curated to draw it curated without them`);
      }
      warnings.push(`dropped the source's own styles: ${what}`);
    }

    // ---- notes: those on one class share a box beside it
    const notes = new Map<string | undefined, Array<string>>();
    for (const n of raw.notes ?? []) {
      if (n.class !== undefined && !byId.has(n.class)) return yield* unsupported(`a note names an unknown class "${n.class}"`);
      notes.set(n.class, [...(notes.get(n.class) ?? []), ...labelLines(n.text)]);
    }
    const noteNodes: Array<FlowNode> = [];
    for (const [target, lines] of notes) {
      if (lines.length === 0) continue;
      if (target === undefined) return yield* unsupported("a note is not about any class");
      const id = `note:${noteNodes.length + 1}`;
      const cluster = byId.get(target)!.cluster;
      noteNodes.push({ id, label: lines.join("\n"), shape: "note", role: "backend", ...(cluster !== undefined ? { cluster } : {}) });
      edges.push({ index: edges.length, from: target, to: id, headStart: "none", headEnd: "none", stroke: "dotted", minlen: 1, focal: false, note: "right" });
    }

    const classes = withFocalNodes(nodes, annotations, warnings);
    const title =
      options.title ??
      annotations.title ??
      given(raw.title) ??
      given(raw.accTitle) ??
      `${classes.slice(0, 3).map((n) => n.label).join(" · ")} classes`;
    const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : one.endsWith("s") ? "es" : "s"}`;
    const relations = raw.relations?.length ?? 0;

    return {
      kind: "class",
      title,
      eyebrow: options.eyebrow ?? annotations.eyebrow ?? "Class diagram · Arc Diagram",
      description: given(raw.accDescr) ?? `Class diagram of ${count(classes.length, "class")} and ${count(relations, "relation")}.`,
      direction,
      nodes: [...classes, ...noteNodes],
      edges,
      clusters,
      warnings,
    };
  });
