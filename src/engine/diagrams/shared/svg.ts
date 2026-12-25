import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { rgba, type ResolvedTheme } from "../../themes.ts";

/** The 22 by 22 dot `<pattern>` for `--dots`. Put it in `<defs>`; it pairs with `renderDotOverlay`. */
export const renderDotPatternDef = <M>(h: Html.H<M>, theme: ResolvedTheme) =>
  h.pattern
    .attrs({
      id: "arc-dots",
      width: "22",
      height: "22",
      patternUnits: "userSpaceOnUse",
    })
    .children(
      h.circle.attrs({
        class: "arc-dot",
        cx: "1",
        cy: "1",
        r: "0.9",
        fill: rgba(theme.tokens.inkRgb, 0.1),
      }),
    );

/** Fills the canvas with the dot pattern, drawn just above the paper. */
export const renderDotOverlay = <M>(h: Html.H<M>, width: number, height: number) =>
  h.rect.attrs({
    width: String(width),
    height: String(height),
    fill: "url(#arc-dots)",
    opacity: "0.55",
  });

/**
 * What the SVG and HTML exporters need from a curated diagram type, so they don't import any
 * one type's view. `render` draws the whole `<svg>`; `darkCss` is the
 * `prefers-color-scheme: dark` block used in `--mode auto`.
 */
export interface CuratedView {
  /** Effect UI component name for the standalone SVG, such as `ArcSequenceSvg`. */
  readonly componentName: string;
  readonly render: (h: Html.H<never>) => View.Content<never>;
  readonly darkCss: (darkTheme: ResolvedTheme) => string;
}
