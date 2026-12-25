import { Effect } from "effect";
import { ENTITY_HEADER_TINT, TERMINAL_TINT, THEMES, THEME_NAMES, type ColorMode, type PaletteTokens, type ThemeName } from "./themes.ts";

export interface RgbaColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface ContrastCheck {
  readonly theme: ThemeName;
  readonly mode: ColorMode;
  readonly token: string;
  readonly foreground: string;
  readonly background: string;
  readonly ratio: number;
  readonly minimum: number;
  readonly pass: boolean;
}

export const parseColor = (input: string): RgbaColor => {
  const trimmed = input.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(`${hex[0]}${hex[0]}`, 16);
      const g = Number.parseInt(`${hex[1]}${hex[1]}`, 16);
      const b = Number.parseInt(`${hex[2]}${hex[2]}`, 16);
      return { r, g, b, a: 1 };
    }
    if (hex.length === 6) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      return { r, g, b, a: 1 };
    }
  }
  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(trimmed);
  if (rgbaMatch !== null) {
    return {
      r: Number(rgbaMatch[1]),
      g: Number(rgbaMatch[2]),
      b: Number(rgbaMatch[3]),
      a: rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1,
    };
  }
  throw new Error(`Unsupported color syntax: ${input}`);
};

export const compositeOver = (fg: RgbaColor, bg: RgbaColor): RgbaColor => {
  const alpha = fg.a;
  return {
    r: Math.round(fg.r * alpha + bg.r * (1 - alpha)),
    g: Math.round(fg.g * alpha + bg.g * (1 - alpha)),
    b: Math.round(fg.b * alpha + bg.b * (1 - alpha)),
    a: 1,
  };
};

/**
 * The `#rrggbb` that `color` makes over `under`: draw.io styles take no alpha, so a tint is
 * exported as what it looks like on the page.
 */
export const solidOver = (color: string, under: string): string => {
  const c = compositeOver(parseColor(color), parseColor(under));
  return `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
};

const linearize = (channel: number): number => {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const relativeLuminance = (color: RgbaColor): number =>
  0.2126 * linearize(color.r) + 0.7152 * linearize(color.g) + 0.0722 * linearize(color.b);

export const contrastRatio = (foreground: string, background: string): number => {
  const bg = parseColor(background);
  const fgRaw = parseColor(foreground);
  const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
};

export const checkPaletteContrast = (
  theme: ThemeName,
  mode: ColorMode,
  tokens: PaletteTokens,
): ReadonlyArray<ContrastCheck> => {
  const textTokens: ReadonlyArray<readonly [string, string, number]> = [
    ["ink", tokens.ink, 4.5],
    ["muted", tokens.muted, 4.5],
    ["soft", tokens.soft, 4.5],
    ["accent", tokens.accent, 4.5],
    ["link", tokens.link, 4.5],
  ];

  const checks: Array<ContrastCheck> = textTokens.map(([token, fg, minimum]) => {
    const ratio = contrastRatio(fg, tokens.paper);
    return {
      theme,
      mode,
      token,
      foreground: fg,
      background: tokens.paper,
      ratio,
      minimum,
      pass: ratio >= minimum,
    };
  });

  // Also check ink on accentTint (focal actor label contrast)
  const accentTintBg = compositeOver(parseColor(tokens.accentTint), parseColor(tokens.paper));
  const accentTintHex = `rgb(${accentTintBg.r},${accentTintBg.g},${accentTintBg.b})`;
  const focalLabelRatio = contrastRatio(tokens.ink, accentTintHex);
  checks.push({
    theme,
    mode,
    token: "ink-on-accent-tint",
    foreground: tokens.ink,
    background: tokens.accentTint,
    ratio: focalLabelRatio,
    minimum: 4.5,
    pass: focalLabelRatio >= 4.5,
  });

  // Muted sublabels on a flowchart's start/end tint.
  const muted = parseColor(tokens.muted);
  const terminalBg = compositeOver({ ...muted, a: TERMINAL_TINT }, parseColor(tokens.paper));
  const terminalHex = `rgb(${terminalBg.r},${terminalBg.g},${terminalBg.b})`;
  const terminalRatio = contrastRatio(tokens.muted, terminalHex);
  checks.push({
    theme,
    mode,
    token: "muted-on-terminal-tint",
    foreground: tokens.muted,
    background: terminalHex,
    ratio: terminalRatio,
    minimum: 4.5,
    pass: terminalRatio >= 4.5,
  });

  // An entity's card: its field types and key marks, and the tag and sublabel in its header.
  const card = parseColor(tokens.backendFill);
  const overCard = (tint: RgbaColor): string => {
    const c = compositeOver(tint, card);
    return `rgb(${c.r},${c.g},${c.b})`;
  };
  const cardPairs: ReadonlyArray<readonly [string, string, string]> = [
    ["muted-on-entity-card", tokens.muted, tokens.backendFill],
    ["soft-on-entity-card", tokens.soft, tokens.backendFill],
    ["muted-on-entity-header", tokens.muted, overCard({ ...parseColor(tokens.ink), a: ENTITY_HEADER_TINT })],
    ["muted-on-focal-header", tokens.muted, overCard(parseColor(tokens.accentTint))],
    ["accent-on-focal-header", tokens.accent, overCard(parseColor(tokens.accentTint))],
  ];
  for (const [token, foreground, background] of cardPairs) {
    const ratio = contrastRatio(foreground, background);
    checks.push({ theme, mode, token, foreground, background, ratio, minimum: 4.5, pass: ratio >= 4.5 });
  }

  return checks;
};

export const checkAllThemesContrast = (): Effect.Effect<ReadonlyArray<ContrastCheck>> =>
  Effect.sync(() =>
    THEME_NAMES.flatMap((name) => {
      const def = THEMES[name];
      return [
        ...checkPaletteContrast(name, "light", def.light),
        ...checkPaletteContrast(name, "dark", def.dark),
      ];
    }),
  );
