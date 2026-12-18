import { extractArcAnnotations } from "./parser/annotations.ts";
import type { GraphEdgeStyle, GraphNodeShape } from "./diagrams/graph/model.ts";
import {
  parseFlowEdgeLine,
  parseFlowNodeToken,
  parseGraphModel,
  STATE_END_ID,
  STATE_START_ID,
} from "./diagrams/graph/parse.ts";

const formatFlowNodeToken = (id: string, label: string, shape: GraphNodeShape): string => {
  const clean = label.trim().length > 0 ? label.trim() : id;
  switch (shape) {
    case "rounded":
      return `${id}(${clean})`;
    case "stadium":
      return `${id}([${clean}])`;
    case "diamond":
      return `${id}{${clean}}`;
    case "database":
      return `${id}[(${clean})]`;
    case "circle":
      return `${id}((${clean}))`;
    case "rect":
    default:
      return `${id}[${clean}]`;
  }
};

const formatFlowEdgeLine = (
  indent: string,
  fromToken: string,
  toToken: string,
  style: GraphEdgeStyle,
  label: string,
): string => {
  const clean = label.trim();
  if (clean.length === 0) {
    return `${indent}${fromToken} ${style} ${toToken}`;
  }
  return `${indent}${fromToken} ${style}|${clean}| ${toToken}`;
};

const formatStateEndpoint = (id: string): string =>
  id === STATE_START_ID || id === STATE_END_ID ? "[*]" : id;

const formatStateEdgeLine = (
  indent: string,
  fromId: string,
  toId: string,
  label: string,
): string => {
  const clean = label.trim();
  const base = `${indent}${formatStateEndpoint(fromId)} --> ${formatStateEndpoint(toId)}`;
  return clean.length > 0 ? `${base}: ${clean}` : base;
};

