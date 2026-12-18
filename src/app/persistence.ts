import { THEME_NAMES, type ThemeName } from "../engine/themes.ts";

export type Polarity = "dark" | "light" | "auto";

export interface PersistedAppState {
  readonly source: string;
  readonly activeExampleId: string;
  readonly theme: ThemeName;
  readonly polarity: Polarity;
  readonly dots: boolean;
  readonly showLegend: boolean;
}

const STORAGE_KEY = "arc-diagram-web:v1:state";
const HASH_PREFIX = "#arc=v1.";
const VALID_THEMES: ReadonlySet<string> = new Set(THEME_NAMES);
const VALID_POLARITIES: ReadonlySet<string> = new Set(["dark", "light", "auto"]);

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const base64UrlToBytes = (b64url: string): Uint8Array => {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const full = mod === 0 ? padded : padded + "=".repeat(4 - mod);
  const binary = atob(full);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
};

const validatePersisted = (raw: unknown): PersistedAppState | undefined => {
  if (raw === null || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const source = typeof obj["s"] === "string" ? obj["s"] : typeof obj["source"] === "string" ? obj["source"] : undefined;
  if (source === undefined || source.trim().length === 0) return undefined;

  const exampleId =
    typeof obj["e"] === "string"
      ? obj["e"]
      : typeof obj["activeExampleId"] === "string"
        ? obj["activeExampleId"]
        : "custom";
  const rawTheme = typeof obj["t"] === "string" ? obj["t"] : typeof obj["theme"] === "string" ? obj["theme"] : "arc";
  const theme: ThemeName = VALID_THEMES.has(rawTheme) ? (rawTheme as ThemeName) : "arc";

  const rawPolarity =
    typeof obj["p"] === "string"
      ? obj["p"]
      : typeof obj["polarity"] === "string"
        ? obj["polarity"]
        : "dark";
  const polarity: Polarity = VALID_POLARITIES.has(rawPolarity) ? (rawPolarity as Polarity) : "dark";

  const dots = typeof obj["d"] === "boolean" ? obj["d"] : typeof obj["dots"] === "boolean" ? obj["dots"] : true;
  const showLegend =
    typeof obj["l"] === "boolean"
      ? obj["l"]
      : typeof obj["showLegend"] === "boolean"
        ? obj["showLegend"]
        : true;

  return {
    source,
    activeExampleId: exampleId,
    theme,
    polarity,
    dots,
    showLegend,
  };
};

/**
 * Encodes diagram source and visual settings into a compact URL hash (`#arc=v1.<b64url>`).
 */
export const encodeStateToHash = (state: PersistedAppState): string => {
  const payload = JSON.stringify({
    s: state.source,
    e: state.activeExampleId,
    t: state.theme,
    p: state.polarity,
    d: state.dots,
    l: state.showLegend,
  });
  const bytes = new TextEncoder().encode(payload);
  return `${HASH_PREFIX}${bytesToBase64Url(bytes)}`;
};

/**
 * Decodes a `#arc=v1.<b64url>` URL hash back into validated app state.
 */
export const decodeStateFromHash = (hash: string): PersistedAppState | undefined => {
  if (!hash.startsWith(HASH_PREFIX)) return undefined;
  try {
    const encoded = hash.slice(HASH_PREFIX.length);
    if (encoded.length === 0 || encoded.length > 64_000) return undefined;
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder().decode(bytes);
    return validatePersisted(JSON.parse(json));
  } catch {
    return undefined;
  }
};

/**
 * Loads initial state from URL hash first (shared links win), then localStorage autosave.
 */
export const loadInitialPersistedState = ():
  | { readonly state: PersistedAppState; readonly fromUrl: boolean }
  | undefined => {
  if (typeof window === "undefined") return undefined;

  const fromHash = decodeStateFromHash(window.location.hash);
  if (fromHash !== undefined) {
    return { state: fromHash, fromUrl: true };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return undefined;
    const parsed = validatePersisted(JSON.parse(raw));
    if (parsed !== undefined) {
      return { state: parsed, fromUrl: false };
    }
  } catch {
    // Ignore storage access errors (private mode / sandboxed iframe)
  }
  return undefined;
};

/**
 * Persists current diagram edits and visual settings to localStorage.
 */
export const saveStateToLocalStorage = (state: PersistedAppState): void => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        s: state.source,
        e: state.activeExampleId,
        t: state.theme,
        p: state.polarity,
        d: state.dots,
        l: state.showLegend,
      }),
    );
  } catch {
    // Ignore quota or storage restrictions
  }
};

/**
 * Updates the browser URL hash (without creating history spam) and returns the full shareable URL.
 */
export const buildAndSyncShareUrl = (state: PersistedAppState): string => {
  const hash = encodeStateToHash(state);
  if (typeof window === "undefined") return hash;
  try {
    window.history.replaceState(null, "", hash);
  } catch {
    // Ignore history API restrictions
  }
  return `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
};

/**
 * Clears any stale `#arc=...` hash when the user intentionally switches to a fresh catalog example.
 */
export const clearUrlHashIfPresent = (): void => {
  if (typeof window === "undefined") return;
  if (window.location.hash.startsWith(HASH_PREFIX)) {
    try {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    } catch {
      // Ignore
    }
  }
};
