import { Effect, Schema } from "effect";
import { ThemeNotFoundError } from "./errors.ts";

/**
 * Built-in themes for arc-diagram.
 * Every theme defines light and dark tokens that satisfy WCAG 2.1 contrast (>= 4.5:1)
 * as checked by `src/contrast.ts`.
 */

export const ThemeNameSchema = Schema.Literals([
  "arc",
  "chalk",
  "amber",
  "cobalt",
  "ink",
]);
export type ThemeName = typeof ThemeNameSchema.Type;

export const ColorModeSchema = Schema.Literals(["light", "dark"]);
export type ColorMode = typeof ColorModeSchema.Type;

export const ModeOptionSchema = Schema.Literals(["light", "dark", "auto", "both"]);
export type ModeOption = typeof ModeOptionSchema.Type;

export const FontSourceSchema = Schema.Literals(["system", "web"]);
export type FontSource = typeof FontSourceSchema.Type;

export const ACTOR_ROLES = [
  "focal",
  "backend",
  "store",
  "external",
  "input",
  "optional",
  "security",
] as const;

export const ActorRoleSchema = Schema.Literals(ACTOR_ROLES);
export type ActorRole = typeof ActorRoleSchema.Type;

export const PaletteTokensSchema = Schema.Struct({
  paper: Schema.String,
  paper2: Schema.String,
  ink: Schema.String,
  inkRgb: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number]),
  inkStrong: Schema.String,
  muted: Schema.String,
  mutedRgb: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number]),
  soft: Schema.String,
  rule: Schema.String,
  ruleSolid: Schema.String,
  accent: Schema.String,
  accentRgb: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number]),
  accentTint: Schema.String,
  link: Schema.String,
  backendFill: Schema.String,
});
export type PaletteTokens = typeof PaletteTokensSchema.Type;

export interface ThemeDefinition {
  readonly name: ThemeName;
  readonly label: string;
  readonly description: string;
  readonly defaultMode: ColorMode;
  readonly light: PaletteTokens;
  readonly dark: PaletteTokens;
}

export interface FontStacks {
  readonly sans: string;
  readonly serif: string;
  readonly mono: string;
  readonly webStylesheetUrl: string | undefined;
  /** Always false in the browser build (fonts are loaded via stylesheet or system stacks). */
  readonly embedded: boolean;
}

export interface NodeTreatment {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeDasharray: string | undefined;
  readonly tagStroke: string;
  readonly tagFill: string;
}

export interface ResolvedTheme {
  readonly name: ThemeName;
  readonly label: string;
  readonly description: string;
  readonly mode: ColorMode;
  readonly tokens: PaletteTokens;
  readonly fonts: FontStacks;
}

export const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600&display=swap";

export const resolveFonts = (fontSource: FontSource): FontStacks => ({
  sans: "'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Liberation Sans', sans-serif",
  serif: "'Newsreader', ui-serif, Georgia, 'Liberation Serif', 'Times New Roman', serif",
  mono: "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  webStylesheetUrl: fontSource === "web" ? GOOGLE_FONTS_URL : undefined,
  embedded: false,
});

