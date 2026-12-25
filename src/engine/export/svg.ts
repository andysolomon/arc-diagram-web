import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import type { CuratedView } from "../diagrams/shared/svg.ts";
import type { CuratedEngine, RenderEngine } from "../engine.ts";
import { DiagramRenderError } from "../errors.ts";
import type { ResolvedTheme } from "../themes.ts";

export const escapeXmlText = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const sanitizeXmlComment = (value: string): string => value.replace(/-(?=-)/g, "-\\");

const stripEffectUiMarkers = (html: string): string =>
  html.replace(/<!--\[\/[^>]+-->/g, "").replace(/<!--\]\/[^>]+-->/g, "").trim();

export const enrichSvgAccessibilityAndSource = (
  rawSvg: string,
  meta: {
    readonly title: string;
    readonly description: string;
    readonly mermaidSource: string;
    readonly engine: RenderEngine;
    readonly embeddedCss?: string | undefined;
  },
): string => {
  const titleTag = `<title id="arc-diagram-title">${escapeXmlText(meta.title)}</title>`;
  const descTag = `<desc id="arc-diagram-desc">${escapeXmlText(meta.description)}</desc>`;
  const styleTag = meta.embeddedCss !== undefined ? `<style>${meta.embeddedCss}</style>` : "";
  const sourceComment = `\n<!-- arc-diagram-engine: ${meta.engine} -->\n<!-- arc-diagram-mermaid-source\n${sanitizeXmlComment(meta.mermaidSource)}\n-->`;

  const withA11y = rawSvg.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const cleanedAttrs = attrs.includes("aria-labelledby=")
      ? attrs
      : `${attrs} aria-labelledby="arc-diagram-title arc-diagram-desc"`;
    return `<svg${cleanedAttrs}>${titleTag}${descTag}${styleTag}`;
  });

  return `${withA11y}${sourceComment}\n`;
};

/**
 * Renders a curated diagram's Effect UI view to a standalone accessible SVG string, with the
 * Mermaid source embedded and, in `--mode auto`, the dark-mode CSS.
 */
export const renderCuratedSvgString = (params: {
  readonly view: CuratedView;
  readonly engine: CuratedEngine;
  readonly title: string;
  readonly description: string;
  readonly mermaidSource: string;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
}): Effect.Effect<string, DiagramRenderError> =>
  Effect.gen(function* () {
    const component = Html.component({
      name: params.view.componentName,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => params.view.render(h),
    });
    const rendered = yield* HtmlServer.renderToHtml(component, {}, { static: true }).pipe(
      Effect.catchDefect((cause) =>
        Effect.fail(
          new DiagramRenderError({
            stage: "svg",
            message: `Effect UI SVG render failed: ${String(cause)}`,
            cause,
          }),
        ),
      ),
    );

    const svgBody = stripEffectUiMarkers(rendered.html);
    return enrichSvgAccessibilityAndSource(svgBody, {
      title: params.title,
      description: params.description,
      mermaidSource: params.mermaidSource,
      engine: params.engine,
      embeddedCss:
        params.adaptiveDarkTheme !== undefined
          ? params.view.darkCss(params.adaptiveDarkTheme)
          : undefined,
    });
  });
