import type { ArcAnnotations } from "../../parser/annotations.ts";
import type {
  GraphDiagramModel,
  GraphDirection,
  GraphEdge,
  GraphEdgeStyle,
  GraphNode,
  GraphNodePositionOverride,
  GraphNodeShape,
} from "./model.ts";

export const STATE_START_ID = "__start__";
export const STATE_END_ID = "__end__";

const NODE_POS_RE = /^\s*%%\s*@arc\s+node\s+([^\s]+)\s+(.+)$/i;
const FLOW_HEADER_RE = /^\s*(?:flowchart|graph)\s+(TD|TB|LR|BT|RL)\b/i;
const STATE_HEADER_RE = /^\s*stateDiagram(?:-v2)?\b/i;

const NODE_ID_PAT = "[A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*";

const parseNodePositions = (source: string): ReadonlyMap<string, GraphNodePositionOverride> => {
  const map = new Map<string, GraphNodePositionOverride>();
  const kvRe = /([a-zA-Z0-9_-]+)=([-+]?\d+(?:\.\d+)?)/g;
  for (const raw of source.split(/\r?\n/)) {
    const m = NODE_POS_RE.exec(raw);
    if (m === null || m[1] === undefined || m[2] === undefined) continue;
    let x: number | undefined;
    let y: number | undefined;
    for (const kv of m[2].matchAll(kvRe)) {
      const k = kv[1]?.toLowerCase();
      const v = Number(kv[2]);
      if (!Number.isFinite(v)) continue;
      if (k === "x") x = v;
      if (k === "y") y = v;
    }
    if (x !== undefined && y !== undefined) {
      map.set(m[1], { x, y });
    }
  }
  return map;
};

interface ParsedFlowNodeToken {
  readonly id: string;
  readonly label?: string | undefined;
  readonly shape?: GraphNodeShape | undefined;
}

const stripQuotes = (s: string): string => {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
};

export const parseFlowNodeToken = (rawToken: string): ParsedFlowNodeToken | undefined => {
  const t = rawToken.trim();
  if (t.length === 0) return undefined;

  const patterns: ReadonlyArray<readonly [RegExp, GraphNodeShape]> = [
    [new RegExp(`^(${NODE_ID_PAT})\\(\\((.+?)\\)\\)$`), "circle"],
    [new RegExp(`^(${NODE_ID_PAT})\\(\\[(.+?)\\]\\)$`), "stadium"],
    [new RegExp(`^(${NODE_ID_PAT})\\[\\((.+?)\\)\\]$`), "database"],
    [new RegExp(`^(${NODE_ID_PAT})\\{\\{(.+?)\\}\\}$`), "diamond"],
    [new RegExp(`^(${NODE_ID_PAT})\\{(.+?)\\}$`), "diamond"],
    [new RegExp(`^(${NODE_ID_PAT})\\[(.+?)\\]$`), "rect"],
    [new RegExp(`^(${NODE_ID_PAT})\\((.+?)\\)$`), "rounded"],
  ];

  for (const [re, shape] of patterns) {
    const m = re.exec(t);
    if (m !== null && m[1] !== undefined && m[2] !== undefined) {
      return { id: m[1], label: stripQuotes(m[2]), shape };
    }
  }

  const bare = new RegExp(`^(${NODE_ID_PAT})$`).exec(t);
  if (bare !== null && bare[1] !== undefined) {
    return { id: bare[1] };
  }

  return undefined;
};

const normalizeEdgeOp = (rawOp: string): GraphEdgeStyle => {
  const s = rawOp.trim();
  if (s.includes("<") && s.includes(">")) return "<-->";
  if (s.includes(".")) return "-.->";
  if (s.includes("=")) return "==>";
  if (!s.includes(">")) return "---";
  return "-->";
};

export interface ParsedFlowEdgeLine {
  readonly indent: string;
  readonly fromToken: string;
  readonly toToken: string;
  readonly style: GraphEdgeStyle;
  readonly label: string;
}

/**
 * Parses a single Mermaid flowchart edge line in any of the common forms:
 * - `A --> B`
 * - `A -->|label| B`
 * - `A -- label --> B`
 * - `A -. label .-> B`
 * - `A == label ==> B`
 * - `A -.->|label| B` / `A ==>|label| B` / `A <-->|label| B`
 */
