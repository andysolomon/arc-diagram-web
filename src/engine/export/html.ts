import { Effect, Schema } from "effect";
import { Head } from "effect/ui";
import { Html, HtmlHead, HtmlServer } from "effect/ui/html";
import {
  buildSequenceDarkCss,
  renderSequenceSvgView,
  type SequenceSvgProps,
} from "../diagrams/sequence/view.ts";
import { DiagramRenderError } from "../errors.ts";
import { buildMermaidFallbackDarkCss } from "../parser/mermaid.ts";
import type { ResolvedTheme } from "../themes.ts";

export interface HtmlPageParams {
  readonly title: string;
  readonly eyebrow: string;
  readonly theme: ResolvedTheme;
  readonly adaptiveDarkTheme?: ResolvedTheme | undefined;
  readonly framed: boolean;
  readonly engine: "curated-sequence" | "mermaid-fallback";
  readonly mermaidSource: string;
  readonly fallbackReason?: string | undefined;
  readonly curatedSequence?: SequenceSvgProps | undefined;
  readonly fallbackSvg?: string | undefined;
}

const buildPageCss = (
  theme: ResolvedTheme,
  framed: boolean,
  adaptiveDarkTheme: ResolvedTheme | undefined,
  engine: "curated-sequence" | "mermaid-fallback",
): string => {
  const t = theme.tokens;
  const darkVars =
    adaptiveDarkTheme !== undefined
      ? `\n@media (prefers-color-scheme: dark) {\n  :root {\n    --arc-paper: ${adaptiveDarkTheme.tokens.paper};\n    --arc-paper-2: ${adaptiveDarkTheme.tokens.paper2};\n    --arc-ink: ${adaptiveDarkTheme.tokens.ink};\n    --arc-muted: ${adaptiveDarkTheme.tokens.muted};\n    --arc-soft: ${adaptiveDarkTheme.tokens.soft};\n    --arc-rule: ${adaptiveDarkTheme.tokens.rule};\n    --arc-rule-solid: ${adaptiveDarkTheme.tokens.ruleSolid};\n    --arc-accent: ${adaptiveDarkTheme.tokens.accent};\n    --arc-link: ${adaptiveDarkTheme.tokens.link};\n  }\n}\n${
          engine === "curated-sequence"
            ? buildSequenceDarkCss(adaptiveDarkTheme)
            : buildMermaidFallbackDarkCss(adaptiveDarkTheme)
        }`
      : "";

  return `*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  color-scheme: ${adaptiveDarkTheme !== undefined ? "light dark" : theme.mode};
  --arc-paper: ${t.paper};
  --arc-paper-2: ${t.paper2};
  --arc-ink: ${t.ink};
  --arc-muted: ${t.muted};
  --arc-soft: ${t.soft};
  --arc-rule: ${t.rule};
  --arc-rule-solid: ${t.ruleSolid};
  --arc-accent: ${t.accent};
  --arc-link: ${t.link};
  --arc-sans: ${theme.fonts.sans};
  --arc-serif: ${theme.fonts.serif};
  --arc-mono: ${theme.fonts.mono};
}
body {
  font-family: var(--arc-sans);
  background: var(--arc-paper);
  color: var(--arc-ink);
  padding: 2rem 1.5rem;
}
.arc-shell {
  max-width: 1120px;
  width: 100%;
  margin: 0 auto;
}
.arc-eyebrow {
  font-family: var(--arc-mono);
  font-size: 0.68rem;
  font-weight: 500;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--arc-muted);
  margin-bottom: 0.45rem;
}
.arc-title {
  font-family: var(--arc-serif);
  font-size: clamp(1.5rem, 2.2vw + 0.75rem, 2rem);
  font-weight: 400;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: var(--arc-ink);
  margin-bottom: 1.25rem;
}
.arc-canvas {
  width: 100%;
  overflow-x: auto;
  ${
    framed
      ? "background: var(--arc-paper-2); border: 1px solid var(--arc-rule); border-radius: 8px; padding: 1.25rem;"
      : ""
  }
}
.arc-canvas svg {
  width: 100%;
  height: auto;
  display: block;
}
.arc-footer {
  margin-top: 1.25rem;
  border-top: 1px solid var(--arc-rule);
  padding-top: 0.75rem;
}
.arc-source-details summary {
  font-family: var(--arc-mono);
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--arc-soft);
  cursor: pointer;
  user-select: none;
}
.arc-source-details pre {
  margin-top: 0.75rem;
  padding: 0.9rem 1rem;
  background: var(--arc-paper-2);
  border: 1px solid var(--arc-rule);
  border-radius: 6px;
  overflow-x: auto;
  font-family: var(--arc-mono);
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--arc-ink);
}${darkVars}`;
};

