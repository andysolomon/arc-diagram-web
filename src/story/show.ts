import type { ReviewChange } from "./review.ts";
import type { Mark, PartChange } from "./compare.ts";
import { splitKey, type ElementKey } from "./elements.ts";

/** Whether a difference still stands once some changes were dropped. One that no change speaks for always does. */
export const keptPart = (changes: ReadonlyArray<ReviewChange>, kept: ReadonlySet<string>) => (key: ElementKey): boolean => {
  const about = changes.filter((c) => c.parts.includes(key));
  return about.length === 0 || about.some((c) => kept.has(c.id));
};

/** Which version a comparison is showing: the old one, the new one, or the new one with the differences marked. */
export type Showing = "before" | "changes" | "after";

export interface PartMark {
  readonly key: ElementKey;
  readonly mark: Mark;
}

/** What to do to the drawing of the new version so that it shows the right mix of the two. */
export interface Shown {
  /** Parts to leave out. */
  readonly hidden: ReadonlyArray<ElementKey>;
  /** Parts to take from the drawing of the old version. */
  readonly old: ReadonlyArray<ElementKey>;
  readonly marks: ReadonlyArray<PartMark>;
}

const LINES: ReadonlySet<string> = new Set(["edge", "message", "relationship"]);

/** `keeps` says whether a difference is wanted. One that isn't is shown as it was before. */
export const showParts = (parts: ReadonlyArray<PartChange>, showing: Showing, keeps: (key: ElementKey) => boolean = () => true): Shown => {
  const wanted = (p: PartChange) => showing !== "before" && keeps(p.key);
  const isLine = (p: PartChange) => LINES.has(splitKey(p.key)[0]);
  const out = new Set(parts.filter((p) => (p.mark === "added" ? !wanted(p) : p.mark === "removed" && wanted(p) && showing === "after")));
  // A line goes with either of its ends
  const gone = new Set([...out].filter((p) => !isLine(p)).flatMap((p) => p.ids.slice(0, 1)));
  for (const p of parts) if (isLine(p) && p.ids.some((id) => gone.has(id))) out.add(p);
  return {
    hidden: parts.filter((p) => out.has(p)).map((p) => p.key),
    old: parts.filter((p) => p.mark === "changed" && !wanted(p)).map((p) => p.key),
    marks: showing === "changes" ? parts.filter((p) => wanted(p) && !out.has(p)).map(({ key, mark }) => ({ key, mark })) : [],
  };
};
