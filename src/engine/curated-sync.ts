import type { ErModel, ErRelationship } from "./diagrams/er/model.ts";
import type { FlowEdge, FlowchartModel } from "./diagrams/flowchart/model.ts";
import type { PadAnnotation } from "./parser/annotations.ts";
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

/* ============================================================================
 * PINNED POSITIONS (Flowchart, State, ER)
 * ============================================================================ */

const PIN_LINE_RE = /^\s*%%\s*@arc\s+pos\s+(\S+)(?:\s|$)/i;

/** A coordinate as it is written in a pin: at most two decimals, and no trailing zeros. */
const pinNumber = (value: number): string => String(Math.round(value * 100) / 100);

const PAD_LINE_RE = /^\s*%%\s*@arc\s+pad\s+(\S+)(?:\s|$)/i;

const isHandLayoutLine = (line: string): boolean => PIN_LINE_RE.test(line) || PAD_LINE_RE.test(line);

/** Whether the source places any node or entity by hand, or resizes any group. */
export const hasCuratedPins = (source: string): boolean => source.split(/\r?\n/).some(isHandLayoutLine);

/** Removes the size a subgraph or composite state was given, so it fits its contents again. */
export const clearCuratedGroupPad = (source: string, id: string): string => {
  const lines = source.split(/\r?\n/);
  const kept = lines.filter((line) => PAD_LINE_RE.exec(line)?.[1] !== id);
  return kept.length === lines.length ? source : kept.join("\n");
};

/**
 * Resizes a subgraph or composite state: writes `%% @arc pad <id> <top> <right> <bottom> <left>`,
 * how far each side is from where the automatic layout draws it, or changes the line it already
 * has. Four zeros is the automatic size, which needs no line.
 */
export const setCuratedGroupPad = (source: string, id: string, pad: PadAnnotation): string => {
  const sides = [pad.top, pad.right, pad.bottom, pad.left];
  if (!/^\S+$/.test(id) || !sides.every(Number.isFinite)) return source;
  const text = sides.map(pinNumber);
  if (text.every((n) => Number(n) === 0)) return clearCuratedGroupPad(source, id);
  const lines = source.split(/\r?\n/);
  const at = lines.findIndex((line) => PAD_LINE_RE.exec(line)?.[1] === id);
  if (at < 0) {
    lines.splice(findArcAnnotationInsertIndex(lines), 0, `  %% @arc pad ${id} ${text.join(" ")}`);
    return lines.join("\n");
  }
  const indent = /^(\s*)/.exec(lines[at] ?? "")?.[1] ?? "  ";
  lines[at] = `${indent}%% @arc pad ${id} ${text.join(" ")}`;
  return lines.filter((line, i) => i <= at || PAD_LINE_RE.exec(line)?.[1] !== id).join("\n");
};

/**
 * Pins a node or entity: writes `%% @arc pos <id> <x> <y>`, the centre it is drawn at, or moves
 * the pin it already has. An id with a space in it cannot be written and is left alone.
 */
export const setCuratedPin = (source: string, id: string, x: number, y: number): string => {
  if (!/^\S+$/.test(id) || !Number.isFinite(x) || !Number.isFinite(y)) return source;
  const lines = source.split(/\r?\n/);
  const at = lines.findIndex((line) => PIN_LINE_RE.exec(line)?.[1] === id);
  if (at >= 0) {
    const indent = /^(\s*)/.exec(lines[at] ?? "")?.[1] ?? "  ";
    const next = `${indent}%% @arc pos ${id} ${pinNumber(x)} ${pinNumber(y)}`;
    if (next === lines[at]) return source;
    lines[at] = next;
    // A second pin for the same id further down would win when the source is read again.
    return lines.filter((line, i) => i <= at || PIN_LINE_RE.exec(line)?.[1] !== id).join("\n");
  }
  lines.splice(findArcAnnotationInsertIndex(lines), 0, `  %% @arc pos ${id} ${pinNumber(x)} ${pinNumber(y)}`);
  return lines.join("\n");
};

/** Unpins one node or entity, which goes back to where the automatic layout puts it. */
export const clearCuratedPin = (source: string, id: string): string => {
  const lines = source.split(/\r?\n/);
  const kept = lines.filter((line) => PIN_LINE_RE.exec(line)?.[1] !== id);
  return kept.length === lines.length ? source : kept.join("\n");
};