export const THEMES: Readonly<Record<ThemeName, ThemeDefinition>> = {
  arc: {
    name: "arc",
    label: "Arc",
    description:
      "Warm off-white light paper and true black dark paper with magenta focal accent and signal blue calls.",
    defaultMode: "dark",
    light: {
      paper: "#fbfaf7",
      paper2: "#ffffff",
      ink: "#141416",
      inkRgb: [20, 20, 22],
      inkStrong: "#ffffff",
      muted: "#5d5d66",
      mutedRgb: [93, 93, 102],
      soft: "#6a6a73",
      rule: "rgba(20,20,22,0.12)",
      ruleSolid: "#e4e2dc",
      accent: "#d1006b",
      accentRgb: [209, 0, 107],
      accentTint: "rgba(209,0,107,0.08)",
      link: "#1a62bd",
      backendFill: "#ffffff",
    },
    dark: {
      paper: "#000000",
      paper2: "#0e0e11",
      ink: "#ffffff",
      inkRgb: [255, 255, 255],
      inkStrong: "#ffffff",
      muted: "#a1a1aa",
      mutedRgb: [161, 161, 170],
      soft: "#8e8e99",
      rule: "rgba(255,255,255,0.14)",
      ruleSolid: "#27272a",
      accent: "#ff2e93",
      accentRgb: [255, 46, 147],
      accentTint: "rgba(255,46,147,0.12)",
      link: "#4f9dff",
      backendFill: "#0e0e11",
    },
  },
  chalk: {
    name: "chalk",
    label: "Chalk",
    description:
      "Soft stone light paper and dark pine-slate canvas with deep teal focal accent and cobalt call lines.",
    defaultMode: "light",
    light: {
      paper: "#f6f7f5",
      paper2: "#ecefe9",
      ink: "#18201b",
      inkRgb: [24, 32, 27],
      inkStrong: "#ffffff",
      muted: "#47564d",
      mutedRgb: [71, 86, 77],
      soft: "#58695f",
      rule: "rgba(24,32,27,0.12)",
      ruleSolid: "#cfd6d1",
      accent: "#0f766e",
      accentRgb: [15, 118, 110],
      accentTint: "rgba(15,118,110,0.08)",
      link: "#1d5fa7",
      backendFill: "#ffffff",
    },
    dark: {
      paper: "#111714",
      paper2: "#19221d",
      ink: "#eef2ef",
      inkRgb: [238, 242, 239],
      inkStrong: "#0b1411",
      muted: "#a8b8ae",
      mutedRgb: [168, 184, 174],
      soft: "#8c9e93",
      rule: "rgba(238,242,239,0.12)",
      ruleSolid: "#2a3830",
      accent: "#2dd4bf",
      accentRgb: [45, 212, 191],
      accentTint: "rgba(45,212,191,0.11)",
      link: "#60a5fa",
      backendFill: "#19221d",
    },
  },
  amber: {
    name: "amber",
    label: "Amber",
    description:
      "Warm linen light paper and deep umber dark canvas with gold-amber focal highlights for slides and write-ups.",
    defaultMode: "dark",
    light: {
      paper: "#f8f5ef",
      paper2: "#ede8dd",
      ink: "#231d16",
      inkRgb: [35, 29, 22],
      inkStrong: "#ffffff",
      muted: "#5c5042",
      mutedRgb: [92, 80, 66],
      soft: "#6e6050",
      rule: "rgba(35,29,22,0.12)",
      ruleSolid: "#d5cbbd",
      accent: "#9a5200",
      accentRgb: [154, 82, 0],
      accentTint: "rgba(154,82,0,0.08)",
      link: "#7a4c1d",
      backendFill: "#fffdf9",
    },
    dark: {
      paper: "#141210",
      paper2: "#1f1c18",
      ink: "#f5efe6",
      inkRgb: [245, 239, 230],
      inkStrong: "#141210",
      muted: "#bdb3a4",
      mutedRgb: [189, 179, 164],
      soft: "#9e9384",
      rule: "rgba(245,239,230,0.12)",
      ruleSolid: "#332e27",
      accent: "#f5a524",
      accentRgb: [245, 165, 36],
      accentTint: "rgba(245,165,36,0.11)",
      link: "#eab676",
      backendFill: "#1f1c18",
    },
  },
  cobalt: {
    name: "cobalt",
    label: "Cobalt",
    description:
      "Ice-gray light paper and deep midnight canvas with cobalt focal accents for protocol and architecture specs.",
    defaultMode: "light",
    light: {
      paper: "#f5f7fa",
      paper2: "#e7edf5",
      ink: "#121c2d",
      inkRgb: [18, 28, 45],
      inkStrong: "#ffffff",
      muted: "#42526b",
      mutedRgb: [66, 82, 107],
      soft: "#526480",
      rule: "rgba(18,28,45,0.12)",
      ruleSolid: "#c4d0e0",
      accent: "#2553c4",
      accentRgb: [37, 83, 196],
      accentTint: "rgba(37,83,196,0.08)",
      link: "#0e6b8a",
      backendFill: "#ffffff",
    },
    dark: {
      paper: "#0d1320",
      paper2: "#162033",
      ink: "#edf2fa",
      inkRgb: [237, 242, 250],
      inkStrong: "#0d1320",
      muted: "#a7b6cc",
      mutedRgb: [167, 182, 204],
      soft: "#8b9cb5",
      rule: "rgba(237,242,250,0.12)",
      ruleSolid: "#27354d",
      accent: "#6b9eff",
      accentRgb: [107, 158, 255],
      accentTint: "rgba(107,158,255,0.12)",
      link: "#38bdf8",
      backendFill: "#162033",
    },
  },
  ink: {
    name: "ink",
    label: "Ink",
    description:
      "Monochrome newsprint light paper and matte carbon dark canvas built for PDF and grayscale printing.",
    defaultMode: "light",
    light: {
      paper: "#f9f9f7",
      paper2: "#efefef",
      ink: "#1a1a1a",
      inkRgb: [26, 26, 26],
      inkStrong: "#ffffff",
      muted: "#4c4c4c",
      mutedRgb: [76, 76, 76],
      soft: "#5f5f5f",
      rule: "rgba(26,26,26,0.12)",
      ruleSolid: "#cccccc",
      accent: "#000000",
      accentRgb: [0, 0, 0],
      accentTint: "rgba(0,0,0,0.07)",
      link: "#1a1a1a",
      backendFill: "#ffffff",
    },
    dark: {
      paper: "#121212",
      paper2: "#1e1e1e",
      ink: "#f4f4f4",
      inkRgb: [244, 244, 244],
      inkStrong: "#121212",
      muted: "#b8b8b8",
      mutedRgb: [184, 184, 184],
      soft: "#9a9a9a",
      rule: "rgba(244,244,244,0.12)",
      ruleSolid: "#333333",
      accent: "#ffffff",
      accentRgb: [255, 255, 255],
      accentTint: "rgba(255,255,255,0.10)",
      link: "#e5e5e5",
      backendFill: "#1e1e1e",
    },
  },
};