export const parseFlowEdgeLine = (rawLine: string): ParsedFlowEdgeLine | undefined => {
  const indent = /^(\s*)/.exec(rawLine)?.[1] ?? "";
  const trimmed = rawLine.trim();
  if (trimmed.length === 0 || trimmed.startsWith("%%")) return undefined;

  // 1. Inline text arrows: `-- label -->`, `-. label .->`, `== label ==>`
  const inlineTextPatterns: ReadonlyArray<readonly [RegExp, GraphEdgeStyle]> = [
    [/^(.+?)\s+--\s+([^->][^|]*?)\s+-->\s+(.+)$/, "-->"],
    [/^(.+?)\s+-\.\s+([^|]*?)\s+\.->\s+(.+)$/, "-.->"],
    [/^(.+?)\s+==\s+([^|]*?)\s+==>\s+(.+)$/, "==>"],
  ];
  for (const [re, style] of inlineTextPatterns) {
    const m = re.exec(trimmed);
    if (m !== null && m[1] && m[2] !== undefined && m[3]) {
      const fromParsed = parseFlowNodeToken(m[1]);
      const toParsed = parseFlowNodeToken(m[3]);
      if (fromParsed !== undefined && toParsed !== undefined) {
        return {
          indent,
          fromToken: m[1].trim(),
          toToken: m[3].trim(),
          style,
          label: stripQuotes(m[2]),
        };
      }
    }
  }

  // 2. Pipe-labeled or unlabeled arrows: `-->`, `-.->`, `==>`, `<-->`, `---`
  const opRe = /^(.+?)\s*(<-->|-\.->|==>|-->|---)\s*(?:\|([^|]*)\|)?\s*(.+)$/;
  const m = opRe.exec(trimmed);
  if (m !== null && m[1] && m[2] && m[4]) {
    const fromParsed = parseFlowNodeToken(m[1]);
    const toParsed = parseFlowNodeToken(m[4]);
    if (fromParsed !== undefined && toParsed !== undefined) {
      return {
        indent,
        fromToken: m[1].trim(),
        toToken: m[4].trim(),
        style: normalizeEdgeOp(m[2]),
        label: stripQuotes(m[3] ?? ""),
      };
    }
  }

  return undefined;
};

/**
 * Parses a Mermaid `flowchart` or `graph` diagram into a curated interactive GraphDiagramModel.
 * Returns `undefined` for unsupported constructs (e.g. nested subgraphs or chained multi-hop edges)
 * so the pipeline cleanly falls back to mermaid.js.
 */
