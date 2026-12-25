import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Effect } from "effect";
import {
  addActor,
  clearBoxBounds,
  deleteActor,
  deleteMessage,
  deleteNote,
  findElementAtLine,
  indexMermaidSequence,
  insertFragment,
  insertMessage,
  insertNote,
  moveActorToIndex,
  moveMessageToIndex,
  moveNoteHorizontal,
  moveNoteToPosition,
  moveNoteVertical,
  renameActor,
  renameBox,
  renameFragment,
  renameMessage,
  renameNote,
  reorderActor,
  reorderMessage,
  retargetMessageEndpoint,
  reverseMessageDirection,
  setActorRole,
  setBoxBounds,
  setFragmentOperator,
  setMessageArrow,
  toggleFocalMessage,
  toggleMessageActivation,
  unwrapBox,
  unwrapFragment,
} from "../src/engine/bidirectional.ts";
import { checkAllThemesContrast } from "../src/engine/contrast.ts";
import { CURATED_RENDERERS } from "../src/engine/diagrams/registry.ts";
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

test("all catalog examples parse and render cleanly in arc dark mode", async () => {
  assert.ok(DIAGRAM_EXAMPLES.length >= 15);
  for (const ex of DIAGRAM_EXAMPLES) {
    const rendered = await Effect.runPromise(
      renderLiveDiagram(ex.source, { theme: "arc", mode: "dark", dots: true }),
    );
    assert.ok(rendered.svg.includes("<svg"), `${ex.id} should produce SVG`);
    assert.ok(rendered.width > 0 && rendered.height > 0, `${ex.id} should have dimensions`);
    assert.ok(
      !/var\(--_/.test(rendered.svg),
      `${ex.id} should not contain unresolved Mermaid internal var(--_...) CSS variables`,
    );
    if (ex.typeLabel === "Sequence") {
      assert.equal(rendered.kind, "sequence", `${ex.id} should use curated sequence renderer`);
      assert.equal(rendered.engine, "curated-sequence");
      assert.deepEqual(rendered.warnings, [], `${ex.id} should have zero warnings`);
    } else if (ex.typeLabel === "Flowchart") {
      assert.equal(rendered.kind, "flowchart", `${ex.id} should use curated flowchart renderer`);
      assert.equal(rendered.engine, "curated-flowchart");
      assert.equal(rendered.model.kind, "flowchart");
      assert.deepEqual(rendered.warnings, [], `${ex.id} should have zero warnings`);
    } else if (ex.typeLabel === "State") {
      assert.equal(rendered.kind, "flowchart", `${ex.id} should use curated state renderer`);
      assert.equal(rendered.engine, "curated-state");
      assert.equal(rendered.model.kind, "state");
      assert.deepEqual(rendered.warnings, [], `${ex.id} should have zero warnings`);
    } else if (ex.typeLabel === "ER Diagram") {
      assert.equal(rendered.kind, "er", `${ex.id} should use curated ER renderer`);
      assert.equal(rendered.engine, "curated-er");
      assert.deepEqual(rendered.warnings, [], `${ex.id} should have zero warnings`);
    } else if (ex.typeLabel === "Class") {
      assert.equal(rendered.engine, "curated-class", `${ex.id} should use curated class renderer`);
      assert.deepEqual(rendered.warnings, [], `${ex.id} should have zero warnings`);
    } else {
      assert.equal(rendered.kind, "fallback", `${ex.id} should use mermaid fallback renderer`);
      assert.equal(rendered.engine, "mermaid-fallback");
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

test("box and fragment selection, rename, operator switch, and unwrap preserve Mermaid", async () => {
  const commerce = DIAGRAM_EXAMPLES.find((e) => e.id === "commerce-checkout")!;
  let src = commerce.source;
  const idx = indexMermaidSequence(src);
  assert.equal(idx.boxes.length, 1);
  assert.equal(idx.boxes[0]!.label, "Commerce Core");
  assert.equal(idx.fragments.length, 1);
  assert.equal(idx.fragments[0]!.operator, "loop");

  // Rename box + verify
  src = renameBox(src, 0, "Checkout Platform");
  assert.ok(src.includes("box Checkout Platform"));

  // Rename fragment + switch operator + verify
  src = renameFragment(src, 0, "retry up to 3x");
  src = setFragmentOperator(src, 0, "opt");
  assert.ok(src.includes("opt retry up to 3x"));

  // Unwrap box & fragment while keeping actors and messages valid
  src = unwrapBox(src, 0);
  assert.ok(!src.includes("box Checkout Platform"));
  assert.ok(src.includes("participant Web as Web App"));
  src = unwrapFragment(src, 0);
  assert.ok(!src.includes("opt retry up to 3x"));
  assert.ok(src.includes("POST /v1/charges"));

  const prepared = await Effect.runPromise(prepareMermaid(src));
  assert.equal(prepared.diagramType, "sequence");
});

test("retargeting message endpoints, dragging actors, and dragging messages stay valid Mermaid", async () => {
  const commerce = DIAGRAM_EXAMPLES.find((e) => e.id === "commerce-checkout")!;
  let src = commerce.source;

  // Pull right endpoint of message 1 (Web->>+Checkout) over to Stripe -> sanitizes Checkout deactivation cleanly!
  src = retargetMessageEndpoint(src, 1, "to", "Stripe");
  assert.ok(src.includes("Web->>+Stripe: POST /orders + idempotency-key"));
  const p1 = await Effect.runPromise(prepareMermaid(src));
  assert.equal(p1.diagramType, "sequence");

  // Pull message 1 right endpoint onto Web (self-loop!)
  src = retargetMessageEndpoint(src, 1, "to", "Web");
  assert.ok(src.includes("Web->>Web: POST /orders + idempotency-key"));
  const p2 = await Effect.runPromise(prepareMermaid(src));
  assert.equal(p2.diagramType, "sequence");

  // Move message 1 down to slot 3
  const movedMsg = moveMessageToIndex(src, 1, 3);
  assert.equal(movedMsg.newIndex, 3);
  const p3 = await Effect.runPromise(prepareMermaid(movedMsg.source));
  assert.equal(p3.diagramType, "sequence");

  // Drag actor Stripe to column 0
  const movedActor = moveActorToIndex(commerce.source, "Stripe", 0);
  const p4 = await Effect.runPromise(prepareMermaid(movedActor));
  assert.equal(p4.diagramType, "sequence");
});

test("notes can be placed at any timeline slot and moved vertically or horizontally", async () => {
  const commerce = DIAGRAM_EXAMPLES.find((e) => e.id === "commerce-checkout")!;
  // Place a note right after message 2 on Stripe
  const placed = insertNote(commerce.source, "Stripe", "Idempotent retry", 2);
  assert.ok(placed.source.includes("Note over Stripe: Idempotent retry"));
  const p1 = await Effect.runPromise(prepareMermaid(placed.source));
  assert.equal(p1.diagramType, "sequence");

  // Move it right onto Ledger
  const shiftedRight = moveNoteHorizontal(placed.source, placed.noteIndex, 1);
  assert.ok(shiftedRight.includes("Note over Ledger: Idempotent retry"));

  // Move it up one slot
  const movedUp = moveNoteVertical(shiftedRight, placed.noteIndex, -1);
  assert.notEqual(movedUp.source, shiftedRight);
  const p2 = await Effect.runPromise(prepareMermaid(movedUp.source));
  assert.equal(p2.diagramType, "sequence");

  // Drag it directly onto Web at top (slot 0)
  const dragged = moveNoteToPosition(movedUp.source, movedUp.newNoteIndex, "Web", 0);
  assert.ok(dragged.source.includes("Note over Web: Idempotent retry"));
  const p3 = await Effect.runPromise(prepareMermaid(dragged.source));
  assert.equal(p3.diagramType, "sequence");
});

test("box resize bounds persist via %% @arc box comment and apply to rendered layout and exports", async () => {
  const commerce = DIAGRAM_EXAMPLES.find((e) => e.id === "commerce-checkout")!;
  const resized = setBoxBounds(commerce.source, 0, { x: 40, y: 32, width: 520, height: 280 });
  assert.ok(resized.includes("%% @arc box 0 x=40 y=32 w=520 h=280"));

  const rendered = await Effect.runPromise(
    renderLiveDiagram(resized, { theme: "cobalt", mode: "dark", dots: true }),
  );
  assert.equal(rendered.kind, "sequence");
  const box0 = rendered.layout.boxes[0];
  assert.ok(box0 !== undefined);
  assert.equal(box0.x, 40);
  assert.equal(box0.y, 32);
  assert.equal(box0.width, 520);
  assert.equal(box0.height, 280);
  assert.equal(box0.hasCustomBounds, true);

  // Updating again replaces the comment in-place (no duplicates)
  const resized2 = setBoxBounds(resized, 0, { x: 44, y: 36, width: 480, height: 240 });
  assert.equal(resized2.match(/%% @arc box 0\b/g)?.length, 1);

  // Clearing bounds snaps back to auto-fit
  const cleared = clearBoxBounds(resized2, 0);
  assert.ok(!cleared.includes("%% @arc box 0"));
  const renderedAuto = await Effect.runPromise(
    renderLiveDiagram(cleared, { theme: "cobalt", mode: "dark", dots: true }),
  );
  assert.equal(renderedAuto.kind, "sequence");
  assert.equal(renderedAuto.layout.boxes[0]?.hasCustomBounds, undefined);
});

test("export artifacts produce curated SVG, adaptive auto.svg, editable drawio.svg, and HTML for all 4 curated types", async () => {
  const curatedCases = [
    {
      id: "webhook-delivery",
      engine: "curated-sequence",
      darkSelector: ".arc-actor-box-",
      theme: "arc" as const,
      mode: "dark" as const,
      dots: true,
    },
    {
      id: "flowchart-ingest",
      engine: "curated-flowchart",
      darkSelector: ".arc-node-box-",
      theme: "cobalt" as const,
      mode: "light" as const,
      dots: false,
    },
    {
      id: "state-deployment",
      engine: "curated-state",
      darkSelector: ".arc-node-box-",
      theme: "amber" as const,
      mode: "dark" as const,
      dots: true,
    },
    {
      id: "state-ticket-bands",
      engine: "curated-state",
      darkSelector: ".arc-node-box-side",
      theme: "cobalt" as const,
      mode: "light" as const,
      dots: false,
    },
    {
      id: "er-billing",
      engine: "curated-er",
      darkSelector: ".arc-entity-card-",
      theme: "arc" as const,
      mode: "dark" as const,
      dots: true,
    },
    {
      id: "er-shop-orders",
      engine: "curated-er",
      darkSelector: ".arc-entity-card-",
      theme: "chalk" as const,
      mode: "light" as const,
      dots: true,
    },
  ];

  for (const c of curatedCases) {
    const ex = DIAGRAM_EXAMPLES.find((e) => e.id === c.id)!;
    const opts = { theme: c.theme, mode: c.mode, dots: c.dots };
    const rendered = await Effect.runPromise(renderLiveDiagram(ex.source, opts));
    assert.equal(rendered.engine, c.engine, `${c.id} should render via ${c.engine}`);

    const artifacts = await Effect.runPromise(buildExportArtifacts(ex.source, rendered, opts));
    assert.ok(artifacts.svg.includes("<svg"), `${c.id} svg`);
    assert.ok(
      artifacts.svg.includes(`arc-diagram-engine: ${c.engine}`),
      `${c.id} svg should record ${c.engine}`,
    );
    assert.ok(
      artifacts.autoSvg.includes("@media (prefers-color-scheme: dark)"),
      `${c.id} autoSvg should include dark media query`,
    );
    assert.ok(
      artifacts.autoSvg.includes(c.darkSelector),
      `${c.id} autoSvg should include curated dark CSS (${c.darkSelector})`,
    );
    assert.ok(
      artifacts.drawioSvg.includes('content="&lt;mxfile'),
      `${c.id} drawioSvg should embed mxfile`,
    );
    assert.ok(
      !artifacts.drawioSvg.includes("arc-fallback-1"),
      `${c.id} drawioSvg should use curated mxfile builder, not fallback`,
    );
    assert.ok(artifacts.html.includes("<!doctype html>"), `${c.id} html`);
    assert.ok(
      artifacts.html.includes("Mermaid source · curated"),
      `${c.id} html should indicate curated engine`,
    );
  }
});

test("curated renderer registry covers sequence, flowchart variants, stateDiagram, and er", () => {
  for (const type of ["sequence", "flowchart-v2", "flowchart", "flowchart-elk", "stateDiagram", "er"]) {
    assert.ok(CURATED_RENDERERS.has(type), `registry should register ${type}`);
  }
});

test("fallback behavior handles declined curated diagrams and surfaces warnings cleanly", async () => {
  // 1. Flowchart with inline style declines curated and falls back to mermaid-fallback
  const styledFlow = `flowchart LR
  A[Start] --> B[End]
  style A fill:#ff0000
`;
  const flowFallback = await Effect.runPromise(
    renderLiveDiagram(styledFlow, { theme: "arc", mode: "dark", dots: false }),
  );
  assert.equal(flowFallback.kind, "fallback");
  assert.equal(flowFallback.engine, "mermaid-fallback");
  assert.ok(
    flowFallback.fallbackReason !== undefined && flowFallback.fallbackReason.includes("styles"),
    "should report why curated flowchart declined",
  );
  const fbArtifacts = await Effect.runPromise(
    buildExportArtifacts(styledFlow, flowFallback, { theme: "arc", mode: "dark", dots: false }),
  );
  assert.ok(fbArtifacts.drawioSvg.includes("arc-fallback-1"));
  // PNG export draws the SVG at artifacts.width x height, so they must match its padded intrinsic size
  const fbRoot = /<svg\b[^>]*>/.exec(fbArtifacts.svg)?.[0] ?? "";
  assert.ok(fbRoot.includes(` width="${fbArtifacts.width}"`), "fallback width should match the SVG");
  assert.ok(fbRoot.includes(` height="${fbArtifacts.height}"`), "fallback height should match the SVG");
  assert.ok(fbArtifacts.autoSvg.includes("@media (prefers-color-scheme: dark)"));
  assert.ok(fbArtifacts.html.includes("mermaid fallback"));

  // 2. State diagram with invalid band comment still renders curated and surfaces warnings
  const warnedState = `stateDiagram-v2
  %% @arc band above "Bad band"
  direction LR
  [*] --> Ready
  Ready --> Done
`;
  const stateRendered = await Effect.runPromise(
    renderLiveDiagram(warnedState, { theme: "arc", mode: "dark", dots: false }),
  );
  assert.equal(stateRendered.kind, "flowchart");
  assert.equal(stateRendered.engine, "curated-state");
  assert.ok(stateRendered.warnings.length >= 1, "should surface unread band warning");

  // 3. Source containing `---` is safely escaped inside XML comments
  const dashedFlow = `flowchart LR
  A[Alpha] --- B[Beta]
`;
  const dashedRendered = await Effect.runPromise(
    renderLiveDiagram(dashedFlow, { theme: "arc", mode: "dark", dots: false }),
  );
  assert.equal(dashedRendered.engine, "curated-flowchart");
  const commentMatch = /<!-- arc-diagram-mermaid-source\n([\s\S]*?)\n-->/.exec(dashedRendered.svg);
  assert.ok(commentMatch !== null);
  assert.ok(!commentMatch[1]!.includes("--"), "XML source comment must not contain raw --");
});

test("all themes pass WCAG contrast checks including flowchart terminal and ER card tokens", async () => {
  const checks = await Effect.runPromise(checkAllThemesContrast());
  const failing = checks.filter((c) => !c.pass);
  assert.deepEqual(failing, []);
});