const findNextGraphNodeId = (existingIds: ReadonlySet<string>, prefix: string): string => {
  let n = 1;
  while (existingIds.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};

/**
 * Adds a new node (Flowchart) or state (State diagram) cleanly to Mermaid source.
 */
export const addGraphNode = (
  source: string,
): { readonly source: string; readonly nodeId: string; readonly line: number } => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return { source, nodeId: "", line: 1 };

  const existingIds = new Set(model.nodes.map((n) => n.id));
  const lines = source.split(/\r?\n/);
  let insertAt = lines.length;
  while (insertAt > 0 && (lines[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }

  if (model.kind === "flowchart") {
    const id = findNextGraphNodeId(existingIds, "Step");
    const lastNonSpecial = model.nodes[model.nodes.length - 1];
    const lineText =
      lastNonSpecial !== undefined
        ? `  ${lastNonSpecial.id} --> ${id}[New Step]`
        : `  ${id}[New Step]`;
    lines.splice(insertAt, 0, lineText);
    return { source: lines.join("\n"), nodeId: id, line: insertAt + 1 };
  }

  // State diagram
  const id = findNextGraphNodeId(existingIds, "State");
  const lastState = [...model.nodes]
    .reverse()
    .find((n) => n.id !== STATE_START_ID && n.id !== STATE_END_ID);
  const lineText =
    lastState !== undefined ? `  ${lastState.id} --> ${id}: next` : `  [*] --> ${id}`;
  lines.splice(insertAt, 0, lineText);
  return { source: lines.join("\n"), nodeId: id, line: insertAt + 1 };
};

/**
 * Renames a Flowchart node label or State diagram state label in Mermaid source.
 */
export const renameGraphNode = (source: string, nodeId: string, newLabel: string): string => {
  const clean = newLabel.trim();
  if (clean.length === 0 || nodeId === STATE_START_ID || nodeId === STATE_END_ID) return source;
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return source;
  const node = model.nodes.find((n) => n.id === nodeId);
  if (node === undefined) return source;

  const lines = source.split(/\r?\n/);

  if (model.kind === "flowchart") {
    const formatted = formatFlowNodeToken(nodeId, clean, node.shape);
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i] ?? "";
      const edge = parseFlowEdgeLine(raw);
      if (edge !== undefined) {
        const fromTok = parseFlowNodeToken(edge.fromToken);
        const toTok = parseFlowNodeToken(edge.toToken);
        if (fromTok?.id === nodeId && (fromTok.label !== undefined || i + 1 === node.line)) {
          lines[i] = formatFlowEdgeLine(edge.indent, formatted, edge.toToken, edge.style, edge.label);
          return lines.join("\n");
        }
        if (toTok?.id === nodeId && (toTok.label !== undefined || i + 1 === node.line)) {
          lines[i] = formatFlowEdgeLine(edge.indent, edge.fromToken, formatted, edge.style, edge.label);
          return lines.join("\n");
        }
      }
      const standalone = parseFlowNodeToken(raw.trim());
      if (standalone?.id === nodeId) {
        const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";
        lines[i] = `${indent}${formatted}`;
        return lines.join("\n");
      }
    }
    return source;
  }

  // State diagram: update existing `state "..." as Id` or insert one right after header
  const aliasRe = new RegExp(`^(\\s*)state\\s+"[^"]*"\\s+as\\s+${nodeId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  for (let i = 0; i < lines.length; i++) {
    const m = aliasRe.exec(lines[i] ?? "");
    if (m !== null) {
      lines[i] = `${m[1] ?? "  "}state "${clean}" as ${nodeId}`;
      return lines.join("\n");
    }
  }
  const headerIdx = lines.findIndex((l) => /^\s*stateDiagram(?:-v2)?\b/i.test(l));
  lines.splice(headerIdx >= 0 ? headerIdx + 1 : 0, 0, `  state "${clean}" as ${nodeId}`);
  return lines.join("\n");
};

/**
 * Changes a Flowchart node's shape (`rect`, `rounded`, `stadium`, `diamond`, `database`) in Mermaid source.
 */
export const setGraphNodeShape = (
  source: string,
  nodeId: string,
  shape: GraphNodeShape,
): string => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined || model.kind !== "flowchart") return source;
  const node = model.nodes.find((n) => n.id === nodeId);
  if (node === undefined) return source;

  const formatted = formatFlowNodeToken(nodeId, node.label, shape);
  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const edge = parseFlowEdgeLine(raw);
    if (edge !== undefined) {
      const fromTok = parseFlowNodeToken(edge.fromToken);
      const toTok = parseFlowNodeToken(edge.toToken);
      if (fromTok?.id === nodeId && (fromTok.label !== undefined || i + 1 === node.line)) {
        lines[i] = formatFlowEdgeLine(edge.indent, formatted, edge.toToken, edge.style, edge.label);
        return lines.join("\n");
      }
      if (toTok?.id === nodeId && (toTok.label !== undefined || i + 1 === node.line)) {
        lines[i] = formatFlowEdgeLine(edge.indent, edge.fromToken, formatted, edge.style, edge.label);
        return lines.join("\n");
      }
    }
    const standalone = parseFlowNodeToken(raw.trim());
    if (standalone?.id === nodeId) {
      const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";
      lines[i] = `${indent}${formatted}`;
      return lines.join("\n");
    }
  }
  return source;
};

/**
 * Saves a dragged node position cleanly via `%% @arc node <id> x=... y=...`.
 */
export const setGraphNodePosition = (
  source: string,
  nodeId: string,
  x: number,
  y: number,
): string => {
  const lines = source.split(/\r?\n/);
  const rx = Math.max(16, Math.round(x));
  const ry = Math.max(16, Math.round(y));
  const lineText = `  %% @arc node ${nodeId} x=${rx} y=${ry}`;
  const escaped = nodeId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactRe = new RegExp(`^\\s*%%\\s*@arc\\s+node\\s+${escaped}\\s+`, "i");

  for (let i = 0; i < lines.length; i++) {
    if (exactRe.test(lines[i] ?? "")) {
      lines[i] = lineText;
      return lines.join("\n");
    }
  }

  let insertAt = 1;
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] ?? "").trim();
    if (/^(?:flowchart|graph|stateDiagram)/i.test(t) || /^%%\s*@arc\b/i.test(t)) {
      insertAt = i + 1;
    }
  }
  lines.splice(insertAt, 0, lineText);
  return lines.join("\n");
};

/**
 * Removes all `%% @arc node ...` position overrides so the graph snaps back to auto-layout.
 */
export const clearGraphNodePositions = (source: string): string => {
  const lines = source.split(/\r?\n/);
  const filtered = lines.filter((l) => !/^\s*%%\s*@arc\s+node\s+/i.test(l));
  return filtered.length === lines.length ? source : filtered.join("\n");
};

/**
 * Deletes a node and any edges referencing it from a Flowchart or State diagram.
 */
export const deleteGraphNode = (source: string, nodeId: string): string => {
  if (nodeId === STATE_START_ID || nodeId === STATE_END_ID) return source;
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return source;

  const escaped = nodeId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const posRe = new RegExp(`^\\s*%%\\s*@arc\\s+node\\s+${escaped}\\s+`, "i");
  const stateAliasRe = new RegExp(`^\\s*state\\s+"[^"]*"\\s+as\\s+${escaped}\\s*$`, "i");
  const stateBareRe = new RegExp(`^\\s*state\\s+${escaped}\\s*$`, "i");

  const lines = source.split(/\r?\n/);
  const out: Array<string> = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (posRe.test(raw)) continue;

    if (model.kind === "flowchart") {
      const edge = parseFlowEdgeLine(raw);
      if (edge !== undefined) {
        const fromTok = parseFlowNodeToken(edge.fromToken);
        const toTok = parseFlowNodeToken(edge.toToken);
        if (fromTok?.id === nodeId || toTok?.id === nodeId) {
          // Preserve the OTHER node's explicit label/shape if it was only declared on this edge
          const survivor = fromTok?.id === nodeId ? toTok : fromTok;
          const survivorToken = fromTok?.id === nodeId ? edge.toToken : edge.fromToken;
          if (survivor !== undefined && survivor.label !== undefined) {
            out.push(`${edge.indent}${survivorToken}`);
          }
          continue;
        }
      }
      const standalone = parseFlowNodeToken(raw.trim());
      if (standalone?.id === nodeId) continue;
      out.push(raw);
    } else {
      if (stateAliasRe.test(raw) || stateBareRe.test(raw)) continue;
      const edge = model.edges.find((e) => e.line === i + 1);
      if (edge !== undefined && (edge.from === nodeId || edge.to === nodeId)) continue;
      out.push(raw);
    }
  }

  return out.join("\n");
};

