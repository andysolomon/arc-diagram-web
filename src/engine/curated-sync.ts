import type { ErModel, ErRelationship } from "./diagrams/er/model.ts";
import type { FlowEdge, FlowchartModel } from "./diagrams/flowchart/model.ts";
import type { ActorRole } from "./themes.ts";

export type FlowEdgeStyleOp = "-->" | "-.->" | "==>" | "---" | "<-->";

export const FLOW_EDGE_STYLES: ReadonlyArray<{
  readonly style: FlowEdgeStyleOp;
  readonly label: string;
}> = [
  { style: "-->", label: "Arrow" },
  { style: "-.->", label: "Dotted" },
  { style: "==>", label: "Thick" },
  { style: "---", label: "Line" },
  { style: "<-->", label: "Bidirectional" },
];

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const findArcAnnotationInsertIndex = (lines: ReadonlyArray<string>): number => {
  let insertAt = 1;
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] ?? "").trim();
    if (
      /^(?:flowchart|graph|stateDiagram(?:-v2)?|erDiagram)\b/i.test(t) ||
      /^%%\s*@arc\b/i.test(t)
    ) {
      insertAt = i + 1;
    }
  }
  return Math.min(insertAt, lines.length);
};

/* ============================================================================
 * SHARED %% @arc SEMANTIC ANNOTATION MUTATIONS (Flowchart, State, ER)
 * ============================================================================ */

/**
 * Sets or updates `%% @arc node <id> role=<role>` while preserving any `tag=` or `sub=` hints.
 */
export const setCuratedNodeRole = (
  source: string,
  nodeId: string,
  role: ActorRole,
): string => {
  const lines = source.split(/\r?\n/);
  const nodeRe = new RegExp(`^(\\s*%%\\s*@arc\\s+node\\s+${escapeRegex(nodeId)})(\\s+.*)?$`, "i");

  for (let i = 0; i < lines.length; i++) {
    const m = nodeRe.exec(lines[i] ?? "");
    if (m !== null) {
      const prefix = m[1]!;
      const rest = (m[2] ?? "").trim();
      if (/\brole=\S+/i.test(rest)) {
        lines[i] = `${prefix} ${rest.replace(/\brole=\S+/i, `role=${role}`)}`;
      } else {
        lines[i] = rest.length > 0 ? `${prefix} role=${role} ${rest}` : `${prefix} role=${role}`;
      }
      return lines.join("\n");
    }
  }

  const insertAt = findArcAnnotationInsertIndex(lines);
  lines.splice(insertAt, 0, `  %% @arc node ${nodeId} role=${role}`);
  return lines.join("\n");
};

/**
 * Toggles a node/entity id in `%% @arc focal-node: ...`.
 * Also clears an explicit `role=focal` on `%% @arc node <id>` when toggling off.
 */
export const toggleCuratedFocalNode = (source: string, nodeId: string): string => {
  const lines = source.split(/\r?\n/);
  const focalLineIdx = lines.findIndex((l) => /^\s*%%\s*@arc\s+focal-nodes?\s*:/i.test(l));
  const nodeRoleFocalRe = new RegExp(
    `^(\\s*%%\\s*@arc\\s+node\\s+${escapeRegex(nodeId)}\\s+.*?)\\brole=focal\\b(.*)$`,
    "i",
  );

  let hadExplicitFocalRole = false;
  for (let i = 0; i < lines.length; i++) {
    const m = nodeRoleFocalRe.exec(lines[i] ?? "");
    if (m !== null) {
      hadExplicitFocalRole = true;
      const cleaned = `${m[1]}${m[2]}`.replace(/\s{2,}/g, " ").trimEnd();
      if (/^\s*%%\s*@arc\s+node\s+\S+\s*$/i.test(cleaned)) {
        lines.splice(i, 1);
      } else {
        lines[i] = cleaned;
      }
      break;
    }
  }

  const adjustedFocalIdx = lines.findIndex((l) => /^\s*%%\s*@arc\s+focal-nodes?\s*:/i.test(l));
  if (adjustedFocalIdx >= 0) {
    const raw = lines[adjustedFocalIdx]!;
    const colon = raw.indexOf(":");
    const ids = raw
      .slice(colon + 1)
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const hasId = ids.includes(nodeId);
    const nextIds = hasId
      ? ids.filter((id) => id !== nodeId)
      : hadExplicitFocalRole
        ? ids
        : [...ids, nodeId];
    if (nextIds.length === 0) {
      lines.splice(adjustedFocalIdx, 1);
    } else {
      const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";
      lines[adjustedFocalIdx] = `${indent}%% @arc focal-node: ${nextIds.join(", ")}`;
    }
    return lines.join("\n");
  }

  if (hadExplicitFocalRole) {
    return lines.join("\n");
  }

  if (focalLineIdx === -1) {
    const insertAt = findArcAnnotationInsertIndex(lines);
    lines.splice(insertAt, 0, `  %% @arc focal-node: ${nodeId}`);
  }
  return lines.join("\n");
};

