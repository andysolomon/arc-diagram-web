import { actorTreatment, rgba, type ResolvedTheme } from "../../themes.ts";
import type { GraphLayout, PositionedGraphEdge, PositionedGraphNode } from "./layout.ts";
import type { GraphDiagramModel } from "./model.ts";

const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const nodeStyleForShape = (theme: ResolvedTheme, shape: PositionedGraphNode["node"]["shape"]) => {
  const t = theme.tokens;
  if (shape === "diamond") return actorTreatment(theme, "focal");
  if (shape === "database") return actorTreatment(theme, "store");
  if (shape === "stadium") return actorTreatment(theme, "input");
  if (shape === "start" || shape === "end") {
    return { fill: t.accent, stroke: t.accent, tagFill: t.accent, tagInk: t.paper };
  }
  return actorTreatment(theme, "backend");
};

const renderStaticNode = (pn: PositionedGraphNode, theme: ResolvedTheme): string => {
  const t = theme.tokens;
  const st = nodeStyleForShape(theme, pn.node.shape);

  if (pn.node.shape === "start") {
    return `<circle cx="${pn.cx}" cy="${pn.cy}" r="10" fill="${t.accent}" stroke="${t.paper}" stroke-width="2"/>`;
  }
  if (pn.node.shape === "end") {
    return [
      `<circle cx="${pn.cx}" cy="${pn.cy}" r="12" fill="none" stroke="${t.muted}" stroke-width="1.6"/>`,
      `<circle cx="${pn.cx}" cy="${pn.cy}" r="7" fill="${t.accent}"/>`,
    ].join("");
  }

  let shapeEl: string;
  if (pn.node.shape === "diamond") {
    const pts = `${pn.cx},${pn.y} ${pn.x + pn.width},${pn.cy} ${pn.cx},${pn.y + pn.height} ${pn.x},${pn.cy}`;
    shapeEl = `<polygon points="${pts}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.2"/>`;
  } else if (pn.node.shape === "database") {
    const ry = 7;
    const rx = pn.width / 2;
    const topY = pn.y + ry;
    const botY = pn.y + pn.height - ry;
    shapeEl = [
      `<path d="M ${pn.x} ${topY} L ${pn.x} ${botY} A ${rx} ${ry} 0 0 0 ${pn.x + pn.width} ${botY} L ${pn.x + pn.width} ${topY}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.15"/>`,
      `<ellipse cx="${pn.cx}" cy="${topY}" rx="${rx}" ry="${ry}" fill="${t.paper2}" stroke="${st.stroke}" stroke-width="1.15"/>`,
    ].join("");
  } else if (pn.node.shape === "circle") {
    shapeEl = `<circle cx="${pn.cx}" cy="${pn.cy}" r="${pn.width / 2}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.15"/>`;
  } else {
    const rx = pn.node.shape === "stadium" ? pn.height / 2 : pn.node.shape === "rounded" ? 10 : 6;
    shapeEl = `<rect x="${pn.x}" y="${pn.y}" width="${pn.width}" height="${pn.height}" rx="${rx}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.15"/>`;
  }

  const textY = pn.node.shape === "database" ? pn.cy + 7 : pn.cy + 4;
  return [
    `<g data-graph-node="${esc(pn.node.id)}">`,
    shapeEl,
    `<text x="${pn.cx}" y="${textY}" text-anchor="middle" fill="${t.ink}" font-family="${esc(theme.fonts.sans)}" font-size="12" font-weight="600">${esc(pn.node.label)}</text>`,
    `</g>`,
  ].join("");
};

