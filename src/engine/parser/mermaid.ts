import { Effect } from "effect";
import { createMermaid, type Prepared, type RenderResult } from "mermaid";
import { DiagramRenderError, MermaidParseError } from "../errors.ts";
import { rgba, toMermaidThemeVariables, type ResolvedTheme } from "../themes.ts";
import { extractArcAnnotations, type ArcAnnotations } from "./annotations.ts";

export interface PreparedMermaidDiagram {
  readonly diagramType: string;
  readonly source: string;
  readonly prepared: Prepared;
  readonly model: unknown;
  readonly warnings: ReadonlyArray<string>;
  readonly annotations: ArcAnnotations;
}

export interface MermaidFallbackResult {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly diagramType: string;
  readonly warnings: ReadonlyArray<string>;
}

const normalizeWarnings = (warnings: ReadonlyArray<unknown> | undefined): ReadonlyArray<string> =>
  (warnings ?? []).map((w) => {
    if (typeof w === "string") return w;
    if (w !== null && typeof w === "object" && "message" in w) {
      return String((w as { readonly message: unknown }).message);
    }
    return String(w);
  });

const extractDimensionsFromSvg = (svg: string): { readonly width: number; readonly height: number } => {
  const vb = /viewBox="[^"]*?\s([\d.]+)\s+([\d.]+)"/i.exec(svg);
  if (vb !== null && vb[1] !== undefined && vb[2] !== undefined) {
    const width = Math.ceil(Number(vb[1]));
    const height = Math.ceil(Number(vb[2]));
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return { width, height };
    }
  }
  return { width: 800, height: 480 };
};

/**
 * Parses Mermaid syntax using mermaid.js's own parser (`mermaid.prepare`) without a DOM.
 */
export const prepareMermaid = (
  source: string,
): Effect.Effect<PreparedMermaidDiagram, MermaidParseError> =>
  Effect.tryPromise({
    try: async () => {
      const trimmed = source.trim();
      if (trimmed.length === 0) {
        throw new Error("Empty Mermaid input");
      }
      const instance = createMermaid();
      instance.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        deterministicIds: true,
        suppressErrorRendering: true,
      });
      const prepared = await instance.prepare(trimmed);
      const parseObj = prepared.parse as { readonly model?: unknown } | undefined;
      return {
        diagramType: prepared.diagramType,
        source: trimmed,
        prepared,
        model: parseObj?.model,
        warnings: normalizeWarnings(prepared.warnings),
        annotations: extractArcAnnotations(trimmed),
      };
    },
    catch: (cause) =>
      new MermaidParseError({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });

/**
 * Renders any valid Mermaid diagram through mermaid.js itself, themed with our active skin tokens.
 * Used as the universal fallback for diagram types without a curated renderer or when curated rendering opts out.
 */
export const renderMermaidFallback = (
  source: string,
  theme: ResolvedTheme,
  diagramId = "arc-mermaid-fallback",
): Effect.Effect<MermaidFallbackResult, DiagramRenderError> =>
  Effect.tryPromise({
    try: async () => {
      const instance = createMermaid();
      instance.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        deterministicIds: true,
        suppressErrorRendering: true,
        theme: "base",
        themeVariables: toMermaidThemeVariables(theme),
        fontFamily: theme.fonts.sans,
      });
      const rendered: RenderResult = await instance.render(diagramId, source.trim());
      const dims = extractDimensionsFromSvg(rendered.svg);
      const width =
        "width" in rendered && typeof rendered.width === "number" && rendered.width > 0
          ? Math.ceil(rendered.width)
          : dims.width;
      const height =
        "height" in rendered && typeof rendered.height === "number" && rendered.height > 0
          ? Math.ceil(rendered.height)
          : dims.height;

      // Ensure background paper rect & explicit width/height for standalone SVG and resvg PNG output
      const styledSvg = wrapMermaidFallbackSvg(rendered.svg, theme, width, height);

      // The wrapper pads the viewBox, so report the padded size that PNG and draw.io exports must match
      const padded = extractDimensionsFromSvg(styledSvg);

      return {
        svg: styledSvg,
        width: padded.width,
        height: padded.height,
        diagramType: rendered.diagramType,
        warnings: normalizeWarnings(rendered.warnings),
      };
    },
    catch: (cause) =>
      new DiagramRenderError({
        stage: "mermaid-fallback",
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });

