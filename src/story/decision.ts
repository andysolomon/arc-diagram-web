import type { ElementKey } from "./elements.ts";
import { splitKey } from "./elements.ts";
import type { ReviewPlan } from "./review.ts";

export interface ReviewComment {
  readonly key: ElementKey;
  readonly name: string;
  readonly text: string;
}

const section = (heading: string, lines: ReadonlyArray<string>): string =>
  lines.length > 0 ? `${heading}:\n${lines.map((l) => `  ${l.replace(/\n/g, "\n  ")}`).join("\n")}` : "";

/** What the agent is told: which changes stand, and everything the reviewer said. */
export const decisionMessage = (
  plan: ReviewPlan,
  kept: ReadonlySet<string>,
  comments: ReadonlyArray<ReviewComment>,
  more: string,
): string =>
  [
    section("Kept", plan.changes.filter((c) => kept.has(c.id)).map((c) => c.title)),
    section("Dropped", plan.changes.filter((c) => !kept.has(c.id)).map((c) => c.title)),
    section(
      "Comments",
      comments.map((c) => {
        const id = splitKey(c.key)[1];
        return `${id === c.name ? c.name : `${c.name} (${id})`}: ${c.text}`;
      }),
    ),
    section("Also", more.trim() === "" ? [] : [more.trim()]),
  ]
    .filter((s) => s !== "")
    .join("\n\n");
