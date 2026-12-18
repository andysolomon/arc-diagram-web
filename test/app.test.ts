import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Effect } from "effect";
import {
  addActor,
  deleteActor,
  deleteMessage,
  deleteNote,
  findElementAtLine,
  indexMermaidSequence,
  insertFragment,
  insertMessage,
  insertNote,
  renameActor,
  renameMessage,
  renameNote,
  reorderActor,
  reorderMessage,
  reverseMessageDirection,
  setActorRole,
  setMessageArrow,
  toggleFocalMessage,
  toggleMessageActivation,
} from "../src/engine/bidirectional.ts";
import { prepareMermaid } from "../src/engine/parser/mermaid.ts";
import { buildExportArtifacts, renderLiveDiagram } from "../src/engine/pipeline.ts";
import { DEFAULT_EXAMPLE, DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const walkFiles = (dir: string, out: Array<string> = []): Array<string> => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".alchemy" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
};

test("repo contains zero .js, .cjs, or .mjs files", () => {
  const files = walkFiles(REPO_ROOT);
  const forbidden = files.filter((f) => /\.(js|cjs|mjs)$/i.test(f));
  assert.deepEqual(forbidden, []);
});

test("all 14 examples parse and render cleanly in arc dark mode", async () => {
  assert.ok(DIAGRAM_EXAMPLES.length >= 12);
  for (const ex of DIAGRAM_EXAMPLES) {
    const rendered = await Effect.runPromise(
      renderLiveDiagram(ex.source, { theme: "arc", mode: "dark", dots: true }),
    );
    assert.ok(rendered.svg.includes("<svg"), `${ex.id} should produce SVG`);
    assert.ok(rendered.width > 0 && rendered.height > 0, `${ex.id} should have dimensions`);
    if (ex.interactive) {
      assert.equal(rendered.kind, "sequence", `${ex.id} should use curated sequence renderer`);
    } else {
      assert.equal(rendered.kind, "fallback", `${ex.id} should use mermaid fallback renderer`);
    }
  }
});

test("bidirectional sequence mutations preserve valid Mermaid syntax", async () => {
  let src = DEFAULT_EXAMPLE.source;
  const idx = indexMermaidSequence(src);
  assert.ok(idx.actors.length === 4);
  assert.ok(idx.messages.length >= 5);

  // Line -> element sync
  const firstMsg = idx.messages[0]!;
  const found = findElementAtLine(idx, firstMsg.line);
  assert.deepEqual(found, { kind: "message", messageIndex: 1, line: firstMsg.line });

  // Arrow switch, activation toggle, focal toggle, rename, reverse, reorder
  src = setMessageArrow(src, 1, "--)");
  assert.ok(src.includes("App--)+Api:"));
  src = toggleMessageActivation(src, 1);
  assert.ok(src.includes("App--)Api:"));
  src = toggleFocalMessage(src, 1);
  assert.ok(src.includes("%% @arc focal-message: 1,2"));
  src = renameMessage(src, 1, "POST /events/v2");
  assert.ok(src.includes("POST /events/v2"));
  src = reverseMessageDirection(src, 1);
  assert.ok(src.includes("Api--)App: POST /events/v2"));

  const moved = reorderMessage(src, 1, 1);
  assert.equal(moved.newIndex, 2);
  src = moved.source;

  // Insert message + self-loop + delete
  const inserted = insertMessage(src, "Worker", "Queue", "-->>", "Ack batch");
  src = inserted.source;
  assert.ok(src.includes("Worker-->>Queue: Ack batch"));
  src = deleteMessage(src, inserted.insertedIndex);
  assert.ok(!src.includes("Ack batch"));

  // Actor add, role update, rename, reorder, delete
  const added = addActor(src, { id: "Audit", label: "Audit Log", role: "security", tag: "AUDIT" });
  src = added.source;
  assert.ok(src.includes("participant Audit as Audit Log"));
  src = setActorRole(src, "Audit", "store");
  assert.ok(src.includes("%% @arc actor Audit role=store"));
  src = renameActor(src, "Audit", "Audit Trail");
  assert.ok(src.includes("participant Audit as Audit Trail"));
  src = reorderActor(src, "Audit", -1);
  src = deleteActor(src, "Audit");
  assert.ok(!src.includes("participant Audit"));

  // Fragment + Note insert/rename/delete
  src = insertFragment(src, "opt", "Cache warm").source;
  assert.ok(src.includes("opt Cache warm"));
  src = insertNote(src, "Api", "Signed with SHA-256").source;
  assert.ok(src.includes("Note over Api: Signed with SHA-256"));
  src = renameNote(src, 0, "Verified SHA-256 HMAC");
  assert.ok(src.includes("Verified SHA-256 HMAC"));
  src = deleteNote(src, 0);
  assert.ok(!src.includes("Verified SHA-256 HMAC"));

  // Verify final mutated Mermaid parses cleanly via mermaid.js
  const prepared = await Effect.runPromise(prepareMermaid(src));
  assert.equal(prepared.diagramType, "sequence");
});

test("export artifacts include adaptive dark/light SVG, drawio.svg, and HTML", async () => {
  const rendered = await Effect.runPromise(
    renderLiveDiagram(DEFAULT_EXAMPLE.source, { theme: "arc", mode: "dark", dots: true }),
  );
  const artifacts = await Effect.runPromise(
    buildExportArtifacts(DEFAULT_EXAMPLE.source, rendered, {
      theme: "arc",
      mode: "dark",
      dots: true,
    }),
  );

  assert.ok(artifacts.svg.includes("<svg"));
  assert.ok(artifacts.autoSvg.includes("@media (prefers-color-scheme: dark)"));
  assert.ok(artifacts.drawioSvg.includes("content=\"&lt;mxfile"));
  assert.ok(artifacts.html.includes("<!doctype html>"));

  const flow = DIAGRAM_EXAMPLES.find((e) => e.id === "flowchart-ingest")!;
  const flowRendered = await Effect.runPromise(
    renderLiveDiagram(flow.source, { theme: "cobalt", mode: "light", dots: false }),
  );
  const flowArtifacts = await Effect.runPromise(
    buildExportArtifacts(flow.source, flowRendered, {
      theme: "cobalt",
      mode: "light",
      dots: false,
    }),
  );
  assert.ok(flowArtifacts.autoSvg.includes("@media (prefers-color-scheme: dark)"));
  assert.ok(flowArtifacts.drawioSvg.includes("content=\"&lt;mxfile"));
});
