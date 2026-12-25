import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import type { ArcAnnotations, FocalEdgeAnnotation } from "../../parser/annotations.ts";
import type { ActorRole } from "../../themes.ts";
import { decodeEntities } from "../shared/text.ts";
import {
  MAX_CURATED_NODES,
  MAX_FOCAL,
  type FlowCluster,
  type FlowDirection,
  type FlowEdge,
  type FlowHead,
  type FlowNode,
  type FlowShape,
  type FlowStroke,
  type FlowchartModel,
} from "./model.ts";

interface RawVertex {
  readonly id: string;
  readonly text?: string;
  readonly labelType?: string;
  readonly type?: string | null;
  readonly styles?: ReadonlyArray<string>;
  readonly classes?: ReadonlyArray<string>;
}

interface RawEdge {
  readonly start: string;
  readonly end: string;
  readonly type?: string;
  readonly stroke?: string;
  readonly text?: string;
  readonly labelType?: string;
  readonly length?: number;
  readonly style?: ReadonlyArray<string>;
  readonly classes?: ReadonlyArray<string>;
}

interface RawSubgraph {
  readonly id: string;
  readonly title?: string;
  readonly labelType?: string;
  readonly dir?: string | null;
  readonly nodes?: ReadonlyArray<string>;
  readonly classes?: ReadonlyArray<string>;
}

interface RawFlowchartModel {
  readonly direction?: string;
  readonly vertices?: ReadonlyArray<RawVertex>;
  readonly edges?: ReadonlyArray<RawEdge>;
  readonly subgraphs?: ReadonlyArray<RawSubgraph>;
  readonly classes?: ReadonlyArray<unknown>;
  readonly defaultStyle?: ReadonlyArray<string>;
  readonly tooltips?: ReadonlyArray<readonly [string, string]>;
  readonly links?: ReadonlyArray<{ readonly id: string; readonly url: string }>;
  readonly accTitle?: string;
  readonly accDescr?: string;
}

/** Mermaid shape names, including the `@{ shape: … }` aliases, that the curated view draws. */
const SHAPES: Readonly<Record<string, FlowShape>> = {
  square: "rect",
  rect: "rect",
  round: "round",
  rounded: "round",
  stadium: "stadium",
  diamond: "diamond",
  diam: "diamond",
  circle: "circle",
  doublecircle: "doublecircle",
  cylinder: "cylinder",
  subroutine: "subroutine",
  hexagon: "hexagon",
};

export const DIRECTIONS: Readonly<Record<string, FlowDirection>> = {
  TB: "TB",
  TD: "TB",
  BT: "BT",
  LR: "LR",
  RL: "RL",
};

/** Mermaid edge `type` → the heads at each end. */
const HEADS: Readonly<Record<string, { readonly start: FlowHead; readonly end: FlowHead }>> = {
  arrow_point: { start: "none", end: "arrow" },
  arrow_open: { start: "none", end: "none" },
  arrow_circle: { start: "none", end: "circle" },
  arrow_cross: { start: "none", end: "cross" },
  double_arrow_point: { start: "arrow", end: "arrow" },
  double_arrow_circle: { start: "circle", end: "circle" },
  double_arrow_cross: { start: "cross", end: "cross" },
};

const STROKES: ReadonlySet<string> = new Set(["normal", "dotted", "thick", "invisible"]);

/**
 * Turns a Mermaid label into plain lines: `<br>` breaks a line, other tags are dropped and HTML
 * character references are decoded. The view escapes text again when it draws it.
 */
