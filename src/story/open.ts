import { Effect } from "effect";
import type { ArcDiagramError } from "../engine/errors.ts";
import { renderLiveDiagram, type LiveRenderOptions, type RenderedDiagram } from "../engine/pipeline.ts";
import { cannotCompare, compareDiagrams, type Comparison } from "./compare.ts";
import { isCurated } from "./elements.ts";
import { planReview, readChangeNotes, type ReviewPlan } from "./review.ts";
import type { SourceKind } from "./statements.ts";

export const sourceKind = (d: RenderedDiagram): SourceKind =>
  d.kind === "fallback" ? "text" : d.kind === "flowchart" ? (d.model.kind === "state" ? "state" : "flowchart") : d.kind;

export interface OpenedReview {
  readonly plan: ReviewPlan;
  /** Missing when the diagram is new. */
  readonly before?: RenderedDiagram | undefined;
  readonly after: RenderedDiagram;
  /** Missing when the two versions can't share a drawing; `reason` says why. */
  readonly comparison?: Comparison | undefined;
  readonly reason?: string | undefined;
}

/** Renders two versions, compares them and sorts the differences into changes. */
export const openReview = (before: string, proposed: string, options: LiveRenderOptions): Effect.Effect<OpenedReview, ArcDiagramError> =>
  Effect.gen(function* () {
    const clean = readChangeNotes(proposed).source;
    if (before.trim() === "") {
      const plan = planReview("", clean, "text", []);
      return { plan: { ...plan, changes: plan.changes.map((c) => ({ ...c, title: "A new diagram" })) }, after: yield* renderLiveDiagram(clean, options) };
    }
    const [was, is] = yield* Effect.all([renderLiveDiagram(before, options), renderLiveDiagram(clean, options)]);
    const reason = cannotCompare(was, is);
    if (reason !== undefined || !isCurated(was) || !isCurated(is)) {
      return { plan: planReview(before, proposed, "text", []), before: was, after: is, reason: reason ?? "These versions can only be compared as Mermaid." };
    }
    const comparison = yield* compareDiagrams(was, is, clean).pipe(Effect.option);
    if (comparison._tag === "None") {
      return { plan: planReview(before, proposed, "text", []), before: was, after: is, reason: "The two versions don't fit in one drawing." };
    }
    return { plan: planReview(before, proposed, sourceKind(is), comparison.value.parts), before: was, after: is, comparison: comparison.value };
  });
