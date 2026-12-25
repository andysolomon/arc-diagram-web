import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import type { ArcAnnotations } from "../../parser/annotations.ts";
import {
  MAX_CURATED_NODES,
  type FlowBand,
  type FlowCluster,
  type FlowDirection,
  type FlowEdge,
  type FlowNode,
  type FlowRegion,
  type FlowShape,
  type FlowchartModel,
} from "../flowchart/model.ts";
import {
  DIRECTIONS,
  focalEdgesFrom,
  labelLines,
  withFocalNodes,
  type NormalizeFlowchartOptions,
} from "../flowchart/normalize.ts";

interface RawState {
  readonly id: string;
  readonly kind: string;
  readonly descriptions?: ReadonlyArray<string>;
  readonly classes?: ReadonlyArray<string>;
  readonly styles?: ReadonlyArray<string>;
  /** Id of the composite state, or of the region of one, that holds this state. */
  readonly parent?: string;
  /** A composite's own `direction`. */
  readonly dir?: string;
}

interface RawStateModel {
  readonly direction?: string;
  readonly states?: ReadonlyArray<RawState>;
  readonly regions?: ReadonlyArray<{ readonly id: string; readonly parent: string }>;
  readonly transitions?: ReadonlyArray<{ readonly from: string; readonly to: string; readonly label?: string }>;
  readonly notes?: ReadonlyArray<{ readonly target: string; readonly side: string; readonly text: string }>;
  readonly classes?: ReadonlyArray<unknown>;
  readonly links?: ReadonlyArray<{ readonly id: string; readonly url: string; readonly tooltip?: string }>;
  readonly title?: string;
  readonly accTitle?: string;
  readonly accDescr?: string;
}

/** What each kind of state is drawn as. A choice is a small diamond with no text. */
const SHAPES: Readonly<Record<string, FlowShape>> = {
  start: "start",
  end: "end",
  plain: "round",
  // Only an empty composite gets here: there is nothing in it to draw a frame around.
  composite: "round",
  fork: "bar",
  join: "bar",
  choice: "diamond",
};

const unsupported = (reason: string) =>
  Effect.fail(new CuratedRenderUnsupportedError({ diagramType: "stateDiagram", reason }));

const given = (text: string | undefined): string | undefined => {
  const trimmed = text?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : undefined;
};

interface BandedChart {
  readonly direction: FlowDirection;
  readonly nodes: ReadonlyArray<FlowNode>;
  readonly edges: ReadonlyArray<FlowEdge>;
  readonly clusters: ReadonlyArray<FlowCluster>;
}

/**
 * The bands the `band` comments ask for, with the names they can't hold left out and warned
 * about. A marker joined only to states of one band goes in it, and so does a state's note.
 */