export const parseFlowchartModel = (
  source: string,
  annotations: ArcAnnotations,
): GraphDiagramModel | undefined => {
  const lines = source.split(/\r?\n/);
  let direction: GraphDirection | undefined;

  for (const raw of lines) {
    const t = raw.trim();
    if (t.length === 0 || t.startsWith("%%")) continue;
    const hm = FLOW_HEADER_RE.exec(t);
    if (hm !== null && hm[1] !== undefined) {
      const rawDir = hm[1].toUpperCase();
      direction = rawDir === "TB" ? "TD" : (rawDir as GraphDirection);
      break;
    }
    return undefined;
  }
  if (direction === undefined) return undefined;

  const posMap = parseNodePositions(source);
  const nodeMap = new Map<
    string,
    { label: string; shape: GraphNodeShape; line: number; hasExplicitLabel: boolean }
  >();
  const nodeOrder: Array<string> = [];
  const edges: Array<GraphEdge> = [];

  const upsertNode = (tok: ParsedFlowNodeToken, lineNo: number) => {
    const existing = nodeMap.get(tok.id);
    if (existing === undefined) {
      nodeMap.set(tok.id, {
        label: tok.label ?? tok.id,
        shape: tok.shape ?? "rect",
        line: lineNo,
        hasExplicitLabel: tok.label !== undefined,
      });
      nodeOrder.push(tok.id);
    } else if (tok.label !== undefined && !existing.hasExplicitLabel) {
      existing.label = tok.label;
      existing.shape = tok.shape ?? existing.shape;
      existing.line = lineNo;
      existing.hasExplicitLabel = true;
    } else if (tok.shape !== undefined && existing.shape === "rect") {
      existing.shape = tok.shape;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    const lineNo = i + 1;
    if (trimmed.length === 0 || trimmed.startsWith("%%") || FLOW_HEADER_RE.test(trimmed)) {
      continue;
    }
    // Unsupported flowchart directives fall back cleanly to mermaid.js
    if (/^(subgraph|classDef|class|style|linkStyle|click)\b/i.test(trimmed)) {
      return undefined;
    }

    const edge = parseFlowEdgeLine(raw);
    if (edge !== undefined) {
      const fromTok = parseFlowNodeToken(edge.fromToken);
      const toTok = parseFlowNodeToken(edge.toToken);
      if (fromTok === undefined || toTok === undefined) return undefined;
      upsertNode(fromTok, lineNo);
      upsertNode(toTok, lineNo);
      edges.push({
        index: edges.length + 1,
        from: fromTok.id,
        to: toTok.id,
        style: edge.style,
        label: edge.label,
        line: lineNo,
      });
      continue;
    }

    const standalone = parseFlowNodeToken(trimmed);
    if (standalone !== undefined) {
      upsertNode(standalone, lineNo);
      continue;
    }

    // Any unrecognized flowchart construct falls back safely to mermaid.js
    return undefined;
  }

  if (nodeOrder.length === 0) return undefined;

  const nodes: Array<GraphNode> = nodeOrder.map((id) => {
    const info = nodeMap.get(id)!;
    const pos = posMap.get(id);
    return {
      id,
      label: info.label,
      shape: info.shape,
      line: info.line,
      ...(pos !== undefined ? { pos } : {}),
    };
  });

  return {
    kind: "flowchart",
    direction,
    title: annotations.title ?? "Flowchart",
    nodes,
    edges,
  };
};

/**
 * Parses a Mermaid `stateDiagram-v2` / `stateDiagram` into a curated interactive GraphDiagramModel.
 * Returns `undefined` for composite nested states (`state Foo { ... }`) so mermaid.js handles them.
 */
export const parseStateDiagramModel = (
  source: string,
  annotations: ArcAnnotations,
): GraphDiagramModel | undefined => {
  const lines = source.split(/\r?\n/);
  let isState = false;
  let direction: GraphDirection = "TD";

  for (const raw of lines) {
    const t = raw.trim();
    if (t.length === 0 || t.startsWith("%%")) continue;
    if (STATE_HEADER_RE.test(t)) {
      isState = true;
      break;
    }
    return undefined;
  }
  if (!isState) return undefined;

  const posMap = parseNodePositions(source);
  const nodeMap = new Map<string, { label: string; shape: GraphNodeShape; line: number }>();
  const nodeOrder: Array<string> = [];
  const edges: Array<GraphEdge> = [];

  const ensureNode = (id: string, shape: GraphNodeShape, lineNo: number, label?: string) => {
    const existing = nodeMap.get(id);
    if (existing === undefined) {
      nodeMap.set(id, {
        label: label ?? (id === STATE_START_ID ? "Start" : id === STATE_END_ID ? "End" : id),
        shape,
        line: lineNo,
      });
      nodeOrder.push(id);
    } else if (label !== undefined) {
      existing.label = label;
      existing.line = lineNo;
    }
  };

  const transRe = /^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/;
  const aliasRe = /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)\s*$/i;
  const descRe = /^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/;
  const dirRe = /^direction\s+(TD|TB|LR|BT|RL)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    const lineNo = i + 1;
    if (trimmed.length === 0 || trimmed.startsWith("%%") || STATE_HEADER_RE.test(trimmed)) {
      continue;
    }
    if (trimmed.includes("{") || trimmed === "}" || /^note\b/i.test(trimmed) || /^--$/.test(trimmed)) {
      return undefined;
    }

    const dm = dirRe.exec(trimmed);
    if (dm !== null && dm[1] !== undefined) {
      const d = dm[1].toUpperCase();
      direction = d === "TB" ? "TD" : (d as GraphDirection);
      continue;
    }

    const am = aliasRe.exec(trimmed);
    if (am !== null && am[1] !== undefined && am[2] !== undefined) {
      ensureNode(am[2], "rounded", lineNo, am[1].trim());
      continue;
    }

    const tm = transRe.exec(trimmed);
    if (tm !== null && tm[1] !== undefined && tm[2] !== undefined) {
      const fromId = tm[1] === "[*]" ? STATE_START_ID : tm[1];
      const toId = tm[2] === "[*]" ? STATE_END_ID : tm[2];
      ensureNode(fromId, fromId === STATE_START_ID ? "start" : "rounded", lineNo);
      ensureNode(toId, toId === STATE_END_ID ? "end" : "rounded", lineNo);
      edges.push({
        index: edges.length + 1,
        from: fromId,
        to: toId,
        style: "-->",
        label: (tm[3] ?? "").trim(),
        line: lineNo,
      });
      continue;
    }

    const dsc = descRe.exec(trimmed);
    if (dsc !== null && dsc[1] !== undefined && dsc[2] !== undefined) {
      ensureNode(dsc[1], "rounded", lineNo, dsc[2].trim());
      continue;
    }

    const bareState = /^state\s+([A-Za-z0-9_.-]+)\s*$/i.exec(trimmed);
    if (bareState !== null && bareState[1] !== undefined) {
      ensureNode(bareState[1], "rounded", lineNo);
      continue;
    }

    return undefined;
  }

  if (nodeOrder.length === 0) return undefined;

  const nodes: Array<GraphNode> = nodeOrder.map((id) => {
    const info = nodeMap.get(id)!;
    const pos = posMap.get(id);
    return {
      id,
      label: info.label,
      shape: info.shape,
      line: info.line,
      ...(pos !== undefined ? { pos } : {}),
    };
  });

  return {
    kind: "state",
    direction,
    title: annotations.title ?? "State Diagram",
    nodes,
    edges,
  };
};

export const parseGraphModel = (
  source: string,
  annotations: ArcAnnotations,
): GraphDiagramModel | undefined =>
  parseFlowchartModel(source, annotations) ?? parseStateDiagramModel(source, annotations);
