import { Effect } from "effect";
import { HtmlServer } from "effect/ui/html";
import {
  buildSequenceDarkCss,
  makeSequenceSvgComponent,
  type SequenceSvgProps,
} from "../diagrams/sequence/view.ts";
import { DiagramRenderError } from "../errors.ts";

export const escapeXmlText = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const sanitizeXmlComment = (value: string): string => value.replaceAll("--", "-\\-");

const stripEffectUiMarkers = (html: string): string =>
  html.replace(/<!--\[\/[^>]+-->/g, "").replace(/<!--\]\/[^>]+-->/g, "").trim();

export const enrichSvgAccessibilityAndSource = (
  rawSvg: string,
  meta: {
    readonly title: string;
    readonly description: string;
    readonly mermaidSource: string;
    readonly engine: "curated-sequence" | "mermaid-fallback";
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
 * Renders the Effect UI sequence SVG component to a standalone accessible SVG string.
 */
export const renderSequenceSvgString = (
  props: SequenceSvgProps,
): Effect.Effect<string, DiagramRenderError> =>
  Effect.gen(function* () {
    const component = makeSequenceSvgComponent(props);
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
      title: props.model.title,
      description: props.model.description,
      mermaidSource: props.mermaidSource,
      engine: "curated-sequence",
      embeddedCss:
        props.adaptiveDarkTheme !== undefined
          ? buildSequenceDarkCss(props.adaptiveDarkTheme)
          : undefined,
    });
  });