export const THEME_NAMES: ReadonlyArray<ThemeName> = Object.keys(THEMES) as ReadonlyArray<ThemeName>;

export const resolveThemeSync = (
  themeName: ThemeName,
  mode?: ColorMode,
  fontSource: FontSource = "system",
): ResolvedTheme => {
  const found = THEMES[themeName];
  const effectiveMode: ColorMode = mode ?? found.defaultMode;
  return {
    name: found.name,
    label: found.label,
    description: found.description,
    mode: effectiveMode,
    tokens: effectiveMode === "dark" ? found.dark : found.light,
    fonts: resolveFonts(fontSource),
  };
};

export const resolveTheme = (
  themeName: string,
  mode?: ColorMode,
  fontSource: FontSource = "system",
): Effect.Effect<ResolvedTheme, ThemeNotFoundError> => {
  const found = (THEMES as Readonly<Record<string, ThemeDefinition | undefined>>)[themeName];
  if (found === undefined) {
    return Effect.fail(
      new ThemeNotFoundError({
        theme: themeName,
        available: THEME_NAMES,
      }),
    );
  }
  const effectiveMode: ColorMode = mode ?? found.defaultMode;
  return Effect.succeed({
    name: found.name,
    label: found.label,
    description: found.description,
    mode: effectiveMode,
    tokens: effectiveMode === "dark" ? found.dark : found.light,
    fonts: resolveFonts(fontSource),
  });
};

