export type GraphKind = "flowchart" | "state";

export type GraphDirection = "TD" | "LR" | "BT" | "RL";

export type GraphNodeShape =
  | "rect"
  | "rounded"
  | "stadium"
  | "diamond"
  | "database"
  | "circle"
  | "start"
  | "end";

export type GraphEdgeStyle = "-->" | "-.->" | "==>" | "---" | "<-->";

export const GRAPH_NODE_SHAPES: ReadonlyArray<{
  readonly shape: Exclude<GraphNodeShape, "start" | "end" | "circle">;
  readonly label: string;
}> = [
  { shape: "rect", label: "Rect" },
  { shape: "rounded", label: "Rounded" },
  { shape: "stadium", label: "Pill" },
  { shape: "diamond", label: "Decision" },
  { shape: "database", label: "Store" },
];

export const GRAPH_EDGE_STYLES: ReadonlyArray<{
  readonly style: GraphEdgeStyle;
  readonly label: string;
}> = [
  { style: "-->", label: "Solid" },
  { style: "-.->", label: "Dashed" },
  { style: "==>", label: "Thick" },
  { style: "<-->", label: "Both" },
];

export interface GraphNodePositionOverride {
  readonly x: number;
  readonly y: number;
}

export interface GraphNode {
  readonly id: string;
  readonly label: string;
  readonly shape: GraphNodeShape;
  readonly line: number;
  readonly pos?: GraphNodePositionOverride | undefined;
}

export interface GraphEdge {
  readonly index: number; // 1-based edge index
  readonly from: string;
  readonly to: string;
  readonly style: GraphEdgeStyle;
  readonly label: string;
  readonly line: number;
}

export interface GraphDiagramModel {
  readonly kind: GraphKind;
  readonly direction: GraphDirection;
  readonly title: string;
  readonly nodes: ReadonlyArray<GraphNode>;
  readonly edges: ReadonlyArray<GraphEdge>;
}
