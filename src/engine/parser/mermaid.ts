import { Effect } from "effect";
import { createMermaid, type Prepared, type RenderResult } from "mermaid";
import { DiagramRenderError, MermaidParseError } from "../errors.ts";
import { toMermaidThemeVariables, type ResolvedTheme } from "../themes.ts";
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

      return {
        svg: styledSvg,
        width,
        height,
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
  const fallbacks: Record<string, string> = {
    "--_ff": theme.fonts.sans,
    "--_fs": "13px",
    "--_mb": t.backendFill,
    "--_nb": t.muted,
    "--_nt": t.ink,
    "--_sw": "1.2px",
    "--_l": t.muted,
    "--_ah": t.muted,
    "--_cb": t.paper2,
    "--_cs": t.ruleSolid,
    "--_ct": t.ink,
    "--_eb": t.paper,
    "--_el": t.paper2,
    "--_feb": t.paper2,
    "--_fel": t.ink,
    "--_et": t.muted,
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
    "--_bg": t.paper,
    "--_fg": t.ink,
    "--_tc": t.ink,
    "--_ac": t.accent,
  };

  // Extract concrete fallback values declared in Mermaid's root style="--_x:var(--mermaid-y, #hex)"
  const styleMatch = /<svg\b[^>]*\bstyle="([^"]*)"/i.exec(svg);
  if (styleMatch !== null && styleMatch[1] !== undefined) {
    const declPattern = /(--_[a-zA-Z0-9_-]+)\s*:\s*var\([^,]+,\s*([^)]+)\)/g;
    for (const m of styleMatch[1].matchAll(declPattern)) {
      const name = m[1];
      const val = m[2]?.trim();
      if (
        name !== undefined &&
        val !== undefined &&
        !val.includes("var(") &&
        !val.includes("color(from")
      ) {
        fallbacks[name] = val;
      }
    }
  }

  let resolved = svg;
  for (let pass = 0; pass < 2; pass += 1) {
    resolved = resolved.replace(/var\((--_[a-zA-Z0-9_-]+)(?:,\s*([^)]+))?\)/g, (_m, name: string, inlineFb?: string) => {
      const mapped = fallbacks[name];
      if (mapped !== undefined) return mapped;
      if (inlineFb !== undefined && !inlineFb.includes("var(")) return inlineFb.trim();
      return t.ink;
    });
  }
  return resolved;
};

export const buildMermaidFallbackDarkCss = (darkTheme: ResolvedTheme): string => {
  const t = darkTheme.tokens;
  return `@media (prefers-color-scheme: dark) {
  .arc-fallback-bg { fill: ${t.paper}; }
  .edgePaths, .edge path { stroke: ${t.muted}; }
  .edge path.marker { fill: ${t.muted}; stroke: none; }
  .nodes rect, .nodes polygon, .nodes circle, .nodes ellipse, .nodes path { fill: ${t.backendFill}; stroke: ${t.muted}; }
  .nodes text { fill: ${t.ink}; }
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
  const paddedW = width + 32;
  const paddedH = height + 32;
  const withVars = resolveMermaidCssVars(rawSvg, theme);
  const withDims = withVars.replace(
    /<svg\b([^>]*)>/i,
    (_full, attrs: string) => {
      let updated = attrs;
      if (!/\bxmlns=/.test(updated)) {
        updated += ' xmlns="http://www.w3.org/2000/svg"';
      }
      if (/\bviewBox="[^"]*"/i.test(updated)) {
        updated = updated.replace(
          /\bviewBox="([^"]*)"/i,
          `viewBox="-16 -16 ${paddedW} ${paddedH}"`,
        );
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
      return `<svg${updated}><rect class="arc-fallback-bg" x="-16" y="-16" width="${paddedW}" height="${paddedH}" fill="${theme.tokens.paper}"/>`;
    },
  );
  return withDims;
};
