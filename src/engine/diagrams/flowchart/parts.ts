import { around, boxOf, selectorOf, type DiagramNode, type DiagramParts } from "../shared/parts.ts";
import { shapeCornerRadius, type FlowchartLayout } from "./layout.ts";
import type { FlowchartModel, FlowShape } from "./model.ts";
import { clusterRadius } from "./view.ts";

const kindOf = (shape: FlowShape): DiagramNode["kind"] => (shape === "start" || shape === "end" || shape === "note" ? shape : "node");

/** The parts of a flowchart, state or class diagram. */
export const flowchartParts = (model: FlowchartModel, layout: FlowchartLayout): DiagramParts => ({
  layout: "graph",
  nodes: [
    ...layout.clusters.map((c) => ({
      id: c.cluster.id,
      label: c.cluster.title,
      kind: "group" as const,
      parent: c.cluster.parent,
      box: boxOf(c),
      radius: clusterRadius(model),
      selector: selectorOf(c.cluster.id, "data-cluster-id", "data-cluster-title"),
    })),
    ...layout.nodes.map((n) => ({
      id: n.node.id,
      label: n.node.label,
      kind: kindOf(n.node.shape),
      parent: n.node.cluster,
      box: boxOf(n),
      radius: shapeCornerRadius(n.node.shape, n.width, n.height),
      selector: selectorOf(n.node.id, "data-node-id"),
    })),
  ],
  edges: layout.edges
    .filter((e) => e.edge.stroke !== "invisible")
    .map((e) => ({
      index: e.edge.index,
      from: e.edge.from,
      to: e.edge.to,
      label: e.edge.label,
      box: around([...e.points, ...[e.label, e.startLabel, e.endLabel].filter((l) => l !== undefined)]),
      selector: [
        selectorOf(e.edge.index, "data-edge-index", "data-edge-label"),
        ...(e.startLabel !== undefined ? [selectorOf(`${e.edge.index}-start`, "data-edge-end")] : []),
        ...(e.endLabel !== undefined ? [selectorOf(`${e.edge.index}-end`, "data-edge-end")] : []),
      ].join(","),
    })),
});