const edgeMatchesPair = (
  entry: { readonly from: string; readonly to: string },
  from: string,
  to: string,
  undirected: boolean,
): boolean =>
  (entry.from === from && entry.to === to) ||
  (undirected && entry.from === to && entry.to === from);

/**
 * Toggles an edge/relationship pair in `%% @arc focal-edge: From->To`.
 */
export const toggleCuratedFocalEdge = (
  source: string,
  from: string,
  to: string,
  undirected = false,
): string => {
  const lines = source.split(/\r?\n/);
  const focalIdx = lines.findIndex((l) => /^\s*%%\s*@arc\s+focal-edges?\s*:/i.test(l));

  if (focalIdx >= 0) {
    const raw = lines[focalIdx]!;
    const colon = raw.indexOf(":");
    const parts = raw
      .slice(colon + 1)
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const parsed = parts
      .map((p) => {
        const m = /^\s*([^\s>]+?)\s*[-.=]+>\s*([^\s>]+)\s*$/.exec(p);
        return m !== null && m[1] !== undefined && m[2] !== undefined
          ? { raw: p, from: m[1], to: m[2] }
          : undefined;
      })
      .filter((x): x is { readonly raw: string; readonly from: string; readonly to: string } => x !== undefined);

    const exists = parsed.some((e) => edgeMatchesPair(e, from, to, undirected));
    const nextParts = exists
      ? parsed.filter((e) => !edgeMatchesPair(e, from, to, undirected)).map((e) => e.raw)
      : [...parsed.map((e) => e.raw), `${from}->${to}`];

    if (nextParts.length === 0) {
      lines.splice(focalIdx, 1);
    } else {
      const indent = /^(\s*)/.exec(raw)?.[1] ?? "  ";
      lines[focalIdx] = `${indent}%% @arc focal-edge: ${nextParts.join(", ")}`;
    }
    return lines.join("\n");
  }

  const insertAt = findArcAnnotationInsertIndex(lines);
  lines.splice(insertAt, 0, `  %% @arc focal-edge: ${from}->${to}`);
  return lines.join("\n");
};

/* ============================================================================
 * FLOWCHART & STATE LINE INDEXING + SAFE TEXT MUTATIONS
 * ============================================================================ */

const FLOW_EDGE_OP_RE =
  /^(.*?)\s+(<-->|==>|-.->|-->|---|--x|--o|-\.->)\s*(?:\|([^|]*)\|\s*)?(.+?)\s*$/;
const FLOW_EDGE_INLINE_LABEL_RE =
  /^(.*?)\s+(?:--\s+(.+?)\s+(-->)|-\.\s+(.+?)\s+(\.->)|==\s+(.+?)\s+(==>))\s+(.+?)\s*$/;

interface ParsedSimpleFlowEdge {
  readonly line: number;
  readonly indent: string;
  readonly fromToken: string;
  readonly fromId: string;
  readonly style: string;
  readonly label: string;
  readonly toToken: string;
  readonly toId: string;
}

const extractFlowTokenId = (token: string): string | undefined => {
  const trimmed = token.trim();
  const m = /^([A-Za-z0-9_.-]+)/.exec(trimmed);
  return m?.[1];
};

const parseSimpleFlowEdgeLine = (rawLine: string, lineNumber: number): ParsedSimpleFlowEdge | undefined => {
  const trimmed = rawLine.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith("%%") ||
    /^(?:flowchart|graph|subgraph|end|direction|style|classDef|class|linkStyle|click|accTitle|accDescr)\b/i.test(
      trimmed,
    )
  ) {
    return undefined;
  }
  const indent = /^(\s*)/.exec(rawLine)?.[1] ?? "  ";

  const inlineM = FLOW_EDGE_INLINE_LABEL_RE.exec(trimmed);
  if (inlineM !== null) {
    const fromToken = inlineM[1]!.trim();
    const label = (inlineM[2] ?? inlineM[4] ?? inlineM[6] ?? "").trim();
    const style = inlineM[3] ?? (inlineM[5] !== undefined ? "-.->" : inlineM[7] ?? "-->");
    const toToken = inlineM[8]!.trim();
    const fromId = extractFlowTokenId(fromToken);
    const toId = extractFlowTokenId(toToken);
    if (fromId !== undefined && toId !== undefined) {
      return { line: lineNumber, indent, fromToken, fromId, style, label, toToken, toId };
    }
  }

  const m = FLOW_EDGE_OP_RE.exec(trimmed);
  if (m === null) return undefined;
  const fromToken = m[1]!.trim();
  const style = m[2] === "-.->" ? "-.->" : m[2]!;
  const label = (m[3] ?? "").trim();
  const toToken = m[4]!.trim();
  const fromId = extractFlowTokenId(fromToken);
  const toId = extractFlowTokenId(toToken);
  if (fromId === undefined || toId === undefined) return undefined;
  return { line: lineNumber, indent, fromToken, fromId, style, label, toToken, toId };
};

