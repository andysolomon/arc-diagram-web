import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { buildExportArtifacts, renderDiagramText, renderLiveDiagram } from "../src/engine/pipeline.ts";
import { DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";
import { ansiRuns, plainText } from "../src/app/kit.ts";
import { mermaidIn } from "../src/app/open-file.ts";
import { decisionMessage } from "../src/story/decision.ts";
import { openReview } from "../src/story/open.ts";
import { applyReview } from "../src/story/review.ts";
import { showParts } from "../src/story/show.ts";
import type { PartChange } from "../src/story/compare.ts";
import { walkSteps } from "../src/story/steps.ts";
import { isCurated } from "../src/story/elements.ts";

const OPTIONS = { theme: "arc", mode: "light", dots: false } as const;
const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> => Effect.runPromise(effect);

test("compare: each version leaves out what only the other has, and a dropped change looks as it did", () => {
  const part = (key: PartChange["key"], mark: PartChange["mark"]): PartChange => ({ key, mark, name: key, ids: [] });
  const parts = [part("node:New", "added"), part("node:Old", "removed"), part("node:API", "changed")];
  assert.deepEqual(showParts(parts, "before"), { hidden: ["node:New"], old: ["node:API"], marks: [] });
  assert.deepEqual(showParts(parts, "after"), { hidden: ["node:Old"], old: [], marks: [] });
  assert.deepEqual(showParts(parts, "changes").marks.length, 3);
  assert.deepEqual(showParts(parts, "changes").hidden, []);
  assert.deepEqual(showParts(parts, "after", () => false), { hidden: ["node:New"], old: ["node:API"], marks: [] });
});

test("review: a new diagram is one change, saved whole or not at all", async () => {
  const source = "flowchart LR\n  A[One] --> B[Two]\n";
  const { plan, before, comparison } = await run(openReview("", source, OPTIONS));
  assert.equal(before, undefined);
  assert.equal(comparison, undefined);
  assert.deepEqual(plan.changes.map((c) => c.title), ["A new diagram"]);
  assert.equal(applyReview(plan, new Set(plan.changes.map((c) => c.id))).trim(), source.trim());
  assert.equal(applyReview(plan, new Set()).trim(), "");
});

test("review: the agent is told what was kept, dropped and said", async () => {
  const { plan } = await run(openReview("flowchart LR\n  A[One] --> B[Two]", "flowchart LR\n  A[One] --> B[Two]\n  B --> C[Three]\n  D[Four] --> A", OPTIONS));
  const [first, second] = plan.changes;
  const message = decisionMessage(
    plan,
    new Set([first!.id]),
    [
      { key: "node:A", name: "One", text: "Say what this is" },
      { key: "entity:ORDER", name: "ORDER", text: "Two\nlines" },
    ],
    "  Thanks  ",
  );
  assert.equal(
    message,
    `Kept:\n  ${first!.title}\n\nDropped:\n  ${second!.title}\n\nComments:\n  One (A): Say what this is\n  ORDER: Two\n  lines\n\nAlso:\n  Thanks`,
  );
  assert.equal(decisionMessage(plan, new Set(plan.changes.map((c) => c.id)), [], ""), `Kept:\n${plan.changes.map((c) => `  ${c.title}`).join("\n")}`);
});

test("open a file: every export gives back the source it was made from", async () => {
  const source = "flowchart LR\n  %% @arc title: Dashes --- and arrows\n  A[One] -->|a -- b| B[Two]\n  B -.-> A\n  A --- B\n";
  const drawn = await run(renderLiveDiagram(source, OPTIONS));
  const out = await run(buildExportArtifacts(source, drawn, OPTIONS));
  for (const [name, text] of [
    ["a.svg", out.svg],
    ["a.auto.svg", out.autoSvg],
    ["a.drawio.svg", out.drawioSvg],
    ["a.html", out.html],
    ["a.mmd", source],
    ["a.md", `# Hello\n\n\`\`\`mermaid\n${source}\`\`\`\n\nMore\n`],
  ] as const) {
    assert.equal(mermaidIn(name, text)?.trimEnd(), source.trimEnd(), name);
  }
  assert.equal(mermaidIn("photo.svg", "<svg></svg>"), undefined);
  assert.equal(mermaidIn("notes.md", "# No diagram"), undefined);
});

test("text: the coloured drawing has the same characters as the plain one", async () => {
  for (const { id, source } of DIAGRAM_EXAMPLES) {
    const drawn = await run(renderLiveDiagram(source, OPTIONS).pipe(Effect.option));
    if (drawn._tag === "None" || !isCurated(drawn.value)) continue;
    const colour = renderDiagramText(drawn.value, { charset: "unicode", color: true })!;
    const trim = (t: string) => t.split("\n").map((l) => l.trim()).filter((l) => l !== "").join("\n");
    assert.equal(ansiRuns(colour).map((r) => r.text).join(""), plainText(colour), id);
    assert.equal(trim(plainText(colour)), trim(renderDiagramText(drawn.value, { charset: "unicode", color: false })!), id);
    assert.ok(ansiRuns(colour).every((r) => !r.text.includes("\u001b")), id);
  }
});

test("walk: every curated example has steps, and each points at something drawn", async () => {
  for (const { id, source, curated } of DIAGRAM_EXAMPLES) {
    if (!curated) continue;
    const drawn = await run(renderLiveDiagram(source, OPTIONS));
    assert.ok(isCurated(drawn), id);
    const steps = walkSteps(drawn, source);
    assert.ok(steps.length > 0, id);
    assert.ok(steps.every((s) => s.title.length > 0 && s.active.length > 0), id);
  }
});