/** Removes every pin and every group size, so the whole diagram is laid out automatically again. */
export const clearCuratedPins = (source: string): string => {
  const lines = source.split(/\r?\n/);
  const kept = lines.filter((line) => !isHandLayoutLine(line));
  return kept.length === lines.length ? source : kept.join("\n");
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

/**
 * True when a token is one node: an id, optionally followed by one bracketed label and a `:::class`.
 * A chain (`B --> C`) or a node list (`B & C`) is not, and lines made of those are left alone.
 */
const isSingleNodeToken = (token: string): boolean => {
  const t = token.trim();
  const id = /^[A-Za-z0-9_.-]+/.exec(t)?.[0];
  if (id === undefined) return false;
  let rest = t.slice(id.length);
  if (rest.startsWith("@")) rest = rest.slice(1);
  if (rest.length > 0 && "[({>".includes(rest[0]!)) {
    let depth = rest[0] === ">" ? 1 : 0;
    let quoted = false;
    let i = rest[0] === ">" ? 1 : 0;
    let closed = false;
    for (; i < rest.length; i++) {
      const ch = rest[i]!;
      if (ch === '"') {
        quoted = !quoted;
      } else if (!quoted) {
        if ("[({".includes(ch)) depth += 1;
        else if ("])}".includes(ch)) {
          depth -= 1;
          if (depth === 0) {
            closed = true;
            i += 1;
            break;
          }
        }
      }
    }
    if (!closed) return false;
    rest = rest.slice(i);
  }
  const tail = rest.trim();
  return tail === "" || /^:::[\w-]+$/.test(tail);
};

const extractFlowTokenId = (token: string): string | undefined => {
  const trimmed = token.trim();
  if (!isSingleNodeToken(trimmed)) return undefined;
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
): {
  readonly source: string;
  readonly nodeId: string;
  readonly line: number;
  /** The node the new one is joined to, when there was one. */
  readonly afterId: string | undefined;
} => {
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
    return { source: lines.join("\n"), nodeId: id, line: insertAt + 1, afterId: last?.id };
  }

  const id = findNextId(existing, "State");
  const lastState = [...model.nodes]
    .reverse()
    .find((n) => n.shape === "round" && n.cluster === undefined);
  const lineText = lastState !== undefined ? `  ${lastState.id} --> ${id} : next` : `  [*] --> ${id}`;
  lines.splice(insertAt, 0, lineText);
  return { source: lines.join("\n"), nodeId: id, line: insertAt + 1, afterId: lastState?.id };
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
    const decl = findFlowNodeDeclaration(lines, nodeId);
    if (decl !== undefined) {
      const l = lines[decl.line] ?? "";
      lines[decl.line] = `${l.slice(0, decl.start)}${decl.open}${clean}${decl.close}${l.slice(decl.end)}`;
      return lines.join("\n");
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

/* ============================================================================
 * SHARED HELPERS FOR STRUCTURAL EDITS
 * ============================================================================ */

const ID_CLASS = "A-Za-z0-9_.-";

const mentionsId = (text: string, id: string): boolean =>
  new RegExp(`(^|[^${ID_CLASS}])${escapeRegex(id)}([^${ID_CLASS}]|$)`).test(text);

/** A Flowchart line with comments and label text removed, so only node ids and operators are left. */
const flowStructure = (line: string): string => {
  let s = line.replace(/%%.*$/, "").replace(/"[^"]*"/g, '""').replace(/\|[^|]*\|/g, "||");
  for (let i = 0; i < 6; i++) {
    const next = s.replace(/\[[^[\]]*\]|\([^()]*\)|\{[^{}]*\}/g, "");
    if (next === s) break;
    s = next;
  }
  return s;
};

/** A State line with its description (the text after `:`) and quoted names removed. */
const stateStructure = (line: string): string =>
  line.replace(/%%.*$/, "").replace(/"[^"]*"/g, '""').replace(/:.*$/, "");

const splitIds = (text: string): Array<string> =>
  text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

const ARC_ID_LIST_RE = /^(\s*%%\s*@arc\s+(?:focal-nodes?|band\s+(?:above|below)(?:\s+"[^"]*")?)\s*:)(.*)$/i;
const ARC_EDGE_LIST_RE = /^(\s*%%\s*@arc\s+focal-edges?\s*:)(.*)$/i;
const ARC_EDGE_ENTRY_RE = /^([^\s>]+?)\s*[-.=]+>\s*([^\s>]+)$/;

/** Removes every `%% @arc` reference to a node or entity that no longer exists. */
const dropIdFromArcAnnotations = (lines: ReadonlyArray<string>, id: string): Array<string> => {
  const nodeRe = new RegExp(`^\\s*%%\\s*@arc\\s+(?:node|pos)\\s+${escapeRegex(id)}(\\s|$)`, "i");
  const out: Array<string> = [];
  for (const raw of lines) {
    if (nodeRe.test(raw)) continue;
    const list = ARC_ID_LIST_RE.exec(raw);
    if (list !== null) {
      const ids = splitIds(list[2] ?? "");
      if (ids.includes(id)) {
        const rest = ids.filter((x) => x !== id);
        if (rest.length > 0) out.push(`${list[1]} ${rest.join(", ")}`);
        continue;
      }
    }
    const edges = ARC_EDGE_LIST_RE.exec(raw);
    if (edges !== null) {
      const parts = (edges[2] ?? "")
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
      const rest = parts.filter((part) => {
        const m = ARC_EDGE_ENTRY_RE.exec(part);
        return m === null || (m[1] !== id && m[2] !== id);
      });
      if (rest.length !== parts.length) {
        if (rest.length > 0) out.push(`${edges[1]} ${rest.join(", ")}`);
        continue;
      }
    }
    out.push(raw);
  }
  return out;
};

/** Points every `%% @arc` reference at an entity's new name. */
const renameIdInArcAnnotations = (
  lines: ReadonlyArray<string>,
  id: string,
  nextId: string,
): Array<string> => {
  const nodeRe = new RegExp(`^(\\s*%%\\s*@arc\\s+(?:node|pos)\\s+)${escapeRegex(id)}(\\s.*|)$`, "i");
  return lines.map((raw) => {
    const node = nodeRe.exec(raw);
    if (node !== null) return `${node[1]}${nextId}${node[2]}`;
    const list = ARC_ID_LIST_RE.exec(raw);
    if (list !== null) {
      const ids = splitIds(list[2] ?? "");
      return ids.includes(id) ? `${list[1]} ${ids.map((x) => (x === id ? nextId : x)).join(", ")}` : raw;
    }
    const edges = ARC_EDGE_LIST_RE.exec(raw);
    if (edges !== null) {
      const parts = (edges[2] ?? "")
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p.length > 0)
        .map((part) => {
          const m = ARC_EDGE_ENTRY_RE.exec(part);
          if (m === null || (m[1] !== id && m[2] !== id)) return part;
          return `${m[1] === id ? nextId : m[1]}->${m[2] === id ? nextId : m[2]}`;
        });
      return `${edges[1]} ${parts.join(", ")}`;
    }
    return raw;
  });
};

const endOfContent = (lines: ReadonlyArray<string>): number => {
  let at = lines.length;
  while (at > 0 && (lines[at - 1] ?? "").trim() === "") at -= 1;
  return at;
};

/**
 * A node that was only ever named on a line being removed would vanish with it. This puts a bare
 * line for each such id back where the removed line was, so deleting an edge never deletes a box.
 */
const restoreOrphans = (
  out: Array<string>,
  candidates: ReadonlyArray<{ readonly at: number; readonly indent: string; readonly id: string }>,
  structure: (line: string) => string,
): void => {
  const seen = new Set<string>();
  for (const c of [...candidates].sort((a, b) => b.at - a.at)) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    if (out.some((l) => !l.trim().startsWith("%%") && mentionsId(structure(l), c.id))) continue;
    out.splice(Math.min(c.at, out.length), 0, `${c.indent}${c.id}`);
  }
};

/* ============================================================================
 * DELETING NODES AND STATES
 * ============================================================================ */

const deleteFlowchartNode = (source: string, nodeId: string): string => {
  const out: Array<string> = [];
  const orphans: Array<{ at: number; indent: string; id: string }> = [];
  for (const raw of source.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("%%")) {
      out.push(raw);
      continue;
    }
    const edge = parseSimpleFlowEdgeLine(raw, 0);
    if (edge !== undefined && (edge.fromId === nodeId || edge.toId === nodeId)) {
      const otherToken = edge.fromId === nodeId ? edge.toToken : edge.fromToken;
      const otherId = edge.fromId === nodeId ? edge.toId : edge.fromId;
      if (otherId !== nodeId) {
        // Keep the other node's label and shape when this line declared it.
        if (otherToken !== otherId) out.push(`${edge.indent}${otherToken}`);
        else orphans.push({ at: out.length, indent: edge.indent, id: otherId });
      }
      continue;
    }
    if (isSingleNodeToken(trimmed) && extractFlowTokenId(trimmed) === nodeId) continue;
    const statement = /^(?:style|click)\s+(\S+)/.exec(trimmed);
    if (statement !== null && statement[1] === nodeId) continue;
    const classLine = /^(\s*class\s+)(\S+)(\s+.+)$/.exec(raw);
    if (classLine !== null) {
      const ids = (classLine[2] ?? "").split(",");
      if (ids.includes(nodeId)) {
        const rest = ids.filter((x) => x !== nodeId);
        if (rest.length > 0) out.push(`${classLine[1]}${rest.join(",")}${classLine[3]}`);
        continue;
      }
    }
    out.push(raw);
  }
  // A line this could not take apart (a chain, a node list) still names the node: change nothing.
  if (out.some((l) => !l.trim().startsWith("%%") && mentionsId(flowStructure(l), nodeId))) return source;
  restoreOrphans(out, orphans, flowStructure);
  return dropIdFromArcAnnotations(out, nodeId).join("\n");
};

/** Drops lines by index, then puts back a bare line for any state only those lines named. */
const removeStateLines = (
  lines: ReadonlyArray<string>,
  remove: ReadonlySet<number>,
  deletedId?: string,
): Array<string> => {
  const out: Array<string> = [];
  const orphans: Array<{ at: number; indent: string; id: string }> = [];
  lines.forEach((raw, i) => {
    if (!remove.has(i)) {
      out.push(raw);
      return;
    }
    const t = parseStateTransitionLine(raw, 0);
    if (t === undefined) return;
    for (const name of [t.from, t.to]) {
      if (name !== "[*]" && name !== deletedId) orphans.push({ at: out.length, indent: t.indent, id: name });
    }
  });
  restoreOrphans(out, orphans, stateStructure);
  return out;
};

const deleteStateNode = (source: string, model: FlowchartModel, nodeId: string): string => {
  const node = model.nodes.find((n) => n.id === nodeId);
  if (node === undefined) return source;
  const lines = source.split(/\r?\n/);
  const remove = new Set<number>();

  if (node.shape === "note") {
    const link = model.edges.find((e) => e.note !== undefined && (e.from === nodeId || e.to === nodeId));
    if (link === undefined) return source;
    const target = link.from === nodeId ? link.to : link.from;
    const noteRe = new RegExp(`^\\s*note\\s+${link.note}\\s+of\\s+${escapeRegex(target)}\\s*(:.*)?$`, "i");
    for (let i = 0; i < lines.length; i++) {
      const m = noteRe.exec(lines[i] ?? "");
      if (m === null) continue;
      remove.add(i);
      if (m[1] !== undefined) continue;
      for (let j = i + 1; j < lines.length; j++) {
        remove.add(j);
        if (/^\s*end\s+note\s*$/i.test(lines[j] ?? "")) break;
      }
    }
    return remove.size === 0 ? source : lines.filter((_, i) => !remove.has(i)).join("\n");
  }

  if (node.shape === "start" || node.shape === "end") {
    // A marker has no line of its own: it goes when the transitions that use it go.
    for (const edge of model.edges) {
      if (edge.note !== undefined || (edge.from !== nodeId && edge.to !== nodeId)) continue;
      const line = findFlowLineForEdge(source, model, edge);
      if (line !== undefined) remove.add(line - 1);
    }
    return remove.size === 0 ? source : removeStateLines(lines, remove).join("\n");
  }

  const escaped = escapeRegex(nodeId);
  const declRe = new RegExp(
    `^\\s*(?:state\\s+(?:"[^"]*"\\s+as\\s+)?${escaped}(?:\\s*<<[^>]*>>)?|${escaped}(?:\\s*:.*)?)\\s*$`,
  );
  const noteRe = new RegExp(`^\\s*note\\s+(?:left|right)\\s+of\\s+${escaped}\\s*(:.*)?$`, "i");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (raw.trim().startsWith("%%") || remove.has(i)) continue;
    const t = parseStateTransitionLine(raw, 0);
    if (t !== undefined) {
      if (t.from === nodeId || t.to === nodeId) remove.add(i);
      continue;
    }
    if (declRe.test(raw)) {
      remove.add(i);
      continue;
    }
    const note = noteRe.exec(raw);
    if (note !== null) {
      remove.add(i);
      if (note[1] !== undefined) continue;
      for (let j = i + 1; j < lines.length; j++) {
        remove.add(j);
        if (/^\s*end\s+note\s*$/i.test(lines[j] ?? "")) break;
      }
    }
  }
  if (remove.size === 0) return source;
  const out = removeStateLines(lines, remove, nodeId);
  if (out.some((l) => !l.trim().startsWith("%%") && mentionsId(stateStructure(l), nodeId))) return source;
  return dropIdFromArcAnnotations(out, nodeId).join("\n");
};

