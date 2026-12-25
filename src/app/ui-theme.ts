import { resolveThemeSync, rgba, type ColorMode, type ThemeName } from "../engine/themes.ts";

/** The `--ui-*` colours the page around a diagram takes from the diagram's theme. */
export const themeCssVars = (themeName: ThemeName, mode: ColorMode): Record<string, string> => {
  const theme = resolveThemeSync(themeName, mode);
  const t = theme.tokens;
  const isDark = mode === "dark";
  return {
    "--ui-canvas": isDark ? t.paper : t.paper2,
    "--ui-sheet": isDark ? (themeName === "arc" ? "#0e0e11" : t.paper2) : t.paper,
    "--ui-surface": isDark ? t.paper2 : t.paper2,
    "--ui-code-bg": isDark ? (themeName === "arc" ? "#09090c" : t.paper) : t.paper,
    "--ui-border": t.ruleSolid,
    "--ui-ink": t.ink,
    "--ui-muted": t.muted,
    "--ui-ln": isDark ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.3)",
    "--ui-dot": rgba(t.inkRgb, isDark ? 0.14 : 0.11),
    "--ui-accent": t.accent,
    "--ui-accent-ink": isDark ? "#ffffff" : "#ffffff",
    "--ui-accent2": t.link,
    "--ui-arc-comment": t.link,
    "--ui-hover": isDark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.05)",
    "--ui-active-bg": t.accentTint,
    "--ui-active-ink": t.accent,
    "--ui-active-border": rgba(t.accentRgb, 0.4),
    "--ui-sync-bg": rgba(t.accentRgb, 0.12),
    "--ui-shadow": isDark ? "0 8px 24px rgba(0,0,0,0.55)" : "0 6px 20px rgba(15,23,42,0.09)",
    "--ui-shadow-lg": isDark ? "0 18px 48px rgba(0,0,0,0.72)" : "0 16px 40px rgba(15,23,42,0.14)",
    "--ui-diagram-shadow": isDark
      ? "0 20px 60px rgba(0,0,0,0.65)"
      : "0 12px 36px rgba(15,23,42,0.08)",
  };
};