/**
 * Inserts a new edge between two nodes in a Flowchart or State diagram.
 */
export const insertGraphEdge = (
  source: string,
  fromId: string,
  toId: string,
  style: GraphEdgeStyle = "-->",
  label = "",
): { readonly source: string; readonly insertedIndex: number; readonly line: number } => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return { source, insertedIndex: 1, line: 1 };

  const lines = source.split(/\r?\n/);
  let insertAt = lines.length;
  while (insertAt > 0 && (lines[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }

  const lineText =
    model.kind === "flowchart"
      ? formatFlowEdgeLine("  ", fromId, toId, style, label)
      : formatStateEdgeLine("  ", fromId, toId, label);

  lines.splice(insertAt, 0, lineText);
  return {
    source: lines.join("\n"),
    insertedIndex: model.edges.length + 1,
    line: insertAt + 1,
  };
};

/**
 * Updates an edge's label by 1-based edge index.
 */
export const renameGraphEdge = (source: string, edgeIndex: number, newLabel: string): string => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return source;
  const edge = model.edges.find((e) => e.index === edgeIndex);
  if (edge === undefined) return source;

  const lines = source.split(/\r?\n/);
  const raw = lines[edge.line - 1] ?? "";
  const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";

  if (model.kind === "flowchart") {
    const parsed = parseFlowEdgeLine(raw);
    if (parsed === undefined) return source;
    lines[edge.line - 1] = formatFlowEdgeLine(
      parsed.indent,
      parsed.fromToken,
      parsed.toToken,
      parsed.style,
      newLabel,
    );
    return lines.join("\n");
  }

  lines[edge.line - 1] = formatStateEdgeLine(indent, edge.from, edge.to, newLabel);
  return lines.join("\n");
};

/**
 * Changes a Flowchart edge's operator (`-->`, `-.->`, `==>`, `<-->`) by 1-based edge index.
 */
export const setGraphEdgeStyle = (
  source: string,
  edgeIndex: number,
  style: GraphEdgeStyle,
): string => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined || model.kind !== "flowchart") return source;
  const edge = model.edges.find((e) => e.index === edgeIndex);
  if (edge === undefined) return source;

  const lines = source.split(/\r?\n/);
  const parsed = parseFlowEdgeLine(lines[edge.line - 1] ?? "");
  if (parsed === undefined) return source;
  lines[edge.line - 1] = formatFlowEdgeLine(
    parsed.indent,
    parsed.fromToken,
    parsed.toToken,
    style,
    parsed.label,
  );
  return lines.join("\n");
};

