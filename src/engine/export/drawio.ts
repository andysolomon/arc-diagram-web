import { Effect } from "effect";
import { DiagramRenderError } from "../errors.ts";
import type { ResolvedTheme } from "../themes.ts";

const escapeAttr = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * Builds a minimal valid draw.io `<mxfile>` wrapper for Mermaid fallback diagrams so
 * `.drawio.svg` always opens cleanly in draw.io even when a diagram type fell back to mermaid.js.
 */
export const buildFallbackMxFile = (params: {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly mermaidSource: string;
  readonly theme: ResolvedTheme;
}): string => {
  const t = params.theme.tokens;
  const escapedSource = escapeAttr(params.mermaidSource).replaceAll("\n", "&#10;");
  const escapedTitle = escapeAttr(params.title);
  const style = `rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=12;fillColor=${t.paper2};strokeColor=${t.ruleSolid};fontColor=${t.ink};fontFamily=Geist Mono;fontSize=11;`;
  return (
    `<mxfile host="arc-diagram" agent="arc-diagram/0.1.0" version="24.0.0">` +
    `<diagram name="${escapedTitle}" id="arc-fallback-1">` +
    `<mxGraphModel dx="0" dy="0" grid="1" gridSize="4" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${params.width}" pageHeight="${params.height}" background="${t.paper}">` +
    `<root>` +
    `<mxCell id="0"/>` +
    `<mxCell id="1" parent="0"/>` +
    `<mxCell id="2" value="${escapedSource}" style="${style}" vertex="1" parent="1">` +
    `<mxGeometry x="24" y="24" width="${Math.max(240, params.width - 48)}" height="${Math.max(120, params.height - 48)}" as="geometry"/>` +
    `</mxCell>` +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`
  );
};

/**
 * Embeds an `<mxfile>` XML payload into the root `<svg content="...">` attribute,
 * producing a valid dual-purpose `.drawio.svg` file.
 */
export const embedDrawioContent = (
  svg: string,
  mxFileXml: string,
): Effect.Effect<string, DiagramRenderError> =>
  Effect.try({
    try: () => {
      if (!/<svg\b/i.test(svg)) {
        throw new Error("Input does not contain a root <svg> element");
      }
      const encoded = escapeAttr(mxFileXml);
      return svg.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
        const withoutContent = attrs.replace(/\s+content="[^"]*"/i, "");
        return `<svg${withoutContent} content="${encoded}">`;
      });
    },
    catch: (cause) =>
      new DiagramRenderError({
        stage: "drawio",
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
