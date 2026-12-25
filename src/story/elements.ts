import type { ErEntity } from "../engine/diagrams/er/model.ts";
import type { FlowchartModel, FlowNode } from "../engine/diagrams/flowchart/model.ts";
import type { SequenceDiagramModel, SequenceStatement } from "../engine/diagrams/sequence/model.ts";
import type { RenderedDiagram, RenderedFallbackResult } from "../engine/pipeline.ts";

/** A diagram one of the curated renderers drew, so its parts can be told apart. */
export type CuratedDiagram = Exclude<RenderedDiagram, RenderedFallbackResult>;

export const isCurated = (d: RenderedDiagram): d is CuratedDiagram => d.kind !== "fallback";

/**
 * One part of a drawing, as `<kind>:<id>`: `node:API`, `edge:3`, `message:2`. Ids are the ones the
 * renderers put in the SVG, so a key finds the same part in the model and on the page.
 */
export type ElementKey = `${ElementKind}:${string}`;
export type ElementKind =
  | "node"
  | "member"
  | "edge"
  | "cluster"
  | "actor"
  | "message"
  | "note"
  | "fragment"
  | "entity"
  | "field"
  | "relationship";

export const keyOf = (kind: ElementKind, id: string | number): ElementKey => `${kind}:${id}`;

export const splitKey = (key: ElementKey): readonly [kind: ElementKind, id: string] => {
  const colon = key.indexOf(":");
  return [key.slice(0, colon) as ElementKind, key.slice(colon + 1)];
};

/** A row of a class or a table: `field:ORDER#2` is the third row under `ORDER`. */
export const rowKey = (kind: "member" | "field", owner: string, index: number): ElementKey => `${kind}:${owner}#${index}`;

/** Finds a part in a rendered SVG. A part can be drawn in pieces, such as a line and its label. */
export const elementsFor = (svg: ParentNode, key: ElementKey): ReadonlyArray<SVGGraphicsElement> => {
  const [kind, id] = splitKey(key);
  const all = (selector: string) => [...svg.querySelectorAll<SVGGraphicsElement>(selector)];
  const q = JSON.stringify(id);
  switch (kind) {
    case "node":
      return all(`[data-node-id=${q}]`);
    case "edge":
      return all(`path[data-edge-index=${q}], [data-edge-label=${q}], [data-edge-end^=${JSON.stringify(`${id}-`)}]`);
    case "cluster":
      return all(`[data-cluster-id=${q}], [data-cluster-title=${q}]`);
    case "actor":
      return all(`[data-actor-id=${q}], [data-lifeline=${q}], [data-activation=${q}]`);
    case "message":
      return all(`[data-message-line=${q}], [data-message-index=${q}]`);
    case "note":
      return all("[data-note]").slice(Number(id), Number(id) + 1);
    case "fragment":
      return [
        ...all("[data-fragment]").slice(Number(id), Number(id) + 1),
        ...all("[data-fragment-guards]").slice(Number(id), Number(id) + 1),
      ];
    case "entity":
      return all(`[data-entity-id=${q}]`);
    case "relationship":
      return all(`[data-relationship-index=${q}], [data-relationship-label=${q}]`);
    case "member":
    case "field": {
      const hash = id.lastIndexOf("#");
      const owner = JSON.stringify(id.slice(0, hash));
      const at = Number(id.slice(hash + 1));
      const rows = kind === "field" ? `[data-entity-id=${owner}] [data-field]` : `[data-node-id=${owner}] [data-member]`;
      return all(rows).slice(at, at + 1);
    }
  }
};

/** A name on one line: labels can hold line breaks. */
export const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, " ").trim();

const MARKER_NAMES: Readonly<Partial<Record<FlowNode["shape"], string>>> = {
  start: "Start",
  end: "End",
  bar: "the split",
  diamond: "the choice",
};

export const nodeName = (node: FlowNode | undefined, id: string): string => {
  if (node === undefined) return id;
  const label = oneLine(node.label);
  return label.length > 0 ? label : (MARKER_NAMES[node.shape] ?? id);
};

export const flowNamer = (model: FlowchartModel): ((id: string) => string) => {
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const clusters = new Map(model.clusters.map((c) => [c.id, c.title]));
  return (id) => (byId.has(id) ? nodeName(byId.get(id), id) : (clusters.get(id) ?? id));
};

export const entityName = (entities: ReadonlyArray<ErEntity>, id: string): string =>
  oneLine(entities.find((e) => e.id === id)?.label ?? id);

export const actorName = (model: SequenceDiagramModel, id: string): string =>
  oneLine(model.actors.find((a) => a.id === id)?.label ?? id);

/** Every statement in drawing order, a fragment before what it holds. */
export const flattenStatements = (statements: ReadonlyArray<SequenceStatement>): ReadonlyArray<SequenceStatement> =>
  statements.flatMap((s) => (s.kind === "fragment" ? [s, ...s.sections.flatMap((x) => flattenStatements(x.statements))] : [s]));