export const rgba = (rgb: readonly [number, number, number], alpha: number): string =>
  `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;

/** Opacity of the muted tint behind a flowchart's start and end shapes. */
export const TERMINAL_TINT = 0.08;

/**
 * A flowchart's start and end shapes (stadium, circle) when they have no role of their own: a
 * quiet tint, so the ends of the flow read apart from its steps.
 */
export const terminalTreatment = (theme: ResolvedTheme): NodeTreatment => {
  const t = theme.tokens;
  return {
    fill: rgba(t.mutedRgb, TERMINAL_TINT),
    stroke: t.muted,
    strokeDasharray: undefined,
    tagStroke: rgba(t.mutedRgb, 0.4),
    tagFill: t.soft,
  };
};

/** A state in a band that the flow comes back from, set apart from the main row by its dashes. */
export const sideTreatment = (theme: ResolvedTheme): NodeTreatment => {
  const t = theme.tokens;
  return {
    fill: t.paper,
    stroke: t.muted,
    strokeDasharray: "4,3",
    tagStroke: rgba(t.mutedRgb, 0.4),
    tagFill: t.soft,
  };
};

/** Opacity of the ink tint behind an entity's name, over the fill of its card. */
export const ENTITY_HEADER_TINT = 0.05;

export interface EntityTreatment {
  /** The card behind the fields. */
  readonly fill: string;
  /** Laid over the card behind the name. */
  readonly header: string;
  readonly stroke: string;
  readonly strokeDasharray: string | undefined;
  readonly tag: string;
}

/** How an entity's card is painted. `join` is a table that only ties others together. */
export const entityTreatment = (theme: ResolvedTheme, look: ActorRole | "join"): EntityTreatment => {
  const t = theme.tokens;
  const role = look === "join" ? undefined : actorTreatment(theme, look);
  const accented = look === "focal" || look === "security";
  return {
    fill: look === "focal" || look === "backend" || look === "security" ? t.backendFill : t.paper,
    header:
      look === "focal" ? t.accentTint : rgba(accented ? t.accentRgb : t.inkRgb, ENTITY_HEADER_TINT),
    stroke: look === "join" || look === "backend" ? t.muted : role!.stroke,
    strokeDasharray: look === "join" ? "4,3" : role!.strokeDasharray,
    tag: accented ? t.accent : t.muted,
  };
};

export const actorTreatment = (theme: ResolvedTheme, role: ActorRole): NodeTreatment => {
  const t = theme.tokens;
  switch (role) {
    case "focal":
      return {
        fill: t.accentTint,
        stroke: t.accent,
        strokeDasharray: undefined,
        tagStroke: rgba(t.accentRgb, 0.5),
        tagFill: t.accent,
      };
    case "backend":
      return {
        fill: t.backendFill,
        stroke: t.ink,
        strokeDasharray: undefined,
        tagStroke: rgba(t.inkRgb, 0.28),
        tagFill: t.soft,
      };
    case "store":
      return {
        fill: rgba(t.inkRgb, 0.05),
        stroke: t.muted,
        strokeDasharray: undefined,
        tagStroke: rgba(t.inkRgb, 0.25),
        tagFill: t.soft,
      };
    case "external":
      return {
        fill: rgba(t.inkRgb, 0.03),
        stroke: rgba(t.inkRgb, 0.34),
        strokeDasharray: undefined,
        tagStroke: rgba(t.inkRgb, 0.22),
        tagFill: t.soft,
      };
    case "input":
      return {
        fill: rgba(t.mutedRgb, 0.1),
        stroke: t.soft,
        strokeDasharray: undefined,
        tagStroke: rgba(t.mutedRgb, 0.4),
        tagFill: t.soft,
      };
    case "optional":
      return {
        fill: rgba(t.inkRgb, 0.02),
        stroke: rgba(t.inkRgb, 0.26),
        strokeDasharray: "4,3",
        tagStroke: rgba(t.inkRgb, 0.22),
        tagFill: t.soft,
      };
    case "security":
      return {
        fill: rgba(t.accentRgb, 0.05),
        stroke: rgba(t.accentRgb, 0.55),
        strokeDasharray: "4,4",
        tagStroke: rgba(t.accentRgb, 0.45),
        tagFill: t.accent,
      };
  }
};

export const toMermaidThemeVariables = (theme: ResolvedTheme): Record<string, string | boolean> => {
  const t = theme.tokens;
  return {
    darkMode: theme.mode === "dark",
    background: t.paper,
    fontFamily: theme.fonts.sans,
    fontSize: "13px",
    primaryColor: t.paper2,
    primaryTextColor: t.ink,
    primaryBorderColor: t.muted,
    secondaryColor: t.paper2,
    secondaryTextColor: t.ink,
    secondaryBorderColor: t.ruleSolid,
    tertiaryColor: t.paper,
    tertiaryTextColor: t.muted,
    tertiaryBorderColor: t.ruleSolid,
    lineColor: t.muted,
    textColor: t.ink,
    mainBkg: t.backendFill,
    nodeBorder: t.muted,
    clusterBkg: t.paper2,
    clusterBorder: t.ruleSolid,
    titleColor: t.ink,
    edgeLabelBackground: t.paper,
    actorBkg: t.backendFill,
    actorBorder: t.ink,
    actorTextColor: t.ink,
    actorLineColor: t.muted,
    signalColor: t.muted,
    signalTextColor: t.ink,
    labelBoxBkgColor: t.paper,
    labelBoxBorderColor: t.ruleSolid,
    labelTextColor: t.muted,
    loopTextColor: t.muted,
    noteBkgColor: t.paper2,
    noteTextColor: t.ink,
    noteBorderColor: t.ruleSolid,
    activationBkgColor: t.paper2,
    activationBorderColor: t.muted,
    sequenceNumberColor: t.accent,
  };
};