const resolveMermaidCssVars = (svg: string, theme: ResolvedTheme): string => {
  const t = theme.tokens;
  const isDark = theme.mode === "dark";
  const softBand = rgba(t.inkRgb, isDark ? 0.05 : 0.04);
  const altBand = rgba(t.inkRgb, isDark ? 0.025 : 0.02);
  const accentSoft = rgba(t.accentRgb, isDark ? 0.22 : 0.16);
  const pie1 = t.accent;
  const pie2 = t.link;
  const pie3 = isDark ? "#2dd4bf" : "#0d9488";
  const pie4 = isDark ? "#f59e0b" : "#d97706";

  const fallbacks: Record<string, string> = {
    // Shared typography & stroke
    "--_ff": theme.fonts.sans,
    "--_fs": "13px",
    "--_sw": "1.2px",
    "--_l": t.muted,
    "--_ah": t.muted,
    "--_tx": t.ink,
    "--_tc": t.ink,
    "--_bg": t.paper,
    "--_fg": t.ink,
    "--_ac": t.accent,
    "--_p": t.backendFill,
    "--_s": t.paper2,
    "--_t": t.paper,
    "--_pb": t.muted,
    "--_pt": t.ink,
    "--_st": t.ink,

    // Flowchart & Class
    "--_mb": t.backendFill,
    "--_nb": t.muted,
    "--_nt": t.ink,
    "--_cb": t.paper2,
    "--_cs": t.ruleSolid,
    "--_ct": t.ink,
    "--_eb": t.paper,
    "--_el": t.paper2,
    "--_feb": t.paper2,
    "--_fel": t.ink,
    "--_et": t.muted,
    "--_cw": "1px",
    "--_ceb": t.paper,
    "--_cel": t.ink,

    // State Diagram
    "--_sbg": t.backendFill,
    "--_stx": t.ink,
    "--_seb": t.paper2,
    "--_tlc": t.ink,
    "--_trc": t.muted,
    "--_ctb": t.paper2,
    "--_cbg": t.paper,
    "--_ctc": t.ink,

    // Notes, wherever a diagram has them
    "--_nk": t.paper2,
    "--_no": t.ruleSolid,
    "--_nx": t.ink,

    // ER Diagram
    "--_ro": t.paper2,
    "--_re": t.backendFill,
    "--_eot": t.ink,
    "--_eet": t.ink,
    "--_eel": t.paper2,
    "--_eec": t.ink,
    "--_emf": t.paper,

    // Git Graph
    "--_glb": t.paper2,
    "--_gcc": t.ink,
    "--_gcs": "10px",
    "--_gtk": accentSoft,
    "--_gtr": t.accent,
    "--_gtc": t.ink,
    "--_gts": "10px",

    // Gantt
    "--_ggc": t.ruleSolid,
    "--_gb0": softBand,
    "--_gb1": altBand,
    "--_gb2": softBand,
    "--_gdb": t.paper2,
    "--_gdo": t.ruleSolid,
    "--_gab": accentSoft,
    "--_gao": t.accent,
    "--_gtb": t.backendFill,
    "--_gto": t.link,
    "--_gtd": t.ink,
    "--_gtt": t.ink,
    "--_gtx": t.ink,
    "--_gdl": t.accent,
    "--_gcb": accentSoft,
    "--_gco": t.accent,
    "--_gct": t.ink,

    // User Journey
    "--_jf0": t.backendFill,
    "--_jf1": t.paper2,
    "--_jfc": isDark ? "#fbbf24" : "#f59e0b",

    // Pie Chart
    "--_pi1": pie1,
    "--_pi2": pie2,
    "--_pi3": pie3,
    "--_pi4": pie4,
    "--_pkc": t.paper,
    "--_poc": t.ruleSolid,
    "--_psc": "#ffffff",
    "--_ptc": t.ink,
    "--_plc": t.ink,

    // Quadrant Chart
    "--_cvi": t.backendFill,
    "--_cvt": t.ink,
    "--_q1f": rgba(t.accentRgb, isDark ? 0.14 : 0.1),
    "--_q2f": softBand,
    "--_q3f": altBand,
    "--_q4f": rgba(t.inkRgb, isDark ? 0.04 : 0.03),
    "--_q1t": t.accent,
    "--_q2t": t.muted,
    "--_q3t": t.muted,
    "--_q4t": t.muted,
    "--_qeb": t.ruleSolid,
    "--_qib": rgba(t.inkRgb, 0.18),
    "--_qpf": t.accent,
    "--_qpt": t.ink,
    "--_qxt": t.muted,
    "--_qyt": t.muted,
    "--_qtf": t.ink,

    // Sequence (fallback)
    "--_ab": t.backendFill,
    "--_as": t.ink,
    "--_at": t.ink,
    "--_al": t.muted,
    "--_lb": t.paper,
    "--_ls": t.ruleSolid,
    "--_lt": t.muted,
    "--_actb": t.paper2,
    "--_acts": t.muted,
    "--_noteb": t.paper2,
    "--_notes": t.ruleSolid,
    "--_notet": t.ink,
    "--_ar": t.ink,
    "--_alc": t.muted,
    "--_lbr": t.ruleSolid,
    "--_lbb": t.paper,
    "--_ltc": t.muted,
    "--_lpt": t.muted,
    "--_stc": t.ink,
    "--_sc": t.muted,

    // Requirement diagram
    "--_rqrc": t.muted,
    "--_rqw": "1px",
    "--_rqlb": t.paper,
    "--_rqlc": t.ink,
    "--_rqt": t.ink,
    "--_rqb": t.backendFill,
    "--_rqc": t.muted,
    "--_rqs": "1.3px",
  };

  // Extract concrete fallback values declared in Mermaid's root style="--_x:var(--mermaid-y, #hex)"
  // Only fill entries we haven't already themed explicitly above.
  const styleMatch = /<svg\b[^>]*\bstyle="([^"]*)"/i.exec(svg);
  if (styleMatch !== null && styleMatch[1] !== undefined) {
    const declPattern = /(--_[a-zA-Z0-9_-]+)\s*:\s*var\([^,]+,\s*([^)]+)\)/g;
    for (const m of styleMatch[1].matchAll(declPattern)) {
      const name = m[1];
      const val = m[2]?.trim();
      if (
        name !== undefined &&
        fallbacks[name] === undefined &&
        val !== undefined &&
        !val.includes("var(") &&
        !val.includes("color(from") &&
        !val.includes("hsl(from") &&
        !val.includes("rgb(from")
      ) {
        fallbacks[name] = val;
      }
    }
  }

  let resolved = svg;
  for (let pass = 0; pass < 3; pass += 1) {
    resolved = resolved.replace(
      /var\((--_[a-zA-Z0-9_-]+)(?:,\s*([^)]+))?\)/g,
      (_m, name: string, inlineFb?: string) => {
        const mapped = fallbacks[name];
        if (mapped !== undefined) return mapped;
        if (inlineFb !== undefined && !inlineFb.includes("var(")) return inlineFb.trim();
        return t.muted;
      },
    );
  }
  return resolved;
};