const FALLBACK_SVG_PLACEHOLDER = "__ARC_FALLBACK_SVG_SLOT__";

const makeDiagramPageComponent = (params: HtmlPageParams) =>
  Html.component({
    name: "ArcDiagramPage",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    head: () => [
      Head.title(`${params.title} · Arc Diagram`),
      HtmlHead.lang("en"),
      HtmlHead.meta({ name: "viewport", content: "width=device-width, initial-scale=1.0" }),
      ...(params.theme.fonts.webStylesheetUrl !== undefined
        ? [
            HtmlHead.link({
              rel: "stylesheet",
              href: params.theme.fonts.webStylesheetUrl,
            }),
          ]
        : []),
      HtmlHead.style(
        buildPageCss(params.theme, params.framed, params.adaptiveDarkTheme, params.engine),
      ),
    ],
    view: (h) => {
      const modeLabel = params.adaptiveDarkTheme !== undefined ? "auto" : params.theme.mode;
      const engineLabel =
        params.engine === "curated-sequence"
          ? `Mermaid source · curated (${params.theme.name} / ${modeLabel})`
          : `Mermaid source · mermaid fallback${params.fallbackReason !== undefined ? ` (${params.fallbackReason})` : ""}`;

      return h.main.class("arc-shell").children(
        h.p.class("arc-eyebrow").children(params.eyebrow),
        h.h1.class("arc-title").children(params.title),
        h.div.class("arc-canvas").children(
          params.curatedSequence !== undefined
            ? renderSequenceSvgView(h, params.curatedSequence)
            : h.div.class("arc-fallback-slot").children(FALLBACK_SVG_PLACEHOLDER),
        ),
        h.footer.class("arc-footer").children(
          h.details.class("arc-source-details").children(
            h.summary.children(engineLabel),
            h.pre(h.code(params.mermaidSource)),
          ),
        ),
      );
    },
  });

const stripEffectUiComments = (html: string): string =>
  html.replace(/<!--\[\/[^>]+-->/g, "").replace(/<!--\]\/[^>]+-->/g, "").trim();

/**
 * Renders a self-contained HTML page using Effect UI (`Html.component` + `HtmlServer.renderToHtml`).
 * Contains zero JavaScript and embeds the canonical Mermaid source in a collapsible `<details>` block.
 */
export const renderDiagramHtml = (
  params: HtmlPageParams,
): Effect.Effect<string, DiagramRenderError> =>
  Effect.gen(function* () {
    const component = makeDiagramPageComponent(params);
    const rendered = yield* HtmlServer.renderToHtml(component, {}, { static: true }).pipe(
      Effect.catchDefect((cause) =>
        Effect.fail(
          new DiagramRenderError({
            stage: "html",
            message: `Effect UI HTML render failed: ${String(cause)}`,
            cause,
          }),
        ),
      ),
    );

    let bodyHtml = stripEffectUiComments(rendered.html);
    if (params.curatedSequence === undefined && params.fallbackSvg !== undefined) {
      bodyHtml = bodyHtml.replace(
        `<div class="arc-fallback-slot">${FALLBACK_SVG_PLACEHOLDER}</div>`,
        params.fallbackSvg,
      );
    }

    const htmlAttrs = rendered.htmlAttributes.length > 0 ? ` ${rendered.htmlAttributes}` : "";
    const bodyAttrs = rendered.bodyAttributes.length > 0 ? ` ${rendered.bodyAttributes}` : "";

    return `<!doctype html>
<html${htmlAttrs}>
<head>
<meta charset="utf-8">
${rendered.head}
</head>
<body${bodyAttrs}>
${bodyHtml}
</body>
</html>
`;
  });