/**
 * Deletes a Flowchart node or a State, with every edge that touches it and every annotation that
 * names it. Nodes on the other end of those edges stay. Returns the source unchanged when the node
 * is used on a line this cannot safely rewrite.
 */
export const deleteCuratedFlowNode = (
  source: string,
  model: FlowchartModel,
  nodeId: string,
): string => {
  if (!model.nodes.some((n) => n.id === nodeId)) return source;
  return model.kind === "state"
    ? deleteStateNode(source, model, nodeId)
    : deleteFlowchartNode(source, nodeId);
};

/* ============================================================================
 * FLOWCHART NODE SHAPES
 * ============================================================================ */

export type FlowEditableShape =
  | "rect"
  | "round"
  | "stadium"
  | "diamond"
  | "circle"
  | "doublecircle"
  | "cylinder"
  | "subroutine"
  | "hexagon";

/** Longest brackets first, so `((` is never read as `(`. */
const FLOW_SHAPE_BRACKETS: ReadonlyArray<{
  readonly shape: FlowEditableShape;
  readonly open: string;
  readonly close: string;
}> = [
  { shape: "doublecircle", open: "(((", close: ")))" },
  { shape: "stadium", open: "([", close: "])" },
  { shape: "cylinder", open: "[(", close: ")]" },
  { shape: "circle", open: "((", close: "))" },
  { shape: "subroutine", open: "[[", close: "]]" },
  { shape: "hexagon", open: "{{", close: "}}" },
  { shape: "rect", open: "[", close: "]" },
  { shape: "round", open: "(", close: ")" },
  { shape: "diamond", open: "{", close: "}" },
];