const bandsFrom = (annotations: ArcAnnotations, chart: BandedChart, warnings: Array<string>): ReadonlyArray<FlowBand> => {
  for (const written of annotations.unreadBands) {
    warnings.push(`can't read "${written}"; write it as: band above "Title": State, State`);
  }
  if (annotations.bands.length === 0) return [];
  if (chart.direction === "TB" || chart.direction === "BT") {
    warnings.push(`bands need "direction LR" or "direction RL", so none are drawn`);
    return [];
  }
  const nodeById = new Map(chart.nodes.map((n) => [n.id, n]));
  const parents = new Map(chart.clusters.map((c) => [c.id, c.parent]));
  const outermost = (id: string): string | undefined => {
    const up = nodeById.get(id)?.cluster ?? parents.get(id);
    return up === undefined ? undefined : (outermost(up) ?? up);
  };
  const intoComposite = chart.edges.find((e) => outermost(e.from) !== outermost(e.to));
  if (intoComposite !== undefined) {
    warnings.push(
      `no bands are drawn, because "${intoComposite.from} --> ${intoComposite.to}" goes into or out of a composite state; end it on the composite`,
    );
    return [];
  }
  const bandOf = new Map<string, number>();
  for (const [i, { title, states }] of annotations.bands.entries()) {
    for (const id of states) {
      const node = nodeById.get(id);
      const problem =
        parents.has(id) ? "is a composite state"
        : id === "[*]" ? "is a marker, which goes in a band only when the states it joins all do"
        : node === undefined ? "is not a state of the diagram"
        : node.cluster !== undefined ? `is inside composite state "${node.cluster}"`
        : bandOf.has(id) ? "is already in another band"
        : undefined;
      if (problem === undefined) bandOf.set(id, i);
      else warnings.push(`left "${id}" out of band "${title}": it ${problem}`);
    }
  }
  const transitions = chart.edges.filter((e) => e.note === undefined);
  for (const marker of chart.nodes.filter((n) => (n.shape === "start" || n.shape === "end") && n.cluster === undefined)) {
    const joined = new Set(transitions.flatMap((e) => (e.from === marker.id ? [bandOf.get(e.to)] : e.to === marker.id ? [bandOf.get(e.from)] : [])));
    const [only] = joined;
    if (joined.size === 1 && only !== undefined) bandOf.set(marker.id, only);
  }
  for (const e of chart.edges) {
    const band = bandOf.get(e.from);
    if (e.note !== undefined && band !== undefined) bandOf.set(e.to, band);
  }
  return annotations.bands
    .map(({ title, side }, i) => ({ title, side, nodes: chart.nodes.flatMap((n) => (bandOf.get(n.id) === i ? [n.id] : [])) }))
    .filter((b) => b.nodes.length > 0);
};

/** Marks each state in a band as a side state, when it leads to a state outside the band, or an outcome. */
const withStages = (nodes: ReadonlyArray<FlowNode>, edges: ReadonlyArray<FlowEdge>, bands: ReadonlyArray<FlowBand>): ReadonlyArray<FlowNode> => {
  const markers = new Set(nodes.filter((n) => n.shape === "end").map((n) => n.id));
  return nodes.map((n): FlowNode => {
    const band = bands.find((b) => b.nodes.includes(n.id));
    if (band === undefined || n.shape !== "round") return n;
    const met = new Set([n.id]);
    // A set also visits what is added to it on the way.
    for (const id of met) {
      if (!band.nodes.includes(id)) return { ...n, stage: "side" };
      for (const e of edges) if (e.from === id && e.note === undefined && !markers.has(e.to)) met.add(e.to);
    }
    return { ...n, stage: "outcome" };
  });
};

/**
 * Converts Mermaid's state diagram model and the `%% @arc` comments into the model flowcharts
 * use, so both share one layout, view and draw.io export: composite states become subgraphs,
 * and each note a node with a line to its state. Fails with `CuratedRenderUnsupportedError` for
 * anything the curated renderer does not draw, so the pipeline falls back to Mermaid with the
 * reason.
 */
