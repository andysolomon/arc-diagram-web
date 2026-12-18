import type { ActorRole, ModeOption, ThemeName } from "../themes.ts";
import { THEME_NAMES } from "../themes.ts";

export interface ActorAnnotation {
  readonly id: string;
  readonly role?: ActorRole | undefined;
  readonly tag?: string | undefined;
  readonly sublabel?: string | undefined;
}

export interface BoxBoundsOverride {
  readonly index: number;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

export interface ArcAnnotations {
  readonly title?: string | undefined;
  readonly eyebrow?: string | undefined;
  readonly theme?: ThemeName | undefined;
  readonly mode?: ModeOption | undefined;
  readonly dots?: boolean | undefined;
  readonly legend?: boolean | undefined;
  readonly actors: Readonly<Record<string, ActorAnnotation>>;
  readonly boxes: Readonly<Record<number, BoxBoundsOverride>>;
  readonly focalMessages: ReadonlySet<number>;
  readonly linkMessages: ReadonlySet<number>;
}

const VALID_ROLES: ReadonlySet<string> = new Set([
  "focal",
  "backend",
  "store",
  "external",
  "input",
  "optional",
  "security",
]);

const VALID_THEMES: ReadonlySet<string> = new Set(THEME_NAMES);

const parseBoolean = (value: string): boolean | undefined => {
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "yes" || normalized === "1" || normalized === "on") {
    return true;
  }
  if (normalized === "false" || normalized === "no" || normalized === "0" || normalized === "off") {
    return false;
  }
  return undefined;
};

const parseIndexList = (raw: string): ReadonlyArray<number> =>
  raw
    .split(/[,\s]+/)
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((num) => Number.isFinite(num) && num >= 1);

const parseKeyValues = (input: string): Record<string, string> => {
  const result: Record<string, string> = {};
  const pattern = /([a-zA-Z0-9_-]+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  for (const match of input.matchAll(pattern)) {
    const key = match[1];
    const value = match[2] ?? match[3] ?? match[4];
    if (key !== undefined && value !== undefined) {
      result[key.toLowerCase()] = value;
    }
  }
  return result;
};

/**
 * Extracts optional `%% @arc ...` annotations embedded as standard Mermaid comments.
 * Standard Mermaid renderers ignore these comments, preserving 100% fallback compatibility.
 */
export const extractArcAnnotations = (source: string): ArcAnnotations => {
  let title: string | undefined;
  let eyebrow: string | undefined;
  let theme: ThemeName | undefined;
  let mode: ModeOption | undefined;
  let dots: boolean | undefined;
  let legend: boolean | undefined;
  const actors: Record<string, ActorAnnotation> = {};
  const boxes: Record<number, BoxBoundsOverride> = {};
  const focalMessages = new Set<number>();
  const linkMessages = new Set<number>();

  for (const rawLine of source.split(/\r?\n/)) {
    const match = /^\s*%%\s*@arc\s+(.+)$/i.exec(rawLine);
    if (match === null) continue;
    const body = match[1]?.trim();
    if (body === undefined || body === "") continue;

    const colonMatch = /^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/.exec(body);
    if (colonMatch !== null) {
      const directive = colonMatch[1]?.toLowerCase() ?? "";
      const value = colonMatch[2]?.trim() ?? "";

      switch (directive) {
        case "title":
          title = value;
          break;
        case "eyebrow":
        case "subtitle":
          eyebrow = value;
          break;
        case "theme": {
          const lower = value.toLowerCase();
          if (VALID_THEMES.has(lower)) {
            theme = lower as ThemeName;
          }
          break;
        }
        case "mode": {
          const lower = value.toLowerCase();
          if (lower === "light" || lower === "dark" || lower === "auto" || lower === "both") {
            mode = lower;
          }
          break;
        }
        case "dots":
          dots = parseBoolean(value);
          break;
        case "legend":
          legend = parseBoolean(value);
          break;
        case "focal-message":
        case "focal-messages":
          for (const idx of parseIndexList(value)) {
            focalMessages.add(idx);
          }
          break;
        case "link-message":
        case "link-messages":
          for (const idx of parseIndexList(value)) {
            linkMessages.add(idx);
          }
          break;
      }
      continue;
    }

    const actorMatch = /^actor\s+([^\s]+)\s+(.+)$/i.exec(body);
    if (actorMatch !== null) {
      const id = actorMatch[1];
      const rest = actorMatch[2];
      if (id === undefined || rest === undefined) continue;
      const kv = parseKeyValues(rest);
      const rawRole = kv["role"]?.toLowerCase();
      const role = rawRole !== undefined && VALID_ROLES.has(rawRole) ? (rawRole as ActorRole) : undefined;
      const existing = actors[id];
      actors[id] = {
        id,
        role: role ?? existing?.role,
        tag: kv["tag"] ?? existing?.tag,
        sublabel: kv["sub"] ?? kv["sublabel"] ?? existing?.sublabel,
      };
      continue;
    }

    const boxMatch = /^box\s+(\d+)\s+(.+)$/i.exec(body);
    if (boxMatch !== null) {
      const index = Number.parseInt(boxMatch[1] ?? "", 10);
      const rest = boxMatch[2];
      if (!Number.isInteger(index) || index < 0 || rest === undefined) continue;
      const kv = parseKeyValues(rest);
      const parseNum = (raw: string | undefined): number | undefined => {
        if (raw === undefined) return undefined;
        const n = Number(raw);
        return Number.isFinite(n) ? n : undefined;
      };
      const existing = boxes[index];
      const x = parseNum(kv["x"]) ?? existing?.x;
      const y = parseNum(kv["y"]) ?? existing?.y;
      const width = parseNum(kv["w"] ?? kv["width"]) ?? existing?.width;
      const height = parseNum(kv["h"] ?? kv["height"]) ?? existing?.height;
      boxes[index] = {
        index,
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
      };
    }
  }

  return {
    title,
    eyebrow,
    theme,
    mode,
    dots,
    legend,
    actors,
    boxes,
    focalMessages,
    linkMessages,
  };
};