export const FLOW_SHAPES: ReadonlyArray<{ readonly shape: FlowEditableShape; readonly label: string }> = [
  { shape: "rect", label: "Rectangle" },
  { shape: "round", label: "Rounded" },
  { shape: "stadium", label: "Pill" },
  { shape: "diamond", label: "Decision" },
  { shape: "circle", label: "Circle" },
  { shape: "doublecircle", label: "Double circle" },
  { shape: "cylinder", label: "Database" },
  { shape: "subroutine", label: "Subroutine" },
  { shape: "hexagon", label: "Hexagon" },
];

interface FlowNodeDeclaration {
  readonly line: number;
  /** Offset of the opening bracket in the line. */
  readonly start: number;
  /** Offset just past the closing bracket. */
  readonly end: number;
  readonly open: string;
  readonly close: string;
  readonly label: string;
}

/** Finds where a Flowchart node gets its label and shape: the first `Id[...]`, `Id(...)` or `Id{...}`. */
const findFlowNodeDeclaration = (
  lines: ReadonlyArray<string>,
  nodeId: string,
): FlowNodeDeclaration | undefined => {
  const re = new RegExp(`(^|[^${ID_CLASS}])${escapeRegex(nodeId)}(?=[[({])`, "g");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.startsWith("%%") || /^subgraph\b/i.test(trimmed)) continue;
    re.lastIndex = 0;
    for (let m = re.exec(line); m !== null; m = re.exec(line)) {
      const start = m.index + (m[1] ?? "").length + nodeId.length;
      const bracket = FLOW_SHAPE_BRACKETS.find((b) => line.startsWith(b.open, start));
      if (bracket === undefined) continue;
      const bodyStart = start + bracket.open.length;
      let closeAt = -1;
      if (line[bodyStart] === '"') {
        const quoteEnd = line.indexOf('"', bodyStart + 1);
        closeAt = quoteEnd >= 0 ? line.indexOf(bracket.close, quoteEnd + 1) : -1;
      } else {
        closeAt = line.indexOf(bracket.close, bodyStart);
      }
      if (closeAt < 0) continue;
      return {
        line: i,
        start,
        end: closeAt + bracket.close.length,
        open: bracket.open,
        close: bracket.close,
        label: line.slice(bodyStart, closeAt),
      };
    }
  }
  return undefined;
};

/** Changes a Flowchart node's shape by swapping the brackets around its label. */
export const setCuratedFlowNodeShape = (
  source: string,
  model: FlowchartModel,
  nodeId: string,
  shape: FlowEditableShape,
): string => {
  if (model.kind !== "flowchart") return source;
  const node = model.nodes.find((n) => n.id === nodeId);
  const bracket = FLOW_SHAPE_BRACKETS.find((b) => b.shape === shape);
  if (node === undefined || bracket === undefined || node.shape === shape) return source;
  const lines = source.split(/\r?\n/);
  const decl = findFlowNodeDeclaration(lines, nodeId);
  if (decl !== undefined) {
    const line = lines[decl.line] ?? "";
    lines[decl.line] =
      `${line.slice(0, decl.start)}${bracket.open}${decl.label}${bracket.close}${line.slice(decl.end)}`;
    return lines.join("\n");
  }
  // A bare node has no brackets yet: declare it on its own line.
  const label = [node.label, node.sublabel].filter((x) => x !== undefined && x.length > 0).join("\n");
  const text = (label.length > 0 ? label : nodeId).replaceAll("\n", "<br/>");
  lines.splice(endOfContent(lines), 0, `  ${nodeId}${bracket.open}${text}${bracket.close}`);
  return lines.join("\n");
};

/* ============================================================================
 * SUBGRAPHS AND COMPOSITE STATES
 * ============================================================================ */

interface ClusterBlock {
  /** 0-based line of the `subgraph` or `state … {` header. */
  readonly start: number;
  /** 0-based line of the matching `end` or `}`. */
  readonly end: number;
}

const SUBGRAPH_RE = /^(\s*)subgraph\s+(.*?)\s*$/i;
const COMPOSITE_RE = /^(\s*)state\s+(?:"([^"]*)"\s+as\s+)?([A-Za-z0-9_.-]+)\s*\{\s*$/;