interface ParsedStateTransition {
  readonly line: number;
  readonly indent: string;
  readonly from: string;
  readonly to: string;
  readonly label: string;
}

const STATE_TRANSITION_RE = /^(\s*)(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/;

const parseStateTransitionLine = (
  rawLine: string,
  lineNumber: number,
): ParsedStateTransition | undefined => {
  const m = STATE_TRANSITION_RE.exec(rawLine);
  if (m === null) return undefined;
  return {
    line: lineNumber,
    indent: m[1] ?? "  ",
    from: m[2]!,
    to: m[3]!,
    label: (m[4] ?? "").trim(),
  };
};

const stateEndpointName = (model: FlowchartModel, nodeId: string): string => {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (node?.shape === "start" || node?.shape === "end") return "[*]";
  return nodeId;
};

/**
 * Finds the 1-based line number declaring or first referencing a Flowchart or State node.
 */
export const findFlowLineForNode = (
  source: string,
  nodeId: string,
  kind: "flowchart" | "state",
): number | undefined => {
  const lines = source.split(/\r?\n/);
  const idRe = new RegExp(`(^|[^A-Za-z0-9_.-])${escapeRegex(nodeId)}([^A-Za-z0-9_.-]|$)`);
  const escaped = escapeRegex(nodeId);

  if (kind === "state") {
    // Prefer explicit `state "..." as Id` or `Id : ...` or `state Id <<...>>`
    const declRe = new RegExp(
      `^\\s*(?:state\\s+(?:"[^"]*"\\s+as\\s+)?${escaped}\\b|${escaped}\\s*:)`,
      "i",
    );
    for (let i = 0; i < lines.length; i++) {
      if (declRe.test(lines[i] ?? "")) return i + 1;
    }
  } else {
    // Prefer declaration with brackets/label: `Id[...]` / `Id(...)` / `Id{...}`
    const declRe = new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}\\s*[\\[({]`);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i] ?? "";
      if (l.trim().startsWith("%%")) continue;
      if (declRe.test(l)) return i + 1;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? "";
    if (l.trim().startsWith("%%")) continue;
    if (idRe.test(l)) return i + 1;
  }
  return undefined;
};

/**
 * Finds the 1-based line number matching a Flowchart or State edge.
 */
export const findFlowLineForEdge = (
  source: string,
  model: FlowchartModel,
  edge: FlowEdge,
): number | undefined => {
  const lines = source.split(/\r?\n/);
  if (model.kind === "state") {
    const fromName = stateEndpointName(model, edge.from);
    const toName = stateEndpointName(model, edge.to);
    const transitions: Array<ParsedStateTransition> = [];
    for (let i = 0; i < lines.length; i++) {
      const parsed = parseStateTransitionLine(lines[i] ?? "", i + 1);
      if (parsed !== undefined) transitions.push(parsed);
    }
    const byIndex = transitions[edge.index];
    if (byIndex !== undefined && byIndex.from === fromName && byIndex.to === toName) {
      return byIndex.line;
    }
    const byMatch = transitions.find(
      (t) =>
        t.from === fromName &&
        t.to === toName &&
        (edge.label === undefined || t.label === edge.label),
    );
    return byMatch?.line ?? transitions.find((t) => t.from === fromName && t.to === toName)?.line;
  }

  const parsedEdges: Array<ParsedSimpleFlowEdge> = [];
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseSimpleFlowEdgeLine(lines[i] ?? "", i + 1);
    if (parsed !== undefined) parsedEdges.push(parsed);
  }
  const byIndex = parsedEdges[edge.index];
  if (byIndex !== undefined && byIndex.fromId === edge.from && byIndex.toId === edge.to) {
    return byIndex.line;
  }
  return (
    parsedEdges.find(
      (e) =>
        e.fromId === edge.from &&
        e.toId === edge.to &&
        (edge.label === undefined || e.label === edge.label),
    )?.line ?? parsedEdges.find((e) => e.fromId === edge.from && e.toId === edge.to)?.line
  );
};

/**
 * Finds the 1-based line number declaring or referencing an ER entity.
 */
export const findErLineForEntity = (source: string, entityId: string): number | undefined => {
  const lines = source.split(/\r?\n/);
  const escaped = escapeRegex(entityId);
  const blockRe = new RegExp(`^\\s*${escaped}(?:\\s*\\[[^\\]]*\\])?\\s*\\{`);
  for (let i = 0; i < lines.length; i++) {
    if (blockRe.test(lines[i] ?? "")) return i + 1;
  }
  const anyRe = new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}([^A-Za-z0-9_.-]|$)`);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? "";
    if (l.trim().startsWith("%%")) continue;
    if (anyRe.test(l)) return i + 1;
  }
  return undefined;
};

const ER_REL_RE =
  /^(\s*)([^\s{]+)\s+([|o}][|o{](?:--|\.\.)[|o{][|o{]|[\|}o]+(?:--|\.\.)[\|{o]+)\s+([^\s:]+)(?:\s*:\s*(.*))?$/;

/**
 * Finds the 1-based line number of an ER relationship.
 */
export const findErLineForRelationship = (
  source: string,
  rel: ErRelationship,
): number | undefined => {
  const lines = source.split(/\r?\n/);
  const relLines: Array<{ readonly line: number; readonly left: string; readonly right: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (raw.trim().startsWith("%%")) continue;
    const m = ER_REL_RE.exec(raw);
    if (m !== null) {
      relLines.push({ line: i + 1, left: m[2]!.replace(/^"|"$/g, ""), right: m[4]!.replace(/^"|"$/g, "") });
    }
  }
  const byIdx = relLines[rel.index];
  if (
    byIdx !== undefined &&
    ((byIdx.left === rel.from.entity && byIdx.right === rel.to.entity) ||
      (byIdx.left === rel.to.entity && byIdx.right === rel.from.entity))
  ) {
    return byIdx.line;
  }
  return relLines.find(
    (r) =>
      (r.left === rel.from.entity && r.right === rel.to.entity) ||
      (r.left === rel.to.entity && r.right === rel.from.entity),
  )?.line;
};

export type SyncedCuratedElement =
  | { readonly _tag: "FlowNode"; readonly nodeId: string }
  | { readonly _tag: "FlowEdge"; readonly edgeIndex: number }
  | { readonly _tag: "ErEntity"; readonly entityId: string }
  | { readonly _tag: "ErRelationship"; readonly relationshipIndex: number };

/**
 * Maps a 1-based editor caret line to the matching Flowchart, State, or ER element.
 */
export const findCuratedElementAtLine = (
  source: string,
  line: number,
  target:
    | { readonly kind: "flowchart"; readonly model: FlowchartModel }
    | { readonly kind: "er"; readonly model: ErModel },
): SyncedCuratedElement | undefined => {
  const lines = source.split(/\r?\n/);
  const raw = lines[line - 1];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;

  // Match `%% @arc node <id> ...` directly to that node or entity
  const arcNode = /^%%\s*@arc\s+node\s+([^\s]+)/i.exec(trimmed);
  if (arcNode !== null && arcNode[1] !== undefined) {
    const id = arcNode[1];
    if (target.kind === "flowchart" && target.model.nodes.some((n) => n.id === id)) {
      return { _tag: "FlowNode", nodeId: id };
    }
    if (target.kind === "er" && target.model.entities.some((e) => e.id === id)) {
      return { _tag: "ErEntity", entityId: id };
    }
  }

  if (target.kind === "flowchart") {
    const visibleEdges = target.model.edges.filter((e) => e.note === undefined);
    for (const edge of visibleEdges) {
      if (findFlowLineForEdge(source, target.model, edge) === line) {
        return { _tag: "FlowEdge", edgeIndex: edge.index };
      }
    }
    for (const node of target.model.nodes) {
      if (node.shape === "start" || node.shape === "end" || node.shape === "note") continue;
      const re = new RegExp(`(^|[^A-Za-z0-9_.-])${escapeRegex(node.id)}([^A-Za-z0-9_.-]|$)`);
      if (!trimmed.startsWith("%%") && re.test(raw)) {
        return { _tag: "FlowNode", nodeId: node.id };
      }
    }
    return undefined;
  }

  // ER diagram
  for (const rel of target.model.relationships) {
    if (findErLineForRelationship(source, rel) === line) {
      return { _tag: "ErRelationship", relationshipIndex: rel.index };
    }
  }
  // Check if caret is inside an `ENTITY { ... }` block
  let currentBlockEntity: string | undefined = undefined;
  for (let i = 0; i < line; i++) {
    const l = (lines[i] ?? "").trim();
    const open = /^([A-Za-z0-9_.-]+)(?:\s*\[[^\]]*\])?\s*\{/.exec(l);
    if (open !== null && open[1] !== undefined) {
      currentBlockEntity = open[1];
    } else if (l === "}") {
      if (i + 1 < line) currentBlockEntity = undefined;
    }
  }
  if (
    currentBlockEntity !== undefined &&
    target.model.entities.some((e) => e.id === currentBlockEntity)
  ) {
    return { _tag: "ErEntity", entityId: currentBlockEntity };
  }
  for (const entity of target.model.entities) {
    const re = new RegExp(`(^|[^A-Za-z0-9_.-])${escapeRegex(entity.id)}([^A-Za-z0-9_.-]|$)`);
    if (!trimmed.startsWith("%%") && re.test(raw)) {
      return { _tag: "ErEntity", entityId: entity.id };
    }
  }
  return undefined;
};

/* ============================================================================
 * SAFE FLOWCHART / STATE / ER SOURCE MUTATIONS
 * ============================================================================ */

const findNextId = (existing: ReadonlySet<string>, prefix: string): string => {
  let n = 1;
  while (existing.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};

export const addCuratedFlowNode = (
  source: string,
  model: FlowchartModel,
): { readonly source: string; readonly nodeId: string; readonly line: number } => {
  const existing = new Set([
    ...model.nodes.map((n) => n.id),
    ...model.clusters.map((c) => c.id),
  ]);
  const lines = source.split(/\r?\n/);
  let insertAt = lines.length;
  while (insertAt > 0 && (lines[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }

  if (model.kind === "flowchart") {
    const id = findNextId(existing, "Step");
    const last = [...model.nodes].reverse().find((n) => n.shape !== "note");
    const lineText = last !== undefined ? `  ${last.id} --> ${id}[New Step]` : `  ${id}[New Step]`;
    lines.splice(insertAt, 0, lineText);
    return { source: lines.join("\n"), nodeId: id, line: insertAt + 1 };
  }

  const id = findNextId(existing, "State");
  const lastState = [...model.nodes]
    .reverse()
    .find((n) => n.shape === "round" && n.cluster === undefined);
  const lineText = lastState !== undefined ? `  ${lastState.id} --> ${id} : next` : `  [*] --> ${id}`;
  lines.splice(insertAt, 0, lineText);
  return { source: lines.join("\n"), nodeId: id, line: insertAt + 1 };
};

export const insertCuratedFlowEdge = (
  source: string,
  model: FlowchartModel,
  fromId: string,
  toId: string,
  style: FlowEdgeStyleOp = "-->",
  label = "",
): { readonly source: string; readonly line: number } => {
  const lines = source.split(/\r?\n/);
  let insertAt = lines.length;
  while (insertAt > 0 && (lines[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }
  const cleanLabel = label.trim();
  if (model.kind === "state") {
    const f = stateEndpointName(model, fromId);
    const t = stateEndpointName(model, toId);
    const text = cleanLabel.length > 0 ? `  ${f} --> ${t} : ${cleanLabel}` : `  ${f} --> ${t}`;
    lines.splice(insertAt, 0, text);
    return { source: lines.join("\n"), line: insertAt + 1 };
  }

  const text =
    cleanLabel.length > 0 ? `  ${fromId} ${style}|${cleanLabel}| ${toId}` : `  ${fromId} ${style} ${toId}`;
  lines.splice(insertAt, 0, text);
  return { source: lines.join("\n"), line: insertAt + 1 };
};

const replaceFlowNodeBracketLabel = (line: string, nodeId: string, newLabel: string): string | undefined => {
  const escaped = escapeRegex(nodeId);
  const patterns: ReadonlyArray<readonly [RegExp, (open: string, close: string) => string]> = [
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\(\\[)[^\\]]*(\\]\\))`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\[\\()[^)]*(\\)\\])`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\(\\()[^)]*(\\)\\))`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\[\\[)[^\\]]*(\\]\\])`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\{\\{)[^}]*(\\}\\})`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\[)[^\\]]*(\\])`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\()[^)]*(\\))`), (o, c) => `${o}${newLabel}${c}`],
    [new RegExp(`((?:^|[^A-Za-z0-9_.-])${escaped})(\\{)[^}]*(\\})`), (o, c) => `${o}${newLabel}${c}`],
  ];
  for (const [re, fmt] of patterns) {
    if (re.test(line)) {
      return line.replace(re, (_m, prefix: string, open: string, close: string) => `${prefix}${fmt(open, close)}`);
    }
  }
  return undefined;
};

export const renameCuratedFlowNode = (
  source: string,
  model: FlowchartModel,
  nodeId: string,
  newLabel: string,
): string => {
  const clean = newLabel.trim();
  if (clean.length === 0) return source;
  const node = model.nodes.find((n) => n.id === nodeId);
  if (node === undefined || node.shape === "start" || node.shape === "end" || node.shape === "bar") {
    return source;
  }

  const lines = source.split(/\r?\n/);
  if (model.kind === "flowchart") {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i] ?? "";
      if (l.trim().startsWith("%%")) continue;
      const replaced = replaceFlowNodeBracketLabel(l, nodeId, clean);
      if (replaced !== undefined) {
        lines[i] = replaced;
        return lines.join("\n");
      }
    }
    // Bare node without inline label: append a standalone label declaration
    let insertAt = lines.length;
    while (insertAt > 0 && (lines[insertAt - 1] ?? "").trim() === "") insertAt -= 1;
    lines.splice(insertAt, 0, `  ${nodeId}[${clean}]`);
    return lines.join("\n");
  }

  // State diagram
  const escaped = escapeRegex(nodeId);
  const aliasRe = new RegExp(`^(\\s*)state\\s+"[^"]*"\\s+as\\s+${escaped}\\s*$`, "i");
  for (let i = 0; i < lines.length; i++) {
    const m = aliasRe.exec(lines[i] ?? "");
    if (m !== null) {
      lines[i] = `${m[1] ?? "  "}state "${clean}" as ${nodeId}`;
      return lines.join("\n");
    }
  }
  const descRe = new RegExp(`^(\\s*)${escaped}\\s*:\\s*.+$`);
  for (let i = 0; i < lines.length; i++) {
    const m = descRe.exec(lines[i] ?? "");
    if (m !== null) {
      lines[i] = `${m[1] ?? "  "}${nodeId} : ${clean}`;
      return lines.join("\n");
    }
  }
  const headerIdx = lines.findIndex((l) => /^\s*stateDiagram(?:-v2)?\b/i.test(l));
  lines.splice(headerIdx >= 0 ? headerIdx + 1 : 0, 0, `  ${nodeId} : ${clean}`);
  return lines.join("\n");
};

export const renameCuratedFlowEdge = (
  source: string,
  model: FlowchartModel,
  edgeIndex: number,
  newLabel: string,
): string => {
  const edge = model.edges.find((e) => e.index === edgeIndex && e.note === undefined);
  if (edge === undefined) return source;
  const lineNum = findFlowLineForEdge(source, model, edge);
  if (lineNum === undefined) return source;

  const lines = source.split(/\r?\n/);
  const raw = lines[lineNum - 1] ?? "";
  const clean = newLabel.trim();

  if (model.kind === "state") {
    const parsed = parseStateTransitionLine(raw, lineNum);
    if (parsed === undefined) return source;
    lines[lineNum - 1] =
      clean.length > 0
        ? `${parsed.indent}${parsed.from} --> ${parsed.to} : ${clean}`
        : `${parsed.indent}${parsed.from} --> ${parsed.to}`;
    return lines.join("\n");
  }

  const parsed = parseSimpleFlowEdgeLine(raw, lineNum);
  if (parsed === undefined) return source;
  lines[lineNum - 1] =
    clean.length > 0
      ? `${parsed.indent}${parsed.fromToken} ${parsed.style}|${clean}| ${parsed.toToken}`
      : `${parsed.indent}${parsed.fromToken} ${parsed.style} ${parsed.toToken}`;
  return lines.join("\n");
};

export const setCuratedFlowEdgeStyle = (
  source: string,
  model: FlowchartModel,
  edgeIndex: number,
  style: FlowEdgeStyleOp,
): string => {
  if (model.kind !== "flowchart") return source;
  const edge = model.edges.find((e) => e.index === edgeIndex && e.note === undefined);
  if (edge === undefined) return source;
  const lineNum = findFlowLineForEdge(source, model, edge);
  if (lineNum === undefined) return source;

  const lines = source.split(/\r?\n/);
  const parsed = parseSimpleFlowEdgeLine(lines[lineNum - 1] ?? "", lineNum);
  if (parsed === undefined) return source;
  lines[lineNum - 1] =
    parsed.label.length > 0
      ? `${parsed.indent}${parsed.fromToken} ${style}|${parsed.label}| ${parsed.toToken}`
      : `${parsed.indent}${parsed.fromToken} ${style} ${parsed.toToken}`;
  return lines.join("\n");
};

export const reverseCuratedFlowEdge = (
  source: string,
  model: FlowchartModel,
  edgeIndex: number,
): string => {
  const edge = model.edges.find((e) => e.index === edgeIndex && e.note === undefined);
  if (edge === undefined) return source;
  const lineNum = findFlowLineForEdge(source, model, edge);
  if (lineNum === undefined) return source;

  const lines = source.split(/\r?\n/);
  const raw = lines[lineNum - 1] ?? "";
  if (model.kind === "state") {
    const parsed = parseStateTransitionLine(raw, lineNum);
    if (parsed === undefined) return source;
    lines[lineNum - 1] =
      parsed.label.length > 0
        ? `${parsed.indent}${parsed.to} --> ${parsed.from} : ${parsed.label}`
        : `${parsed.indent}${parsed.to} --> ${parsed.from}`;
    return lines.join("\n");
  }

  const parsed = parseSimpleFlowEdgeLine(raw, lineNum);
  if (parsed === undefined) return source;
  lines[lineNum - 1] =
    parsed.label.length > 0
      ? `${parsed.indent}${parsed.toToken} ${parsed.style}|${parsed.label}| ${parsed.fromToken}`
      : `${parsed.indent}${parsed.toToken} ${parsed.style} ${parsed.fromToken}`;
  return lines.join("\n");
};

export const deleteCuratedFlowEdge = (
  source: string,
  model: FlowchartModel,
  edgeIndex: number,
): string => {
  const edge = model.edges.find((e) => e.index === edgeIndex && e.note === undefined);
  if (edge === undefined) return source;
  const lineNum = findFlowLineForEdge(source, model, edge);
  if (lineNum === undefined) return source;

  const lines = source.split(/\r?\n/);
  if (model.kind === "flowchart") {
    const parsed = parseSimpleFlowEdgeLine(lines[lineNum - 1] ?? "", lineNum);
    const preserved: Array<string> = [];
    if (parsed !== undefined) {
      if (/[\[({]/.test(parsed.fromToken)) preserved.push(`${parsed.indent}${parsed.fromToken}`);
      if (/[\[({]/.test(parsed.toToken) && parsed.toId !== parsed.fromId) {
        preserved.push(`${parsed.indent}${parsed.toToken}`);
      }
    }
    lines.splice(lineNum - 1, 1, ...preserved);
    return lines.join("\n");
  }

  lines.splice(lineNum - 1, 1);
  return lines.join("\n");
};

export const renameCuratedErRelationship = (
  source: string,
  model: ErModel,
  relationshipIndex: number,
  newLabel: string,
): string => {
  const rel = model.relationships.find((r) => r.index === relationshipIndex);
  if (rel === undefined) return source;
  const lineNum = findErLineForRelationship(source, rel);
  if (lineNum === undefined) return source;

  const lines = source.split(/\r?\n/);
  const raw = lines[lineNum - 1] ?? "";
  const m = ER_REL_RE.exec(raw);
  if (m === null) return source;
  const clean = newLabel.trim();
  const formattedLabel =
    clean.length === 0 ? '""' : /\s/.test(clean) ? `"${clean.replaceAll('"', '\\"')}"` : clean;
  lines[lineNum - 1] = `${m[1]}${m[2]} ${m[3]} ${m[4]} : ${formattedLabel}`;
  return lines.join("\n");
};

/* ============================================================================
 * RECONNECTING EDGES (drag an endpoint onto another node or entity)
 * ============================================================================ */

export type CuratedEdgeEnd = "from" | "to";

/** Keeps a `%% @arc focal-edge` entry pointing at an edge after one of its ends has moved. */
const retargetFocalEdgeAnnotation = (
  lines: Array<string>,
  previous: { readonly from: string; readonly to: string },
  next: { readonly from: string; readonly to: string },
  undirected: boolean,
): void => {
  const focalIdx = lines.findIndex((l) => /^\s*%%\s*@arc\s+focal-edges?\s*:/i.test(l));
  if (focalIdx < 0) return;
  const raw = lines[focalIdx]!;
  const colon = raw.indexOf(":");
  const parts = raw
    .slice(colon + 1)
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((part) => {
      const m = /^([^\s>]+?)\s*[-.=]+>\s*([^\s>]+)$/.exec(part);
      if (m === null) return part;
      if (m[1] === previous.from && m[2] === previous.to) return `${next.from}->${next.to}`;
      if (undirected && m[1] === previous.to && m[2] === previous.from) return `${next.to}->${next.from}`;
      return part;
    });
  lines[focalIdx] = `${raw.slice(0, colon + 1)} ${parts.join(", ")}`;
};

/**
 * Moves one end of a Flowchart edge or State transition to another node.
 * Returns the source unchanged when the move is not possible: an unknown node, a note, the node the
 * end is already on, a self-loop, or a State pseudo-state used the wrong way round.
 */
export const reconnectCuratedFlowEdge = (
  source: string,
  model: FlowchartModel,
  edgeIndex: number,
  end: CuratedEdgeEnd,
  nodeId: string,
): string => {
  const edge = model.edges.find((e) => e.index === edgeIndex && e.note === undefined);
  const target = model.nodes.find((n) => n.id === nodeId);
  if (edge === undefined || target === undefined || target.shape === "note") return source;
  const fixedId = end === "from" ? edge.to : edge.from;
  if (nodeId === (end === "from" ? edge.from : edge.to) || nodeId === fixedId) return source;
  // `[*]` means "start" on the left of a transition and "end" on the right, so each only fits one side.
  if (target.shape === "start" && end === "to") return source;
  if (target.shape === "end" && end === "from") return source;

  const lineNum = findFlowLineForEdge(source, model, edge);
  if (lineNum === undefined) return source;
  const lines = source.split(/\r?\n/);
  const raw = lines[lineNum - 1] ?? "";

  if (model.kind === "state") {
    const parsed = parseStateTransitionLine(raw, lineNum);
    if (parsed === undefined) return source;
    const name = stateEndpointName(model, nodeId);
    const from = end === "from" ? name : parsed.from;
    const to = end === "to" ? name : parsed.to;
    lines[lineNum - 1] =
      parsed.label.length > 0
        ? `${parsed.indent}${from} --> ${to} : ${parsed.label}`
        : `${parsed.indent}${from} --> ${to}`;
    retargetFocalEdgeAnnotation(lines, { from: parsed.from, to: parsed.to }, { from, to }, false);
    return lines.join("\n");
  }

  const parsed = parseSimpleFlowEdgeLine(raw, lineNum);
  if (parsed === undefined) return source;
  const replacedToken = end === "from" ? parsed.fromToken : parsed.toToken;
  const replacedId = end === "from" ? parsed.fromId : parsed.toId;
  const fromToken = end === "from" ? nodeId : parsed.fromToken;
  const toToken = end === "to" ? nodeId : parsed.toToken;
  const rewritten =
    parsed.label.length > 0
      ? `${parsed.indent}${fromToken} ${parsed.style}|${parsed.label}| ${toToken}`
      : `${parsed.indent}${fromToken} ${parsed.style} ${toToken}`;
  // The node that lost this edge may have been declared here (`B[Label]`), so keep its declaration.
  const preserved = replacedToken !== replacedId ? [`${parsed.indent}${replacedToken}`] : [];
  lines.splice(lineNum - 1, 1, ...preserved, rewritten);
  retargetFocalEdgeAnnotation(
    lines,
    { from: parsed.fromId, to: parsed.toId },
    { from: end === "from" ? nodeId : parsed.fromId, to: end === "to" ? nodeId : parsed.toId },
    false,
  );
  return lines.join("\n");
};

/**
 * Moves one end of an ER relationship to another entity, keeping its cardinality and label.
 * Returns the source unchanged for an unknown entity, the entity the end is already on, or a self-relationship.
 */
export const reconnectCuratedErRelationship = (
  source: string,
  model: ErModel,
  relationshipIndex: number,
  end: CuratedEdgeEnd,
  entityId: string,
): string => {
  const rel = model.relationships.find((r) => r.index === relationshipIndex);
  if (rel === undefined || !model.entities.some((e) => e.id === entityId)) return source;
  const movingId = end === "from" ? rel.from.entity : rel.to.entity;
  const fixedId = end === "from" ? rel.to.entity : rel.from.entity;
  if (entityId === movingId || entityId === fixedId) return source;

  const lineNum = findErLineForRelationship(source, rel);
  if (lineNum === undefined) return source;
  const lines = source.split(/\r?\n/);
  const m = ER_REL_RE.exec(lines[lineNum - 1] ?? "");
  if (m === null) return source;

  const unquote = (name: string): string => name.replace(/^"|"$/g, "");
  const quote = (name: string): string => (/^[A-Za-z0-9_.-]+$/.test(name) ? name : `"${name}"`);
  // The source line may list the two entities in either order relative to the model's from/to.
  const movingIsLeft = unquote(m[2]!) === movingId;
  const left = movingIsLeft ? quote(entityId) : m[2]!;
  const right = movingIsLeft ? m[4]! : quote(entityId);
  const label = m[5] === undefined ? "" : ` : ${m[5]}`;
  lines[lineNum - 1] = `${m[1]}${left} ${m[3]} ${right}${label}`;
  retargetFocalEdgeAnnotation(
    lines,
    { from: movingId, to: fixedId },
    { from: entityId, to: fixedId },
    true,
  );
  return lines.join("\n");
};