export const normalizeStateModel = (
  rawModel: unknown,
  annotations: ArcAnnotations,
  options: NormalizeFlowchartOptions = {},
): Effect.Effect<FlowchartModel, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    if (rawModel === null || typeof rawModel !== "object") {
      return yield* unsupported("Mermaid parser did not return a state diagram model object");
    }
    const raw = rawModel as RawStateModel;
    const warnings: Array<string> = [];
    const states = raw.states ?? [];
    const transitions = raw.transitions ?? [];

    const direction = DIRECTIONS[(raw.direction ?? "TB").toUpperCase()];
    if (direction === undefined) {
      return yield* unsupported(`state diagram direction "${raw.direction}" is not drawn curated`);
    }

    // ---- composites, their regions, and where each state sits
    const regions: ReadonlyArray<FlowRegion> = (raw.regions ?? [])
      .filter((r) => states.some((s) => s.parent === r.id))
      .map((r) => ({ id: r.id, cluster: r.parent }));
    const regionById = new Map(regions.map((r) => [r.id, r]));
    const stateById = new Map(states.map((s) => [s.id, s]));
    /** The composite, and the region of it, that a state is directly in. */
    const placeOf = (s: RawState): { readonly cluster?: string; readonly region?: string } => {
      if (s.parent === undefined) return {};
      const region = regionById.get(s.parent);
      return region !== undefined ? { cluster: region.cluster, region: region.id } : { cluster: s.parent };
    };
    /** Every composite around a state, innermost first. */
    const around = (id: string): ReadonlyArray<string> => {
      const out: Array<string> = [];
      for (let s = stateById.get(id); s !== undefined; ) {
        const { cluster }: { readonly cluster?: string } = placeOf(s);
        if (cluster === undefined || out.includes(cluster)) break;
        out.push(cluster);
        s = stateById.get(cluster);
      }
      return out;
    };
    const holding = new Set(states.flatMap((s) => placeOf(s).cluster ?? []));

    const clusters: Array<FlowCluster> = [];
    for (const s of states) {
      if (s.kind !== "composite" || !holding.has(s.id)) continue;
      if (s.dir !== undefined && DIRECTIONS[s.dir.toUpperCase()] !== direction) {
        return yield* unsupported(`composite state "${s.id}" sets its own direction`);
      }
      const depth = around(s.id).length + 1;
      if (depth > 2) {
        return yield* unsupported(`composite state "${s.id}" is nested ${depth} levels deep (2 at most)`);
      }
      const { cluster, region } = placeOf(s);
      clusters.push({
        id: s.id,
        title: (s.descriptions ?? []).flatMap(labelLines).join(" · ") || s.id,
        ...(cluster !== undefined ? { parent: cluster } : {}),
        ...(region !== undefined ? { region } : {}),
        depth: depth as 1 | 2,
      });
    }
    clusters.sort((a, b) => a.depth - b.depth);
    const clusterIds = new Set(clusters.map((c) => c.id));

    // ---- styling the source sets itself
    const styled: Array<string> = [];
    if ((raw.classes ?? []).length > 0) styled.push("classDef");
    for (const s of states) {
      if ((s.styles ?? []).length > 0) styled.push(`style ${s.id}`);
      if ((s.classes ?? []).length > 0) styled.push(`class on ${s.id}`);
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

    // ---- states
    const links = new Map((raw.links ?? []).map((l) => [l.id, l]));
    const nodes: Array<FlowNode> = [];
    for (const s of states) {
      if (clusterIds.has(s.id)) continue;
      const shape = SHAPES[s.kind];
      if (shape === undefined) return yield* unsupported(`state "${s.id}" is a "${s.kind}"`);
      const place = placeOf(s);
      if (shape !== "round") {
        nodes.push({ id: s.id, label: "", shape, role: "backend", ...place });
        continue;
      }
      // The first description is the state's name, and any more are its details.
      const lines = (s.descriptions ?? []).flatMap(labelLines);
      const hint = annotations.nodes[s.id];
      const sublabel = hint?.sublabel ?? (lines.length > 1 ? lines.slice(1).join("\n") : undefined);
      const link = links.get(s.id);
      nodes.push({
        id: s.id,
        label: lines[0] ?? s.id,
        ...(sublabel !== undefined ? { sublabel } : {}),
        shape,
        role: hint?.role ?? "backend",
        ...(hint?.tag !== undefined ? { tag: hint.tag.toUpperCase() } : {}),
        ...place,
        ...(link !== undefined ? { link: link.url } : {}),
        ...(given(link?.tooltip) !== undefined ? { tooltip: link!.tooltip } : {}),
      });
    }
    if (nodes.length === 0) return yield* unsupported("state diagram has no states");
    if (nodes.length > MAX_CURATED_NODES) {
      return yield* unsupported(
        `state diagram has ${nodes.length} states (${MAX_CURATED_NODES} at most, counting markers); split it`,
      );
    }

    // ---- transitions
    const focalEdges = focalEdgesFrom(annotations, warnings);
    /** Whether an id in a `focal-edge:` comment names this state; `[*]` names the markers. */
    const names = (id: string, state: string, marker: "start" | "end"): boolean =>
      id === state || (id === "[*]" && stateById.get(state)?.kind === marker);
    const edges: Array<FlowEdge> = [];
    for (const [index, e] of transitions.entries()) {
      if (!stateById.has(e.from) || !stateById.has(e.to)) {
        return yield* unsupported(`transition ${e.from} --> ${e.to} names an unknown state`);
      }
      if (around(e.from).includes(e.to) || around(e.to).includes(e.from)) {
        const outer = around(e.from).includes(e.to) ? e.to : e.from;
        return yield* unsupported(`a transition joins composite state "${outer}" to a state inside it`);
      }
      const label = labelLines(e.label ?? "").join(" · ");
      edges.push({
        index,
        from: e.from,
        to: e.to,
        ...(label.length > 0 ? { label } : {}),
        headStart: "none",
        headEnd: "arrow",
        stroke: "normal",
        minlen: 1,
        focal: focalEdges.some((f) => names(f.from, e.from, "start") && names(f.to, e.to, "end")),
      });
    }

    // ---- notes: those on the same side of a state share a box
    const notes = new Map<string, { readonly target: string; readonly side: "left" | "right"; readonly lines: ReadonlyArray<string> }>();
    for (const n of raw.notes ?? []) {
      if (!stateById.has(n.target)) return yield* unsupported(`a note names an unknown state "${n.target}"`);
      const side = n.side === "left" ? "left" : "right";
      const key = `${n.target}\u0000${side}`;
      notes.set(key, { target: n.target, side, lines: [...(notes.get(key)?.lines ?? []), ...labelLines(n.text)] });
    }
    for (const { target } of notes.values()) {
      const both = notes.has(`${target}\u0000left`) && notes.has(`${target}\u0000right`);
      if (both && transitions.some((e) => e.from === target && e.to === target)) {
        return yield* unsupported(`state "${target}" has notes on both sides and a transition to itself`);
      }
    }
    const focal = withFocalNodes(nodes, annotations, warnings);
    // A marker or bar has no fill of its own to accent.
    const drawn = focal.map((n): FlowNode => (n.label === "" && n.shape !== "diamond" ? { ...n, role: "backend" } : n));
    const noteNodes: Array<FlowNode> = [];
    for (const { target, side, lines } of notes.values()) {
      if (lines.length === 0) continue;
      const id = `note:${noteNodes.length + 1}`;
      noteNodes.push({ id, label: lines.join("\n"), shape: "note", role: "backend", ...placeOf(stateById.get(target)!) });
      edges.push({
        index: edges.length,
        from: target,
        to: id,
        headStart: "none",
        headEnd: "none",
        stroke: "dotted",
        minlen: 1,
        focal: false,
        note: side,
      });
    }

    const named = [...drawn.filter((n) => n.label !== "").map((n) => n.label), ...clusters.map((c) => c.title)];
    const title =
      options.title ??
      annotations.title ??
      given(raw.title) ??
      given(raw.accTitle) ??
      (named.length > 0 ? `${named.slice(0, 3).join(" → ")} states` : "State diagram");
    const count = named.length;
    const description =
      given(raw.accDescr) ??
      `State diagram of ${count} state${count === 1 ? "" : "s"} and ${transitions.length} transition${transitions.length === 1 ? "" : "s"}.`;

    const allNodes = [...drawn, ...noteNodes];
    const bands = bandsFrom(annotations, { direction, nodes: allNodes, edges, clusters }, warnings);

    return {
      kind: "state",
      title,
      eyebrow: options.eyebrow ?? annotations.eyebrow ?? "State diagram · Arc Diagram",
      description,
      direction,
      nodes: withStages(allNodes, edges, bands),
      edges,
      clusters,
      ...(regions.length > 0 ? { regions } : {}),
      ...(bands.length > 0 ? { bands } : {}),
      warnings,
    };
  });