const subgraphHeaderId = (rest: string): string | undefined =>
  /^([A-Za-z0-9_.-]+)(?=\s*(?:\[|$))/.exec(rest)?.[1];

const subgraphHeaderTitle = (rest: string): string => {
  const bracket = /\[\s*"?(.*?)"?\s*\]\s*$/.exec(rest);
  if (bracket !== null) return bracket[1] ?? "";
  return rest.replace(/^"|"$/g, "");
};

const findFlowClusterBlock = (
  lines: ReadonlyArray<string>,
  model: FlowchartModel,
  clusterId: string,
): ClusterBlock | undefined => {
  const cluster = model.clusters.find((c) => c.id === clusterId);
  if (cluster === undefined) return undefined;

  if (model.kind === "state") {
    for (let i = 0; i < lines.length; i++) {
      const m = COMPOSITE_RE.exec(lines[i] ?? "");
      if (m === null || m[3] !== clusterId) continue;
      let depth = 1;
      for (let j = i + 1; j < lines.length; j++) {
        const t = (lines[j] ?? "").trim();
        if (/\{\s*$/.test(t)) depth += 1;
        else if (t === "}") depth -= 1;
        if (depth === 0) return { start: i, end: j };
      }
      return undefined;
    }
    return undefined;
  }

  const closeOf = (start: number): number | undefined => {
    let depth = 1;
    for (let j = start + 1; j < lines.length; j++) {
      const t = (lines[j] ?? "").trim();
      if (/^subgraph\b/i.test(t)) depth += 1;
      else if (/^end$/i.test(t)) depth -= 1;
      if (depth === 0) return j;
    }
    return undefined;
  };
  const headers: Array<{ readonly at: number; readonly rest: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const m = SUBGRAPH_RE.exec(lines[i] ?? "");
    if (m !== null) headers.push({ at: i, rest: m[2] ?? "" });
  }
  const header =
    headers.find((h) => subgraphHeaderId(h.rest) === clusterId) ??
    headers.find((h) => subgraphHeaderTitle(h.rest) === cluster.title);
  if (header === undefined) return undefined;
  const end = closeOf(header.at);
  return end === undefined ? undefined : { start: header.at, end };
};

/** The 1-based line of a subgraph's or composite state's header. */
export const findFlowLineForCluster = (
  source: string,
  model: FlowchartModel,
  clusterId: string,
): number | undefined => {
  const block = findFlowClusterBlock(source.split(/\r?\n/), model, clusterId);
  return block === undefined ? undefined : block.start + 1;
};

/** Renames a subgraph's or composite state's title, keeping its id. */
export const renameCuratedFlowCluster = (
  source: string,
  model: FlowchartModel,
  clusterId: string,
  title: string,
): string => {
  const clean = title.trim().replaceAll('"', "'");
  if (clean.length === 0 || clean === model.clusters.find((c) => c.id === clusterId)?.title) return source;
  const lines = source.split(/\r?\n/);
  const block = findFlowClusterBlock(lines, model, clusterId);
  if (block === undefined) return source;
  const raw = lines[block.start] ?? "";

  if (model.kind === "state") {
    const m = COMPOSITE_RE.exec(raw);
    if (m === null) return source;
    lines[block.start] = `${m[1]}state "${clean}" as ${m[3]} {`;
    return lines.join("\n");
  }

  const m = SUBGRAPH_RE.exec(raw);
  if (m === null) return source;
  const id = subgraphHeaderId(m[2] ?? "");
  const bracketed = /[\]"]/.test(clean) ? `["${clean}"]` : `[${clean}]`;
  // A header without an id (`subgraph Some title`) gets Mermaid's generated id, so it keeps that form.
  lines[block.start] = id === clusterId ? `${m[1]}subgraph ${id} ${bracketed}` : `${m[1]}subgraph "${clean}"`;
  return lines.join("\n");
};

/** Removes a Flowchart subgraph's frame and keeps everything that was inside it. */
export const unwrapCuratedFlowCluster = (
  source: string,
  model: FlowchartModel,
  clusterId: string,
): string => {
  if (model.kind !== "flowchart") return source;
  const lines = source.split(/\r?\n/);
  const block = findFlowClusterBlock(lines, model, clusterId);
  if (block === undefined) return source;
  const out: Array<string> = [];
  lines.forEach((raw, i) => {
    if (i === block.start || i === block.end) return;
    if (i > block.start && i < block.end) {
      if (/^\s*direction\s+\w+\s*$/i.test(raw)) return;
      out.push(raw.startsWith("    ") ? raw.slice(2) : raw);
      return;
    }
    out.push(raw);
  });
  return clearCuratedGroupPad(out.join("\n"), clusterId);
};

/**
 * Takes a node out of every subgraph. A node is in a subgraph because a line inside it names the
 * node, so each such line has to go: a line that only declares the node is lifted out, and an edge
 * is moved to just after the subgraph, leaving a bare line behind for a neighbour that would
 * otherwise leave with it. Returns undefined when a line that names the node cannot be moved.
 */
const liftFlowNodeOutOfClusters = (
  lines: ReadonlyArray<string>,
  model: FlowchartModel,
  nodeId: string,
): { readonly lines: Array<string>; readonly declaration: string | undefined } | undefined => {
  const blocks = model.clusters
    .map((c) => ({ id: c.id, block: findFlowClusterBlock(lines, model, c.id) }))
    .filter((b): b is { id: string; block: ClusterBlock } => b.block !== undefined);
  const inside = (i: number, b: ClusterBlock): boolean => i > b.start && i < b.end;
  const size = (b: ClusterBlock): number => b.end - b.start;
  const innermost = (i: number) =>
    blocks.filter((b) => inside(i, b.block)).sort((x, y) => size(x.block) - size(y.block))[0];
  const outermost = (i: number) =>
    blocks.filter((b) => inside(i, b.block)).sort((x, y) => size(y.block) - size(x.block))[0];

  const dropped = new Set<number>();
  const movedAfter = new Map<number, Array<string>>();
  const moved: Array<{ readonly at: number; readonly indent: string; readonly otherId: string }> = [];
  let declaration: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    const outer = outermost(i);
    if (outer === undefined || trimmed.startsWith("%%") || !mentionsId(flowStructure(raw), nodeId)) continue;
    if (isSingleNodeToken(trimmed) && extractFlowTokenId(trimmed) === nodeId) {
      dropped.add(i);
      if (trimmed !== nodeId) declaration = trimmed;
      continue;
    }
    const edge = parseSimpleFlowEdgeLine(raw, 0);
    if (edge === undefined) return undefined;
    dropped.add(i);
    const outerIndent = /^(\s*)/.exec(lines[outer.block.start] ?? "")?.[1] ?? "  ";
    movedAfter.set(outer.block.end, [...(movedAfter.get(outer.block.end) ?? []), `${outerIndent}${trimmed}`]);
    const otherId = edge.fromId === nodeId ? edge.toId : edge.fromId;
    if (otherId !== nodeId) moved.push({ at: i, indent: edge.indent, otherId });
  }
  if (dropped.size === 0) return { lines: [...lines], declaration: undefined };

  // A neighbour stays in its subgraph only while a line in there still names it.
  const placeholders = new Map<number, string>();
  const covered = new Set<string>();
  for (const m of moved) {
    const home = innermost(m.at);
    if (home === undefined || model.nodes.find((n) => n.id === m.otherId)?.cluster !== home.id) continue;
    const key = `${home.id}\u0000${m.otherId}`;
    if (covered.has(key)) continue;
    const stillNamed = lines.some(
      (l, i) =>
        inside(i, home.block) &&
        !dropped.has(i) &&
        !l.trim().startsWith("%%") &&
        mentionsId(flowStructure(l), m.otherId),
    );
    if (stillNamed) continue;
    covered.add(key);
    placeholders.set(m.at, `${m.indent}${m.otherId}`);
  }

  const out: Array<string> = [];
  lines.forEach((raw, i) => {
    if (!dropped.has(i)) out.push(raw);
    else if (placeholders.has(i)) out.push(placeholders.get(i)!);
    for (const line of movedAfter.get(i) ?? []) out.push(line);
  });
  return { lines: out, declaration };
};

/**
 * Moves a Flowchart node into a subgraph, into a new subgraph of its own (`"new"`), or out of every
 * subgraph (`undefined`). Returns undefined when nothing changes or the node cannot be moved.
 */
export const moveCuratedFlowNodeToCluster = (
  source: string,
  model: FlowchartModel,
  nodeId: string,
  target: string | undefined,
): { readonly source: string; readonly clusterId: string | undefined; readonly line: number | undefined } | undefined => {
  if (model.kind !== "flowchart") return undefined;
  const node = model.nodes.find((n) => n.id === nodeId);
  if (node === undefined || node.cluster === target) return undefined;
  if (target !== undefined && target !== "new" && !model.clusters.some((c) => c.id === target)) {
    return undefined;
  }
  const lifted = liftFlowNodeOutOfClusters(source.split(/\r?\n/), model, nodeId);
  if (lifted === undefined) return undefined;
  const lines = lifted.lines;
  const token = lifted.declaration ?? nodeId;

  if (target === undefined) {
    if (lifted.declaration !== undefined) lines.splice(endOfContent(lines), 0, `  ${token}`);
    return { source: lines.join("\n"), clusterId: undefined, line: undefined };
  }
  if (target === "new") {
    const existing = new Set([...model.nodes.map((n) => n.id), ...model.clusters.map((c) => c.id)]);
    const clusterId = findNextId(existing, "Group");
    const at = endOfContent(lines);
    lines.splice(at, 0, `  subgraph ${clusterId} [Group]`, `    ${token}`, "  end");
    return { source: lines.join("\n"), clusterId, line: at + 1 };
  }
  const block = findFlowClusterBlock(lines, model, target);
  if (block === undefined) return undefined;
  const indent = `${/^(\s*)/.exec(lines[block.start] ?? "")?.[1] ?? "  "}  `;
  lines.splice(block.end, 0, `${indent}${token}`);
  return { source: lines.join("\n"), clusterId: target, line: block.start + 1 };
};

/* ============================================================================
 * ER ENTITIES, FIELDS AND RELATIONSHIPS
 * ============================================================================ */

const unquoteEr = (name: string): string => name.replace(/^"|"$/g, "");
const quoteEr = (name: string): string => (/^[A-Za-z0-9_.-]+$/.test(name) ? name : `"${name}"`);

const erHeaderRe = (entityId: string): RegExp =>
  new RegExp(`^(\\s*)("?)${escapeRegex(entityId)}\\2(\\s*\\[[^\\]]*\\])?\\s*(\\{.*)?$`);

/** The lines of an entity's `NAME { … }` block, 0-based and inclusive. */
const findErBlock = (
  lines: ReadonlyArray<string>,
  entityId: string,
): { readonly start: number; readonly end: number } | undefined => {
  const re = erHeaderRe(entityId);
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i] ?? "");
    if (m === null || m[4] === undefined) continue;
    if (m[4].includes("}")) return { start: i, end: i };
    for (let j = i + 1; j < lines.length; j++) {
      if ((lines[j] ?? "").trim() === "}") return { start: i, end: j };
    }
    return undefined;
  }
  return undefined;
};

