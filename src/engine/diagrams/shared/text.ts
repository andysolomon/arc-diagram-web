/** Rounds up to the 4px layout grid. */
export const snap4 = (value: number): number => Math.ceil(value / 4) * 4;

/** Rounds to the nearest point on the 4px layout grid. */
export const round4 = (value: number): number => Math.round(value / 4) * 4;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  colon: ":",
  semi: ";",
  num: "#",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  larr: "←",
  rarr: "→",
  harr: "↔",
  times: "×",
  middot: "·",
  bull: "•",
  copy: "©",
  deg: "°",
  infin: "∞",
};

/**
 * Decodes HTML character references Mermaid's parser turns `#name;` / `#123;` into, in one pass
 * so an encoded ampersand like `&amp;lt;` becomes `&lt;` rather than `<`.
 */
export const decodeEntities = (text: string): string =>
  text.includes("&")
    ? text.replace(
        /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g,
        (all, dec?: string, hex?: string, name?: string) => {
          if (name !== undefined) return NAMED_ENTITIES[name] ?? all;
          const cp = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex!, 16);
          return cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)
            ? String.fromCodePoint(cp)
            : all;
        },
      )
    : text;

const isWideChar = (cp: number): boolean =>
  (cp >= 0x1100 && cp <= 0x115f) ||
  (cp >= 0x2e80 && cp <= 0xa4cf) ||
  (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xfe10 && cp <= 0xfe6f) ||
  (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffe6);

/** True when the text holds CJK, Hangul or Cyrillic, which the renderers leave in their case. */
export const hasNonLatinScript = (text: string): boolean => {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isWideChar(cp) || (cp >= 0x0400 && cp <= 0x04ff)) return true;
  }
  return false;
};

/**
 * Per-character text width estimate:
 * wide CJK/Hangul characters count as 1.0em, Latin/mono characters count as advance * em.
 */
export const estimateTextWidth = (
  text: string,
  fontSize: number,
  advance = 0.62,
  letterSpacingEm = 0,
): number => {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isWideChar(cp)) {
      units += 1.0;
    } else if (cp === 0x20) {
      units += advance * 0.6;
    } else {
      units += advance + letterSpacingEm;
    }
  }
  return snap4(Math.ceil(units * fontSize));
};

/** Widths of Geist SemiBold's characters from the space to `~`, in hundredths of an em. */
const BOLD_WIDTHS: ReadonlyArray<number> = [
  24, 24, 38, 55, 66, 82, 68, 20, 31, 31, 42, 57, 22, 42, 22, 51, 68, 43, 64, 64, 64, 66, 62, 54,
  64, 62, 31, 31, 55, 55, 55, 58, 94, 71, 70, 72, 71, 62, 60, 73, 72, 29, 62, 67, 59, 90, 75, 76,
  66, 76, 69, 67, 58, 70, 71, 99, 66, 61, 58, 38, 48, 38, 45, 56, 27, 58, 62, 58, 62, 59, 43, 62,
  60, 27, 31, 63, 30, 89, 60, 60, 62, 62, 41, 55, 43, 60, 58, 84, 63, 57, 57, 40, 28, 40, 52,
];

/**
 * Width of text in Geist SemiBold. A name in capitals is a good deal wider than one in small
 * letters, which matters where it has to end inside its box rather than sit in the middle of it.
 */
export const boldTextWidth = (text: string, fontSize: number): number => {
  let units = 0;
  for (const ch of text.normalize("NFC")) {
    const cp = ch.codePointAt(0)!;
    // An accented letter is as wide as the letter it is made of.
    const base = BOLD_WIDTHS[(ch.normalize("NFD").codePointAt(0) ?? cp) - 0x20];
    units += isWideChar(cp) ? 100 : (base ?? 72);
  }
  return snap4(Math.ceil((units * fontSize) / 100));
};

/** Breaks text into lines of at most `maxChars`, only at spaces: a long word keeps its line. */
export const wrapWords = (text: string, maxChars: number): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  let current = "";
  for (const word of text.split(/\s+/).filter((w) => w.length > 0)) {
    if (current.length === 0) current = word;
    else if (current.length + 1 + word.length <= maxChars) current = `${current} ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [text];
};