const renderStaticEdge = (edge: PositionedGraphEdge, theme: ResolvedTheme): string => {
  const t = theme.tokens;
  const stroke = edge.style === "==>" ? t.accent : edge.isBackEdge ? t.link : t.muted;
  const sw = edge.style === "==>" ? "2.1" : "1.3";
  const dash = edge.style === "-.->" ? ' stroke-dasharray="5 4"' : "";
  const mEnd = edge.style === "---" ? "" : ` marker-end="url(#${edge.style === "==>" ? "ag-arrow-accent" : edge.isBackEdge ? "ag-arrow-link" : "ag-arrow-muted"})"`;
  const mStart = edge.style === "<-->" ? ' marker-start="url(#ag-arrow-muted-start)"' : "";

  const labelEl =
    edge.label.length > 0
      ? [
          `<rect x="${edge.labelX - edge.labelWidth / 2}" y="${edge.labelY - 10}" width="${edge.labelWidth}" height="20" rx="5" fill="${t.paper2}" stroke="${rgba(t.inkRgb, 0.16)}" stroke-width="0.9"/>`,
          `<text x="${edge.labelX}" y="${edge.labelY + 3.5}" text-anchor="middle" fill="${t.ink}" font-family="${esc(theme.fonts.mono)}" font-size="9" font-weight="500">${esc(edge.label)}</text>`,
        ].join("")
      : "";

  return [
    `<g data-graph-edge="${edge.index}">`,
    `<path d="${edge.pathD}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash}${mStart}${mEnd}/>`,
    labelEl,
    `</g>`,
  ].join("");
};

/**
 * Renders a curated Flowchart or State diagram as a standalone Arc SVG string (with optional
 * adaptive `prefers-color-scheme: dark` overrides for `.auto.svg` export).
 */
export const renderGraphSvgString = (options: {
  readonly model: GraphDiagramModel;
  readonly layout: GraphLayout;
  readonly theme: ResolvedTheme;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
  readonly dots: boolean;
  readonly mermaidSource: string;
}): string => {
  const { model, layout, theme, adaptiveDarkTheme, dots, mermaidSource } = options;
  const t = theme.tokens;

  const adaptiveCss =
    adaptiveDarkTheme !== undefined
      ? `<style>@media (prefers-color-scheme: dark) { svg.arc-graph-svg { background: ${adaptiveDarkTheme.tokens.paper}; } .arc-graph-bg { fill: ${adaptiveDarkTheme.tokens.paper}; } }</style>`
      : "";

  const defs = [
    `<defs>`,
    `<marker id="ag-arrow-muted" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="${t.muted}"/></marker>`,
    `<marker id="ag-arrow-muted-start" viewBox="0 0 10 10" refX="1.5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M9 1.5 L1.5 5 L9 8.5 Z" fill="${t.muted}"/></marker>`,
    `<marker id="ag-arrow-link" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="${t.link}"/></marker>`,
    `<marker id="ag-arrow-accent" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="${t.accent}"/></marker>`,
    `<pattern id="ag-dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.75" fill="${rgba(t.inkRgb, 0.1)}"/></pattern>`,
    `</defs>`,
  ].join("");

  const bg = `<rect class="arc-graph-bg" x="0" y="0" width="${layout.width}" height="${layout.height}" rx="10" fill="${t.paper}" stroke="${rgba(t.inkRgb, 0.08)}" stroke-width="1"/>`;
  const dotRect = dots
    ? `<rect x="1" y="1" width="${layout.width - 2}" height="${layout.height - 2}" rx="9" fill="url(#ag-dots)"/>`
    : "";

  const edgesSvg = layout.edges.map((e) => renderStaticEdge(e, theme)).join("");
  const nodesSvg = layout.nodes.map((n) => renderStaticNode(n, theme)).join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" class="arc-graph-svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="${esc(model.title)}" data-arc-engine="curated-graph" data-arc-kind="${model.kind}">`,
    `<title>${esc(model.title)}</title>`,
    `<metadata class="arc-mermaid-source">${esc(mermaidSource)}</metadata>`,
    adaptiveCss,
    defs,
    bg,
    dotRect,
    edgesSvg,
    nodesSvg,
    `</svg>`,
  ].join("");
};