const erFieldLines = (lines: ReadonlyArray<string>, entityId: string): Array<number> => {
  const block = findErBlock(lines, entityId);
  if (block === undefined) return [];
  const out: Array<number> = [];
  for (let i = block.start + 1; i < block.end; i++) {
    const t = (lines[i] ?? "").trim();
    if (t.length > 0 && !t.startsWith("%%")) out.push(i);
  }
  return out;
};

const erStructure = (line: string): string => line.replace(/%%.*$/, "").replace(/:.*$/, "");

/** Each relationship line in source order, with the 0-based line it is on. */
const erRelationshipLines = (
  lines: ReadonlyArray<string>,
): Array<{ readonly at: number; readonly m: RegExpExecArray }> => {
  const out: Array<{ at: number; m: RegExpExecArray }> = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (raw.trim().startsWith("%%")) continue;
    const m = ER_REL_RE.exec(raw);
    if (m !== null) out.push({ at: i, m });
  }
  return out;
};

/** Adds an empty entity with an `id` key and returns its name. */
export const addCuratedErEntity = (
  source: string,
  model: ErModel,
): { readonly source: string; readonly entityId: string; readonly line: number } => {
  const entityId = findNextId(new Set(model.entities.map((e) => e.id)), "ENTITY_");
  const lines = source.split(/\r?\n/);
  const at = endOfContent(lines);
  lines.splice(at, 0, `  ${entityId} {`, "    uuid id PK", "  }");
  return { source: lines.join("\n"), entityId, line: at + 1 };
};

