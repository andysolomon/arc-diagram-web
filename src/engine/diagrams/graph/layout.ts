import { estimateTextWidth } from "../sequence/layout.ts";
import type {
  GraphDiagramModel,
  GraphEdgeStyle,
  GraphNode,
  GraphNodeShape,
} from "./model.ts";
import { STATE_END_ID, STATE_START_ID } from "./parse.ts";

export interface PositionedGraphNode {
  readonly node: GraphNode;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
  readonly hasCustomPos: boolean;
}

export interface PositionedGraphEdge {
  readonly index: number;
  readonly fromId: string;
  readonly toId: string;
  readonly style: GraphEdgeStyle;
  readonly label: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly pathD: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly labelWidth: number;
  readonly isBackEdge: boolean;
  readonly isSelfLoop: boolean;
}

export interface GraphLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyArray<PositionedGraphNode>;
  readonly edges: ReadonlyArray<PositionedGraphEdge>;
  readonly hasCustomLayout: boolean;
}

const snap4 = (n: number): number => Math.ceil(n / 4) * 4;
const round4 = (n: number): number => Math.round(n / 4) * 4;

const measureNodeSize = (
  label: string,
  shape: GraphNodeShape,
): { readonly width: number; readonly height: number } => {
  if (shape === "start" || shape === "end") {
    return { width: 28, height: 28 };
  }
  if (shape === "circle") {
    const d = Math.max(56, snap4(estimateTextWidth(label, 11, 0.62) + 28));
    return { width: d, height: d };
  }
  const textW = estimateTextWidth(label, 12, 0.62);
  if (shape === "diamond") {
    const w = Math.max(120, snap4(textW + 56));
    const h = Math.max(64, Math.min(92, snap4(w * 0.5)));
    return { width: w, height: h };
  }
  if (shape === "database") {
    return { width: Math.max(128, snap4(textW + 36)), height: 56 };
  }
  return {
    width: Math.max(116, snap4(textW + 36)),
    height: 44,
  };
};

/**
 * Computes exact intersection point on a node's boundary facing `(targetX, targetY)`.
 */
const boundaryPort = (
  node: PositionedGraphNode,
  targetX: number,
  targetY: number,
): { readonly x: number; readonly y: number } => {
  const dx = targetX - node.cx;
  const dy = targetY - node.cy;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x: node.cx, y: node.cy };
  }
  const hw = node.width / 2;
  const hh = node.height / 2;

  if (node.node.shape === "start" || node.node.shape === "end" || node.node.shape === "circle") {
    const len = Math.hypot(dx, dy);
    const r = Math.min(hw, hh);
    return { x: node.cx + (dx / len) * r, y: node.cy + (dy / len) * r };
  }

  if (node.node.shape === "diamond") {
    // Diamond boundary: |x/hw| + |y/hh| = 1
    const scale = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
    return { x: node.cx + dx * scale, y: node.cy + dy * scale };
  }

  // Axis-aligned rectangle / rounded / stadium / database port
  const sx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const sy = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const s = Math.min(sx, sy);
  return { x: node.cx + dx * s, y: node.cy + dy * s };
};