/**
 * Retargets either the `from` or `to` endpoint of a Flowchart/State edge to another node ID.
 */
export const retargetGraphEdgeEndpoint = (
  source: string,
  edgeIndex: number,
  end: "from" | "to",
  newNodeId: string,
): string => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return source;
  const edge = model.edges.find((e) => e.index === edgeIndex);
  if (edge === undefined) return source;
  if (end === "from" && edge.from === newNodeId) return source;
  if (end === "to" && edge.to === newNodeId) return source;

  const lines = source.split(/\r?\n/);
  const raw = lines[edge.line - 1] ?? "";
  const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";

  if (model.kind === "flowchart") {
    const parsed = parseFlowEdgeLine(raw);
    if (parsed === undefined) return source;
    const oldToken = end === "from" ? parsed.fromToken : parsed.toToken;
    const oldParsed = parseFlowNodeToken(oldToken);
    const nextFrom = end === "from" ? newNodeId : parsed.fromToken;
    const nextTo = end === "to" ? newNodeId : parsed.toToken;
    lines[edge.line - 1] = formatFlowEdgeLine(
      parsed.indent,
      nextFrom,
      nextTo,
      parsed.style,
      parsed.label,
    );
    // Preserve the detached node's inline label/shape if it had one on this line
    if (oldParsed !== undefined && oldParsed.label !== undefined) {
      lines.splice(edge.line - 1, 0, `${parsed.indent}${oldToken}`);
    }
    return lines.join("\n");
  }

  const nextFrom = end === "from" ? newNodeId : edge.from;
  const nextTo = end === "to" ? newNodeId : edge.to;
  lines[edge.line - 1] = formatStateEdgeLine(indent, nextFrom, nextTo, edge.label);
  return lines.join("\n");
};

/**
 * Reverses a Flowchart or State edge direction in-place.
 */
export const reverseGraphEdge = (source: string, edgeIndex: number): string => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return source;
  const edge = model.edges.find((e) => e.index === edgeIndex);
  if (edge === undefined) return source;

  const lines = source.split(/\r?\n/);
  const raw = lines[edge.line - 1] ?? "";
  const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";

  if (model.kind === "flowchart") {
    const parsed = parseFlowEdgeLine(raw);
    if (parsed === undefined) return source;
    lines[edge.line - 1] = formatFlowEdgeLine(
      parsed.indent,
      parsed.toToken,
      parsed.fromToken,
      parsed.style,
      parsed.label,
    );
    return lines.join("\n");
  }

  lines[edge.line - 1] = formatStateEdgeLine(indent, edge.to, edge.from, edge.label);
  return lines.join("\n");
};

/**
 * Deletes an edge line by 1-based edge index (preserving inline Flowchart node declarations).
 */
export const deleteGraphEdge = (source: string, edgeIndex: number): string => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return source;
  const edge = model.edges.find((e) => e.index === edgeIndex);
  if (edge === undefined) return source;

  const lines = source.split(/\r?\n/);
  if (model.kind === "flowchart") {
    const parsed = parseFlowEdgeLine(lines[edge.line - 1] ?? "");
    const preserved: Array<string> = [];
    if (parsed !== undefined) {
      const f = parseFlowNodeToken(parsed.fromToken);
      const t = parseFlowNodeToken(parsed.toToken);
      if (f?.label !== undefined) preserved.push(`${parsed.indent}${parsed.fromToken}`);
      if (t?.label !== undefined && t.id !== f?.id) {
        preserved.push(`${parsed.indent}${parsed.toToken}`);
      }
    }
    lines.splice(edge.line - 1, 1, ...preserved);
    return lines.join("\n");
  }

  lines.splice(edge.line - 1, 1);
  return lines.join("\n");
};

export type SyncedGraphElement =
  | { readonly kind: "graph-node"; readonly nodeId: string; readonly line: number }
  | { readonly kind: "graph-edge"; readonly edgeIndex: number; readonly line: number };

export const findGraphElementAtLine = (
  source: string,
  line: number,
): SyncedGraphElement | undefined => {
  const model = parseGraphModel(source, extractArcAnnotations(source));
  if (model === undefined) return undefined;
  const edge = model.edges.find((e) => e.line === line);
  if (edge !== undefined) return { kind: "graph-edge", edgeIndex: edge.index, line };
  const node = model.nodes.find((n) => n.line === line);
  if (node !== undefined) return { kind: "graph-node", nodeId: node.id, line };
  return undefined;
};