/**
 * Renames an entity everywhere it is used: its block, its relationships and its annotations.
 * An entity with an alias (`NAME["Shown name"]`) gets the alias changed instead.
 */
export const renameCuratedErEntity = (
  source: string,
  model: ErModel,
  entityId: string,
  newName: string,
): { readonly source: string; readonly entityId: string } => {
  const unchanged = { source, entityId };
  const entity = model.entities.find((e) => e.id === entityId);
  const typed = newName.trim();
  // Leaving the name as it is drawn is not a rename, whatever the id behind it looks like.
  if (entity === undefined || typed.length === 0 || typed === entity.label) return unchanged;
  const lines = source.split(/\r?\n/);

  const header = erHeaderRe(entityId);
  const aliasAt = lines.findIndex((l) => header.exec(l)?.[3] !== undefined);
  if (aliasAt >= 0) {
    const m = header.exec(lines[aliasAt] ?? "")!;
    lines[aliasAt] = `${m[1]}${m[2]}${entityId}${m[2]}["${typed.replaceAll('"', "'")}"]${m[4] !== undefined ? ` ${m[4]}` : ""}`;
    const next = lines.join("\n");
    return next === source ? unchanged : { source: next, entityId };
  }

  const nextId = typed.replace(/\s+/g, "_").replace(/[^A-Za-z0-9_-]/g, "");
  if (nextId.length === 0 || nextId === entityId || model.entities.some((e) => e.id === nextId)) {
    return unchanged;
  }
  const renamed = lines.map((raw) => {
    if (raw.trim().startsWith("%%")) return raw;
    const rel = ER_REL_RE.exec(raw);
    if (rel !== null) {
      const left = unquoteEr(rel[2]!) === entityId ? nextId : rel[2]!;
      const right = unquoteEr(rel[4]!) === entityId ? nextId : rel[4]!;
      const label = rel[5] === undefined ? "" : ` : ${rel[5]}`;
      return `${rel[1]}${left} ${rel[3]} ${right}${label}`;
    }
    const head = header.exec(raw);
    if (head !== null) return `${head[1]}${nextId}${head[4] !== undefined ? ` ${head[4]}` : ""}`;
    return raw;
  });
  return { source: renameIdInArcAnnotations(renamed, entityId, nextId).join("\n"), entityId: nextId };
};

/** Deletes an entity with its fields, every relationship that touches it and its annotations. */
export const deleteCuratedErEntity = (source: string, model: ErModel, entityId: string): string => {
  if (!model.entities.some((e) => e.id === entityId)) return source;
  const lines = source.split(/\r?\n/);
  const block = findErBlock(lines, entityId);
  const header = erHeaderRe(entityId);
  const out: Array<string> = [];
  const orphans: Array<{ at: number; indent: string; id: string }> = [];
  lines.forEach((raw, i) => {
    if (block !== undefined && i >= block.start && i <= block.end) return;
    if (raw.trim().startsWith("%%")) {
      out.push(raw);
      return;
    }
    const rel = ER_REL_RE.exec(raw);
    if (rel !== null) {
      const left = unquoteEr(rel[2]!);
      const right = unquoteEr(rel[4]!);
      if (left === entityId || right === entityId) {
        const other = left === entityId ? right : left;
        if (other !== entityId) orphans.push({ at: out.length, indent: rel[1] ?? "  ", id: other });
        return;
      }
    } else if (header.test(raw)) {
      return;
    }
    out.push(raw);
  });
  restoreOrphans(out, orphans, erStructure);
  return dropIdFromArcAnnotations(out, entityId).join("\n");
};