export const layoutGraphDiagram = (model: GraphDiagramModel): GraphLayout => {
  const horizontal = model.direction === "LR" || model.direction === "RL";
  const reversed = model.direction === "RL" || model.direction === "BT";

  // 1. Cycle-safe topological ranking (DFS classifies back-edges so retry loops stay tidy)
  const outEdges = new Map<string, Array<string>>();
  const inDegree = new Map<string, number>();
  for (const n of model.nodes) {
    outEdges.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of model.edges) {
    if (e.from === e.to) continue;
    outEdges.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  const state = new Map<string, 0 | 1 | 2>();
  const backEdgePairs = new Set<string>();
  const dfs = (u: string) => {
    state.set(u, 1);
    for (const v of outEdges.get(u) ?? []) {
      const st = state.get(v) ?? 0;
      if (st === 1) {
        backEdgePairs.add(`${u}->${v}`);
      } else if (st === 0) {
        dfs(v);
      }
    }
    state.set(u, 2);
  };
  // Start DFS from roots (inDegree === 0 or __start__) first
  const roots = model.nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0 || n.id === STATE_START_ID);
  for (const r of roots) {
    if ((state.get(r.id) ?? 0) === 0) dfs(r.id);
  }
  for (const n of model.nodes) {
    if ((state.get(n.id) ?? 0) === 0) dfs(n.id);
  }

  // Compute longest-path rank over DAG edges (excluding back-edges)
  const rank = new Map<string, number>();
  for (const n of model.nodes) rank.set(n.id, 0);
  for (let pass = 0; pass < model.nodes.length; pass++) {
    let changed = false;
    for (const e of model.edges) {
      if (e.from === e.to || backEdgePairs.has(`${e.from}->${e.to}`)) continue;
      const rFrom = rank.get(e.from) ?? 0;
      const rTo = rank.get(e.to) ?? 0;
      if (rTo < rFrom + 1) {
        rank.set(e.to, rFrom + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Keep terminal [*] node strictly at the deepest rank
  if (rank.has(STATE_END_ID)) {
    let maxNonEnd = 0;
    for (const [id, r] of rank.entries()) {
      if (id !== STATE_END_ID) maxNonEnd = Math.max(maxNonEnd, r);
    }
    rank.set(STATE_END_ID, Math.max(rank.get(STATE_END_ID) ?? 0, maxNonEnd + 1));
  }

  const maxRank = Math.max(0, ...rank.values());
  const layers = new Map<number, Array<GraphNode>>();
  for (const n of model.nodes) {
    const r = reversed ? maxRank - (rank.get(n.id) ?? 0) : (rank.get(n.id) ?? 0);
    const arr = layers.get(r) ?? [];
    arr.push(n);
    layers.set(r, arr);
  }

  // 2. Measure every node and place layers on the 4px grid
  const sizeById = new Map<string, { readonly width: number; readonly height: number }>();
  for (const n of model.nodes) {
    sizeById.set(n.id, measureNodeSize(n.label, n.shape));
  }

  const pad = 56;
  const mainGap = horizontal ? 92 : 84;
  const crossGap = horizontal ? 40 : 88;

  // Measure each layer's main-axis thickness and cross-axis total span
  const layerOrder = [...layers.keys()].sort((a, b) => a - b);
  const layerCrossSpan = new Map<number, number>();
  const layerMainSize = new Map<number, number>();
  let maxCrossSpan = 0;

  for (const r of layerOrder) {
    const list = layers.get(r) ?? [];
    let crossTotal = 0;
    let mainMax = 0;
    for (let i = 0; i < list.length; i++) {
      const sz = sizeById.get(list[i]!.id)!;
      if (horizontal) {
        crossTotal += sz.height + (i > 0 ? crossGap : 0);
        mainMax = Math.max(mainMax, sz.width);
      } else {
        crossTotal += sz.width + (i > 0 ? crossGap : 0);
        mainMax = Math.max(mainMax, sz.height);
      }
    }
    layerCrossSpan.set(r, crossTotal);
    layerMainSize.set(r, mainMax);
    maxCrossSpan = Math.max(maxCrossSpan, crossTotal);
  }

  // Position nodes (honoring optional %% @arc node <id> x=... y=... overrides)
  const positionedNodes: Array<PositionedGraphNode> = [];
  let hasCustomLayout = false;
  let mainCursor = pad;

  for (const r of layerOrder) {
    const list = layers.get(r) ?? [];
    const mainThickness = layerMainSize.get(r) ?? 48;
    const span = layerCrossSpan.get(r) ?? 0;
    let crossCursor = pad + Math.round((maxCrossSpan - span) / 2);

    for (const node of list) {
      const sz = sizeById.get(node.id)!;
      const defaultX = horizontal
        ? round4(mainCursor + (mainThickness - sz.width) / 2)
        : round4(crossCursor);
      const defaultY = horizontal
        ? round4(crossCursor)
        : round4(mainCursor + (mainThickness - sz.height) / 2);

      const hasCustomPos = node.pos !== undefined;
      if (hasCustomPos) hasCustomLayout = true;
      const x = hasCustomPos ? round4(Math.max(16, node.pos!.x)) : defaultX;
      const y = hasCustomPos ? round4(Math.max(16, node.pos!.y)) : defaultY;

      positionedNodes.push({
        node,
        x,
        y,
        width: sz.width,
        height: sz.height,
        cx: round4(x + sz.width / 2),
        cy: round4(y + sz.height / 2),
        hasCustomPos,
      });

      crossCursor += (horizontal ? sz.height : sz.width) + crossGap;
    }

    mainCursor += mainThickness + mainGap;
  }

  const nodeById = new Map<string, PositionedGraphNode>(
    positionedNodes.map((pn) => [pn.node.id, pn]),
  );

  // 3. Route edges cleanly between node boundary ports
  const positionedEdges: Array<PositionedGraphEdge> = [];
  let maxEdgeX = 0;
  let maxEdgeY = 0;

  for (const edge of model.edges) {
    const src = nodeById.get(edge.from);
    const dst = nodeById.get(edge.to);
    if (src === undefined || dst === undefined) continue;

    const labelWidth =
      edge.label.length > 0 ? Math.max(36, snap4(estimateTextWidth(edge.label, 9, 0.62) + 16)) : 0;

    if (edge.from === edge.to) {
      // Self-loop curving cleanly above/right of the node
      const sx = src.x + src.width;
      const sy = src.cy - 8;
      const ex = src.x + src.width;
      const ey = src.cy + 10;
      const loopX = sx + 48;
      const pathD = `M ${sx} ${sy} C ${loopX} ${sy - 26}, ${loopX} ${ey + 26}, ${ex} ${ey}`;
      const lx = loopX + 8;
      const ly = src.cy;
      maxEdgeX = Math.max(maxEdgeX, lx + labelWidth / 2 + 16);
      maxEdgeY = Math.max(maxEdgeY, ey + 28);
      positionedEdges.push({
        index: edge.index,
        fromId: edge.from,
        toId: edge.to,
        style: edge.style,
        label: edge.label,
        x1: sx,
        y1: sy,
        x2: ex,
        y2: ey,
        pathD,
        labelX: lx,
        labelY: ly,
        labelWidth,
        isBackEdge: true,
        isSelfLoop: true,
      });
      continue;
    }

    const isBackEdge = backEdgePairs.has(`${edge.from}->${edge.to}`);
    const p1 = boundaryPort(src, dst.cx, dst.cy);
    const p2 = boundaryPort(dst, src.cx, src.cy);

    let pathD: string;
    let labelX: number;
    let labelY: number;

    if (isBackEdge) {
      // Arch back-edges (like retry loops) smoothly underneath or to the side so they don't cross forward lanes
      if (horizontal) {
        const archY = Math.max(src.y + src.height, dst.y + dst.height) + 46;
        const startX = src.cx;
        const startY = src.y + src.height;
        const endX = dst.cx;
        const endY = dst.y + dst.height;
        pathD = `M ${startX} ${startY} C ${startX} ${archY}, ${endX} ${archY}, ${endX} ${endY}`;
        labelX = (startX + endX) / 2;
        labelY = archY - 6;
        maxEdgeY = Math.max(maxEdgeY, archY + 24);
      } else {
        const archX = Math.max(src.x + src.width, dst.x + dst.width) + 52;
        const startX = src.x + src.width;
        const startY = src.cy;
        const endX = dst.x + dst.width;
        const endY = dst.cy;
        pathD = `M ${startX} ${startY} C ${archX} ${startY}, ${archX} ${endY}, ${endX} ${endY}`;
        labelX = archX + 6;
        labelY = (startY + endY) / 2;
        maxEdgeX = Math.max(maxEdgeX, archX + labelWidth / 2 + 24);
      }
    } else if (horizontal) {
      const midX = (p1.x + p2.x) / 2;
      pathD = `M ${p1.x} ${p1.y} C ${midX} ${p1.y}, ${midX} ${p2.y}, ${p2.x} ${p2.y}`;
      labelX = (p1.x + p2.x) / 2;
      labelY = (p1.y + p2.y) / 2;
    } else {
      const midY = (p1.y + p2.y) / 2;
      pathD = `M ${p1.x} ${p1.y} C ${p1.x} ${midY}, ${p2.x} ${midY}, ${p2.x} ${p2.y}`;
      labelX = (p1.x + p2.x) / 2;
      labelY = (p1.y + p2.y) / 2;
    }

    maxEdgeX = Math.max(maxEdgeX, labelX + labelWidth / 2 + 24);
    maxEdgeY = Math.max(maxEdgeY, labelY + 24);

    positionedEdges.push({
      index: edge.index,
      fromId: edge.from,
      toId: edge.to,
      style: edge.style,
      label: edge.label,
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      pathD,
      labelX,
      labelY,
      labelWidth,
      isBackEdge,
      isSelfLoop: false,
    });
  }

  // 4. Compute clean canvas bounds covering all nodes and routed edges
  let maxX = 480;
  let maxY = 320;
  for (const pn of positionedNodes) {
    maxX = Math.max(maxX, pn.x + pn.width + pad);
    maxY = Math.max(maxY, pn.y + pn.height + pad);
  }
  maxX = Math.max(maxX, maxEdgeX + 24);
  maxY = Math.max(maxY, maxEdgeY + 24);

  return {
    width: snap4(maxX),
    height: snap4(maxY),
    nodes: positionedNodes,
    edges: positionedEdges,
    hasCustomLayout,
  };
};
