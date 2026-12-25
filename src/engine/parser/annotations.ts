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

/** Where the user put a node or entity by hand: its centre, in the frame of the automatic layout. */
export interface PinAnnotation {
  readonly x: number;
  readonly y: number;
}

/**
 * How far the user has moved each side of a subgraph or composite state out from where the
 * automatic layout draws it. Negative on a side that was moved in, after its members were moved.
 */
export interface PadAnnotation {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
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
  /** Flowchart `%% @arc node <id> role=.. tag=.. sub=..` hints, by node id. */
  readonly nodes: Readonly<Record<string, ActorAnnotation>>;
  /** Flowchart `%% @arc focal-node: A, B`, in the order written. */
  readonly focalNodes: ReadonlyArray<string>;
  /** Flowchart `%% @arc focal-edge: A->B, C->D`, in the order written. */
  readonly focalEdges: ReadonlyArray<FocalEdgeAnnotation>;
  /** State diagram `%% @arc band above "Title": A, B`, in the order written. */
  readonly bands: ReadonlyArray<BandAnnotation>;
  /** The `band` comments that aren't written that way, to warn about. */
  readonly unreadBands: ReadonlyArray<string>;
  /** Flowchart, State and ER `%% @arc pos <id> <x> <y>` pinned positions, by node or entity id. */
  readonly pins: Readonly<Record<string, PinAnnotation>>;
  /** Flowchart and State `%% @arc pad <id> <top> <right> <bottom> <left>` resized groups, by subgraph or composite id. */
  readonly pads: Readonly<Record<string, PadAnnotation>>;
}

export interface BandAnnotation {
  readonly side: "above" | "below";
  readonly title: string;
  readonly states: ReadonlyArray<string>;
}

export interface FocalEdgeAnnotation {
  readonly from: string;
  readonly to: string;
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

const parseIdList = (raw: string): ReadonlyArray<string> =>
  raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

/** `A->B, C-->D` → pairs; any run of dashes and dots before `>` separates the ids, which may hold dashes themselves. */
const parseEdgeList = (raw: string): ReadonlyArray<FocalEdgeAnnotation> =>
  raw
    .split(",")
    .map((part) => /^\s*([^\s>]+?)\s*[-.=]+>\s*([^\s>]+)\s*$/.exec(part))
    .flatMap((m) =>
      m !== null && m[1] !== undefined && m[2] !== undefined ? [{ from: m[1], to: m[2] }] : [],
    );

const parseHint = (
  id: string,
  rest: string,
  existing: ActorAnnotation | undefined,
): ActorAnnotation => {
  const kv = parseKeyValues(rest);
  const rawRole = kv["role"]?.toLowerCase();
  const role = rawRole !== undefined && VALID_ROLES.has(rawRole) ? (rawRole as ActorRole) : undefined;
  return {
    id,
    role: role ?? existing?.role,
    tag: kv["tag"] ?? existing?.tag,
    sublabel: kv["sub"] ?? kv["sublabel"] ?? existing?.sublabel,
  };
};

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
  const nodes: Record<string, ActorAnnotation> = {};
  const focalNodes: Array<string> = [];
  const focalEdges: Array<FocalEdgeAnnotation> = [];
  const bands: Array<BandAnnotation> = [];
  const unreadBands: Array<string> = [];
  const pins: Record<string, PinAnnotation> = {};
  const pads: Record<string, PadAnnotation> = {};

  for (const rawLine of source.split(/\r?\n/)) {
    const match = /^\s*%%\s*@arc\s+(.+)$/i.exec(rawLine);
    if (match === null) continue;
    const body = match[1]?.trim();
    if (body === undefined || body === "") continue;

    if (/^bands?(?![a-z0-9])/i.test(body)) {
      const [, side, inDoubles, inSingles, list] = /^band\s+(above|below)\s+(?:"([^"]+)"|'([^']+)')\s*:\s*(.+)$/i.exec(body) ?? [];
      const title = (inDoubles ?? inSingles ?? "").trim();
      const states = [...new Set(parseIdList(list ?? ""))];
      if (title === "" || states.length === 0) unreadBands.push(body);
      else bands.push({ side: side!.toLowerCase() === "above" ? "above" : "below", title, states });
      continue;
    }

    const posMatch = /^pos\s+(\S+)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*$/i.exec(body);
    if (posMatch !== null) {
      pins[posMatch[1]!] = { x: Number(posMatch[2]), y: Number(posMatch[3]) };
      continue;
    }

    const padMatch = /^pad\s+(\S+)((?:\s+-?\d+(?:\.\d+)?){4})\s*$/i.exec(body);
    if (padMatch !== null) {
      const [top, right, bottom, left] = padMatch[2]!.trim().split(/\s+/).map(Number);
      pads[padMatch[1]!] = { top: top!, right: right!, bottom: bottom!, left: left! };
      continue;
    }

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
        case "focal-node":
        case "focal-nodes":
          for (const id of parseIdList(value)) {
            if (!focalNodes.includes(id)) focalNodes.push(id);
          }
          break;
        case "focal-edge":
        case "focal-edges":
          for (const edge of parseEdgeList(value)) {
            if (!focalEdges.some((e) => e.from === edge.from && e.to === edge.to)) {
              focalEdges.push(edge);
            }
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
      actors[id] = parseHint(id, rest, actors[id]);
      continue;
    }

    const nodeMatch = /^node\s+([^\s]+)\s+(.+)$/i.exec(body);
    if (nodeMatch !== null) {
      const id = nodeMatch[1];
      const rest = nodeMatch[2];
      if (id === undefined || rest === undefined) continue;
      nodes[id] = parseHint(id, rest, nodes[id]);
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
    nodes,
    focalNodes,
    focalEdges,
    bands,
    unreadBands,
    pins,
    pads,
  };
};