/** Deletes one relationship line. Both entities stay, even one that had no block of its own. */
export const deleteCuratedErRelationship = (
  source: string,
  model: ErModel,
  relationshipIndex: number,
): string => {
  const rel = model.relationships.find((r) => r.index === relationshipIndex);
  if (rel === undefined) return source;
  const lineNum = findErLineForRelationship(source, rel);
  if (lineNum === undefined) return source;
  const lines = source.split(/\r?\n/);
  const m = ER_REL_RE.exec(lines[lineNum - 1] ?? "");
  if (m === null) return source;
  const out = lines.filter((_, i) => i !== lineNum - 1);
  const pair = [unquoteEr(m[2]!), unquoteEr(m[4]!)];
  restoreOrphans(
    out,
    pair.map((id) => ({ at: lineNum - 1, indent: m[1] ?? "  ", id })),
    erStructure,
  );
  // Drop the focal mark only when no other relationship still joins the same two entities.
  const stillJoined = erRelationshipLines(out).some(({ m: other }) => {
    const ends = [unquoteEr(other[2]!), unquoteEr(other[4]!)];
    return ends.includes(pair[0]!) && ends.includes(pair[1]!);
  });
  if (stillJoined) return out.join("\n");
  const focalAt = out.findIndex((l) => ARC_EDGE_LIST_RE.test(l));
  if (focalAt < 0) return out.join("\n");
  const focal = ARC_EDGE_LIST_RE.exec(out[focalAt]!)!;
  const kept = (focal[2] ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .filter((part) => {
      const e = ARC_EDGE_ENTRY_RE.exec(part);
      return e === null || !(pair.includes(e[1]!) && pair.includes(e[2]!));
    });
  if (kept.length === 0) out.splice(focalAt, 1);
  else out[focalAt] = `${focal[1]} ${kept.join(", ")}`;
  return out.join("\n");
};

/** Adds a one-to-many relationship between two entities, after the last relationship line. */
export const insertCuratedErRelationship = (
  source: string,
  model: ErModel,
  fromId: string,
  toId: string,
): { readonly source: string; readonly relationshipIndex: number; readonly line: number } | undefined => {
  const known = (id: string) => model.entities.some((e) => e.id === id);
  if (fromId === toId || !known(fromId) || !known(toId)) return undefined;
  const lines = source.split(/\r?\n/);
  const rels = erRelationshipLines(lines);
  const last = rels[rels.length - 1];
  const at = last !== undefined ? last.at + 1 : findArcAnnotationInsertIndex(lines);
  lines.splice(at, 0, `  ${quoteEr(fromId)} ||--o{ ${quoteEr(toId)} : relates`);
  return {
    source: lines.join("\n"),
    relationshipIndex: last !== undefined ? rels.length : rels.filter((r) => r.at < at).length,
    line: at + 1,
  };
};

export type ErCardinality = "onlyOne" | "zeroOrOne" | "oneOrMore" | "zeroOrMore";

export const ER_CARDINALITIES: ReadonlyArray<{ readonly value: ErCardinality; readonly label: string }> = [
  { value: "onlyOne", label: "exactly one" },
  { value: "zeroOrOne", label: "zero or one" },
  { value: "oneOrMore", label: "one or more" },
  { value: "zeroOrMore", label: "zero or more" },
];

const ER_LEFT_MARK: Readonly<Record<ErCardinality, string>> = {
  onlyOne: "||",
  zeroOrOne: "|o",
  oneOrMore: "}|",
  zeroOrMore: "}o",
};
const ER_RIGHT_MARK: Readonly<Record<ErCardinality, string>> = {
  onlyOne: "||",
  zeroOrOne: "o|",
  oneOrMore: "|{",
  zeroOrMore: "o{",
};

const rewriteErOperator = (
  source: string,
  model: ErModel,
  relationshipIndex: number,
  rewrite: (
    op: { readonly left: string; readonly line: string; readonly right: string },
    leftIsFrom: boolean,
  ) => string,
): string => {
  const rel = model.relationships.find((r) => r.index === relationshipIndex);
  if (rel === undefined) return source;
  const lineNum = findErLineForRelationship(source, rel);
  if (lineNum === undefined) return source;
  const lines = source.split(/\r?\n/);
  const m = ER_REL_RE.exec(lines[lineNum - 1] ?? "");
  const op = m === null ? null : /^(.+?)(--|\.\.)(.+)$/.exec(m[3]!);
  if (m === null || op === null) return source;
  const leftIsFrom = unquoteEr(m[2]!) === rel.from.entity;
  const nextOp = rewrite({ left: op[1]!, line: op[2]!, right: op[3]! }, leftIsFrom);
  const label = m[5] === undefined ? "" : ` : ${m[5]}`;
  lines[lineNum - 1] = `${m[1]}${m[2]} ${nextOp} ${m[4]}${label}`;
  return lines.join("\n");
};

/** Sets how many rows of the entity at one end of a relationship take part in it. */
export const setCuratedErCardinality = (
  source: string,
  model: ErModel,
  relationshipIndex: number,
  end: CuratedEdgeEnd,
  cardinality: ErCardinality,
): string =>
  rewriteErOperator(source, model, relationshipIndex, (op, leftIsFrom) => {
    const editLeft = (end === "from") === leftIsFrom;
    return editLeft
      ? `${ER_LEFT_MARK[cardinality]}${op.line}${op.right}`
      : `${op.left}${op.line}${ER_RIGHT_MARK[cardinality]}`;
  });

/** Switches a relationship between identifying (solid `--`) and non-identifying (dashed `..`). */
export const setCuratedErIdentifying = (
  source: string,
  model: ErModel,
  relationshipIndex: number,
  identifying: boolean,
): string =>
  rewriteErOperator(
    source,
    model,
    relationshipIndex,
    (op) => `${op.left}${identifying ? "--" : ".."}${op.right}`,
  );

/** The 1-based line of one field row of an entity. */
export const findErLineForField = (
  source: string,
  entityId: string,
  fieldIndex: number,
): number | undefined => {
  const at = erFieldLines(source.split(/\r?\n/), entityId)[fieldIndex];
  return at === undefined ? undefined : at + 1;
};

/** The source text of a field row (`uuid id PK`), which is what the canvas lets you edit. */
export const getErFieldText = (source: string, entityId: string, fieldIndex: number): string => {
  const lines = source.split(/\r?\n/);
  const at = erFieldLines(lines, entityId)[fieldIndex];
  return at === undefined ? "" : (lines[at] ?? "").trim();
};

/** Adds a `text` field at the bottom of an entity, giving the entity a block if it had none. */
export const addCuratedErField = (
  source: string,
  model: ErModel,
  entityId: string,
): { readonly source: string; readonly fieldIndex: number; readonly line: number } | undefined => {
  const entity = model.entities.find((e) => e.id === entityId);
  if (entity === undefined) return undefined;
  const names = new Set(entity.fields.map((f) => f.name));
  const name = findNextId(names, "field_");
  const lines = source.split(/\r?\n/);
  const block = findErBlock(lines, entityId);
  if (block === undefined || block.start === block.end) {
    if (block !== undefined) return undefined;
    const at = endOfContent(lines);
    lines.splice(at, 0, `  ${quoteEr(entityId)} {`, `    text ${name}`, "  }");
    return { source: lines.join("\n"), fieldIndex: 0, line: at + 2 };
  }
  const indent = `${/^(\s*)/.exec(lines[block.start] ?? "")?.[1] ?? "  "}  `;
  const fieldIndex = erFieldLines(lines, entityId).length;
  lines.splice(block.end, 0, `${indent}text ${name}`);
  return { source: lines.join("\n"), fieldIndex, line: block.end + 1 };
};

/** Replaces a field row with new text. A row needs at least a type and a name. */
export const setCuratedErFieldText = (
  source: string,
  entityId: string,
  fieldIndex: number,
  text: string,
): string => {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!/^\S+\s+\S+/.test(clean) || /[{}]/.test(clean)) return source;
  const lines = source.split(/\r?\n/);
  const at = erFieldLines(lines, entityId)[fieldIndex];
  if (at === undefined || (lines[at] ?? "").trim() === text.trim()) return source;
  const indent = /^(\s*)/.exec(lines[at] ?? "")?.[1] ?? "    ";
  lines[at] = `${indent}${clean}`;
  return lines.join("\n");
};

export const deleteCuratedErField = (source: string, entityId: string, fieldIndex: number): string => {
  const lines = source.split(/\r?\n/);
  const at = erFieldLines(lines, entityId)[fieldIndex];
  if (at === undefined) return source;
  lines.splice(at, 1);
  return lines.join("\n");
};