export const buildMermaidFallbackDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  return `@media (prefers-color-scheme: dark) {
  .arc-fallback-bg { fill: ${t.paper}; }
  .edgePaths, .edge path { stroke: ${t.muted}; }
  .edge path.marker, .transition path.marker { fill: ${t.muted}; stroke: none; }
  .edge path.marker[fill="none"] { fill: none; stroke: ${t.muted}; }
  .clusters rect { fill: ${t.paper2}; stroke: ${t.ruleSolid}; }
  .clusters .statediagram-cluster rect { fill: ${t.paper2}; stroke: ${t.muted}; }
  .clusters .statediagram-cluster rect.inner { fill: ${t.paper}; }
  .clusters .statediagram-cluster rect.region { fill: none; stroke: none; }
  .clusters line { stroke: ${t.muted}; }
  .clusters text { fill: ${t.ink}; }
  .nodes rect, .nodes polygon, .nodes circle, .nodes ellipse, .nodes path { fill: ${t.backendFill}; stroke: ${t.muted}; }
  .nodes text { fill: ${t.ink}; }
  .nodes line { stroke: ${t.muted}; }
  .nodes .state-start, .nodes .end-state-inner, .nodes .fork-join { fill: ${t.muted}; stroke: ${t.muted}; }
  .nodes .note rect, .nodes .statediagram-note rect { fill: ${t.paper2}; stroke: ${t.ruleSolid}; }
  .edgeLabel rect { fill: ${t.paper2}; stroke: ${t.muted}; }
  .edgeLabel text { fill: ${t.ink}; }
}`;
};

const wrapMermaidFallbackSvg = (
  rawSvg: string,
  theme: ResolvedTheme,
  width: number,
  height: number,
): string => {
  const withVars = resolveMermaidCssVars(rawSvg, theme);
  const withDims = withVars.replace(
    /<svg\b([^>]*)>/i,
    (_full, attrs: string) => {
      let updated = attrs;
      if (!/\bxmlns=/.test(updated)) {
        updated += ' xmlns="http://www.w3.org/2000/svg"';
      }

      // Preserve Mermaid's original minX/minY (e.g. negative origins in gitGraph) and pad all 4 sides by 16px
      let minX = 0;
      let minY = 0;
      let vbW = width;
      let vbH = height;
      const vbMatch = /\bviewBox="([^"]*)"/i.exec(updated);
      if (vbMatch !== null && vbMatch[1] !== undefined) {
        const parts = vbMatch[1].trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
          minX = parts[0]!;
          minY = parts[1]!;
          vbW = Math.max(1, Math.ceil(parts[2]!));
          vbH = Math.max(1, Math.ceil(parts[3]!));
        }
      }
      const padX = minX - 16;
      const padY = minY - 16;
      const paddedW = vbW + 32;
      const paddedH = vbH + 32;

      if (vbMatch !== null) {
        updated = updated.replace(
          /\bviewBox="([^"]*)"/i,
          `viewBox="${padX} ${padY} ${paddedW} ${paddedH}"`,
        );
      } else {
        updated += ` viewBox="${padX} ${padY} ${paddedW} ${paddedH}"`;
      }

      if (/\bwidth="[^"]*"/i.test(updated)) {
        updated = updated.replace(/\bwidth="[^"]*"/i, `width="${paddedW}"`);
      } else {
        updated += ` width="${paddedW}"`;
      }
      if (/\bheight="[^"]*"/i.test(updated)) {
        updated = updated.replace(/\bheight="[^"]*"/i, `height="${paddedH}"`);
      } else {
        updated += ` height="${paddedH}"`;
      }
      return `<svg${updated}><rect class="arc-fallback-bg" x="${padX}" y="${padY}" width="${paddedW}" height="${paddedH}" fill="${theme.tokens.paper}"/>`;
    },
  );
  return withDims;
};