export const labelLines = (raw: string): ReadonlyArray<string> =>
  decodeEntities(
    raw
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

/**
 * The first line is the name and the rest a sublabel, except in a decision: a question
 * broken over lines is still one question, so every line stays in the name.
 */
const splitLabel = (raw: string, fallback: string, shape: FlowShape) => {
  const lines = labelLines(raw);
  if (shape === "diamond") return { label: lines.length > 0 ? lines.join("\n") : fallback, sublabel: undefined };
  return {
    label: lines[0] ?? fallback,
    sublabel: lines.length > 1 ? lines.slice(1).join("\n") : undefined,
  };
};

const defaultRole = (shape: FlowShape): ActorRole => (shape === "cylinder" ? "store" : "backend");
const defaultTag = (shape: FlowShape): string | undefined => (shape === "cylinder" ? "DB" : undefined);

/** The focal edges asked for, MAX_FOCAL at most. */
export const focalEdgesFrom = (
  annotations: ArcAnnotations,
  warnings: Array<string>,
): ReadonlyArray<FocalEdgeAnnotation> => {
  for (const e of annotations.focalEdges.slice(MAX_FOCAL)) {
    warnings.push(`only ${MAX_FOCAL} focal edges are drawn; ignored ${e.from}->${e.to}`);
  }
  return annotations.focalEdges.slice(0, MAX_FOCAL);
};

/** Gives the focal role to nodes with a `role=focal` hint, then to `focal-node:` ones, MAX_FOCAL at most. */
export const withFocalNodes = (
  nodes: ReadonlyArray<FlowNode>,
  annotations: ArcAnnotations,
  warnings: Array<string>,
): ReadonlyArray<FlowNode> => {
  const focalIds: Array<string> = [];
  const wanted = [...nodes.filter((n) => n.role === "focal").map((n) => n.id), ...annotations.focalNodes];
  for (const id of wanted) {
    if (focalIds.includes(id) || !nodes.some((n) => n.id === id)) continue;
    if (focalIds.length >= MAX_FOCAL) {
      warnings.push(`only ${MAX_FOCAL} focal nodes are drawn; ignored ${id}`);
      continue;
    }
    focalIds.push(id);
  }
  return nodes.map((n): FlowNode => {
    if (focalIds.includes(n.id)) return n.role === "focal" ? n : { ...n, role: "focal" };
    return n.role === "focal" ? { ...n, role: defaultRole(n.shape) } : n;
  });
};

export interface NormalizeFlowchartOptions {
  readonly title?: string | undefined;
  readonly eyebrow?: string | undefined;
  /**
   * `--engine curated`: draw the curated look even when the source sets its own colors, and
   * report what was dropped. Without it such a source falls back to Mermaid.
   */
  readonly forced?: boolean | undefined;
}

const unsupported = (reason: string) =>
  Effect.fail(new CuratedRenderUnsupportedError({ diagramType: "flowchart-v2", reason }));

/**
 * Converts Mermaid's flowchart model and the `%% @arc` comments into a `FlowchartModel`.
 * Fails with `CuratedRenderUnsupportedError` for anything the curated renderer does not draw,
 * so the pipeline falls back to Mermaid with the reason.
 */
export const normalizeFlowchartModel = (
  rawModel: unknown,
  annotations: ArcAnnotations,
  options: NormalizeFlowchartOptions = {},
): Effect.Effect<FlowchartModel, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    if (rawModel === null || typeof rawModel !== "object") {
      return yield* unsupported("Mermaid parser did not return a flowchart model object");
    }
    const raw = rawModel as RawFlowchartModel;
    const warnings: Array<string> = [];

    const direction = DIRECTIONS[(raw.direction ?? "TB").toUpperCase()];
    if (direction === undefined) {
      return yield* unsupported(`flowchart direction "${raw.direction}" is not drawn curated`);
    }

    // ---- subgraphs: titles, nesting depth, and which subgraph holds each node
    const rawSubgraphs = raw.subgraphs ?? [];
    const subgraphIds = new Set(rawSubgraphs.map((s) => s.id));
    const parentOf = new Map<string, string>();
    for (const sub of rawSubgraphs) {
      for (const member of sub.nodes ?? []) {
        // Mermaid lists a node under every subgraph that mentions it; the innermost wins,
        // and Mermaid lists inner subgraphs first.
        if (!parentOf.has(member)) parentOf.set(member, sub.id);
      }
    }
    const depthOf = (id: string): number => {
      let depth = 0;
      let current: string | undefined = id;
      const seen = new Set<string>();
      while (current !== undefined && !seen.has(current)) {
        seen.add(current);
        depth += 1;
        current = parentOf.get(current);
      }
      return depth;
    };

    const clusters: Array<FlowCluster> = [];
    for (const sub of rawSubgraphs) {
      if (sub.labelType === "markdown") {
        return yield* unsupported(`subgraph "${sub.id}" has a markdown title`);
      }
      if (sub.dir !== undefined && sub.dir !== null) {
        return yield* unsupported(`subgraph "${sub.id}" sets its own direction`);
      }
      const depth = depthOf(sub.id);
      if (depth > 2) {
        return yield* unsupported(`subgraph "${sub.id}" is nested ${depth} levels deep (2 at most)`);
      }
      const parent = parentOf.get(sub.id);
      clusters.push({
        id: sub.id,
        title: labelLines(sub.title ?? sub.id).join(" · ") || sub.id,
        ...(parent !== undefined ? { parent } : {}),
        depth: depth as 1 | 2,
      });
    }
    clusters.sort((a, b) => a.depth - b.depth);

    // ---- styling the source sets itself
    const styled: Array<string> = [];
    if ((raw.classes ?? []).length > 0) styled.push("classDef");
    if ((raw.defaultStyle ?? []).length > 0) styled.push("linkStyle default");

    // ---- nodes
    const links = new Map((raw.links ?? []).map((l) => [l.id, l.url]));
    const tooltips = new Map(raw.tooltips ?? []);
    const nodes: Array<FlowNode> = [];
    for (const v of raw.vertices ?? []) {
      if (subgraphIds.has(v.id)) {
        // A subgraph id shows up as a vertex when a statement such as `style` names it.
        if ((v.styles ?? []).length > 0) styled.push(`style ${v.id}`);
        continue;
      }
      const shape = SHAPES[v.type ?? "square"];
      if (shape === undefined) {
        return yield* unsupported(`node "${v.id}" uses the "${v.type}" shape`);
      }
      if (v.labelType === "markdown") {
        return yield* unsupported(`node "${v.id}" has a markdown label`);
      }
      if ((v.styles ?? []).length > 0) styled.push(`style ${v.id}`);
      if ((v.classes ?? []).some((c) => c !== "clickable")) styled.push(`class on ${v.id}`);

      const parsed = splitLabel(v.text ?? v.id, v.id, shape);
      const hint = annotations.nodes[v.id];
      const role = hint?.role ?? defaultRole(shape);
      const tag = hint?.tag ?? defaultTag(shape);
      const sublabel = hint?.sublabel ?? parsed.sublabel;
      const cluster = parentOf.get(v.id);
      const link = links.get(v.id);
      const tooltip = tooltips.get(v.id);
      nodes.push({
        id: v.id,
        label: parsed.label,
        ...(sublabel !== undefined ? { sublabel } : {}),
        shape,
        role,
        ...(tag !== undefined ? { tag: tag.toUpperCase() } : {}),
        ...(cluster !== undefined ? { cluster } : {}),
        ...(link !== undefined ? { link } : {}),
        ...(tooltip !== undefined ? { tooltip } : {}),
      });
    }

    if (nodes.length === 0) {
      return yield* unsupported("flowchart has no nodes");
    }
    if (nodes.length > MAX_CURATED_NODES) {
      return yield* unsupported(
        `flowchart has ${nodes.length} nodes (${MAX_CURATED_NODES} at most); split it`,
      );
    }

    // ---- edges
    const nodeIds = new Set(nodes.map((n) => n.id));
    const focalEdges = focalEdgesFrom(annotations, warnings);

    const edges: Array<FlowEdge> = [];
    for (const [index, e] of (raw.edges ?? []).entries()) {
      if (subgraphIds.has(e.start) || subgraphIds.has(e.end)) {
        const sub = subgraphIds.has(e.start) ? e.start : e.end;
        return yield* unsupported(`an edge connects to subgraph "${sub}"`);
      }
      if (!nodeIds.has(e.start) || !nodeIds.has(e.end)) {
        return yield* unsupported(`edge ${e.start} -> ${e.end} names an unknown node`);
      }
      if (e.labelType === "markdown") {
        return yield* unsupported(`edge ${e.start} -> ${e.end} has a markdown label`);
      }
      const heads = HEADS[e.type ?? "arrow_point"];
      if (heads === undefined) {
        return yield* unsupported(`edge ${e.start} -> ${e.end} uses the "${e.type}" link type`);
      }
      const stroke: FlowStroke =
        e.stroke !== undefined && STROKES.has(e.stroke) ? (e.stroke as FlowStroke) : "normal";
      if ((e.style ?? []).length > 0) styled.push(`linkStyle ${index}`);
      if ((e.classes ?? []).length > 0) styled.push(`class on edge ${index}`);
      const label = labelLines(e.text ?? "").join(" · ");
      edges.push({
        index,
        from: e.start,
        to: e.end,
        ...(label.length > 0 ? { label } : {}),
        headStart: heads.start,
        headEnd: heads.end,
        stroke,
        minlen: Math.max(1, Math.floor(e.length ?? 1)),
        focal: stroke !== "invisible" && focalEdges.some((f) => f.from === e.start && f.to === e.end),
      });
    }

    if (styled.length > 0) {
      const what = [...new Set(styled)].join(", ");
      if (options.forced !== true) {
        return yield* unsupported(
          `the source sets its own styles (${what}); pass --engine curated to draw it curated without them`,
        );
      }
      warnings.push(`dropped the source's own styles: ${what}`);
    }

    const finalNodes = withFocalNodes(nodes, annotations, warnings);

    const title =
      options.title ??
      annotations.title ??
      (raw.accTitle !== undefined && raw.accTitle.trim().length > 0
        ? raw.accTitle.trim()
        : `${finalNodes.slice(0, 3).map((n) => n.label.replace(/\n/g, " ")).join(" → ")} flow`);
    const eyebrow = options.eyebrow ?? annotations.eyebrow ?? "Flowchart · Arc Diagram";
    const visibleEdges = edges.filter((e) => e.stroke !== "invisible").length;
    const description =
      raw.accDescr !== undefined && raw.accDescr.trim().length > 0
        ? raw.accDescr.trim()
        : `Flowchart of ${finalNodes.length} node${finalNodes.length === 1 ? "" : "s"} and ${visibleEdges} edge${visibleEdges === 1 ? "" : "s"}${clusters.length > 0 ? ` in ${clusters.length} group${clusters.length === 1 ? "" : "s"}` : ""}.`;

    return {
      kind: "flowchart",
      title,
      eyebrow,
      description,
      direction,
      nodes: finalNodes,
      edges,
      clusters,
      warnings,
    };
  });
